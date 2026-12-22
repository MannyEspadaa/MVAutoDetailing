import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";
import { PW, mailbox, linkFrom, signInUi, setClock } from "./hooks";
import { signInAdmin } from "./admin";

// Phase 10 cross-feature run (plan P10): one story through every role, each step through the real
// pages. Guest books and pays the deposit → creates an account → admin confirms and assigns →
// staff runs the job → the balance is paid at pickup → job completed, invoice → review request →
// customer reviews → admin approves → the homepage shows it → the reports count the job.
// It uses its own week (5–11 April 2027), emptied first, because the suite shares one database.

const WEEK = ["2027-04-05", "2027-04-06", "2027-04-07", "2027-04-08", "2027-04-09", "2027-04-10", "2027-04-11"];
const D = "2027-04-07"; // Wednesday
const MON_7AM = Date.parse("2027-04-05T11:00:00Z"); // 07:00 New York (EDT)
const D_9AM = Date.parse("2027-04-07T13:00:00Z");
const STAFF_PW = "Staff-Passw0rd!1";
const EMAIL = `flow-${Date.now()}@example.test`;
const REVIEW = "Spotless inside and out. Booked online in a minute.";

async function rows<T>(request: APIRequestContext, hook: string): Promise<T[]> {
  return (await request.get(`/api/test/${hook}`)).json();
}
async function as(browser: Browser, email: string, password: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInUi(page, email, password);
  await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
  return { ctx, page };
}

