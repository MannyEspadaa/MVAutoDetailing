import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { PW, seedUser, mailbox, signInUi, setClock } from "./hooks";
import { signInAdmin } from "./admin";

// Phase 5: admin booking operations. The clock is pinned to Monday 4 January 2027, 07:00 New
// York. These tests use their own week (19–22 January) and empty those days first, because the
// whole browser suite shares one database.
const PINNED = Date.parse("2027-01-04T12:00:00Z");
const D = "2027-01-19"; // Tuesday
const E = "2027-01-20"; // Wednesday
const F = "2027-01-22"; // Friday
const STAFF_PW = "Staff-Passw0rd!1";
let ids: { serviceId: string; engineBayId: string; staffId: string };

test.beforeEach(async ({ request }) => {
  const r = await request.post("/api/test/booking-setup", { data: {} });
  expect(r.ok(), await r.text()).toBeTruthy();
  ids = await r.json();
  await request.post("/api/test/clear-day", { data: { dates: [D, E, "2027-01-21", F] } });
  await setClock(request, { offsetMs: PINNED - Date.now() });
});
test.afterEach(async ({ request }) => {
  await setClock(request, { offsetMs: 0 });
});

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
async function userId(request: APIRequestContext, email: string) {
  const [u] = await (await request.get(`/api/test/users?email=${encodeURIComponent(email)}`)).json();
  return u.id as string;
}
async function seedCustomer(request: APIRequestContext, email: string) {
  await seedUser(request, email, "customer");
  return userId(request, email);
}
async function seedBooking(request: APIRequestContext, b: { customerId: string | null; date: string; time: string; staff?: boolean; status?: string; serviceId?: string; serviceName?: string; durationMin?: number }) {
  const r = await request.post("/api/test/booking", {
    data: { customerId: b.customerId, serviceId: b.serviceId ?? ids.serviceId, serviceName: b.serviceName, durationMin: b.durationMin, date: b.date, startMin: min(b.time), status: b.status, assignedStaffId: b.staff ? ids.staffId : null },
  });
  return (await r.json()).id as string;
}
async function asUser(browser: Browser, email: string, password: string, landing: RegExp) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInUi(page, email, password);
  await page.waitForURL(landing);
  return { ctx, page };
}
const card = (page: Page, id: string) => page.locator(`[data-testid="cal-item"][href="/admin/bookings/${id}"]`);
const slot = (page: Page, date: string, time: string) => page.locator(`[data-slot="${date} ${time}"]`);
// Grab the card near its top edge (its start time) and drop near the top of the target half hour.
const GRAB_TOP = { sourcePosition: { x: 8, y: 6 }, targetPosition: { x: 8, y: 6 } };

test("TC-053 — the calendar shows B1 and B2 by day, week and month, and filters them", async ({ page, request }) => {
  const staff02 = (await (await request.post("/api/test/staff", { data: { email: "staff02@example.test", name: "Staff Two" } })).json()).id;
  const full = (await (await request.post("/api/test/service", { data: { name: "Full detail", durationMin: 180, cents: 22000 } })).json()).id;
  const b1 = await seedBooking(request, { customerId: null, date: D, time: "10:00", staff: true });
  const r = await request.post("/api/test/booking", { data: { customerId: null, serviceId: full, serviceName: "Full detail", durationMin: 180, date: D, startMin: min("11:00"), assignedStaffId: staff02 } });
  const b2 = (await r.json()).id;
  await signInAdmin(page, request);
  for (const view of ["day", "week", "month"]) {
    await page.goto(`/admin/calendar?view=${view}&date=${D}`);
    await expect(page.getByTestId("calendar")).toHaveAttribute("data-view", view);
    await expect(page.locator(`[data-testid="cal-item"][href="/admin/bookings/${b1}"]`), view).toBeVisible();
    await expect(page.locator(`[data-testid="cal-item"][href="/admin/bookings/${b2}"]`), view).toBeVisible();
  }
  await page.goto(`/admin/calendar?view=week&date=${D}`);
  await page.getByLabel("Staff").selectOption({ label: "Staff One" });
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(card(page, b1)).toBeVisible();
  await expect(card(page, b2)).toHaveCount(0);
  await page.getByLabel("Staff").selectOption({ label: "Everyone" });
  await page.getByLabel("Service").selectOption({ label: "Full detail" });
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(card(page, b2)).toBeVisible();
  await expect(card(page, b1)).toHaveCount(0);
});

