import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { PW, seedUser, mailbox, signInUi, setClock } from "./hooks";
import { fixtureImage, signInAdmin } from "./admin";
import { bookViaUi, capture, replay } from "./wizard";

// Phase 7: job board, live progress, service history, reviews, templates and notifications.
// These tests use their own week (1–6 February 2027) and empty those days first, because the
// whole browser suite shares one database. Jobs are "today" on D, Wednesday 3 February.
const D = "2027-02-03";
const DAYS = ["2027-02-01", "2027-02-02", D, "2027-02-04", "2027-02-05", "2027-02-06"];
const HOUR = 3_600_000;
const D9 = Date.parse("2027-02-03T14:00:00Z"); // D 09:00 in New York (EST, UTC-5)
const STAFF_PW = "Staff-Passw0rd!1";
const CHECKLIST = ["Hand wash", "Wheels and tyres", "Windows", "Dry and finish"];
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
let ids: { serviceId: string; engineBayId: string; staffId: string };

test.beforeEach(async ({ request }) => {
  const r = await request.post("/api/test/booking-setup", { data: {} });
  expect(r.ok(), await r.text()).toBeTruthy();
  ids = await r.json();
  await request.post("/api/test/clear-day", { data: { dates: DAYS } });
  await request.post("/api/test/service-inclusions", { data: { serviceId: ids.serviceId, inclusions: CHECKLIST } });
  await setClock(request, { offsetMs: D9 - Date.now() });
});
test.afterEach(async ({ request }) => {
  await setClock(request, { offsetMs: 0 });
});

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
async function rows<T = Record<string, unknown>>(request: APIRequestContext, hook: string): Promise<T[]> {
  return (await request.get(`/api/test/${hook}`)).json();
}
async function userId(request: APIRequestContext, email: string) {
  const [u] = await (await request.get(`/api/test/users?email=${encodeURIComponent(email)}`)).json();
  return u.id as string;
}
type Booking = { id: string; status: string; totalCents: number };
const bookingRow = async (request: APIRequestContext, id: string) => (await rows<Booking>(request, "bookings")).find((b) => b.id === id)!;
async function seedCustomer(request: APIRequestContext, tag: string) {
  const email = `${tag}-${Date.now()}@example.test`;
  await seedUser(request, email, "customer");
  return { email, id: await userId(request, email) };
}
async function seedBooking(request: APIRequestContext, o: { customerId: string | null; status?: string; time?: string; date?: string; staffId?: string; vehicleId?: string; vehicleLabel?: string; pay?: boolean }) {
  const r = await request.post("/api/test/booking", {
    data: {
      customerId: o.customerId,
      serviceId: ids.serviceId,
      date: o.date ?? D,
      startMin: min(o.time ?? "10:00"),
      status: o.status ?? "confirmed",
      assignedStaffId: o.staffId ?? ids.staffId,
      vehicleId: o.vehicleId ?? null,
      vehicleLabel: o.vehicleLabel,
      payCents: o.pay === false ? undefined : 5000,
    },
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
const staff01 = (browser: Browser) => asUser(browser, "staff01@example.test", STAFF_PW);
async function uploadPhoto(page: Page, kind: "Before" | "After", file: string, color: string) {
  const form = page.getByTestId("photo-form");
  await form.getByLabel(kind, { exact: true }).check();
  await form.getByLabel(/^Photo \(JPEG/).setInputFiles(await fixtureImage(file, color));
  await form.getByRole("button", { name: "Upload photo" }).click();
  await expect(page.getByText(`${kind} photo added.`)).toBeVisible();
}
async function advance(page: Page, label: string, message: RegExp) {
  await page.getByTestId("job-status-form").getByRole("button", { name: label }).click();
  await expect(page.getByTestId("job-status-form")).toContainText(message);
}
/** Fetches an image as the signed-in page's user. */
async function imageStatus(page: Page, src: string) {
  const r = await page.request.get(src);
  return { status: r.status(), type: r.headers()["content-type"] };
}

// ---------------------------------------------------------------------------------------------

test("TC-047 — staff01 completes the 10:00 Exterior job; admin takes the $30 cash; invoice, one review request, history photos", async ({ browser, request }) => {
  const cust = await seedCustomer(request, "tc047");
  const civic = (await (await request.post("/api/test/vehicle", { data: { ownerId: cust.id, make: "Honda", model: "Civic", year: 2020, size: "sedan" } })).json()).id as string;
  const id = await seedBooking(request, { customerId: cust.id, vehicleId: civic });
  const s = await staff01(browser);
  // Step 1: today's jobs list the 10:00 booking with the Exterior checklist.
  await s.page.goto("/admin/jobs");
  const card = s.page.locator(".job-card", { has: s.page.locator(`a[href="/admin/jobs/${id}"]`) });
  await expect(card).toContainText("10:00 · Exterior");
  for (const item of CHECKLIST) await expect(card.getByTestId("job-checklist")).toContainText(item);
  await shot(s.page, "p7-job-board");
  await card.getByRole("link", { name: "Open job" }).click();
  await expect(s.page).toHaveURL(new RegExp(`/admin/jobs/${id}$`));
  // Step 2: before photo, In progress, customer notice.
  await uploadPhoto(s.page, "Before", "before-03.jpg", "#7a1c1c");
  await advance(s.page, "Mark In progress", /Status: In progress\. The customer has been told\./);
  await expect(s.page.getByTestId("job-status")).toHaveText("In progress");
  expect((await mailbox(request, cust.email)).filter((m) => m.template === "job_in_progress")).toHaveLength(1);
  // Step 3: every checklist item and the note.
  for (const item of CHECKLIST) await s.page.getByTestId("checklist-form").getByLabel(item).check();
  await s.page.getByRole("button", { name: "Save checklist" }).click();
  await expect(s.page.getByText("Checklist saved.")).toBeVisible();
  await s.page.getByLabel("Add a note for the team").fill("Scratch on rear bumper on arrival");
  await s.page.getByRole("button", { name: "Add note" }).click();
  await expect(s.page.getByTestId("job-updates")).toContainText("Scratch on rear bumper on arrival");
  await s.page.reload();
  for (const item of CHECKLIST) await expect(s.page.getByTestId("checklist-form").getByLabel(item)).toBeChecked();
  // Step 4: after photo, Ready for pickup, customer notice.
  await uploadPhoto(s.page, "After", "after-03.jpg", "#1c5a7a");
  await advance(s.page, "Mark Ready for pickup", /Status: Ready for pickup\./);
  await shot(s.page, "p7-job-page");
  const ready = (await mailbox(request, cust.email)).filter((m) => m.template === "job_ready");
  expect(ready.map((m) => m.subject)).toEqual(["Your 2020 Honda Civic is ready for pickup"]);
  // Staff can't complete it while $30 is due (D-18).
  await expect(s.page.getByTestId("job-status-form")).toContainText("$30 is still to pay. Record it below first.");
  await s.ctx.close();
  // Step 5: Admin records $30 cash and marks Completed.
  const a = await asAdmin(browser, request);
  await a.page.goto(`/admin/jobs/${id}`);
  const pay = a.page.getByTestId("record-payment");
  await pay.getByLabel("Amount ($)").fill("30");
  await pay.getByLabel("Cash").check();
  await pay.getByRole("button", { name: "Record payment" }).click();
  await expect(a.page.getByText("Payment recorded.")).toBeVisible();
  await expect(a.page.getByTestId("job-total")).toContainText("Paid in full");
  await advance(a.page, "Mark Completed", /Status: Completed\. The invoice has been sent\./);
  expect((await bookingRow(request, id)).status).toBe("completed");
  await a.ctx.close();
  // Step 6: the invoice arrives.
  const inv = (await mailbox(request, cust.email)).filter((m) => m.template === "invoice");
  expect(inv).toHaveLength(1);
  expect(inv[0].body).toContain("Status: Paid");
  expect(inv[0].body).toContain("Balance due: $0");
  // Step 7: clock +24 h; exactly one review request.
  await setClock(request, { advanceMs: 24 * HOUR });
  await request.post("/api/test/run-jobs");
  await request.post("/api/test/run-jobs");
  expect((await mailbox(request, cust.email)).filter((m) => m.template === "review_request")).toHaveLength(1);
  // Step 8: cust01's Civic history shows the booking with both photos.
  const c = await asUser(browser, cust.email);
  await c.page.goto("/account/garage");
  await c.page.getByRole("link", { name: "Service history for the 2020 Honda Civic" }).click();
  const hist = c.page.getByTestId("service-history");
  await expect(hist.locator("li[data-ref]")).toHaveCount(1);
  await expect(hist).toContainText("Exterior (Sedan)");
  const imgs = hist.locator("img");
  await expect(imgs).toHaveCount(2);
  for (const src of await imgs.evaluateAll((els) => els.map((e) => e.getAttribute("src")!))) expect(await imageStatus(c.page, src)).toEqual({ status: 200, type: "image/jpeg" });
  // Review F-3: each history entry links its invoice, and the link returns the PDF.
  const invLink = hist.getByRole("link", { name: "Invoice (PDF)" });
  await expect(invLink).toHaveAttribute("href", `/account/appointments/${id}/invoice`);
  const pdf = await c.page.request.get((await invLink.getAttribute("href"))!);
  expect([pdf.status(), pdf.headers()["content-type"], (await pdf.body()).subarray(0, 5).toString()]).toEqual([200, "application/pdf", "%PDF-"]);
  await shot(c.page, "p7-history");
  await c.ctx.close();
});

test("TC-038 — the customer's booking shows In progress and the before-02.jpg photo staff posted", async ({ browser, request }) => {
  const cust = await seedCustomer(request, "tc038");
  const id = await seedBooking(request, { customerId: cust.id });
  const s = await staff01(browser);
  await s.page.goto(`/admin/jobs/${id}`);
  await uploadPhoto(s.page, "Before", "before-02.jpg", "#444444");
  await advance(s.page, "Mark In progress", /Status: In progress/);
  await s.page.getByLabel("Add a note for the team").fill("Dent on driver door");
  await s.page.getByRole("button", { name: "Add note" }).click();
  await expect(s.page.getByText("Note added.")).toBeVisible();
  await s.ctx.close();
  const c = await asUser(browser, cust.email);
  await c.page.goto(`/account/appointments/${id}`);
  await expect(c.page.getByTestId("booking-status")).toHaveText("In progress");
  const progress = c.page.getByTestId("job-progress");
  await expect(progress).toContainText("In progress");
  const img = c.page.getByTestId("customer-photos-before").locator("img");
  await expect(img).toHaveCount(1);
  expect(await imageStatus(c.page, (await img.getAttribute("src"))!)).toEqual({ status: 200, type: "image/jpeg" });
  await expect(c.page.locator("body")).not.toContainText("Dent on driver door"); // team notes stay with the team
  await shot(c.page, "p7-customer-progress");
  // Another customer can't fetch the photo.
  const other = await seedCustomer(request, "tc038x");
  const o = await asUser(browser, other.email);
  expect((await imageStatus(o.page, (await img.getAttribute("src"))!)).status).toBe(404);
  await o.ctx.close();
  await c.ctx.close();
});

test("TC-050 — status only moves forward; Booked, Completed and Cancelled jobs refuse In progress, even by replayed request", async ({ browser, request }) => {
  const cust = await seedCustomer(request, "tc050");
  const confirmed = await seedBooking(request, { customerId: cust.id, time: "08:00" });
  const inProgress = await seedBooking(request, { customerId: cust.id, status: "in_progress", time: "10:00" });
  const booked = await seedBooking(request, { customerId: cust.id, status: "booked", time: "12:00" });
  const completed = await seedBooking(request, { customerId: cust.id, status: "completed", time: "14:00" });
  const cancelled = await seedBooking(request, { customerId: cust.id, status: "cancelled", time: "16:00" });
  const skip = await seedBooking(request, { customerId: cust.id, time: "17:30" });
  const s = await staff01(browser);
  // Confirmed → In progress: allowed (and captured for the replays below).
  await s.page.goto(`/admin/jobs/${confirmed}`);
  const req = await capture(s.page, () => s.page.getByRole("button", { name: "Mark In progress" }).click());
  await expect(s.page.getByTestId("job-status")).toHaveText("In progress");
  // In progress → Ready for pickup: allowed.
  await s.page.goto(`/admin/jobs/${inProgress}`);
  await advance(s.page, "Mark Ready for pickup", /Ready for pickup/);
  // Booked, Completed, Cancelled: no control on the page, and the replayed request is refused.
  await s.page.goto(`/admin/jobs/${booked}`);
  await expect(s.page.getByTestId("job-status-form").getByRole("button")).toHaveCount(0);
  await expect(s.page.getByText("This booking isn't confirmed yet.")).toBeVisible();
  for (const target of [booked, completed, cancelled]) {
    const r = await replay(s.page.request, req, [[confirmed, target]]);
    expect(r.status()).toBe(200);
    expect(await r.text()).not.toContain("Status: In progress");
  }
  // Skipping a step: a Confirmed job asked to go straight to Ready for pickup is refused and stays Confirmed.
  const skipped = await replay(s.page.request, req, [[confirmed, skip], ["in_progress", "ready"]]);
  expect(await skipped.text()).not.toContain("Status: Ready for pickup");
  expect((await bookingRow(request, skip)).status).toBe("confirmed");
  expect([(await bookingRow(request, booked)).status, (await bookingRow(request, completed)).status, (await bookingRow(request, cancelled)).status]).toEqual(["booked", "completed", "cancelled"]);
  await s.ctx.close();
});

test("TC-051 — staff01 sees J1 but not J2, and J2's address from staff02's session is refused", async ({ browser, request }) => {
  await request.post("/api/test/staff", { data: { email: "staff02@example.test", name: "Staff Two" } });
  const staff02Id = await userId(request, "staff02@example.test");
  const j1 = await seedBooking(request, { customerId: null, time: "10:00", vehicleLabel: "2021 Toyota Corolla" });
  const j2 = await seedBooking(request, { customerId: null, time: "14:00", staffId: staff02Id, vehicleLabel: "2018 Mazda 3" });
  // staff02's session: capture J2's address and a status request for it.
  const s2 = await asUser(browser, "staff02@example.test", STAFF_PW);
  await s2.page.goto("/admin/jobs");
  const j2Link = await s2.page.locator(`a[href="/admin/jobs/${j2}"]`).first().getAttribute("href");
  expect(j2Link).toBe(`/admin/jobs/${j2}`);
  await s2.page.goto(j2Link!);
  const j2Req = await capture(s2.page, () => s2.page.getByRole("button", { name: "Mark In progress" }).click());
  await expect(s2.page.getByTestId("job-status")).toHaveText("In progress");
  // Step 1: staff01's board lists J1, not J2.
  const s1 = await staff01(browser);
  await s1.page.goto("/admin/jobs");
  await expect(s1.page.locator(`a[href="/admin/jobs/${j1}"]`).first()).toBeVisible();
  await expect(s1.page.locator(`a[href="/admin/jobs/${j2}"]`)).toHaveCount(0);
  await expect(s1.page.locator("body")).not.toContainText("2018 Mazda 3");
  // Step 2: J2's address is refused with nothing about it shown.
  const res = await s1.page.goto(j2Link!);
  expect(res?.status()).toBe(403);
  await expect(s1.page.getByRole("heading", { name: "Access refused" })).toBeVisible();
  await expect(s1.page.locator("body")).not.toContainText("2018 Mazda 3");
  // A replayed status request for J2 with staff01's session is refused (403) and changes nothing.
  const r = await replay(s1.page.request, j2Req, [["in_progress", "ready"]]);
  expect(r.status()).toBe(403);
  expect((await bookingRow(request, j2)).status).toBe("in_progress");
  await s1.ctx.close();
  await s2.ctx.close();
});

test("TC-048 — Pet hair removal $40 goes to the customer at $120; approving makes the total $120 with $70 due", async ({ browser, request }) => {
  await request.post("/api/test/add-on", { data: { name: "Pet hair removal", cents: 4000 } });
  const cust = await seedCustomer(request, "tc048");
  const id = await seedBooking(request, { customerId: cust.id, status: "in_progress" });
  const s = await staff01(browser);
  await s.page.goto(`/admin/jobs/${id}`);
  await s.page.getByLabel("Add-on").selectOption({ label: "Pet hair removal (+$40, new total $120)" });
  await s.page.getByRole("button", { name: "Send to the customer to approve" }).click();
  await expect(s.page.getByText("Sent to the customer to approve. The total changes only if they approve.")).toBeVisible();
  expect((await bookingRow(request, id)).totalCents).toBe(8000); // not yet changed
  const mail = (await mailbox(request, cust.email)).filter((m) => m.template === "extra_work");
  expect(mail).toHaveLength(1);
  expect(mail[0].body).toContain("New total if you approve: $120 (now $80).");
  const c = await asUser(browser, cust.email);
  await c.page.goto(`/account/appointments/${id}`);
  await expect(c.page.getByTestId("extra-ask")).toContainText("goes from $80 to $120");
  await shot(c.page, "p7-extra-work-ask");
  await c.page.getByRole("button", { name: "Approve Pet hair removal" }).click();
  await expect(c.page.getByText("Approved. Your new total is $120.")).toBeVisible();
  expect((await bookingRow(request, id)).totalCents).toBe(12000);
  await s.page.reload();
  await expect(s.page.getByTestId("job-total")).toHaveText("Total $120 · To collect: $70");
  await expect(s.page.getByTestId("extra-list")).toContainText("Pet hair removal (+$40): Approved");
  await c.ctx.close();
  await s.ctx.close();
});

test("Review F-1 — with 10% tax, staff and the customer see the same new total the server stores ($88 → $132)", async ({ browser, request }) => {
  await request.post("/api/test/add-on", { data: { name: "Pet hair removal", cents: 4000 } });
  const cust = await seedCustomer(request, "f1tax");
  const id = await seedBooking(request, { customerId: cust.id, status: "in_progress" });
  await request.post("/api/test/booking-tax", { data: { id, taxRateBps: 1000 } });
  const s = await staff01(browser);
  await s.page.goto(`/admin/jobs/${id}`);
  await s.page.getByLabel("Add-on").selectOption({ label: "Pet hair removal (+$40, new total $132)" });
  await s.page.getByRole("button", { name: "Send to the customer to approve" }).click();
  await expect(s.page.getByText("Sent to the customer to approve.", { exact: false })).toBeVisible();
  const c = await asUser(browser, cust.email);
  await c.page.goto(`/account/appointments/${id}`);
  await expect(c.page.getByTestId("extra-ask")).toContainText("goes from $88 to $132");
  await c.page.getByRole("button", { name: "Approve Pet hair removal" }).click();
  await expect(c.page.getByText("Approved. Your new total is $132.")).toBeVisible();
  expect((await bookingRow(request, id)).totalCents).toBe(13200);
  await c.ctx.close();
  await s.ctx.close();
});

test("TC-049 (D-08) — the customer declines: add-on dropped, total stays $80, staff told, job continues", async ({ browser, request }) => {
  await request.post("/api/test/add-on", { data: { name: "Pet hair removal", cents: 4000 } });
  const cust = await seedCustomer(request, "tc049");
  const id = await seedBooking(request, { customerId: cust.id, status: "in_progress" });
  const s = await staff01(browser);
  await s.page.goto(`/admin/jobs/${id}`);
  await s.page.getByLabel("Add-on").selectOption({ label: "Pet hair removal (+$40, new total $120)" });
  await s.page.getByRole("button", { name: "Send to the customer to approve" }).click();
  await expect(s.page.getByText("Sent to the customer to approve.", { exact: false })).toBeVisible();
  const c = await asUser(browser, cust.email);
  await c.page.goto(`/account/appointments/${id}`);
  await c.page.getByRole("button", { name: "No thanks" }).click();
  await expect(c.page.getByText("Declined. Your total stays $80, and we'll carry on with the work you booked.")).toBeVisible();
  expect((await bookingRow(request, id)).totalCents).toBe(8000);
  const staffMail = (await mailbox(request, "staff01@example.test")).filter((m) => m.subject === "Extra work declined: Pet hair removal");
  expect(staffMail.length).toBeGreaterThan(0);
  await s.page.reload();
  await expect(s.page.getByTestId("extra-list")).toContainText("Declined");
  await advance(s.page, "Mark Ready for pickup", /Ready for pickup/); // the job continues
  await c.ctx.close();
  await s.ctx.close();
});

test("TC-042 — ratings 1 and 5 are saved, 0 and 6 (captured requests) are refused; nothing shows before approval", async ({ browser, request }) => {
  await request.post("/api/test/delete-reviews", { data: {} });
  const cust = await seedCustomer(request, "tc042");
  const [b1, b5, b0, b6] = await Promise.all(["08:00", "10:00", "12:00", "14:00"].map((time) => seedBooking(request, { customerId: cust.id, status: "completed", time })));
  const c = await asUser(browser, cust.email);
  const review = async (id: string, stars: string) => {
    await c.page.goto(`/account/appointments/${id}`);
    await c.page.getByTestId("review-form").getByLabel(stars, { exact: true }).check();
    await c.page.getByLabel("What did you think? (optional)").fill("Test review");
    return capture(c.page, () => c.page.getByRole("button", { name: "Send review" }).click());
  };
  const req = await review(b1, "1 star");
  await expect(c.page.getByText("Thank you for your review.", { exact: false })).toBeVisible();
  await review(b5, "5 stars");
  await expect(c.page.getByText("Thank you for your review.", { exact: false })).toBeVisible();
  await shot(c.page, "p7-review-sent");
  // 0 and 6: the form only offers 1–5, so the captured request is replayed with the value changed.
  for (const [id, value] of [[b0, "0"], [b6, "6"]] as const) {
    const r = await replay(c.page.request, req, [[b1, id], [/(name="(?:_?\d+_)?rating"\r\n\r\n)1(\r\n)/, `$1${value}$2`]]);
    expect(r.status()).toBe(200);
    expect(await r.text()).toContain("Choose a rating from 1 to 5 stars.");
  }
  const stored = await rows<{ bookingId: string; rating: number; status: string }>(request, "reviews");
  expect([b1, b5, b0, b6].map((id) => stored.find((r) => r.bookingId === id)?.rating ?? null)).toEqual([1, 5, null, null]);
  // Step 2: none is on the homepage before approval.
  await c.page.goto("/");
  await expect(c.page.locator("#reviews")).toHaveCount(0);
  await expect(c.page.locator("body")).not.toContainText("Test review");
  await c.ctx.close();
  await request.post("/api/test/delete-reviews", { data: {} });
});

test("TC-043 — no review for a Confirmed booking, and no second review; replayed attempts store nothing", async ({ browser, request }) => {
  await request.post("/api/test/delete-reviews", { data: {} });
  const cust = await seedCustomer(request, "tc043");
  const confirmed = await seedBooking(request, { customerId: cust.id, status: "confirmed", time: "08:00" });
  const done = await seedBooking(request, { customerId: cust.id, status: "completed", time: "12:00" });
  const c = await asUser(browser, cust.email);
  await c.page.goto(`/account/appointments/${done}`);
  await c.page.getByTestId("review-form").getByLabel("5 stars", { exact: true }).check();
  const req = await capture(c.page, () => c.page.getByRole("button", { name: "Send review" }).click());
  await expect(c.page.getByText("Thank you for your review.", { exact: false })).toBeVisible();
  // Step 1: the Confirmed booking offers no review, and a replayed one is refused.
  await c.page.goto(`/account/appointments/${confirmed}`);
  await expect(c.page.getByTestId("review-form")).toHaveCount(0);
  expect(await (await replay(c.page.request, req, [[done, confirmed], [/(name="(?:_?\d+_)?rating"\r\n\r\n)5/, "$14"]])).text()).toContain("You can review a booking once the job is completed.");
  // Step 2: the reviewed booking shows the review, not the form; a second attempt is refused.
  await c.page.goto(`/account/appointments/${done}`);
  await expect(c.page.getByTestId("my-review")).toContainText("You gave this job 5 stars.");
  await expect(c.page.getByTestId("review-form")).toHaveCount(0);
  expect(await (await replay(c.page.request, req, [[/(name="(?:_?\d+_)?rating"\r\n\r\n)5/, "$14"]])).text()).toContain("You've already reviewed this booking.");
  const stored = await rows<{ bookingId: string; rating: number }>(request, "reviews");
  expect(stored.filter((r) => r.bookingId === done).map((r) => r.rating)).toEqual([5]);
  expect(stored.filter((r) => r.bookingId === confirmed)).toEqual([]);
  await c.ctx.close();
  await request.post("/api/test/delete-reviews", { data: {} });
});

test("TC-005 — only approved reviews reach the homepage, with stars and the admin's reply", async ({ browser, request, page }) => {
  await request.post("/api/test/delete-reviews", { data: {} });
  const cust = await seedCustomer(request, "tc005");
  const data = [
    [5, "Spotless"],
    [4, "Good job"],
    [1, "Late"],
  ] as const;
  const reviewIds: string[] = [];
  for (const [i, [rating, text]] of data.entries()) {
    const b = await seedBooking(request, { customerId: cust.id, status: "completed", time: ["08:00", "10:00", "12:00"][i] });
    reviewIds.push((await (await request.post("/api/test/review", { data: { bookingId: b, customerId: cust.id, rating, text, authorName: "Casey S." } })).json()).id);
  }
  try {
    // Step 1: none shown before moderation.
    await page.goto("/");
    await expect(page.locator("#reviews")).toHaveCount(0);
    for (const [, text] of data) await expect(page.locator("body")).not.toContainText(text);
    // Step 2: approve R1; approve R2 and reply; hide R3.
    const a = await asAdmin(browser, request);
    await a.page.goto("/admin/reviews");
    const item = (i: number) => a.page.locator(`li[data-review="${reviewIds[i]}"]`);
    await item(0).getByRole("button", { name: "Approve" }).click();
    await expect(item(0).getByTestId("review-state")).toHaveText("Shown on the homepage");
    await item(1).getByRole("button", { name: "Approve" }).click();
    await expect(item(1).getByTestId("review-state")).toHaveText("Shown on the homepage");
    await item(1).getByLabel("Your reply (shown under the review)").fill("Thanks!");
    await item(1).getByRole("button", { name: "Save reply" }).click();
    await expect(item(1).getByText("Reply saved.")).toBeVisible();
    await item(2).getByRole("button", { name: "Hide" }).click();
    await expect(item(2).getByTestId("review-state")).toHaveText("Hidden");
    await shot(a.page, "p7-admin-reviews");
    await a.ctx.close();
    // Step 3: R1 5 stars; R2 4 stars with "Thanks!"; R3 not shown.
    await page.reload();
    const section = page.locator("#reviews");
    await expect(section).toBeVisible();
    const r1 = section.locator("li.review", { hasText: "Spotless" });
    const r2 = section.locator("li.review", { hasText: "Good job" });
    await expect(r1.getByRole("img", { name: "5 out of 5 stars" })).toBeVisible();
    await expect(r2.getByRole("img", { name: "4 out of 5 stars" })).toBeVisible();
    await expect(r2).toContainText("Thanks!");
    await expect(section).not.toContainText("Late");
    await expect(page.getByRole("navigation").first().getByRole("link", { name: "Reviews" })).toBeVisible();
    await shot(page, "p7-home-reviews");
  } finally {
    await request.post("/api/test/delete-reviews", { data: { ids: reviewIds } }); // "Delete R1 to R3 after the test"
  }
});

test("TC-045 — the notification centre lists a confirmation, a reminder and a promotion", async ({ browser, request }) => {
  const cust = await seedCustomer(request, "tc045");
  for (const [kind, subject] of [
    ["confirmation", "Booking confirmed: Exterior, Wed, 3 Feb 2027 at 10:00"],
    ["reminder", "Reminder: Exterior tomorrow, Wed, 3 Feb 2027 at 10:00"],
    ["promotion", "10% off interiors in February"],
  ])
    await request.post("/api/test/notification", { data: { userId: cust.id, kind, subject } });
  const c = await asUser(browser, cust.email);
  await c.page.getByRole("link", { name: "Notifications" }).click();
  const list = c.page.getByTestId("notifications");
  await expect(list.locator("li")).toHaveCount(3);
  for (const [kind, label] of [["confirmation", "Confirmation"], ["reminder", "Reminder"], ["promotion", "Promotion"]]) await expect(list.locator(`li[data-kind="${kind}"]`)).toContainText(label);
  await shot(c.page, "p7-notifications");
  await c.ctx.close();
});

test("PT-03b — with email off, booking sends no email, but the confirmation and reminder are in the notification centre", async ({ browser, request }) => {
  await setClock(request, { offsetMs: Date.parse("2027-02-01T12:00:00Z") - Date.now() }); // Mon 1 Feb 07:00
  const cust = await seedCustomer(request, "pt03b");
  const c = await asUser(browser, cust.email);
  await c.page.goto("/account/profile");
  await c.page.getByLabel("Email me about my bookings").uncheck();
  await c.page.getByRole("button", { name: "Save profile" }).click();
  await expect(c.page.getByText("Profile saved.")).toBeVisible();
  await bookViaUi(c.page, "2027-02-04", "11:00");
  await c.ctx.close();
  // The day before, at 11:00: the reminder job runs.
  await setClock(request, { offsetMs: Date.parse("2027-02-03T16:00:00Z") - Date.now() });
  await request.post("/api/test/run-jobs");
  expect(await mailbox(request, cust.email)).toEqual([]);
  const c2 = await asUser(browser, cust.email);
  await c2.page.goto("/account/notifications");
  const list = c2.page.getByTestId("notifications");
  await expect(list.locator('li[data-kind="confirmation"]')).toHaveCount(1);
  await expect(list.locator('li[data-kind="reminder"]')).toHaveCount(1);
  await list.locator('li[data-kind="confirmation"] summary').click();
  await expect(list.locator('li[data-kind="confirmation"]')).toContainText("Not emailed: email notifications are off in your profile.");
  await c2.ctx.close();
});

test("PT-05b — notes the customer wrote in the wizard are shown to the assigned staff member", async ({ browser, request }) => {
  // The wizard stores the note (PT-05a, Phase 4); here the stored note reaches the job board and page.
  const cust = await seedCustomer(request, "pt05b");
  const id = await seedBooking(request, { customerId: cust.id, date: "2027-02-04", time: "11:00" });
  await request.post("/api/test/booking-notes", { data: { id, notes: "Gate code 4411; dog in the yard" } });
  const s = await staff01(browser);
  await s.page.goto("/admin/jobs");
  await expect(s.page.locator(".job-card", { has: s.page.locator(`a[href="/admin/jobs/${id}"]`) })).toContainText("Customer notes: Gate code 4411; dog in the yard");
  await s.page.goto(`/admin/jobs/${id}`);
  await expect(s.page.locator(".job-customer-notes")).toHaveText("Customer notes: Gate code 4411; dog in the yard");
  await s.ctx.close();
});

test("TC-070 — TEMPLATE-TEST-01 added to all four templates reaches the confirmation, reminder, ready notice and review request", async ({ browser, request }) => {
  await request.post("/api/test/reset-templates", { data: {} });
  await setClock(request, { offsetMs: Date.parse("2027-02-01T12:00:00Z") - Date.now() }); // Mon 1 Feb 07:00
  try {
    const a = await asAdmin(browser, request);
    await a.page.goto("/admin/templates");
    for (const key of ["confirmation", "reminder", "ready", "review_request"]) {
      const sec = a.page.locator(`section[data-template="${key}"]`);
      const body = sec.getByLabel("Message");
      await body.fill(`${await body.inputValue()}\n\nTEMPLATE-TEST-01`);
      await sec.getByRole("button", { name: /^Save / }).click();
      await expect(sec.getByText("The next message uses it.", { exact: false })).toBeVisible();
    }
    await shot(a.page, "p7-templates");
    await a.ctx.close();
    const cust = await seedCustomer(request, "tc070");
    // Confirmation: completing a booking.
    const c = await asUser(browser, cust.email);
    await bookViaUi(c.page, "2027-02-04", "11:00");
    await c.ctx.close();
    const mails = async (t: string) => (await mailbox(request, cust.email)).filter((m) => m.template === t);
    expect((await mails("booking_confirmation"))[0].body).toContain("TEMPLATE-TEST-01");
    // Reminder: clock moved to 24 h before.
    await setClock(request, { offsetMs: Date.parse("2027-02-03T16:00:00Z") - Date.now() });
    await request.post("/api/test/run-jobs");
    expect((await mails("booking_reminder"))[0].body).toContain("TEMPLATE-TEST-01");
    // Ready for pickup: staff marks it.
    const job = await seedBooking(request, { customerId: cust.id, date: D, time: "14:00" });
    const s = await staff01(browser);
    await s.page.goto(`/admin/jobs/${job}`);
    await advance(s.page, "Mark In progress", /In progress/);
    await advance(s.page, "Mark Ready for pickup", /Ready for pickup/);
    await s.ctx.close();
    expect((await mails("job_ready"))[0].body).toContain("TEMPLATE-TEST-01");
    // Review request: job marked Completed, clock +24 h.
    const ad = await asAdmin(browser, request);
    await ad.page.goto(`/admin/jobs/${job}`);
    await ad.page.getByTestId("record-payment").getByLabel("Cash").check();
    await ad.page.getByTestId("record-payment").getByRole("button", { name: "Record payment" }).click();
    await expect(ad.page.getByText("Payment recorded.")).toBeVisible();
    await advance(ad.page, "Mark Completed", /Completed/);
    await ad.ctx.close();
    await setClock(request, { advanceMs: 24 * HOUR });
    await request.post("/api/test/run-jobs");
    expect((await mails("review_request"))[0].body).toContain("TEMPLATE-TEST-01");
  } finally {
    await request.post("/api/test/reset-templates", { data: {} }); // "Restore the templates"
  }
});
