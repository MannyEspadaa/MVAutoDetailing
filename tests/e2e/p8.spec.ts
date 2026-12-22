import fs from "node:fs";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { PW, seedUser, mailbox, signInUi, setClock } from "./hooks";
import { signInAdmin } from "./admin";

// Phase 8: reports, discount codes, staff permissions, contact enquiries, personal data, cookies.
// Reports use the weeks of 1 and 8 March 2027, cleared first, because the suite shares one
// database. TC-046's customer is cust04-<time>@example.test: the address must be new on each run.
const STAFF_PW = "Staff-Passw0rd!1";
const R = { from: "2027-03-01", to: "2027-03-07" };
const EMPTY = { from: "2027-03-08", to: "2027-03-14" };
const days = (from: string) => Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
let ids: { serviceId: string; engineBayId: string; staffId: string };

test.beforeEach(async ({ request }) => {
  const r = await request.post("/api/test/booking-setup", { data: {} });
  expect(r.ok(), await r.text()).toBeTruthy();
  ids = await r.json();
  await setClock(request, { offsetMs: Date.parse("2027-03-10T14:00:00Z") - Date.now() }); // Wed 10 Mar 2027, 09:00 New York
});
test.afterEach(async ({ request }) => {
  await setClock(request, { offsetMs: 0 });
});

async function userId(request: APIRequestContext, email: string) {
  const [u] = await (await request.get(`/api/test/users?email=${encodeURIComponent(email)}`)).json();
  return u.id as string;
}
async function seedCustomer(request: APIRequestContext, tag: string) {
  const email = `${tag}-${Date.now()}@example.test`;
  await seedUser(request, email, "customer");
  return { email, id: await userId(request, email) };
}
async function seedBooking(request: APIRequestContext, o: { customerId: string | null; date: string; status: string; staffId?: string | null; cents?: number; service?: string; vehicleId?: string }) {
  const r = await request.post("/api/test/booking", {
    data: { customerId: o.customerId, serviceId: ids.serviceId, date: o.date, startMin: 600, status: o.status, assignedStaffId: o.staffId ?? null, totalCents: o.cents ?? 8000, serviceName: o.service ?? "Exterior", vehicleId: o.vehicleId ?? null, payCents: 5000 },
  });
  return (await r.json()).id as string;
}
async function asUser(browser: Browser, email: string, password = PW) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInUi(page, email, password);
  await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
  return { ctx, page };
}
async function asAdmin(browser: Browser, request: APIRequestContext) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInAdmin(page, request);
  return { ctx, page };
}

/** TC-067 precondition: in R, 4 Completed (Exterior $80 × 2 by staff01, Full detail $220 × 2 by staff02) and 1 Cancelled; of 4 customers, 2 had an earlier booking. */
async function seedRange(request: APIRequestContext) {
  await request.post("/api/test/clear-day", { data: { dates: [...days(R.from), ...days(EMPTY.from), "2027-02-20"] } });
  const staff02 = (await (await request.post("/api/test/staff", { data: { email: "staff02@example.test", name: "Staff Two" } })).json()).id as string;
  const c = [await seedCustomer(request, "r1"), await seedCustomer(request, "r2"), await seedCustomer(request, "r3"), await seedCustomer(request, "r4")];
  for (const x of c.slice(0, 2)) await seedBooking(request, { customerId: x.id, date: "2027-02-20", status: "completed", staffId: ids.staffId });
  await seedBooking(request, { customerId: c[0].id, date: "2027-03-01", status: "completed", staffId: ids.staffId });
  await seedBooking(request, { customerId: c[1].id, date: "2027-03-02", status: "completed", staffId: ids.staffId });
  await seedBooking(request, { customerId: c[2].id, date: "2027-03-03", status: "completed", staffId: staff02, cents: 22000, service: "Full detail" });
  await seedBooking(request, { customerId: c[3].id, date: "2027-03-04", status: "completed", staffId: staff02, cents: 22000, service: "Full detail" });
  await seedBooking(request, { customerId: c[3].id, date: "2027-03-05", status: "cancelled", staffId: ids.staffId });
}
const figure = (page: Page, name: string) => page.getByTestId("report-summary").locator(`[data-figure="${name}"] dd`);
async function openReports(page: Page, range: { from: string; to: string }) {
  await page.goto("/admin/reports");
  await page.getByLabel("From").fill(range.from);
  await page.getByLabel("To").fill(range.to);
  await page.getByRole("button", { name: "Show reports" }).click();
  await expect(page).toHaveURL(new RegExp(`from=${range.from}&to=${range.to}`));
}
async function download(page: Page, testId: string) {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId(testId).click()]);
  return { name: d.suggestedFilename(), text: fs.readFileSync((await d.path())!, "utf8").replace(/^﻿/, "") };
}
const rowsOf = async (page: Page, testId: string) => page.getByTestId(testId).locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent?.trim())));