test("TC-054 / TC-037 s3 — admin confirms B3 and assigns staff01; the customer sees Confirmed; staff01's board lists it", async ({ page, request, browser }) => {
  const email = "cust54-p5@example.test";
  const c = await seedCustomer(request, email);
  const b3 = await seedBooking(request, { customerId: c, date: D, time: "10:00" });
  await signInAdmin(page, request);
  await page.goto(`/admin/bookings/${b3}`);
  await expect(page.getByTestId("admin-status")).toHaveText("Booked");
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page.getByTestId("admin-status")).toHaveText("Confirmed");
  await page.getByLabel("Assigned to").selectOption({ label: "Staff One" });
  await page.getByRole("button", { name: "Save assignment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Staff member assigned." })).toBeVisible();
  await expect(page.getByTestId("admin-staff")).toHaveText("Staff One");

  const cust = await asUser(browser, email, PW, /\/account$/);
  await cust.page.goto(`/account/appointments/${b3}`);
  await expect(cust.page.getByTestId("booking-status")).toHaveText("Confirmed");
  await cust.ctx.close();

  const staff = await asUser(browser, "staff01@example.test", STAFF_PW, /\/admin\/jobs$/);
  await expect(staff.page.locator(`.job-card[data-date="${D}"][data-start="10:00"]`)).toContainText("Exterior");
  await staff.ctx.close();
});

test("TC-055 — dragging B1 to D 14:00 asks about notifying, then moves it everywhere it appears", async ({ page, request, browser }) => {
  const email = "cust55-p5@example.test";
  const c = await seedCustomer(request, email);
  const b1 = await seedBooking(request, { customerId: c, date: D, time: "10:00", staff: true, status: "confirmed" });
  const adminEmail = await signInAdmin(page, request);
  await page.goto(`/admin/calendar?view=day&date=${D}`);
  await expect(card(page, b1)).toHaveAttribute("data-start", "10:00");
  // Step 1: the drop asks whether to notify the customer.
  await card(page, b1).dragTo(slot(page, D, "14:00"), GRAB_TOP);
  const dialog = page.getByRole("dialog", { name: /Move booking/ });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Should the customer be told about the new time by email?");
  // Step 2: notify.
  await dialog.getByRole("button", { name: "Move and notify the customer" }).click();
  await expect(page.getByTestId("cal-result")).toHaveText("Booking moved. The customer has been told.");
  await expect(card(page, b1)).toHaveAttribute("data-start", "14:00");
  const mail = (await mailbox(request, email)).filter((m: { template: string }) => m.template === "booking_moved");
  expect(mail).toHaveLength(1);
  expect(mail[0].body).toContain("Now: Tue, 19 Jan 2027 14:00");
  // Step 3: the customer's dashboard and staff01's board.
  const cust = await asUser(browser, email, PW, /\/account$/);
  await cust.page.goto("/account/appointments");
  await expect(cust.page.getByTestId("upcoming")).toContainText("14:00");
  await expect(cust.page.getByTestId("upcoming")).not.toContainText("10:00");
  await cust.ctx.close();
  const staff = await asUser(browser, "staff01@example.test", STAFF_PW, /\/admin\/jobs$/);
  await expect(staff.page.locator(`.job-card[data-date="${D}"][data-start="14:00"]`)).toBeVisible();
  await expect(staff.page.locator(`.job-card[data-date="${D}"][data-start="10:00"]`)).toHaveCount(0);
  await staff.ctx.close();
  // The audit log names the admin.
  // (Each test re-pins the clock, so entries from earlier tests can carry later times: filter by booking.)
  const log = (await (await request.get("/api/test/audit")).json()) as { action: string; entityId: string; actorUserId: string }[];
  const mine = log.filter((l) => l.entityId === b1);
  expect(mine.map((l) => l.action)).toEqual(["booking.move"]);
  expect(mine[0].actorUserId).toBe(await userId(request, adminEmail));
});

