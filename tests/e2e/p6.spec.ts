import { test, expect, type APIRequestContext, type Browser, type Page, type Request } from "@playwright/test";
import { PW, seedUser, mailbox, signInUi, setClock } from "./hooks";
import { signInAdmin } from "./admin";

// Phase 6: reschedule, cancel and payments. These tests use their own week (25–30 January 2027)
// and empty those days first, because the whole browser suite shares one database. The clock is
// set relative to D 10:00 New York time for each test, as the specs give it ("D-3 09:00", …).
const D = "2027-01-27"; // Wednesday
const D1 = "2027-01-28"; // D+1, Thursday
const DAYS = ["2027-01-25", "2027-01-26", D, D1, "2027-01-29", "2027-01-30"];
const HOUR = 3_600_000;
const D10 = Date.parse("2027-01-27T15:00:00Z"); // D 10:00 in New York (EST, UTC-5)
const STAFF_PW = "Staff-Passw0rd!1";
// Screenshots for the visual review, only when SHOTS is set to a folder.
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
let ids: { serviceId: string; engineBayId: string; staffId: string };

test.beforeEach(async ({ request }) => {
  const r = await request.post("/api/test/booking-setup", { data: {} });
  expect(r.ok(), await r.text()).toBeTruthy();
  ids = await r.json();
  await request.post("/api/test/clear-day", { data: { dates: DAYS } });
  await request.post("/api/test/settings", { data: { cancelCutoffHours: 24, cancelFeeCents: 2500 } });
});
test.afterEach(async ({ request }) => {
  await setClock(request, { offsetMs: 0 });
});

/** The clock `ms` before D 10:00. */
const at = (request: APIRequestContext, ms: number) => setClock(request, { offsetMs: D10 - ms - Date.now() });
const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
async function userId(request: APIRequestContext, email: string) {
  const [u] = await (await request.get(`/api/test/users?email=${encodeURIComponent(email)}`)).json();
  return u.id as string;
}
async function rows<T = Record<string, unknown>>(request: APIRequestContext, hook: string): Promise<T[]> {
  return (await request.get(`/api/test/${hook}`)).json();
}
type Booking = { id: string; status: string; date: string; startMin: number; assignedStaffId: string | null };
const bookingRow = async (request: APIRequestContext, id: string) => (await rows<Booking>(request, "bookings")).find((b) => b.id === id)!;
const paymentsOf = async (request: APIRequestContext, id: string) =>
  (await rows<{ bookingId: string; kind: string; amountCents: number; cardLast4: string | null; method: string }>(request, "payments")).filter((p) => p.bookingId === id);
type ProviderEvent = { id: string; kind: string; amountCents: number; cardLast4: string | null };
const providerEvents = (request: APIRequestContext) => rows<ProviderEvent>(request, "provider-events");
/** Events made since `before` (by id: timestamps follow the test clock, which moves between tests). */
async function eventsSince(request: APIRequestContext, before: ProviderEvent[]) {
  const seen = new Set(before.map((e) => e.id));
  return (await providerEvents(request)).filter((e) => !seen.has(e.id));
}