// ---------------------------------------------------------------------------------------------

test("TC-067 — reports for range R match the seeded data, an empty week is zero, each CSV matches, and nothing changes", async ({ browser, request }) => {
  await seedRange(request);
  const snapshot = async () => JSON.stringify([await (await request.get("/api/test/bookings")).json(), await (await request.get("/api/test/payments")).json()]);
  const before = await snapshot();
  const a = await asAdmin(browser, request);
  // Step 1.
  await openReports(a.page, R);
  await expect(figure(a.page, "revenue")).toHaveText("$600");
  await expect(figure(a.page, "cancellation")).toHaveText("1 of 5 (20%)");
  await expect(figure(a.page, "repeat")).toHaveText("2 of 4 (50%)");
  expect(await rowsOf(a.page, "by-service")).toEqual([
    ["Full detail", "2", "$440"],
    ["Exterior", "2", "$160"],
  ]);
  expect(await rowsOf(a.page, "by-staff")).toEqual([
    ["Staff One", "2"],
    ["Staff Two", "2"],
  ]);
  expect(await rowsOf(a.page, "by-week")).toEqual([["Week of 1 Mar 2027", "4", "$600"]]);
  await shot(a.page, "p8-reports");
  // Step 3: every CSV opens and shows the same figures.
  const csv = {
    summary: await download(a.page, "csv-summary"),
    service: await download(a.page, "csv-by-service"),
    staff: await download(a.page, "csv-by-staff"),
    week: await download(a.page, "csv-by-week"),
    month: await download(a.page, "csv-by-month"),
    day: await download(a.page, "csv-by-day"),
  };
  expect(csv.summary.name).toBe("summary-2027-03-01-to-2027-03-07.csv");
  expect(csv.summary.text).toContain("Revenue before tax ($),600.00\r\n");
  expect(csv.summary.text).toContain("Cancellation rate,1 of 5 (20%)\r\n");
  expect(csv.summary.text).toContain("Repeat-customer rate,2 of 4 (50%)\r\n");
  expect(csv.service.text).toBe("Service,Completed bookings,Revenue ($)\r\nFull detail,2,440.00\r\nExterior,2,160.00\r\nTotal,4,600.00\r\n");
  expect(csv.staff.text).toBe("Staff member,Bookings (not cancelled)\r\nStaff One,2\r\nStaff Two,2\r\nTotal,4\r\n");
  expect(csv.week.text).toBe("Week starting,Completed bookings,Revenue ($)\r\n2027-03-01,4,600.00\r\nTotal,4,600.00\r\n");
  expect(csv.month.text).toBe("Month,Completed bookings,Revenue ($)\r\n2027-03,4,600.00\r\nTotal,4,600.00\r\n");
  expect(csv.day.text.split("\r\n").slice(1, 8)).toEqual(["2027-03-01,1,80.00", "2027-03-02,1,80.00", "2027-03-03,1,220.00", "2027-03-04,1,220.00", "2027-03-05,0,0.00", "2027-03-06,0,0.00", "2027-03-07,0,0.00"]);
  // Step 2: a week with no bookings.
  await openReports(a.page, EMPTY);
  await expect(figure(a.page, "revenue")).toHaveText("$0");
  await expect(figure(a.page, "completed")).toHaveText("0");
  await expect(figure(a.page, "cancellation")).toHaveText("0 of 0");
  await expect(figure(a.page, "repeat")).toHaveText("0 of 0");
  await expect(a.page.getByTestId("by-service")).toHaveText("No completed work in this range.");
  await expect(a.page.getByTestId("by-staff")).toHaveText("No bookings in this range.");
  expect((await rowsOf(a.page, "by-day")).every((r) => r[1] === "0" && r[2] === "$0")).toBe(true);
  // Step 4: reports are read-only.
  expect(await snapshot()).toBe(before);
  await a.ctx.close();
});

