import { test, expect, type APIRequestContext, type Page, type Browser } from "@playwright/test";
import { PW, seedUser, mailbox, linkFrom, signInUi, setClock } from "./hooks";
import { signInAdmin } from "./admin";

// Phase 4: booking with deposit. The server clock is pinned to Monday 4 January 2027, 07:00 in
// the business's time zone (America/New_York), so dates in the week of 4 Jan are bookable.
// Each test uses its own day and time, because the suite shares one database. TC-015's customer is
// cust01-p4@example.test: accounts.spec.ts already registers cust01@example.test in that database.

const PINNED = Date.parse("2027-01-04T12:00:00Z");
const pin = (request: APIRequestContext, extraMs = 0) => setClock(request, { offsetMs: PINNED + extraMs - Date.now() });
const CARD_OK = "4242 4242 4242 4242";
const CARD_DECLINE = "4000 0000 0000 0002";
let ids: { serviceId: string; engineBayId: string; staffId: string };

test.beforeEach(async ({ request }) => {
  const r = await request.post("/api/test/booking-setup", { data: {} });
  expect(r.ok(), await r.text()).toBeTruthy();
  ids = await r.json();
  await pin(request);
});
test.afterEach(async ({ request }) => {
  await setClock(request, { offsetMs: 0 });
});

async function customer(page: Page, request: APIRequestContext, email: string) {
  await seedUser(request, email, "customer");
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  const [u] = await (await request.get(`/api/test/users?email=${encodeURIComponent(email)}`)).json();
  return u.id as string;
}
async function seedVehicle(request: APIRequestContext, ownerId: string, v: { make: string; model: string; year: number; size: string }) {
  return (await (await request.post("/api/test/vehicle", { data: { ownerId, ...v } })).json()).id as string;
}
async function rows<T = Record<string, unknown>>(request: APIRequestContext, hook: string): Promise<T[]> {
  return (await request.get(`/api/test/${hook}`)).json();
}

function day(page: Page, date: string) {
  return page.locator(`fieldset[data-date="${date}"]`);
}
function mondayOf(date: string) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
async function showWeekOf(page: Page, date: string, opts: { expectDay?: boolean } = {}) {
  // The wizard opens on the current week (Mon 4 Jan). Step forward a week at a time, waiting for
  // each week's times to finish loading, until the date's week is shown.
  const target = mondayOf(date);
  const days = page.locator(".wiz-days[data-week]");
  for (let i = 0; i < 8; i++) {
    await expect(days).toBeVisible();
    const shown = await days.getAttribute("data-week");
    if (shown === target) break;
    await page.getByRole("button", { name: "Next week" }).click();
    await expect(page.locator(`.wiz-days[data-week]:not([data-week="${shown}"])`)).toBeVisible();
  }
  await expect(page.locator(`.wiz-days[data-week="${target}"]`)).toBeVisible();
  if (opts.expectDay !== false) await expect(day(page, date)).toBeVisible();
}

type Wizard = {
  vehicle?: string; // a saved vehicle's label
  newVehicle?: { make: string; model: string; year?: string; size: "Sedan" | "SUV" | "Truck" | "Van" };
  service?: string;
  addOns?: string[];
  location?: "shop" | "mobile";
  address?: string;
  notes?: string;
  date: string;
  time: string;
};