async function seedCustomer(request: APIRequestContext, email: string) {
  await seedUser(request, email, "customer");
  return userId(request, email);
}
/** A booking at D 10:00 for the customer, assigned to staff01, with a $50 card deposit (4242). */
async function seedBooking(request: APIRequestContext, customerId: string | null, o: { status?: string; date?: string; time?: string; pay?: boolean } = {}) {
  const r = await request.post("/api/test/booking", {
    data: { customerId, serviceId: ids.serviceId, date: o.date ?? D, startMin: min(o.time ?? "10:00"), status: o.status, assignedStaffId: ids.staffId, payCents: o.pay === false ? undefined : 5000 },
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
async function capture(page: Page, submit: () => Promise<void>): Promise<Request> {
  const [req] = await Promise.all([page.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]), submit()]);
  return req;
}
/** Replays a captured server-action request, with the booking id in its form data swapped. */
async function replay(ctx: { post: (url: string, o: object) => Promise<{ status(): number; text(): Promise<string> }> }, req: Request, fromId: string, toId: string) {
  const h = await req.allHeaders();
  const headers: Record<string, string> = {};
  for (const k of ["next-action", "content-type", "next-router-state-tree", "accept"]) if (h[k]) headers[k] = h[k];
  const body = (req.postDataBuffer() ?? Buffer.alloc(0)).toString("latin1").split(fromId).join(toId);
  return ctx.post(req.url(), { headers, data: Buffer.from(body, "latin1"), maxRedirects: 0 });
}

// The booking wizard, for "another customer opens D": only as far as the time step.
function mondayOf(date: string) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
async function wizardDay(page: Page, date: string) {
  await page.goto("/book");
  await page.getByLabel("Make").fill("Honda");
  await page.getByLabel("Model").fill("Civic");
  await page.getByLabel("Sedan", { exact: true }).check();
  await page.getByTestId("wiz-service-Exterior").click();
  await page.getByLabel("Shop drop-off").check();
  const target = mondayOf(date);
  const days = page.locator(".wiz-days[data-week]");
  for (let i = 0; i < 8; i++) {
    await expect(days).toBeVisible();
    const shown = await days.getAttribute("data-week");
    if (shown === target) break;
    await page.getByRole("button", { name: "Next week" }).click();
    await expect(page.locator(`.wiz-days[data-week]:not([data-week="${shown}"])`)).toBeVisible();
  }
  return page.locator(`fieldset[data-date="${date}"]`);
}

for (const status of ["booked", "confirmed"]) {
  test(`TC-029 (${status}) — rescheduling outside the cutoff moves the booking and frees the old slot`, async ({ page, request, browser }) => {
    await at(request, 3 * 24 * HOUR + HOUR); // D-3 09:00
    const email = `tc029-${status}-${Date.now()}@example.test`;
    const cust = await seedCustomer(request, email);
    const id = await seedBooking(request, cust, { status });
    const ev0 = await providerEvents(request);
    await signInUi(page, email, PW);
    await page.waitForURL(/\/account$/);
    // Step 1: from Upcoming appointments.
    await page.locator(`a[href="/account/appointments/${id}"]`).first().click();
    await page.getByRole("button", { name: "Reschedule…" }).click();
    await expect(page.getByTestId("reschedule-terms")).toContainText("No fee");
    await page.getByRole("button", { name: "Next week" }).click(); // the week of D (clock is Sunday 24 Jan)
    const d1 = page.locator(`fieldset[data-date="${D1}"]`);
    await expect(d1.getByLabel("14:00", { exact: true })).toBeVisible();
    // Step 2.
    await d1.getByLabel("14:00", { exact: true }).check();
    await page.getByRole("button", { name: "Move my booking" }).click();
    await expect(page.getByText("Booking moved.")).toBeVisible();
    await page.reload();
    await expect(page.locator(".summary-list")).toContainText("Thu, 28 Jan 2027, 14:00");
    await expect(page.getByTestId("booking-status")).toHaveText(status === "booked" ? "Booked" : "Confirmed");
    const b = await bookingRow(request, id);
    expect([b.date, b.startMin, b.status]).toEqual([D1, min("14:00"), status]);
    // Step 3: another customer sees 10:00 on D again.
    const other = await browser.newContext();
    const op = await other.newPage();
    const otherEmail = `tc029-other-${status}-${Date.now()}@example.test`;
    await seedUser(request, otherEmail, "customer");
    await signInUi(op, otherEmail, PW);
    await op.waitForURL(/\/account$/);
    await expect((await wizardDay(op, D)).getByLabel("10:00", { exact: true })).toBeVisible();
    await other.close();
    // Step 4: both mailboxes have a notice.
    expect((await mailbox(request, email)).filter((m) => m.template === "booking_rescheduled")).toHaveLength(1);
    expect((await mailbox(request, "staff01@example.test")).some((m) => m.template === "job_changed" && m.subject === "Job moved to Thu, 28 Jan 2027 14:00")).toBe(true);
    // Step 5: no new charge or refund.
    expect(await eventsSince(request, ev0)).toEqual([]);
  });
}

test("TC-030 / PT-04 — cancelling outside the cutoff refunds the $50 deposit to the card ending 4242", async ({ page, request, browser }) => {
  await at(request, 48 * HOUR); // D-2 10:00
  const email = `tc030-${Date.now()}@example.test`;
  const cust = await seedCustomer(request, email);
  const id = await seedBooking(request, cust);
  const ev0 = await providerEvents(request);
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await page.goto(`/account/appointments/${id}`);
  // Step 1: no fee is shown.
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await expect(page.getByTestId("cancel-terms")).toContainText("No fee");
  // Step 2.
  await page.getByRole("button", { name: "Yes, cancel this booking" }).click();
  await expect(page.getByText("Your booking is cancelled. $50 is being refunded to your card.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("booking-status")).toHaveText("Cancelled");
  // Step 3: the provider dashboard.
  const ev = await eventsSince(request, ev0);
  expect(ev.map((e) => [e.kind, e.amountCents, e.cardLast4])).toEqual([["refund", 5000, "4242"]]);
  // Step 4: admin sees the refund in the booking's payments.
  const actx = await browser.newContext();
  const ap = await actx.newPage();
  await signInAdmin(ap, request);
  await ap.goto(`/admin/bookings/${id}`);
  await expect(ap.locator(".price-table")).toContainText("Refunded (Visa ending 4242)");
  await expect(ap.locator(".price-table")).toContainText("−$50");
  await ap.goto("/admin/provider");
  await expect(ap.getByTestId("provider-events").locator('tr[data-kind="refund"]').first()).toContainText("−$50");
  await actx.close();
  // Step 5: 10:00 on D is offered again.
  const o2 = `tc030-other-${Date.now()}@example.test`;
  await seedUser(request, o2, "customer");
  const oc = await asUser(browser, o2);
  await expect((await wizardDay(oc.page, D)).getByLabel("10:00", { exact: true })).toBeVisible();
  await oc.ctx.close();
  // PT-04: the customer and staff01 are told.
  expect((await mailbox(request, email)).some((m) => m.template === "booking_cancelled")).toBe(true);
  expect((await mailbox(request, "staff01@example.test")).some((m) => m.template === "job_changed" && m.subject === "Job cancelled: Wed, 27 Jan 2027 10:00")).toBe(true);
});

test("TC-031 — cancelling inside the cutoff shows the $25 fee, declining changes nothing, confirming keeps it", async ({ page, request, browser }) => {
  await at(request, 12 * HOUR); // D-1 22:00
  const email = `tc031-${Date.now()}@example.test`;
  const cust = await seedCustomer(request, email);
  const id = await seedBooking(request, cust, { status: "confirmed" });
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await page.goto(`/account/appointments/${id}`);
  // Step 1.
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await expect(page.getByTestId("cancel-terms")).toContainText("a $25 late-cancellation fee");
  await expect(page.getByRole("button", { name: "Cancel and pay the $25 fee" })).toBeVisible();
  await shot(page, "p6-customer-cancel-fee");
  // Step 2: decline.
  await page.getByRole("button", { name: "Keep my booking" }).click();
  await page.reload();
  await expect(page.getByTestId("booking-status")).toHaveText("Confirmed");
  expect(await bookingRow(request, id)).toMatchObject({ status: "confirmed", date: D, startMin: min("10:00") });
  // Step 3: confirm.
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await page.getByRole("button", { name: "Cancel and pay the $25 fee" }).click();
  await expect(page.getByText("Your booking is cancelled. $25 was kept from your deposit.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("booking-status")).toHaveText("Cancelled");
  // Step 4: a $25 fee against the deposit; no $50 refund.
  const ps = await paymentsOf(request, id);
  expect(ps.filter((p) => p.kind === "fee").map((p) => p.amountCents)).toEqual([2500]);
  expect(ps.some((p) => p.kind === "refund" && p.amountCents === 5000)).toBe(false);
  const actx = await browser.newContext();
  const ap = await actx.newPage();
  await signInAdmin(ap, request);
  await ap.goto(`/admin/bookings/${id}`);
  await expect(ap.locator(".price-table")).toContainText("Cancellation fee kept");
  await expect(ap.locator(".price-table")).not.toContainText("−$50");
  await actx.close();
});

test("TC-032 (D-05) — rescheduling inside the cutoff shows and keeps the same $25 fee", async ({ page, request }) => {
  await at(request, 12 * HOUR);
  const email = `tc032-${Date.now()}@example.test`;
  const cust = await seedCustomer(request, email);
  const id = await seedBooking(request, cust);
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await page.goto(`/account/appointments/${id}`);
  await page.getByRole("button", { name: "Reschedule…" }).click();
  await expect(page.getByTestId("reschedule-terms")).toContainText("a $25 late-change fee");
  await shot(page, "p6-customer-reschedule");
  await page.locator(`fieldset[data-date="${D1}"]`).getByLabel("14:00", { exact: true }).check();
  await page.getByRole("button", { name: "Move it and pay the $25 fee" }).click();
  await expect(page.getByText("Booking moved. $25 was kept from your deposit.")).toBeVisible();
  expect(await bookingRow(request, id)).toMatchObject({ date: D1, startMin: min("14:00") });
  expect((await paymentsOf(request, id)).map((p) => [p.kind, p.amountCents])).toEqual([
    ["deposit", 5000],
    ["fee", 2500],
  ]);
});

test("TC-033 (D-04) — cancelling at exactly D-1 10:00 is outside the cutoff: no fee, full refund", async ({ page, request }) => {
  await at(request, 24 * HOUR);
  const email = `tc033-${Date.now()}@example.test`;
  const cust = await seedCustomer(request, email);
  const id = await seedBooking(request, cust);
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await page.goto(`/account/appointments/${id}`);
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await expect(page.getByTestId("cancel-terms")).toContainText("No fee");
  await page.getByRole("button", { name: "Yes, cancel this booking" }).click();
  await expect(page.getByText("$50 is being refunded to your card.")).toBeVisible();
  expect((await paymentsOf(request, id)).filter((p) => p.kind === "refund").map((p) => p.amountCents)).toEqual([5000]);
});

test("TC-034 — past Confirmed, neither is offered, and replayed requests are refused", async ({ page, request }) => {
  await at(request, 3 * 24 * HOUR);
  const email = `tc034-${Date.now()}@example.test`;
  const cust = await seedCustomer(request, email);
  const forCancel = await seedBooking(request, cust, { time: "08:00" });
  const forMove = await seedBooking(request, cust, { date: "2027-01-29", time: "10:00" });
  const others: Record<string, string> = {};
  for (const [i, status] of (["in_progress", "ready", "completed", "cancelled"] as const).entries()) others[status] = await seedBooking(request, cust, { status, date: D1, time: ["08:00", "10:00", "12:00", "14:00"][i] });
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  // Capture a reschedule and a cancel from Booked bookings.
  await page.goto(`/account/appointments/${forMove}`);
  await page.getByRole("button", { name: "Reschedule…" }).click();
  await page.getByRole("button", { name: "Next week" }).click();
  await page.locator('fieldset[data-date="2027-01-30"]').getByLabel("10:00", { exact: true }).check();
  const moveReq = await capture(page, () => page.getByRole("button", { name: "Move my booking" }).click());
  await expect(page.getByText("Booking moved.")).toBeVisible();
  await page.goto(`/account/appointments/${forCancel}`);
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  const cancelReq = await capture(page, () => page.getByRole("button", { name: "Yes, cancel this booking" }).click());
  await expect(page.getByText("Your booking is cancelled.")).toBeVisible();
  for (const [status, id] of Object.entries(others)) {
    // Step 1: neither control is offered.
    await page.goto(`/account/appointments/${id}`);
    await expect(page.getByTestId("booking-status")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reschedule…" }), status).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Cancel booking…" }), status).toHaveCount(0);
    // Step 2: replayed requests are refused; status and time unchanged.
    const before = await bookingRow(request, id);
    const r1 = await replay(page.request, cancelReq, forCancel, id);
    const r2 = await replay(page.request, moveReq, forMove, id);
    expect(await r1.text(), status).toContain("can't be changed online any more");
    expect(await r2.text(), status).toContain("can't be changed online any more");
    expect(await bookingRow(request, id), status).toEqual(before);
    expect((await paymentsOf(request, id)).map((p) => p.kind), status).toEqual(["deposit"]);
  }
});

test("TC-074 s2 — cust01 can't open cust02's booking B8, and a replayed cancel for it is refused", async ({ browser, request }) => {
  await at(request, 3 * 24 * HOUR);
  const e1 = `tc074-c1-${Date.now()}@example.test`;
  const e2 = `tc074-c2-${Date.now()}@example.test`;
  const c1 = await seedCustomer(request, e1);
  const c2 = await seedCustomer(request, e2);
  const own = await seedBooking(request, c1, { time: "08:00" });
  const b8 = await seedBooking(request, c2, { time: "12:00" });
  const u1 = await asUser(browser, e1);
  const res = await u1.page.goto(`/account/appointments/${b8}`);
  expect(res?.status()).toBe(404);
  await expect(u1.page.getByText("Cust")).toHaveCount(0);
  for (const doc of ["invoice", "receipt"]) expect((await u1.page.request.get(`/account/appointments/${b8}/${doc}`)).status()).toBe(404);
  await u1.page.goto(`/account/appointments/${own}`);
  await u1.page.getByRole("button", { name: "Cancel booking…" }).click();
  const req = await capture(u1.page, () => u1.page.getByRole("button", { name: "Yes, cancel this booking" }).click());
  await expect(u1.page.getByText("Your booking is cancelled.")).toBeVisible();
  const r = await replay(u1.page.request, req, own, b8);
  expect(await r.text()).toContain("This booking no longer exists.");
  expect(await bookingRow(request, b8)).toMatchObject({ status: "booked", date: D, startMin: min("12:00") });
  // The admin copies of B8's documents are refused to a customer (403) and to a visitor (401).
  for (const doc of ["invoice", "receipt"]) expect((await u1.page.request.get(`/admin/bookings/${b8}/${doc}`)).status()).toBe(403);
  const anon = await browser.newContext();
  for (const url of [`/admin/bookings/${b8}/invoice`, `/account/appointments/${b8}/invoice`]) expect((await anon.request.get(url, { maxRedirects: 0 })).status()).toBe(401);
  await anon.close();
  await u1.ctx.close();
});

test("TC-040 / TC-041 — the customer pays the $30 balance with a saved card and gets the invoice and receipt PDFs", async ({ page, request, browser }) => {
  await at(request, 3 * 24 * HOUR);
  const email = `tc040-${Date.now()}@example.test`;
  const cust = await seedCustomer(request, email);
  const id = await seedBooking(request, cust, { status: "ready" });
  await request.post("/api/test/saved-card", { data: { userId: cust, last4: "4242" } });
  const ev0 = await providerEvents(request);
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await page.goto(`/account/appointments/${id}`);
  // Step 1.
  await expect(page.getByTestId("detail-balance")).toHaveText("$30");
  await expect(page.getByTestId("invoice-status")).toHaveText("Outstanding");
  // Step 2.
  await expect(page.getByLabel("Visa ending 4242")).toBeChecked();
  await shot(page, "p6-customer-pay-balance");
  await page.getByRole("button", { name: "Pay $30 now" }).click();
  await expect(page.getByText("Payment confirmed: $30. Thank you.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("detail-balance")).toHaveText("$0");
  await expect(page.getByTestId("invoice-status")).toHaveText("Paid");
  // Step 3: one $30 charge to the card ending 4242.
  const ev = await eventsSince(request, ev0);
  expect(ev.map((e) => [e.kind, e.amountCents, e.cardLast4])).toEqual([["charge", 3000, "4242"]]);
  // Step 4: the admin's invoice is marked paid.
  const actx = await browser.newContext();
  const ap = await actx.newPage();
  await signInAdmin(ap, request);
  await ap.goto(`/admin/bookings/${id}`);
  await expect(ap.getByTestId("invoice-status")).toHaveText("Paid");
  const adminInv = await ap.request.get(`/admin/bookings/${id}/invoice`);
  expect(adminInv.headers()["content-type"]).toBe("application/pdf");
  expect((await adminInv.body()).toString("latin1")).toContain("(Status: PAID) Tj");
  await actx.close();
  // Step 5: the customer's invoice and receipt, as PDFs showing $80, $50 and $30.
  for (const doc of ["invoice", "receipt"]) {
    await expect(page.getByTestId(`${doc}-link`)).toBeVisible();
    const res = await page.request.get(`/account/appointments/${id}/${doc}`);
    expect(res.status(), doc).toBe(200);
    expect(res.headers()["content-type"], doc).toBe("application/pdf");
    const pdf = (await res.body()).toString("latin1");
    expect(pdf.startsWith("%PDF-"), doc).toBe(true);
    for (const amount of ["($80.00) Tj", "($50.00) Tj", "($30.00) Tj"]) expect(pdf, `${doc} ${amount}`).toContain(amount);
  }
  // TC-041, re-run after the balance payment: no card number anywhere.
  for (const text of ["4242424242424242", "4242 4242 4242 4242"]) expect((await (await request.get(`/api/test/search-db?text=${encodeURIComponent(text)}`)).json()).hits).toEqual([]);
});

test("TC-065 — admin records a cash balance, refunds $30 to the card, and the invoice state follows", async ({ page, request }) => {
  await at(request, 3 * 24 * HOUR);
  const id = await seedBooking(request, null, { status: "confirmed" }); // B7: $80, $50 card deposit
  await signInAdmin(page, request);
  await page.goto(`/admin/bookings/${id}`);
  const state = async (s: string, due: string) => {
    await expect(page.getByTestId("invoice-status")).toHaveText(s);
    await expect(page.getByTestId("detail-balance")).toHaveText(due);
  };
  // Row 1.
  await state("Outstanding", "$30");
  await shot(page, "p6-admin-payments");
  // Row 2: $30 cash.
  const pay = page.getByTestId("record-payment");
  await pay.getByLabel("Amount ($)").fill("30");
  await pay.getByLabel("Cash").check();
  await pay.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Payment recorded.")).toBeVisible();
  await page.reload();
  await state("Paid", "$0");
  // Row 3: $30 refund to the card.
  const ev0 = await providerEvents(request);
  const ref = page.getByTestId("refund-form");
  await ref.getByLabel("Amount ($)").fill("30");
  await ref.getByLabel("The card it was paid with").check();
  await ref.getByRole("button", { name: "Refund…" }).click();
  await ref.getByRole("button", { name: "Yes, refund" }).click();
  await expect(page.getByText("Refund recorded.")).toBeVisible();
  await page.reload();
  await state("Outstanding", "$30");
  expect((await eventsSince(request, ev0)).map((e) => [e.kind, e.amountCents])).toEqual([["refund", 3000]]);
});

test("TC-066 (D-02) — staff01 records $30 cash on their own Ready job; it's refused on another's job", async ({ browser, request }) => {
  await at(request, 3 * 24 * HOUR);
  const mine = await seedBooking(request, null, { status: "ready", time: "08:00" });
  const staff = await asUser(browser, "staff01@example.test", STAFF_PW);
  await staff.page.goto("/admin/jobs");
  const job = staff.page.locator(`.job-card[data-date="${D}"][data-start="08:00"]`);
  await expect(job.getByTestId("job-due")).toHaveText("To collect: $30");
  await job.getByText("Record a payment").click();
  await shot(staff.page, "p6-staff-job-pay");
  await job.getByLabel("Amount ($)").fill("30");
  await job.getByLabel("Cash").check();
  // Capture the request so it can be replayed for a job that isn't staff01's.
  const req = await capture(staff.page, () => job.getByRole("button", { name: "Record payment" }).click());
  await expect(job.getByText("Payment recorded.")).toBeVisible();
  expect((await paymentsOf(request, mine)).filter((p) => p.kind === "balance").map((p) => [p.amountCents, p.method])).toEqual([[3000, "cash"]]);
  await staff.page.reload();
  await expect(staff.page.locator(`.job-card[data-date="${D}"][data-start="08:00"]`).getByTestId("job-due")).toHaveText("Paid in full");
  // Not staff01's job: refused on the server, and nothing recorded.
  const staff02 = (await (await request.post("/api/test/staff", { data: { email: "staff02-p6@example.test", name: "Staff Two" } })).json()).id;
  const r = await request.post("/api/test/booking", { data: { customerId: null, serviceId: ids.serviceId, date: D, startMin: min("12:00"), status: "ready", assignedStaffId: staff02, payCents: 5000 } });
  const theirs = (await r.json()).id;
  const res = await replay(staff.page.request, req, mine, theirs);
  expect(await res.text()).toContain("You can only record payments for your own jobs.");
  expect((await paymentsOf(request, theirs)).map((p) => p.kind)).toEqual(["deposit"]);
  // Refunds stay admin only: staff can't open the booking page with the refund form.
  expect((await staff.page.goto(`/admin/bookings/${mine}`))?.status()).toBe(403);
  await staff.ctx.close();
});

test("TC-071 — the audit log shows admin01's booking move, price change and $10 cash payment", async ({ page, request }) => {
  await at(request, 3 * 24 * HOUR);
  const id = await seedBooking(request, null, { status: "confirmed" });
  const adminEmail = await signInAdmin(page, request);
  // Move B1 by one hour.
  await page.goto(`/admin/bookings/${id}`);
  await page.getByLabel("New start time").fill("11:00");
  await page.getByRole("button", { name: "Move booking" }).click();
  await expect(page.getByText("Booking moved.", { exact: false }).first()).toBeVisible();
  // Record a $10 cash payment.
  await page.reload();
  const pay = page.getByTestId("record-payment");
  await pay.getByLabel("Amount ($)").fill("10");
  await pay.getByLabel("Cash").check();
  await pay.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Payment recorded.")).toBeVisible();
  // Change the Exterior sedan price to $85, then put it back.
  await page.goto("/admin/services");
  await page.getByRole("link", { name: "Edit Exterior", exact: true }).click();
  await page.getByLabel("Sedan", { exact: true }).fill("85");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/admin\/services\?saved=/);
  await page.goto("/admin/audit");
  const log = page.locator("main table");
  for (const text of [/moved Wed, 27 Jan 2027 10:00 → Wed, 27 Jan 2027 11:00/, /\$10 cash payment recorded/, /Sedan \$80 → \$85/]) {
    const entry = log.getByRole("row").filter({ hasText: text }).first();
    await expect(entry).toBeVisible();
    await expect(entry).toContainText(adminEmail);
  }
  await page.goto("/admin/services");
  await page.getByRole("link", { name: "Edit Exterior", exact: true }).click();
  await page.getByLabel("Sedan", { exact: true }).fill("80");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/admin\/services\?saved=/);
});

test("TC-072 s4 — with a 48-hour cutoff and $20 fee, cancelling 36 hours before shows the $20 fee", async ({ page, request, browser }) => {
  const actx = await browser.newContext();
  const ap = await actx.newPage();
  await signInAdmin(ap, request);
  await ap.goto("/admin/settings");
  // FR-A16c: which provider is in use is shown; no key is.
  await expect(ap.getByTestId("provider-status")).toHaveText("The local test stand-in (development and testing only).");
  expect(await ap.content()).not.toMatch(/sk_(test|live)_/);
  await ap.getByLabel("Cancellation cutoff (hours)").fill("48");
  await ap.getByLabel("Late cancellation fee ($)").fill("20");
  await ap.getByRole("button", { name: "Save settings" }).click();
  await expect(ap.getByText(/saved/i).first()).toBeVisible();
  await actx.close();
  await at(request, 36 * HOUR);
  const email = `tc072-${Date.now()}@example.test`;
  const cust = await seedCustomer(request, email);
  const id = await seedBooking(request, cust);
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await page.goto(`/account/appointments/${id}`);
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await expect(page.getByTestId("cancel-terms")).toContainText("less than 48 hours");
  await expect(page.getByTestId("cancel-terms")).toContainText("a $20 late-cancellation fee");
});

test("D-23 — the admin sees what an admin cancel keeps and refunds, and can waive the fee", async ({ page, request }) => {
  await at(request, 12 * HOUR);
  const id = await seedBooking(request, null);
  await signInAdmin(page, request);
  await page.goto(`/admin/bookings/${id}`);
  await page.getByLabel("Reason").selectOption({ label: "No-show" });
  await expect(page.getByTestId("cancel-money")).toHaveText("$50 of the deposit is kept. Nothing to refund.");
  await page.getByLabel("Reason").selectOption("customer_request");
  await expect(page.getByTestId("cancel-money")).toHaveText("$25 of the deposit is kept. $25 is refunded to where it was paid.");
  await page.getByLabel("Waive the late-cancellation fee").check();
  await expect(page.getByTestId("cancel-money")).toHaveText("Nothing is kept. $50 is refunded to where it was paid.");
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await page.getByRole("button", { name: "Yes, cancel this booking" }).click();
  await expect(page.getByText("Booking cancelled. The time is free again. $50 refunded.")).toBeVisible();
  expect((await paymentsOf(request, id)).filter((p) => p.kind === "refund").map((p) => p.amountCents)).toEqual([5000]);
});

// Fixes from the Phase 6 independent review.

test("Review F-1 — when the card refund fails, the customer is told and the booking stays", async ({ page, request }) => {
  await at(request, 48 * HOUR);
  const email = `f1-${Date.now()}@example.test`;
  const cust = await seedCustomer(request, email);
  const id = await seedBooking(request, cust, { pay: false });
  await request.post("/api/test/payment", { data: { bookingId: id, kind: "deposit", cents: 5000, unrefundable: true } });
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await page.goto(`/account/appointments/${id}`);
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await page.getByRole("button", { name: "Yes, cancel this booking" }).click();
  await expect(page.getByText("We couldn't refund your card just now, so your booking has not been cancelled.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("booking-status")).toHaveText("Booked");
  expect((await paymentsOf(request, id)).map((p) => p.kind)).toEqual(["deposit"]);
  const audit = await rows<{ entityId: string; action: string }>(request, "audit");
  expect(audit.some((a) => a.entityId === id && a.action === "payment.refund_failed")).toBe(true);
});

test("Review F-4 — inside the cutoff with a $0 fee, the page doesn't claim it's outside the cutoff", async ({ page, request }) => {
  await request.post("/api/test/settings", { data: { cancelCutoffHours: 24, cancelFeeCents: 0 } });
  await at(request, 12 * HOUR);
  const email = `f4-${Date.now()}@example.test`;
  const cust = await seedCustomer(request, email);
  const id = await seedBooking(request, cust);
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await page.goto(`/account/appointments/${id}`);
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await expect(page.getByTestId("cancel-terms")).toHaveText("It's less than 24 hours before your appointment, but no fee applies. $50 will be refunded to your card.");
  await page.getByRole("button", { name: "Keep my booking" }).click();
  await page.getByRole("button", { name: "Reschedule…" }).click();
  await expect(page.getByTestId("reschedule-terms")).toHaveText("It's less than 24 hours before your appointment, but no fee applies.");
});

test("Review F-5 — an admin cancel page left open past the cutoff is refused, not settled differently", async ({ page, request }) => {
  // 10 minutes either side of the cutoff: a bigger jump would end the admin's session (D-10, 30 minutes idle).
  await at(request, 24 * HOUR + 10 * 60_000);
  const id = await seedBooking(request, null);
  await signInAdmin(page, request);
  await page.goto(`/admin/bookings/${id}`);
  await page.getByLabel("Reason").selectOption("customer_request");
  await expect(page.getByTestId("cancel-money")).toHaveText("Nothing is kept. $50 is refunded to where it was paid.");
  await at(request, 24 * HOUR - 10 * 60_000); // the cutoff passes while the page is open
  await page.getByRole("button", { name: "Cancel booking…" }).click();
  await page.getByRole("button", { name: "Yes, cancel this booking" }).click();
  await expect(page.getByText("The money for this cancellation has changed: now $25 kept and $25 refunded. Reload, check and try again.")).toBeVisible();
  expect((await bookingRow(request, id)).status).toBe("booked");
  expect((await paymentsOf(request, id)).map((p) => p.kind)).toEqual(["deposit"]);
});