test("TC-056 — a move onto a clash or a staff day off is blocked with a reason; B1 stays at D 10:00", async ({ page, request }) => {
  const b1 = await seedBooking(request, { customerId: null, date: D, time: "10:00", staff: true });
  await seedBooking(request, { customerId: null, date: D, time: "13:00", staff: true }); // B4
  await request.post("/api/test/day-off", { data: { staffId: ids.staffId, date: E } });
  await signInAdmin(page, request);
  await page.goto(`/admin/calendar?view=week&date=${D}`);
  const tries: [string, string, RegExp][] = [
    [D, "13:00", /Not moved: That clashes with Staff One's job at 13:00–14:30/],
    [E, "10:00", /Not moved: Staff One is off on Wed, 20 Jan 2027\./],
  ];
  for (const [date, time, reason] of tries) {
    // The 13:00 slot sits under B4's card; the drop lands on the card and the column takes it.
    await card(page, b1).dragTo(slot(page, date, time), { ...GRAB_TOP, force: true });
    await page.getByRole("dialog", { name: /Move booking/ }).getByRole("button", { name: "Move and notify the customer" }).click();
    await expect(page.getByTestId("cal-result")).toHaveText(reason);
    await expect(card(page, b1)).toHaveAttribute("data-date", D);
    await expect(card(page, b1)).toHaveAttribute("data-start", "10:00");
  }
});

test("TC-057 — admin enters a walk-in booking at D 15:00 from the calendar; 15:00 is no longer offered online", async ({ page, request, browser }) => {
  await signInAdmin(page, request);
  await page.goto(`/admin/calendar?view=day&date=${D}`);
  await slot(page, D, "15:00").getByRole("link").click({ force: true });
  await expect(page).toHaveURL(new RegExp(`/admin/bookings/new\\?date=${D}&time=15:00`));
  await page.getByLabel("Name").fill("Walk In Test");
  await page.getByLabel("Phone").fill("+1 555 0104");
  await page.getByLabel("Size").selectOption({ label: "Sedan" });
  await page.getByLabel("Service").selectOption({ label: "Exterior" });
  await expect(page.getByLabel("Date")).toHaveValue(D);
  await expect(page.getByLabel("Start time")).toHaveValue("15:00");
  await page.getByRole("button", { name: "Add booking" }).click();
  await expect(page).toHaveURL(/\/admin\/bookings\/[0-9a-f-]{36}\?created=1$/);
  await expect(page.getByTestId("booking-customer")).toContainText("Walk In Test");
  const id = page.url().split("/admin/bookings/")[1].split("?")[0];
  await page.goto(`/admin/calendar?view=day&date=${D}`);
  await expect(card(page, id)).toHaveAttribute("data-start", "15:00");

  // Step 2: the customer wizard doesn't offer D 15:00 (14:30 would overlap too; 08:00 still is).
  const ctx = await browser.newContext();
  const w = await ctx.newPage();
  await w.goto("/book");
  await w.getByLabel("Make").fill("Honda");
  await w.getByLabel("Model").fill("Civic");
  await w.getByLabel("Sedan", { exact: true }).check();
  await w.getByTestId("wiz-service-Exterior").click();
  await w.getByLabel("Shop drop-off").check();
  for (let i = 0; i < 4; i++) {
    const days = w.locator(".wiz-days[data-week]");
    await expect(days).toBeVisible();
    const shown = await days.getAttribute("data-week");
    if (shown === "2027-01-18") break;
    await w.getByRole("button", { name: "Next week" }).click();
    await expect(w.locator(`.wiz-days[data-week]:not([data-week="${shown}"])`)).toBeVisible();
  }
  const dayD = w.locator(`fieldset[data-date="${D}"]`);
  await expect(dayD.getByLabel("08:00", { exact: true })).toBeVisible();
  await expect(dayD.getByLabel("15:00", { exact: true })).toHaveCount(0);
  await ctx.close();
});

test("TC-058 (D-03) — staff are refused the walk-in booking page", async ({ page }) => {
  await signInUi(page, "staff01@example.test", STAFF_PW);
  await page.waitForURL(/\/admin\/jobs$/);
  const res = await page.goto("/admin/bookings/new");
  expect(res?.status()).toBe(403);
  await expect(page.getByRole("heading", { name: "Access refused" })).toBeVisible();
});

test("TC-059 — admin adds a note to B5 (shown on staff01's board) and cancels it; D 11:00 is offered again", async ({ page, request, browser }) => {
  const email = "cust59-p5@example.test";
  const c = await seedCustomer(request, email);
  const b5 = await seedBooking(request, { customerId: c, date: D, time: "11:00", staff: true, status: "confirmed" });
  await signInAdmin(page, request);
  await page.goto(`/admin/bookings/${b5}`);
  await page.getByLabel("Note for the team").fill("Customer asked for extra tire shine");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByTestId("admin-note")).toHaveText("Customer asked for extra tire shine");
  const staff = await asUser(browser, "staff01@example.test", STAFF_PW, /\/admin\/jobs$/);
  await expect(staff.page.locator(`.job-card[data-date="${D}"][data-start="11:00"]`)).toContainText("Team note: Customer asked for extra tire shine");
  await staff.ctx.close();

  await page.getByLabel("Reason").selectOption({ label: "Customer asked to cancel" });
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await page.getByRole("button", { name: "Yes, cancel this booking" }).click();
  await expect(page.getByTestId("admin-status")).toHaveText("Cancelled");
  const cust = await asUser(browser, email, PW, /\/account$/);
  await cust.page.goto(`/account/appointments/${b5}`);
  await expect(cust.page.getByTestId("booking-status")).toHaveText("Cancelled");
  await expect(cust.page.getByText("Customer asked for extra tire shine")).toHaveCount(0); // the team note stays internal
  await cust.ctx.close();
  await page.goto(`/admin/calendar?view=day&date=${D}`);
  await expect(card(page, b5)).toHaveCount(0);
});