async function fillWizard(page: Page, w: Wizard, opts: { goto?: boolean } = {}) {
  if (opts.goto !== false) await page.goto("/book");
  await expect(page.getByRole("heading", { level: 1, name: "Book a detail" })).toBeVisible();
  if (w.vehicle) await page.getByLabel(w.vehicle).check();
  if (w.newVehicle) {
    const another = page.getByLabel("Another vehicle");
    if (await another.count()) await another.check();
    await page.getByLabel("Make").fill(w.newVehicle.make);
    await page.getByLabel("Model").fill(w.newVehicle.model);
    if (w.newVehicle.year) await page.getByLabel("Year (optional)").fill(w.newVehicle.year);
    await page.getByLabel(w.newVehicle.size, { exact: true }).check();
  }
  await page.getByTestId(`wiz-service-${w.service ?? "Exterior"}`).click();
  for (const a of w.addOns ?? []) await page.getByLabel(new RegExp(`${a} \\(`)).check();
  await page.getByLabel(w.location === "mobile" ? "Mobile service (we come to you)" : "Shop drop-off").check();
  if (w.address !== undefined) await page.getByLabel("Address").fill(w.address);
  if (w.notes) await page.getByLabel("Anything we should know?").fill(w.notes);
  await showWeekOf(page, w.date);
  await day(page, w.date).getByLabel(w.time, { exact: true }).check();
}
async function toSummary(page: Page) {
  await page.getByRole("button", { name: "Continue to summary" }).click();
  await expect(page).toHaveURL(/\/book\/review\//);
  await expect(page.getByRole("heading", { level: 1, name: "Review and pay" })).toBeVisible();
}
async function payCard(page: Page, card = CARD_OK, saveCard?: boolean) {
  await expect(page).toHaveURL(/\/pay\/cs_test_/);
  await page.getByLabel("Card number").fill(card);
  await page.getByLabel("Expiry (MM / YY)").fill("12 / 30");
  await page.getByLabel("Security code").fill("987");
  if (saveCard === false) await page.getByLabel("Save this card for future payments").uncheck();
  await page.getByRole("button", { name: /^Pay \$/ }).click();
}
async function bookViaUi(page: Page, w: Wizard) {
  await fillWizard(page, w);
  await toSummary(page);
  await page.getByRole("button", { name: /Pay \$\d+ deposit/ }).click();
  await payCard(page);
  await expect(page).toHaveURL(/\/book\/confirmed\//);
  return page.url().split("/book/confirmed/")[1];
}

// ---------------------------------------------------------------------------------------------

test("TC-015 — a signed-in customer books a shop appointment and pays the deposit", async ({ page, request, browser }) => {
  const id = await customer(page, request, "cust01-p4@example.test");
  await seedVehicle(request, id, { make: "Honda", model: "Civic", year: 2020, size: "sedan" });
  // Step 1: Book now on the dashboard opens the wizard.
  await page.goto("/account");
  await page.getByRole("link", { name: "Book a detail" }).click();
  await expect(page).toHaveURL(/\/book$/);
  // Step 2: saved Civic, Exterior, Engine bay → $110.
  await page.getByLabel("2020 Honda Civic").check();
  await page.getByTestId("wiz-service-Exterior").click();
  await page.getByLabel(/Engine bay \(/).check();
  await expect(page.getByTestId("wiz-total")).toHaveText("$110");
  // Step 3: shop drop-off asks for no address.
  await page.getByLabel("Shop drop-off").check();
  await expect(page.getByLabel("Address")).toHaveCount(0);
  // Step 4: the weekday 10:00 slot is accepted and held.
  await day(page, "2027-01-06").getByLabel("10:00", { exact: true }).check();
  await toSummary(page);
  await expect(page.getByTestId("hold-timer")).toBeVisible();
  // Step 5: total $110, deposit $50, balance $60.
  await expect(page.getByTestId("sum-total")).toHaveText("$110");
  await expect(page.getByTestId("sum-deposit")).toHaveText("$50");
  await expect(page.getByTestId("sum-balance")).toHaveText("$60");
  // Step 6: pay with the success card; the booking shows as Booked.
  await page.getByRole("button", { name: "Pay $50 deposit" }).click();
  await payCard(page, CARD_OK);
  await expect(page).toHaveURL(/\/book\/confirmed\//);
  await expect(page.getByTestId("booking-status")).toHaveText("Booked");
  // Step 7: no account offer for a signed-in customer.
  await expect(page.getByRole("heading", { name: "Save time next time" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create my account" })).toHaveCount(0);
  // Step 8: confirmation email.
  const mail = (await mailbox(request, "cust01-p4@example.test")).filter((m) => m.template === "booking_confirmation");
  expect(mail).toHaveLength(1);
  expect(mail[0].body).toContain("Total: $110");
  // Step 9: Admin sees it at 10:00 on that day.
  const admin = await browser.newContext();
  const ap = await admin.newPage();
  await signInAdmin(ap, request);
  await ap.goto("/admin/bookings?date=2027-01-06");
  const row = ap.getByTestId("admin-bookings").getByRole("row").filter({ hasText: "cust01-p4@example.test" });
  await expect(row).toContainText("10:00");
  await expect(row).toContainText("Exterior");
  await admin.close();
  // Step 10: another customer is not offered 10:00 that day.
  const other = await browser.newContext();
  const op = await other.newPage();
  await customer(op, request, "cust02-tc015@example.test");
  await fillWizardTo(op, "2027-01-06");
  await expect(day(op, "2027-01-06").getByLabel("10:00", { exact: true })).toHaveCount(0);
  await expect(day(op, "2027-01-06").getByLabel("08:00", { exact: true })).toBeVisible();
  await other.close();
  // Step 11: one $50 payment; deposit stored as paid; reminder 24 h before 10:00.
  const booking = (await rows<{ id: string; customerId: string; depositCents: number; reminderJobId: string; startsAt: string }>(request, "bookings")).find((b) => b.customerId === id)!;
  const ps = (await rows<{ bookingId: string; amountCents: number; kind: string; cardLast4: string }>(request, "payments")).filter((p) => p.bookingId === booking.id);
  expect(ps).toEqual([expect.objectContaining({ kind: "deposit", amountCents: 5000, cardLast4: "4242" })]);
  const job = (await rows<{ id: string; runAt: string; kind: string }>(request, "jobs")).find((j) => j.id === booking.reminderJobId)!;
  expect(job.kind).toBe("booking_reminder");
  expect(Date.parse(booking.startsAt) - Date.parse(job.runAt)).toBe(24 * 3600_000);
});

async function fillWizardTo(page: Page, date: string, w: Partial<Wizard> & { expectDay?: boolean } = {}) {
  await page.goto("/book");
  if (w.newVehicle || !(await page.getByLabel("Another vehicle").count())) {
    await page.getByLabel("Make").fill("Honda");
    await page.getByLabel("Model").fill("Civic");
    await page.getByLabel("Sedan", { exact: true }).check();
  }
  await page.getByTestId(`wiz-service-${w.service ?? "Exterior"}`).click();
  await showWeekOf(page, date, { expectDay: w.expectDay });
}

test("TC-016 — the summary shows the correct total, deposit and balance for each vehicle size", async ({ page, request }) => {
  const id = await customer(page, request, "sizes@example.test");
  const vehicles: [string, string, string, string, string][] = [
    ["Honda", "Civic", "$80", "$50", "$30"],
    ["Toyota", "RAV4", "$100", "$50", "$50"],
    ["Ford", "F-150", "$110", "$50", "$60"],
    ["Honda", "Odyssey", "$120", "$50", "$70"],
  ];
  const sizes = ["sedan", "suv", "truck", "van"];
  for (let i = 0; i < 4; i++) await seedVehicle(request, id, { make: vehicles[i][0], model: vehicles[i][1], year: 2021, size: sizes[i] });
  for (const [make, model, total, dep, bal] of vehicles) {
    await fillWizard(page, { vehicle: `2021 ${make} ${model}`, date: "2027-01-07", time: "08:00" });
    await toSummary(page);
    await expect(page.getByTestId("sum-total"), model).toHaveText(total);
    await expect(page.getByTestId("sum-deposit"), model).toHaveText(dep);
    await expect(page.getByTestId("sum-balance"), model).toHaveText(bal);
  }
  // Leaving before paying creates no booking.
  expect((await rows<{ customerId: string }>(request, "bookings")).filter((b) => b.customerId === id)).toHaveLength(0);
});

test("TC-017 / PT-05a — a mobile booking requires an address; address and notes are stored and shown to Admin", async ({ page, request, browser }) => {
  await customer(page, request, "mobile-e2e@example.test");
  await fillWizard(page, { newVehicle: { make: "Mazda", model: "3", size: "Sedan" }, location: "mobile", address: "", date: "2027-01-09", time: "09:00", notes: "Park on the street side" });
  // Step 1: no address → the wizard does not move on.
  await page.getByRole("button", { name: "Continue to summary" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter the address where we should come." })).toBeVisible();
  await expect(page).toHaveURL(/\/book$/);
  // Step 2: with the address the booking is created.
  await page.getByLabel("Address").fill("200 Sample Ave, Testville");
  await toSummary(page);
  await expect(page.getByText("Mobile service at 200 Sample Ave, Testville")).toBeVisible();
  await page.getByRole("button", { name: "Pay $50 deposit" }).click();
  await payCard(page);
  await expect(page).toHaveURL(/\/book\/confirmed\//);
  const bookingId = page.url().split("/book/confirmed/")[1];
  // Step 3: Admin sees mobile and the address (and the notes, PT-05a).
  const admin = await browser.newContext();
  const ap = await admin.newPage();
  await signInAdmin(ap, request);
  await ap.goto(`/admin/bookings/${bookingId}`);
  await expect(ap.getByText("Mobile service at 200 Sample Ave, Testville")).toBeVisible();
  await expect(ap.getByText("Park on the street side")).toBeVisible();
  await admin.close();
});

test("TC-018 (D-11) — a mobile address outside the service area is refused with a message", async ({ page, request, browser }) => {
  // D-11: the admin lists the ZIP codes served; the booking-setup hook clears the list again.
  const actx = await browser.newContext();
  const ap = await actx.newPage();
  await signInAdmin(ap, request);
  await ap.goto("/admin/settings");
  await ap.getByLabel("Mobile service area (ZIP or postcodes)").fill("10001, 10002");
  await ap.getByRole("button", { name: "Save settings" }).click();
  await expect(ap.getByRole("status")).toContainText("Settings saved.");
  await actx.close();
  const id = await customer(page, request, "tc018@example.test");
  await fillWizard(page, { newVehicle: { make: "Honda", model: "Civic", size: "Sedan" }, location: "mobile", address: "9 Far Away Rd", date: "2027-01-12", time: "14:00" });
  await page.getByLabel("ZIP or postcode").fill("90210");
  await page.getByRole("button", { name: "Continue to summary" }).click();
  await expect(page.getByText("Sorry, that address is outside our mobile service area. Choose shop drop-off, or call us.")).toBeVisible();
  await expect(page).toHaveURL(/\/book$/);
  expect((await rows<{ userId: string }>(request, "holds")).filter((h) => h.userId === id)).toHaveLength(0);
  // An address inside the area is accepted.
  await page.getByLabel("ZIP or postcode").fill("10002");
  await toSummary(page);
  await expect(page.getByText("Mobile service at 9 Far Away Rd 10002")).toBeVisible();
});

test("TC-035 s3 — a mobile booking prefills the profile's default address", async ({ page, request }) => {
  await customer(page, request, "prefill@example.test");
  await page.goto("/account/profile");
  await page.getByLabel("Default address for mobile service").fill("300 Demo Rd");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile saved." })).toBeVisible();
  await page.goto("/book");
  await page.getByLabel("Mobile service (we come to you)").check();
  await expect(page.getByLabel("Address")).toHaveValue("300 Demo Rd");
});

test("TC-036 s2 & s4 — a garage vehicle is offered with its size's prices, and gone once removed", async ({ page, request }) => {
  const id = await customer(page, request, "garage-e2e@example.test");
  await seedVehicle(request, id, { make: "Ford", model: "F-150", year: 2019, size: "truck" });
  await page.goto("/book");
  await page.getByLabel("2019 Ford F-150").check();
  await expect(page.getByTestId("wiz-service-Exterior").getByTestId("wiz-price")).toHaveText("$110");
  await page.getByTestId("wiz-service-Exterior").click();
  await expect(page.getByTestId("wiz-total")).toHaveText("$110");
  // Remove it from the garage: no longer offered.
  await page.goto("/account/garage");
  await page.getByRole("link", { name: "Edit 2019 Ford F-150" }).click();
  await page.getByRole("button", { name: "Remove 2019 Ford F-150" }).click();
  await expect(page.getByRole("status")).toHaveText("Vehicle removed.");
  await expect(page.getByText("No vehicles yet.")).toBeVisible();
  await page.goto("/book");
  await expect(page.getByLabel("2019 Ford F-150")).toHaveCount(0);
});

test("TC-019 — offered times respect hours, buffers, closed days, staff time off and the horizon", async ({ page, request }) => {
  // Existing booking 10:00–11:30 on D (Tue 12 Jan); staff01 off on E (Wed 13 Jan).
  const other = await customer(page, request, "tc019-other@example.test");
  await request.post("/api/test/booking", { data: { customerId: other, serviceId: ids.serviceId, date: "2027-01-12", startMin: 600 } });
  await request.post("/api/test/day-off", { data: { staffId: ids.staffId, date: "2027-01-13" } });
  await fillWizardTo(page, "2027-01-12");
  const D = day(page, "2027-01-12");
  const offered = (t: string) => D.getByLabel(t, { exact: true });
  await expect(offered("08:00")).toBeVisible();
  await expect(offered("11:30")).toHaveCount(0);
  await expect(offered("12:00")).toBeVisible();
  await expect(offered("17:00")).toHaveCount(0);
  await expect(offered("16:30")).toBeVisible();
  await expect(day(page, "2027-01-17").getByText("No times")).toBeVisible(); // Sunday
  await expect(day(page, "2027-01-13").getByText("No times")).toBeVisible(); // day E
  // Today + 29 (Tue 2 Feb) offered; today + 31 (Thu 4 Feb) not.
  await showWeekOf(page, "2027-02-02");
  await expect(day(page, "2027-02-02").getByLabel("08:00", { exact: true })).toBeVisible();
  await expect(day(page, "2027-02-04").getByText("No times")).toBeVisible();
});

test("TC-020 — a week with no open slots leads to the next available dates", async ({ page, request }) => {
  const filler = await customer(page, request, "tc020@example.test");
  // Fill week W (Mon 18 – Sat 23 Jan) with 90-minute bookings every 2 hours.
  for (let d = 18; d <= 23; d++)
    for (let s = 480; s <= 990; s += 120) await request.post("/api/test/booking", { data: { customerId: filler, serviceId: ids.serviceId, date: `2027-01-${d}`, startMin: s } });
  await fillWizardTo(page, "2027-01-18", { expectDay: false });
  await expect(page.getByText("No open times this week.")).toBeVisible();
  await expect(page.locator("fieldset[data-date]")).toHaveCount(0);
  await expect(page.getByText("Next available dates:")).toBeVisible();
  const first = page.locator(".wiz-none").getByRole("button").first();
  await expect(first).toContainText("25 Jan 2027");
  await first.click();
  await expect(day(page, "2027-01-25").getByLabel("08:00", { exact: true })).toBeVisible();
});

test("TC-021 — the hold lasts 10 minutes: B can't see the slot, then after 10 min 30 s it's released and A is not charged", async ({ page, request, browser }) => {
  // Counted from here: other specs (P10's cash payment) add payments with no provider session.
  const taken = async () => (await rows<{ status: string }>(request, "provider-sessions")).filter((s) => s.status === "captured" || s.status === "authorized").length;
  const [taken0, payments0] = [await taken(), (await rows(request, "payments")).length];
  await customer(page, request, "tc021-a@example.test");
  await fillWizard(page, { newVehicle: { make: "Honda", model: "Civic", size: "Sedan" }, date: "2027-01-05", time: "10:00" });
  await toSummary(page);
  await page.getByRole("button", { name: "Pay $50 deposit" }).click();
  await expect(page).toHaveURL(/\/pay\//);
  // Step 2: B doesn't see 10:00 during the hold.
  const bctx = await browser.newContext();
  const b = await bctx.newPage();
  await customer(b, request, "tc021-b@example.test");
  await fillWizardTo(b, "2027-01-05");
  await expect(day(b, "2027-01-05").getByLabel("10:00", { exact: true })).toHaveCount(0);
  // Row 2: 10 min 30 s later A pays.
  await pin(request, 10 * 60_000 + 30_000);
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "This payment page has expired. No payment was taken." })).toBeVisible();
  await page.getByRole("link", { name: "Return to the booking" }).click();
  await expect(page).toHaveURL(/\/book\?expired=1$/);
  await expect(page.getByRole("alert").filter({ hasText: "Your hold on that time ran out" })).toBeVisible();
  // Step 4: B reloads and 10:00 is offered again.
  await fillWizardTo(b, "2027-01-05");
  await expect(day(b, "2027-01-05").getByLabel("10:00", { exact: true })).toBeVisible();
  await bctx.close();
  // Nobody pays in this test: A's session was never captured and no payment row was added.
  expect(await taken()).toBe(taken0);
  expect((await rows(request, "payments")).length).toBe(payments0);
});

test("TC-021 row 1 — paying at 9 min 30 s succeeds", async ({ page, request }) => {
  await customer(page, request, "tc021-row1@example.test");
  await fillWizard(page, { newVehicle: { make: "Honda", model: "Civic", size: "Sedan" }, date: "2027-01-05", time: "14:00" });
  await toSummary(page);
  await page.getByRole("button", { name: "Pay $50 deposit" }).click();
  await pin(request, 9 * 60_000 + 30_000);
  await payCard(page);
  await expect(page).toHaveURL(/\/book\/confirmed\//);
  await expect(page.getByTestId("booking-status")).toHaveText("Booked");
});

test("TC-022 — two customers cannot book the same single-capacity slot", async ({ browser, request }) => {
  const [ca, cb] = [await browser.newContext(), await browser.newContext()];
  const [a, b] = [await ca.newPage(), await cb.newPage()];
  await customer(a, request, "tc022-a@example.test");
  await customer(b, request, "tc022-b@example.test");
  // Step 1: both see 14:00 (Fri 8 Jan).
  for (const p of [a, b]) {
    await fillWizard(p, { newVehicle: { make: "Honda", model: "Civic", size: "Sedan" }, date: "2027-01-08", time: "14:00" });
  }
  // Step 2: A picks first, B a moment later.
  await toSummary(a);
  await b.getByRole("button", { name: "Continue to summary" }).click();
  await expect(b.getByRole("alert").filter({ hasText: "Sorry, that time is no longer available. Pick another time." })).toBeVisible();
  await expect(day(b, "2027-01-08").getByLabel("14:00", { exact: true })).toHaveCount(0);
  // Step 3: the holder pays; one booking at 14:00.
  await a.getByRole("button", { name: "Pay $50 deposit" }).click();
  await payCard(a);
  await expect(a).toHaveURL(/\/book\/confirmed\//);
  const at = (await rows<{ date: string; startMin: number; status: string }>(request, "bookings")).filter((x) => x.date === "2027-01-08" && x.startMin === 840);
  expect(at).toHaveLength(1);
  await ca.close();
  await cb.close();
});

test("TC-023 — a declined card keeps the hold and the customer can retry", async ({ page, request }) => {
  const id = await customer(page, request, "tc023@example.test");
  await fillWizard(page, { newVehicle: { make: "Honda", model: "Civic", size: "Sedan" }, date: "2027-01-07", time: "13:00" });
  await toSummary(page);
  await page.getByRole("button", { name: "Pay $50 deposit" }).click();
  await payCard(page, CARD_DECLINE);
  await expect(page.getByRole("alert").filter({ hasText: "Your card was declined." })).toBeVisible();
  expect((await rows<{ customerId: string }>(request, "bookings")).filter((b) => b.customerId === id)).toHaveLength(0);
  expect((await rows<{ userId: string; date: string }>(request, "holds")).filter((h) => h.userId === id)).toHaveLength(1);
  await payCard(page, CARD_OK);
  await expect(page).toHaveURL(/\/book\/confirmed\//);
  await expect(page.getByTestId("booking-status")).toHaveText("Booked");
  const b = (await rows<{ id: string; customerId: string }>(request, "bookings")).find((x) => x.customerId === id)!;
  expect((await rows<{ bookingId: string; amountCents: number }>(request, "payments")).filter((p) => p.bookingId === b.id).map((p) => p.amountCents)).toEqual([5000]);
});

test("TC-024 — a guest books without an account and is offered one afterwards", async ({ page, request }) => {
  // Step 1: Book now, vehicle, Exterior and a slot; no sign-in asked.
  await page.goto("/");
  await page.getByRole("link", { name: /^Book/ }).first().click();
  await expect(page).toHaveURL(/\/book$/);
  await fillWizard(page, { newVehicle: { make: "Toyota", model: "Camry", size: "Sedan" }, date: "2027-01-08", time: "10:00" }, { goto: false });
  await toSummary(page);
  // Step 2: name, email, phone each required.
  const full = { Name: "Guest Tester", Email: "guest01@example.test", Phone: "+1 555 0101" };
  for (const missing of Object.keys(full) as (keyof typeof full)[]) {
    for (const [label, value] of Object.entries(full)) await page.getByLabel(label, { exact: true }).fill(label === missing ? "" : value);
    await page.getByRole("button", { name: "Pay $50 deposit" }).click();
    await expect(page.getByLabel(missing, { exact: true }), missing).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(/\/book\/review\//);
  }
  // Step 3: all three, then the success card.
  for (const [label, value] of Object.entries(full)) await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole("button", { name: "Pay $50 deposit" }).click();
  await expect(page.getByLabel("Save this card for future payments")).toHaveCount(0); // guests can't save cards
  await payCard(page);
  await expect(page).toHaveURL(/\/book\/confirmed\//);
  await expect(page.getByTestId("booking-status")).toHaveText("Booked");
  expect((await mailbox(request, "guest01@example.test")).filter((m) => m.template === "booking_confirmation")).toHaveLength(1);
  // Step 4: the account offer.
  await expect(page.getByRole("heading", { name: "Save time next time" })).toBeVisible();
  // Step 5: accept, set the password from the emailed link, sign in, see the booking.
  await page.getByRole("button", { name: "Create my account" }).click();
  await expect(page.getByRole("status").filter({ hasText: "We've emailed you a link" })).toBeVisible();
  const mail = (await mailbox(request, "guest01@example.test")).find((m) => m.template === "guest_account")!;
  await page.goto(linkFrom(mail.body, "/set-password"));
  await page.getByLabel("New password", { exact: true }).fill(PW);
  await page.getByRole("button", { name: /Change password|Set password|Save password/ }).click();
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
  await signInUi(page, "guest01@example.test", PW);
  await page.waitForURL(/\/account$/);
  await page.goto("/account/appointments");
  await expect(page.getByTestId("upcoming")).toContainText("Exterior");
  await expect(page.getByTestId("upcoming")).toContainText("Booked");
});

test("TC-025 — a reminder is sent 24 hours before the appointment", async ({ page, request }) => {
  await customer(page, request, "tc025@example.test");
  await bookViaUi(page, { newVehicle: { make: "Honda", model: "Civic", size: "Sedan" }, date: "2027-01-15", time: "10:00" });
  // D-1 09:55 New York = 14:55 UTC on 14 Jan; D-1 10:05 = 15:05 UTC.
  await setClock(request, { offsetMs: Date.parse("2027-01-14T14:55:00Z") - Date.now() });
  await request.post("/api/test/run-jobs");
  expect((await mailbox(request, "tc025@example.test")).filter((m) => m.template === "booking_reminder")).toHaveLength(0);
  await setClock(request, { offsetMs: Date.parse("2027-01-14T15:05:00Z") - Date.now() });
  await request.post("/api/test/run-jobs");
  const rem = (await mailbox(request, "tc025@example.test")).filter((m) => m.template === "booking_reminder");
  expect(rem).toHaveLength(1);
  expect(rem[0].body).toContain("10:00");
});

test("TC-028 — rebooking a past service prefills the same vehicle and options", async ({ page, request }) => {
  const id = await customer(page, request, "tc028@example.test");
  const civic = await seedVehicle(request, id, { make: "Honda", model: "Civic", year: 2020, size: "sedan" });
  await request.post("/api/test/booking", {
    data: { customerId: id, serviceId: ids.serviceId, date: "2026-12-20", startMin: 600, status: "completed", vehicleId: civic, addOnIds: [ids.engineBayId], totalCents: 11000 },
  });
  await page.goto("/account/appointments");
  await page.getByTestId("past").getByRole("link", { name: "Book again" }).click();
  await expect(page).toHaveURL(/\/book\?rebook=/);
  await expect(page.getByLabel("2020 Honda Civic")).toBeChecked();
  await expect(page.getByTestId("wiz-service-Exterior").getByRole("radio")).toBeChecked();
  await expect(page.getByLabel(/Engine bay \(/)).toBeChecked();
  await expect(page.getByLabel("Shop drop-off")).toBeChecked();
  await expect(page.getByTestId("wiz-total")).toHaveText("$110");
  // Step 2: only a date and time are left.
  await day(page, "2027-01-06").getByLabel("13:00", { exact: true }).check();
  await toSummary(page);
  await expect(page.getByTestId("sum-total")).toHaveText("$110");
});

test("TC-037 s1–s2 / CUST-HOME — dashboard shows the next appointment with rebook; each status by name", async ({ page, request }) => {
  const id = await customer(page, request, "tc037@example.test");
  const statuses = ["booked", "confirmed", "in_progress", "ready", "completed", "cancelled"];
  for (let i = 0; i < statuses.length; i++)
    await request.post("/api/test/booking", { data: { customerId: id, serviceId: ids.serviceId, date: `2027-01-${String(20 + i).padStart(2, "0")}`, startMin: 600, status: statuses[i] } });
  await page.goto("/account");
  await expect(page.getByTestId("next-appointment")).toContainText("20 Jan 2027");
  await expect(page.getByTestId("next-appointment")).toContainText("Booked");
  await expect(page.getByRole("link", { name: "Book Exterior again" })).toBeVisible();
  await page.getByRole("link", { name: "Appointments" }).click();
  const up = page.getByTestId("upcoming");
  for (const name of ["Booked", "Confirmed", "In progress", "Ready for pickup", "Completed", "Cancelled"]) await expect(up.getByRole("cell", { name, exact: true })).toBeVisible();
});

test("TC-041 — no card number is stored anywhere; payments keep only references, brand and last four", async ({ page, request }) => {
  await customer(page, request, "tc041@example.test");
  await fillWizard(page, { newVehicle: { make: "Honda", model: "Civic", size: "Sedan" }, date: "2027-01-09", time: "14:00" });
  await toSummary(page);
  await page.getByLabel("Save this card with the payment provider for paying the balance").check();
  await page.getByRole("button", { name: "Pay $50 deposit" }).click();
  await payCard(page);
  await expect(page).toHaveURL(/\/book\/confirmed\//);
  const search = await (await request.get("/api/test/search-db?text=4242424242424242")).json();
  expect(search.tables).toBeGreaterThan(20);
  expect(search.hits).toEqual([]);
  const spaced = await (await request.get(`/api/test/search-db?text=${encodeURIComponent("4242 4242 4242 4242")}`)).json();
  expect(spaced.hits).toEqual([]);
  // Step 1 also: the CVC used (987), as a value of its own anywhere in the database (review L-5).
  const cvc = await (await request.get("/api/test/search-db?text=987&token=1")).json();
  expect(cvc.hits).toEqual([]);
  for (const p of await rows<Record<string, unknown>>(request, "payments")) expect(Object.keys(p).sort()).toEqual(["amountCents", "bookingId", "cardBrand", "cardLast4", "createdAt", "id", "kind", "method", "note", "provider", "providerRef", "recordedBy", "refundOf"]);
  const cards = await rows<Record<string, unknown>>(request, "saved-cards");
  expect(cards.length).toBeGreaterThan(0);
  for (const c of cards) {
    expect(c.last4).toBe("4242");
    expect(String(c.paymentMethodRef)).toMatch(/^tok_/);
    expect(Object.keys(c).some((k) => /number|cvc|cvv|pan/i.test(k))).toBe(false);
  }
});

test("TC-060 s3 / TC-061 — a new service is in the wizard with its SUV price and 120-minute times; hidden, it's gone", async ({ page, request, browser }) => {
  const actx = await browser.newContext();
  const ap = await actx.newPage();
  await signInAdmin(ap, request);
  // admin-catalog.spec.ts may already have created it in this run's database: reuse it if so.
  await ap.goto("/admin/services");
  const exists = (await ap.getByTestId("service-row-Interior Deep Clean").count()) > 0;
  if (exists) await ap.getByRole("link", { name: "Edit Interior Deep Clean", exact: true }).click();
  else {
    await ap.goto("/admin/services/new");
    await ap.getByLabel("Service name").fill("Interior Deep Clean");
  }
  await ap.getByLabel("Duration (minutes)").fill("120");
  for (const [l, v] of [["Sedan", "150"], ["SUV", "170"], ["Truck", "180"], ["Van", "190"]]) await ap.getByLabel(l, { exact: true }).fill(v);
  await ap.getByLabel("Active (shown on the website and in booking)").check();
  await ap.getByRole("button", { name: exists ? "Save changes" : "Save service" }).click();
  await expect(ap).toHaveURL(/\/admin\/services\?saved=/);
  await customer(page, request, "tc060@example.test");
  await page.goto("/book");
  await page.getByLabel("Make").fill("Toyota");
  await page.getByLabel("Model").fill("RAV4");
  await page.getByLabel("SUV", { exact: true }).check();
  await page.getByTestId("wiz-service-Interior Deep Clean").click();
  await expect(page.getByTestId("wiz-total")).toHaveText("$170");
  // Times fit 120 minutes: last start on an 8–18 day is 16:00.
  const sat = day(page, "2027-01-09");
  await expect(sat.getByLabel("16:00", { exact: true })).toBeVisible();
  await expect(sat.getByLabel("16:30", { exact: true })).toHaveCount(0);
  // TC-061: hidden → not in the wizard.
  await ap.goto("/admin/services");
  await ap.getByRole("link", { name: "Edit Interior Deep Clean", exact: true }).click();
  await ap.getByLabel("Active (shown on the website and in booking)").uncheck();
  await ap.getByRole("button", { name: "Save changes" }).click();
  await expect(ap).toHaveURL(/\/admin\/services\?saved=/);
  await page.goto("/book");
  await expect(page.getByTestId("wiz-service-Interior Deep Clean")).toHaveCount(0);
  await actx.close();
});

test("TC-072 s3 / PT-08 — deposit and tax settings apply to the next booking summary", async ({ page, request, browser }) => {
  const actx = await browser.newContext();
  const ap = await actx.newPage();
  await signInAdmin(ap, request);
  await ap.goto("/admin/settings");
  await ap.getByLabel("Deposit ($)").fill("40");
  await ap.getByLabel("Tax rate (%)").fill("8.25");
  await ap.getByRole("button", { name: "Save settings" }).click();
  await expect(ap.getByRole("status")).toContainText("Settings saved.");
  try {
    await customer(page, request, "tc072@example.test");
    await fillWizard(page, { newVehicle: { make: "Honda", model: "Civic", size: "Sedan" }, addOns: ["Engine bay"], date: "2027-01-07", time: "15:00" });
    await toSummary(page);
    await expect(page.getByTestId("sum-deposit")).toHaveText("$40");
    await expect(page.getByTestId("sum-tax")).toHaveText("$9.08"); // 8.25 % of $110
    await expect(page.getByTestId("sum-total")).toHaveText("$119.08");
    await expect(page.getByTestId("sum-balance")).toHaveText("$79.08");
  } finally {
    await ap.goto("/admin/settings");
    await ap.getByLabel("Deposit ($)").fill("50");
    await ap.getByLabel("Tax rate (%)").fill("0");
    await ap.getByRole("button", { name: "Save settings" }).click();
    await expect(ap.getByRole("status")).toContainText("Settings saved.");
    await actx.close();
  }
});

test("TC-062 — a price change does not alter an existing future booking", async ({ page, request, browser }) => {
  const id = await customer(page, request, "tc062@example.test");
  const b6 = (await (await request.post("/api/test/booking", { data: { customerId: id, serviceId: ids.serviceId, date: "2027-01-27", startMin: 600 } })).json()).id;
  const actx = await browser.newContext();
  const ap = await actx.newPage();
  await signInAdmin(ap, request);
  const setSedan = async (v: string) => {
    await ap.goto("/admin/services");
    await ap.getByRole("link", { name: "Edit Exterior", exact: true }).click();
    await ap.getByLabel("Sedan", { exact: true }).fill(v);
    await ap.getByRole("button", { name: "Save changes" }).click();
    await expect(ap).toHaveURL(/\/admin\/services\?saved=/);
  };
  await setSedan("95");
  try {
    await ap.goto(`/admin/bookings/${b6}`);
    await expect(ap.getByTestId("detail-total")).toHaveText("$80");
    await page.goto(`/account/appointments/${b6}`);
    await expect(page.getByTestId("detail-total")).toHaveText("$80");
    await page.goto("/book");
    await page.getByLabel("Make").fill("Honda");
    await page.getByLabel("Model").fill("Civic");
    await page.getByLabel("Sedan", { exact: true }).check();
    await page.getByTestId("wiz-service-Exterior").click();
    await expect(page.getByTestId("wiz-total")).toHaveText("$95");
  } finally {
    await setSedan("80");
    await actx.close();
  }
});

test("Another customer's appointment reads as missing", async ({ page, request }) => {
  const owner = await customer(page, request, "owner-p4@example.test");
  const id = (await (await request.post("/api/test/booking", { data: { customerId: owner, serviceId: ids.serviceId, date: "2027-01-28", startMin: 600 } })).json()).id;
  await page.goto("/account/appointments");
  await page.getByRole("button", { name: "Sign out" }).click();
  await customer(page, request, "intruder-p4@example.test");
  const res = await page.goto(`/account/appointments/${id}`);
  expect(res?.status()).toBe(404);
});

test("NFR-14 — the wizard fits a 360 px screen", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await customer(page, request, "narrow-p4@example.test");
  await fillWizard(page, { newVehicle: { make: "Honda", model: "Civic", size: "Sedan" }, addOns: ["Engine bay"], date: "2027-01-11", time: "16:00" });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await toSummary(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

void ({} as Browser);