test("PT-07 — revenue by day and by month for a range crossing the end of February", async ({ browser, request }) => {
  await request.post("/api/test/clear-day", { data: { dates: ["2027-02-26", "2027-02-27", "2027-02-28", "2027-03-01", "2027-03-02"] } });
  const c = await seedCustomer(request, "pt07");
  await seedBooking(request, { customerId: c.id, date: "2027-02-27", status: "completed", cents: 22000, service: "Full detail" });
  await seedBooking(request, { customerId: c.id, date: "2027-03-02", status: "completed" });
  const a = await asAdmin(browser, request);
  await openReports(a.page, { from: "2027-02-26", to: "2027-03-02" });
  expect(await rowsOf(a.page, "by-day")).toEqual([
    ["26 Feb 2027", "0", "$0"],
    ["27 Feb 2027", "1", "$220"],
    ["28 Feb 2027", "0", "$0"],
    ["1 Mar 2027", "0", "$0"],
    ["2 Mar 2027", "1", "$80"],
  ]);
  expect(await rowsOf(a.page, "by-month")).toEqual([
    ["Feb 2027", "1", "$220"],
    ["Mar 2027", "1", "$80"],
  ]);
  await a.ctx.close();
});

test("TC-073 (reports row) and TC-075 — staff01 is refused reports until granted; the grant opens them; removing it refuses again", async ({ browser, request }) => {
  // An admin's export address, captured for the replay.
  const a = await asAdmin(browser, request);
  await openReports(a.page, R);
  const exportUrl = (await a.page.getByTestId("csv-summary").getAttribute("href"))!;
  expect((await a.page.request.get(exportUrl)).status()).toBe(200);
  // TC-073: not in staff01's menu; the page and the captured export request are refused.
  const s = await asUser(browser, "staff01@example.test", STAFF_PW);
  await s.page.goto("/admin/jobs");
  await expect(s.page.getByRole("link", { name: "Reports" })).toHaveCount(0);
  expect((await s.page.goto("/admin/reports"))?.status()).toBe(403);
  expect((await s.page.request.get(exportUrl)).status()).toBe(403);
  // TC-075 step 1: admin01 grants staff01 reports access.
  await a.page.goto("/admin/staff");
  await a.page.getByRole("link", { name: /Staff One/ }).first().click();
  const perms = a.page.getByTestId("permissions-form");
  await perms.getByLabel(/View reports/).check();
  await perms.getByRole("button", { name: "Save permissions" }).click();
  await expect(perms.getByText("Permissions saved.", { exact: false })).toBeVisible();
  await shot(a.page, "p8-staff-permissions");
  // Step 2: allowed with the grant (menu, page and export) …
  await s.page.goto("/admin/jobs");
  await expect(s.page.getByRole("link", { name: "Reports" })).toBeVisible();
  const ok = await s.page.goto("/admin/reports");
  expect(ok?.status()).toBe(200);
  await expect(s.page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  expect((await s.page.request.get(exportUrl)).status()).toBe(200);
  // … and nothing else: business settings stay refused.
  expect((await s.page.goto("/admin/settings"))?.status()).toBe(403);
  // … refused after the grant is removed (cleanup: "Remove the grant").
  await a.page.reload();
  await a.page.getByTestId("permissions-form").getByLabel(/View reports/).uncheck();
  await a.page.getByTestId("permissions-form").getByRole("button", { name: "Save permissions" }).click();
  await expect(a.page.getByTestId("permissions-form").getByText("Permissions saved.", { exact: false })).toBeVisible();
  expect((await s.page.goto("/admin/reports"))?.status()).toBe(403);
  expect((await s.page.request.get(exportUrl)).status()).toBe(403);
  await s.ctx.close();
  await a.ctx.close();
});

test("TC-069 — TEST10 (10%, today + 7 days, limit 5) and TEST5OFF ($5) reopen as entered, with times used 0", async ({ browser, request }) => {
  const a = await asAdmin(browser, request);
  // Clean up codes left by an earlier, interrupted run.
  for (const code of ["TEST10", "TEST5OFF"]) {
    await a.page.goto("/admin/promotions");
    const link = a.page.getByRole("link", { name: code, exact: true });
    if (await link.count()) {
      await link.click();
      a.page.once("dialog", (d) => d.accept());
      await a.page.getByRole("button", { name: `Delete ${code}` }).click();
      await expect(a.page).toHaveURL(/deleted=1/);
    }
  }
  const create = async (v: { code: string; kind: "Percent off" | "Amount off ($)"; value: string; expires?: string; limit?: string }) => {
    await a.page.goto("/admin/promotions");
    const f = a.page.getByTestId("promotion-form");
    await f.getByLabel("Code").fill(v.code);
    await f.getByLabel(v.kind).check();
    await f.getByLabel("Discount (percent or dollars)").fill(v.value);
    if (v.expires) await f.getByLabel("Expires after (optional)").fill(v.expires);
    if (v.limit) await f.getByLabel("Usage limit (optional)").fill(v.limit);
    await f.getByRole("button", { name: "Create code" }).click();
    await expect(a.page.getByText("Code created.")).toBeVisible();
  };
  await create({ code: "TEST10", kind: "Percent off", value: "10", expires: "2027-03-17", limit: "5" });
  await create({ code: "TEST5OFF", kind: "Amount off ($)", value: "5" });
  // Reopen each.
  await a.page.goto("/admin/promotions");
  const row = (code: string) => a.page.getByTestId("promotions").locator(`tr[data-code="${code}"] td`);
  await expect(row("TEST10")).toHaveText(["TEST10", "10% off", "Wed, 17 Mar 2027", "5", "0"]);
  await expect(row("TEST5OFF")).toHaveText(["TEST5OFF", "$5 off", "No expiry", "No limit", "0"]);
  await shot(a.page, "p8-promotions");
  await a.page.getByRole("link", { name: "TEST10", exact: true }).click();
  const f = a.page.getByTestId("promotion-form");
  await expect(f.getByLabel("Code")).toHaveValue("TEST10");
  await expect(f.getByLabel("Percent off")).toBeChecked();
  await expect(f.getByLabel("Discount (percent or dollars)")).toHaveValue("10");
  await expect(f.getByLabel("Expires after (optional)")).toHaveValue("2027-03-17");
  await expect(f.getByLabel("Usage limit (optional)")).toHaveValue("5");
  await expect(a.page.getByTestId("times-used")).toHaveText("0");
  // Cleanup: "Delete both codes".
  for (const code of ["TEST10", "TEST5OFF"]) {
    await a.page.goto("/admin/promotions");
    await a.page.getByRole("link", { name: code, exact: true }).click();
    a.page.once("dialog", (d) => d.accept());
    await a.page.getByRole("button", { name: `Delete ${code}` }).click();
    await expect(a.page.getByText("Code deleted.")).toBeVisible();
  }
  await expect(a.page.getByTestId("promotions").or(a.page.getByText("No codes yet."))).not.toContainText("TEST10");
  await a.ctx.close();
});

test("TC-008 (D-14) — the contact form confirms; the enquiry is in the admin's list and emailed to the business address", async ({ page, browser, request }) => {
  const business = `hello-${Date.now()}@redline.example`;
  await request.post("/api/test/settings", { data: { businessEmail: business } });
  try {
    // Step 1.
    await page.goto("/#contact");
    const f = page.getByTestId("contact-form");
    await f.getByLabel("Your name").fill("Test Visitor");
    await f.getByLabel("Email").fill("visitor01@example.test");
    await f.getByLabel("Message").fill("Do you do boats?");
    await f.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Thanks, Test Visitor. Your message has been sent, and we'll reply to visitor01@example.test.")).toBeVisible();
    await shot(page, "p8-contact-sent");
    // Step 2: where enquiries are delivered (D-14).
    const mail = (await mailbox(request, business)).filter((m) => m.template === "enquiry");
    expect(mail.map((m) => m.subject)).toEqual(["New enquiry from Test Visitor"]);
    expect(mail[0].body).toContain("Do you do boats?");
    const a = await asAdmin(browser, request);
    await a.page.getByRole("link", { name: "Enquiries" }).click();
    const item = a.page.getByTestId("enquiries").locator("li", { hasText: "Do you do boats?" }).first();
    await expect(item).toContainText("Test Visitor");
    await expect(item).toContainText("visitor01@example.test");
    await shot(a.page, "p8-enquiries");
    // Cleanup: "Delete the enquiry".
    a.page.once("dialog", (d) => d.accept());
    await item.getByRole("button", { name: "Delete" }).click();
    await expect(a.page.getByTestId("enquiries").or(a.page.getByText("No enquiries yet."))).not.toContainText("Do you do boats?");
    await a.ctx.close();
  } finally {
    await request.post("/api/test/settings", { data: { businessEmail: "" } });
  }
});

test("TC-046 — cust04 downloads their data, deletes the account, can't sign in, and isn't found as a customer", async ({ browser, request }) => {
  const c = await seedCustomer(request, "cust04");
  const car = (await (await request.post("/api/test/vehicle", { data: { ownerId: c.id, make: "Honda", model: "Civic", year: 2020, size: "sedan" } })).json()).id as string;
  await seedBooking(request, { customerId: c.id, date: "2027-03-03", status: "completed", vehicleId: car });
  const u = await asUser(browser, c.email);
  await u.page.goto("/account/profile");
  await u.page.getByLabel("Name", { exact: true }).fill("Cust Four");
  await u.page.getByRole("button", { name: "Save profile" }).click();
  await expect(u.page.getByText("Profile saved.")).toBeVisible();
  // Step 1: a file downloads with the profile, vehicle and booking.
  const [d] = await Promise.all([u.page.waitForEvent("download"), u.page.getByRole("link", { name: "Download my data" }).click()]);
  expect(d.suggestedFilename()).toMatch(/^my-data-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(fs.readFileSync((await d.path())!, "utf8"));
  expect(data.profile).toMatchObject({ name: "Cust Four", email: c.email });
  expect(data.vehicles.map((v: { make: string; model: string }) => `${v.make} ${v.model}`)).toEqual(["Honda Civic"]);
  expect(data.bookings.map((b: { date: string; status: string; service: string }) => [b.date, b.status, b.service])).toEqual([["2027-03-03", "Completed", "Exterior"]]);
  await shot(u.page, "p8-profile-data");
  // Step 2: delete and confirm; the session ends.
  const del = u.page.getByTestId("delete-account-form");
  await del.getByLabel("Your password").fill(PW);
  await del.getByLabel(/I understand my account will be deleted/).check();
  await del.getByRole("button", { name: "Delete my account" }).click();
  await expect(u.page).toHaveURL(/\/sign-in\?deleted=1$/);
  await expect(u.page.getByText("Your account has been deleted.")).toBeVisible();
  const back = await u.page.goto("/account");
  expect(u.page.url()).toMatch(/\/sign-in\?next=/);
  expect(back?.status()).toBe(200);
  await u.ctx.close();
  // Step 3: sign-in is refused.
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await signInUi(p, c.email, PW);
  await expect(p.getByText(/isn't right|incorrect|didn't match/i).first()).toBeVisible();
  expect(p.url()).toMatch(/\/sign-in/);
  await ctx.close();
  // Step 4: the admin's customer search no longer finds an active customer.
  const a = await asAdmin(browser, request);
  await a.page.goto(`/admin/customers?q=${encodeURIComponent(c.email)}`);
  await expect(a.page.getByText("No customers match.")).toBeVisible();
  await a.page.goto(`/admin/customers?q=${encodeURIComponent("Cust Four")}`);
  await expect(a.page.locator("body")).not.toContainText(c.email);
  await a.ctx.close();
});

test("TC-086 — the privacy policy opens from the footer, and a new visitor's homepage sets no cookies", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  // Step 2 first, so nothing else has run in this context: no prompt is shown and no cookie is set.
  await page.goto("/");
  // Not "networkidle": since Phase 9 the homepage film streams after load (A-96).
  await page.waitForLoadState("load");
  await page.waitForTimeout(1500);
  expect(await ctx.cookies()).toEqual([]);
  await page.mouse.wheel(0, 4000);
  await page.waitForTimeout(300);
  expect(await ctx.cookies()).toEqual([]);
  // Step 1.
  await page.getByRole("contentinfo").getByRole("link", { name: "Privacy policy" }).click();
  await expect(page).toHaveURL(/\/policies\/privacy$/);
  await expect(page.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeVisible();
  await ctx.close();
});

test("Review F-2 — with 'Manage bookings', staff01 can't refund or waive a fee: no form, no tick box, and a forced waiver is refused", async ({ browser, request }) => {
  await request.post("/api/test/clear-day", { data: { dates: ["2027-03-12"] } });
  const c = await seedCustomer(request, "f2");
  const id = await seedBooking(request, { customerId: c.id, date: "2027-03-12", status: "confirmed", staffId: ids.staffId });
  await request.post("/api/test/grants", { data: { email: "staff01@example.test", permissions: ["bookings"] } });
  try {
    const s = await asUser(browser, "staff01@example.test", STAFF_PW);
    expect((await s.page.goto(`/admin/bookings/${id}`))?.status()).toBe(200);
    await expect(s.page.getByTestId("record-payment")).toBeVisible();
    await expect(s.page.getByTestId("refund-form")).toHaveCount(0);
    await s.page.getByLabel("Reason").selectOption("customer_request");
    await expect(s.page.getByLabel("Waive the late-cancellation fee")).toHaveCount(0);
    // Add the field the page no longer offers, as a tampered request would.
    await s.page.locator('select[name="reason"]').evaluate((el) => {
      const i = document.createElement("input");
      Object.assign(i, { type: "hidden", name: "waiveFee", value: "on" });
      el.closest("form")!.append(i);
    });
    await s.page.getByRole("button", { name: "Cancel booking…" }).click();
    await s.page.getByRole("button", { name: "Yes, cancel this booking" }).click();
    await expect(s.page.getByText("Only an admin can waive the cancellation fee.")).toBeVisible();
    const rows = (await (await request.get("/api/test/bookings")).json()) as { id: string; status: string }[];
    expect(rows.find((b) => b.id === id)?.status).toBe("confirmed");
    await s.ctx.close();
    // An admin still sees the refund form.
    const a = await asAdmin(browser, request);
    await a.page.goto(`/admin/bookings/${id}`);
    await expect(a.page.getByTestId("refund-form")).toBeVisible();
    await a.ctx.close();
  } finally {
    await request.post("/api/test/grants", { data: { email: "staff01@example.test", permissions: [] } });
  }
});

test("Review F-3 and F-5 — the CSV and data routes refuse the wrong people and unknown report names", async ({ browser, request }) => {
  // Anonymous.
  const anon = await browser.newContext();
  expect((await anon.request.get("/account/data")).status()).toBe(401);
  expect((await anon.request.get(`/admin/reports/export?report=summary&from=${R.from}&to=${R.to}`)).status()).toBe(401);
  await anon.close();
  // Staff and admin can't download a customer's data file; only the customer can.
  const s = await asUser(browser, "staff01@example.test", STAFF_PW);
  expect((await s.page.request.get("/account/data")).status()).toBe(403);
  await s.ctx.close();
  const a = await asAdmin(browser, request);
  expect((await a.page.request.get("/account/data")).status()).toBe(403);
  for (const name of ["toString", "constructor", "__proto__", "nope"])
    expect((await a.page.request.get(`/admin/reports/export?report=${name}&from=${R.from}&to=${R.to}`)).status(), name).toBe(404);
  expect((await a.page.request.get(`/admin/reports/export?report=summary&from=${R.to}&to=${R.from}`)).status()).toBe(400);
  await a.ctx.close();
  const c = await seedCustomer(request, "f5");
  const u = await asUser(browser, c.email);
  const res = await u.page.request.get("/account/data");
  expect([res.status(), res.headers()["content-type"]]).toEqual([200, "application/json; charset=utf-8"]);
  expect((await res.json()).profile.email).toBe(c.email);
  await u.ctx.close();
});

test("Review F-1 — with 'View all jobs', staff01 sees another staff member's job read-only", async ({ browser, request }) => {
  await request.post("/api/test/clear-day", { data: { dates: ["2027-03-11"] } });
  const staff02 = (await (await request.post("/api/test/staff", { data: { email: "staff02@example.test", name: "Staff Two" } })).json()).id as string;
  const id = await seedBooking(request, { customerId: null, date: "2027-03-11", status: "confirmed", staffId: staff02 });
  await request.post("/api/test/grants", { data: { email: "staff01@example.test", permissions: ["allJobs"] } });
  try {
    const s = await asUser(browser, "staff01@example.test", STAFF_PW);
    expect((await s.page.goto(`/admin/jobs/${id}`))?.status()).toBe(200);
    await expect(s.page.getByTestId("view-only")).toHaveText("View only: this job is assigned to Staff Two. Only they or an admin can update it.");
    await expect(s.page.getByRole("button", { name: /^Mark / })).toHaveCount(0);
    await expect(s.page.getByTestId("record-payment")).toHaveCount(0);
    await s.ctx.close();
  } finally {
    await request.post("/api/test/grants", { data: { email: "staff01@example.test", permissions: [] } });
  }
});