test("TC-063 s3 — staff03 (off on day F) isn't offered for a booking on F", async ({ page, request }) => {
  const s3 = (await (await request.post("/api/test/staff", { data: { email: "staff03@example.test", name: "Staff Three", days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "17:00" } })).json()).id;
  await request.post("/api/test/day-off", { data: { staffId: s3, date: F } });
  const onF = await seedBooking(request, { customerId: null, date: F, time: "10:00" });
  const onD = await seedBooking(request, { customerId: null, date: D, time: "10:00" });
  await signInAdmin(page, request);
  await page.goto(`/admin/bookings/${onF}`);
  await expect(page.getByLabel("Assigned to").locator("option", { hasText: "Staff Three" })).toHaveCount(0);
  await expect(page.getByLabel("Assigned to").locator("option", { hasText: "Staff One" })).toHaveCount(1);
  await page.goto(`/admin/bookings/${onD}`);
  await expect(page.getByLabel("Assigned to").locator("option", { hasText: "Staff Three" })).toHaveCount(1);
});

test("TC-064 — a customer record shows contact, vehicles, bookings and total spend; a note survives a reload", async ({ page, request }) => {
  const email = "cust64-p5@example.test";
  const c = await seedCustomer(request, email);
  await request.post("/api/test/vehicle", { data: { ownerId: c, make: "Honda", model: "Civic", year: 2020, size: "sedan" } });
  await request.post("/api/test/vehicle", { data: { ownerId: c, make: "Ford", model: "F-150", year: 2019, size: "truck" } });
  await request.post("/api/test/booking", { data: { customerId: c, serviceId: ids.serviceId, date: "2026-12-01", startMin: 600, status: "completed", totalCents: 8000, payCents: 8000 } });
  await request.post("/api/test/booking", { data: { customerId: c, serviceId: ids.serviceId, date: "2026-12-15", startMin: 600, status: "completed", totalCents: 22000, payCents: 22000 } });
  await signInAdmin(page, request);
  await page.goto("/admin/customers?q=cust64-p5");
  await page.locator("main table.data tbody a").first().click();
  await expect(page).toHaveURL(new RegExp(`/admin/customers/${c}$`));
  await expect(page.getByTestId("cust-contact")).toContainText(email);
  await expect(page.getByTestId("cust-vehicles")).toContainText("2020 Honda Civic");
  await expect(page.getByTestId("cust-vehicles")).toContainText("2019 Ford F-150");
  await expect(page.getByTestId("cust-bookings").locator("tbody tr")).toHaveCount(2);
  await expect(page.getByTestId("cust-spend")).toHaveText("$300");
  await page.getByLabel("New note").fill("Ceramic coated, no harsh chemicals");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Note added." })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("cust-notes")).toContainText("Ceramic coated, no harsh chemicals");
  await page.getByRole("button", { name: "Remove note" }).click();
  await expect(page.getByTestId("cust-notes")).toHaveCount(0);
});