test("P10 cross-feature — guest → account → admin confirm/assign → staff job → pay → review → moderation → homepage → reports", async ({ page, request, browser }) => {
  test.setTimeout(180_000);
  expect((await request.post("/api/test/booking-setup", { data: {} })).ok()).toBeTruthy();
  await request.post("/api/test/clear-day", { data: { dates: WEEK } });
  await setClock(request, { offsetMs: MON_7AM - Date.now() });
  try {
    // 1. A guest books from the homepage and pays the $50 deposit.
    await page.goto("/");
    await page.getByRole("link", { name: /^Book/ }).first().click();
    await expect(page).toHaveURL(/\/book$/);
    await page.getByLabel("Make").fill("Mazda");
    await page.getByLabel("Model").fill("3");
    await page.getByLabel("Sedan", { exact: true }).check();
    await page.getByTestId("wiz-service-Exterior").click();
    await page.getByLabel("Shop drop-off").check();
    await page.locator(`fieldset[data-date="${D}"]`).getByLabel("10:00", { exact: true }).check();
    await page.getByRole("button", { name: "Continue to summary" }).click();
    await expect(page).toHaveURL(/\/book\/review\//);
    await expect(page.getByTestId("sum-total")).toHaveText("$80");
    await page.getByLabel("Name", { exact: true }).fill("Jordan Lee");
    await page.getByLabel("Email", { exact: true }).fill(EMAIL);
    await page.getByLabel("Phone", { exact: true }).fill("+1 555 0110");
    await page.getByRole("button", { name: "Pay $50 deposit" }).click();
    await expect(page).toHaveURL(/\/pay\/cs_test_/);
    await page.getByLabel("Card number").fill("4242 4242 4242 4242");
    await page.getByLabel("Expiry (MM / YY)").fill("12 / 30");
    await page.getByLabel("Security code").fill("987");
    await page.getByRole("button", { name: /^Pay \$/ }).click();
    await expect(page).toHaveURL(/\/book\/confirmed\//);
    await expect(page.getByTestId("booking-status")).toHaveText("Booked");
    const id = page.url().split("/book/confirmed/")[1];

    // 2. The guest accepts the account offer, sets a password from the email and signs in.
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page.getByRole("status").filter({ hasText: "We've emailed you a link" })).toBeVisible();
    const offer = (await mailbox(request, EMAIL)).find((m) => m.template === "guest_account")!;
    await page.goto(linkFrom(offer.body, "/set-password"));
    await page.getByLabel("New password", { exact: true }).fill(PW);
    await page.getByRole("button", { name: /Change password|Set password|Save password/ }).click();
    await signInUi(page, EMAIL, PW);
    await page.waitForURL(/\/account$/);
    await page.goto(`/account/appointments/${id}`);
    await expect(page.getByTestId("booking-status")).toHaveText("Booked");

    // 3. Admin confirms the booking and assigns Staff One; the customer sees Confirmed.
    const admin = await browser.newContext();
    const a1 = await admin.newPage();
    await signInAdmin(a1, request);
    await a1.goto(`/admin/bookings/${id}`);
    await a1.getByRole("button", { name: "Confirm booking" }).click();
    await expect(a1.getByTestId("admin-status")).toHaveText("Confirmed");
    await a1.getByLabel("Assigned to").selectOption({ label: "Staff One" });
    await a1.getByRole("button", { name: "Save assignment" }).click();
    await expect(a1.getByTestId("admin-staff")).toHaveText("Staff One");
    await page.reload();
    await expect(page.getByTestId("booking-status")).toHaveText("Confirmed");
    await admin.close();
    // Days pass between the steps below; sessions end after 30 idle minutes (D-10), so each person
    // signs in again, as they would.
    const again = async () => {
      await signInUi(page, EMAIL, PW);
      await page.waitForURL(/\/account$/);
      await page.goto(`/account/appointments/${id}`);
    };

    // 4. On the day, Staff One works the job: In progress, then Ready for pickup.
    await setClock(request, { offsetMs: D_9AM - Date.now() });
    const s = await as(browser, "staff01@example.test", STAFF_PW);
    await s.page.goto("/admin/jobs");
    await s.page.locator(`a[href="/admin/jobs/${id}"]`).first().click();
    await s.page.getByTestId("job-status-form").getByRole("button", { name: "Mark In progress" }).click();
    await expect(s.page.getByTestId("job-status")).toHaveText("In progress");
    await again();
    await expect(page.getByTestId("booking-status")).toHaveText("In progress");
    await s.page.getByTestId("job-status-form").getByRole("button", { name: "Mark Ready for pickup" }).click();
    await expect(s.page.getByTestId("job-status-form")).toContainText(/Status: Ready for pickup\./);
    expect((await mailbox(request, EMAIL)).filter((m) => m.template === "job_ready")).toHaveLength(1);

    // 5. The $30 balance is paid at pickup (no saved card), recorded by Staff One; then Completed.
    await page.reload();
    await expect(page.getByText("You have $30 to pay. You can pay at pickup by card or cash.")).toBeVisible();
    const pay = s.page.getByTestId("record-payment");
    await pay.getByLabel("Amount ($)").fill("30");
    await pay.getByLabel("Cash").check();
    await pay.getByRole("button", { name: "Record payment" }).click();
    await expect(s.page.getByText("Payment recorded.")).toBeVisible();
    await s.page.getByTestId("job-status-form").getByRole("button", { name: "Mark Completed" }).click();
    await expect(s.page.getByTestId("job-status-form")).toContainText(/Status: Completed\./);
    await s.ctx.close();
    const inv = (await mailbox(request, EMAIL)).filter((m) => m.template === "invoice");
    expect(inv).toHaveLength(1);
    expect(inv[0].body).toContain("Balance due: $0");
    const ps = (await rows<{ bookingId: string; kind: string; amountCents: number }>(request, "payments")).filter((p) => p.bookingId === id);
    expect(ps.map((p) => p.amountCents).sort()).toEqual([3000, 5000]);

    // 6. A day later the review request goes out; the customer leaves 5 stars.
    await setClock(request, { advanceMs: 24 * 3_600_000 });
    await request.post("/api/test/run-jobs");
    expect((await mailbox(request, EMAIL)).filter((m) => m.template === "review_request")).toHaveLength(1);
    await again();
    await expect(page.getByTestId("booking-status")).toHaveText("Completed");
    await page.getByTestId("review-form").getByLabel("5 stars", { exact: true }).check();
    await page.getByLabel("What did you think? (optional)").fill(REVIEW);
    await page.getByRole("button", { name: "Send review" }).click();
    await expect(page.getByText("Thank you for your review.", { exact: false })).toBeVisible();

    // 7. Not on the homepage until the admin approves it; then shown.
    await page.goto("/");
    await expect(page.locator("body")).not.toContainText(REVIEW);
    const review = (await rows<{ id: string; bookingId: string }>(request, "reviews")).find((r) => r.bookingId === id)!;
    const admin2 = await browser.newContext();
    const ap2 = await admin2.newPage();
    await signInAdmin(ap2, request);
    const ap = ap2;
    await ap.goto("/admin/reviews");
    const item = ap.locator(`li[data-review="${review.id}"]`);
    await item.getByRole("button", { name: "Approve" }).click();
    await expect(item.getByTestId("review-state")).toHaveText("Shown on the homepage");
    await page.reload();
    await expect(page.locator("#reviews")).toContainText(REVIEW);

    // 8. The reports for that week count the job: $80 revenue, 1 completed, no cancellations.
    await ap.goto("/admin/reports");
    await ap.getByLabel("From").fill(WEEK[0]);
    await ap.getByLabel("To").fill(WEEK[6]);
    await ap.getByRole("button", { name: "Show reports" }).click();
    const fig = (name: string) => ap.getByTestId("report-summary").locator(`[data-figure="${name}"] dd`);
    await expect(fig("revenue")).toHaveText("$80");
    await expect(fig("completed")).toHaveText("1");
    await expect(fig("cancellation")).toHaveText("0 of 1 (0%)");
    await admin2.close();
  } finally {
    await setClock(request, { offsetMs: 0 });
  }
});