test("TC-011 row 3 / TC-052 / PT-10 — the overview opens with the figures and today's jobs, staff and unpaid", async ({ page, request }) => {
  const c = await seedCustomer(request, "cust52-p5@example.test");
  const today = "2027-01-04";
  await request.post("/api/test/clear-day", { data: { dates: [today] } });
  const t1 = (await (await request.post("/api/test/booking", { data: { customerId: c, serviceId: ids.serviceId, date: today, startMin: min("09:00"), status: "in_progress", assignedStaffId: ids.staffId, totalCents: 8000, payCents: 5000 } })).json()).id;
  const t2 = (await (await request.post("/api/test/booking", { data: { customerId: c, serviceId: ids.serviceId, date: today, startMin: min("13:00"), totalCents: 8000, payCents: 8000 } })).json()).id;
  await signInAdmin(page, request);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  for (const id of ["fig-today", "fig-week", "fig-revenue", "fig-new", "fig-rating", "fig-progress"]) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId("fig-today")).toHaveText("2"); // today was emptied above
  // The exact TC-052 figures are checked by the unit test on seeded data; this shared database
  // carries other tests' bookings, so here only the shape of the revenue figure is checked.
  await expect(page.getByTestId("fig-revenue")).toHaveText(/^\$[\d,]+(\.\d\d)?$/);
  const row1 = page.getByTestId("today-jobs").locator("tr", { has: page.locator(`a[href="/admin/bookings/${t1}"]`) });
  const row2 = page.getByTestId("today-jobs").locator("tr", { has: page.locator(`a[href="/admin/bookings/${t2}"]`) });
  await expect(row1).toContainText("Staff One");
  await expect(row1).toContainText("In progress");
  await expect(row1).toContainText("$30");
  await expect(row2).toContainText("Unassigned");
  await expect(row2).toContainText("Paid");
});

test("TC-071 (P5 part) — moving B1 an hour and changing the Exterior sedan price each show in the audit log with admin and time", async ({ page, request }) => {
  const b1 = await seedBooking(request, { customerId: null, date: D, time: "10:00", staff: true });
  const adminEmail = await signInAdmin(page, request);
  await page.goto(`/admin/bookings/${b1}`);
  await page.getByLabel("New start time").fill("11:00");
  await page.getByLabel("Email the customer about the new time").uncheck();
  await page.getByRole("button", { name: "Move booking" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Booking moved." })).toBeVisible();
  await page.goto("/admin/services");
  await page.getByRole("link", { name: "Edit Exterior", exact: true }).click();
  await page.getByLabel("Sedan").fill("85");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/admin\/services\?saved=/);
  await page.goto("/admin/audit");
  const rows = page.getByTestId("audit").locator("tbody tr");
  const move = rows.filter({ hasText: "moved Tue, 19 Jan 2027 10:00 → Tue, 19 Jan 2027 11:00" });
  const price = rows.filter({ hasText: "Exterior price: Sedan $80 → $85" });
  await expect(move).toHaveCount(1);
  await expect(price).toHaveCount(1);
  for (const r of [move, price]) {
    await expect(r).toContainText(adminEmail);
    await expect(r.locator("time")).toHaveAttribute("datetime", /^2027-01-04T12:0/); // the pinned clock: when each was saved
  }
  // Put the price back for the rest of the suite.
  await page.goto("/admin/services");
  await page.getByRole("link", { name: "Edit Exterior", exact: true }).click();
  await page.getByLabel("Sedan").fill("80");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/admin\/services\?saved=/);
});

test("TC-074 s1, s3 — customers and visitors get no admin overview or calendar", async ({ page, request, browser }) => {
  await seedBooking(request, { customerId: null, date: D, time: "10:00", staff: true });
  await seedUser(request, "cust74-p5@example.test", "customer");
  await signInUi(page, "cust74-p5@example.test", PW);
  await page.waitForURL(/\/account$/);
  for (const path of ["/admin", `/admin/calendar?view=day&date=${D}`]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(403);
    await expect(page.getByTestId("calendar")).toHaveCount(0);
    await expect(page.getByTestId("fig-today")).toHaveCount(0);
  }
  const anon = await browser.newContext();
  const v = await anon.newPage();
  for (const path of ["/admin", "/admin/calendar"]) {
    await v.goto(path);
    await expect(v).toHaveURL(/\/sign-in\?next=/);
    await expect(v.getByTestId("calendar")).toHaveCount(0);
  }
  await anon.close();
});
