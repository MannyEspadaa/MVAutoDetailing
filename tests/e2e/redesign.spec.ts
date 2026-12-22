import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { setClock } from "./hooks";

// Fixes from the design review (critique of 14 Dec 2026), booking form and payment page:
// F17 the reason Continue did nothing shows where the customer is; F18 the form opens on a week
// with times; F20 a running summary with Continue stays in view, and a phone gets one row of times
// per day; F23 "Change something" keeps the booking; F28 the deposit terms sit above Pay.
// The server clock is pinned to Monday 1 March 2027, 07:00 New York. Runs after p9.spec.ts.

const PINNED = Date.parse("2027-03-01T12:00:00Z");
let ids: { serviceId: string };

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const r = await request.post("/api/test/booking-setup", { data: {} });
  expect(r.ok(), await r.text()).toBeTruthy();
  ids = await r.json();
  await setClock(request, { offsetMs: PINNED - Date.now() });
});
test.afterAll(async ({ request }) => {
  await setClock(request, { offsetMs: 0 });
});

const day = (page: Page, date: string) => page.locator(`fieldset[data-date="${date}"]`);

async function vehicleAndService(page: Page) {
  await page.goto("/book");
  await page.getByLabel("Make").fill("Skoda");
  await page.getByLabel("Model").fill("Octavia");
  await page.getByLabel("Sedan", { exact: true }).check();
  await page.getByTestId("wiz-service-Exterior").click();
}

async function nextWeek(page: Page) {
  const shown = await page.locator(".wiz-days[data-week]").getAttribute("data-week");
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.locator(`.wiz-days[data-week]:not([data-week="${shown}"])`)).toBeVisible();
}

test("F17 — Continue with something missing says what, in that step, and takes the customer there", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await vehicleAndService(page);
  const bar = page.getByTestId("wiz-bar");
  await expect(bar).toContainText("Exterior");
  await expect(bar).toContainText("Still to choose: where, date and time");
  await bar.getByRole("button", { name: "Continue to summary" }).click();
  const where = page.locator("fieldset.wiz-step", { has: page.getByText("3. Where") });
  await expect(where.getByRole("alert")).toHaveText("Choose shop drop-off or mobile service.");
  await expect(where).toBeFocused();
  await expect(where.getByRole("alert")).toBeInViewport();
  // Its heading is not hidden behind the sticky header.
  const header = (await page.locator("header.site-header").boundingBox())!;
  await expect.poll(async () => (await where.locator("legend").boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height);
  await page.waitForTimeout(600); // the smooth scroll has ended
  expect((await where.locator("legend").boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height);
  // Every step still missing says so (here Where, and Date and time below it).
  await expect(page.locator(".wiz-step-error")).toHaveCount(2);
  await page.getByLabel("Shop drop-off").check();
  await expect(where.getByRole("alert")).toHaveCount(0);
  await expect(bar).toContainText("Still to choose: date and time");
});

test("F20 — the summary bar with Continue stays on screen, and a phone gets one sideways row of times per day", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await vehicleAndService(page);
  await page.getByLabel("Shop drop-off").check();
  const d = day(page, "2027-03-02");
  await expect(d.locator(".time-chip").first()).toBeAttached();
  // One row: every time on the day sits at the same height, and the row scrolls sideways.
  const tops = await d.locator(".time-chip").evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().top)))]);
  expect(tops).toHaveLength(1);
  expect(await d.locator(".wiz-times").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  // Halfway down the form, the bar and its button are still at the bottom of the screen.
  await d.scrollIntoViewIfNeeded();
  const button = page.getByRole("button", { name: "Continue to summary" });
  await expect(button).toBeInViewport();
  const box = (await page.getByTestId("wiz-bar").boundingBox())!;
  expect(box.y + box.height).toBeGreaterThan(800 - 2);
  expect(box.y + box.height).toBeLessThanOrEqual(800 + 1);
  // Choosing a time puts it in the bar.
  // (Whichever time is first: other specs book some of this week.)
  const chip = d.locator(".time-chip").first();
  const time = (await chip.textContent())!.trim();
  await chip.click();
  await expect(d.getByLabel(time, { exact: true })).toBeChecked();
  await expect(page.getByTestId("wiz-bar")).toContainText(`2 Mar ${time}`);
  await expect(page.getByTestId("wiz-bar")).not.toContainText("Still to choose");
});

test("F23 and F28 — the payment page states the deposit terms, and Change something keeps every choice", async ({ page }) => {
  await vehicleAndService(page);
  await page.getByLabel("Shop drop-off").check();
  await nextWeek(page);
  await nextWeek(page);
  await day(page, "2027-03-17").getByLabel("13:00", { exact: true }).check();
  await page.getByLabel("Anything we should know?").fill("Roof box stays on");
  await page.getByRole("button", { name: "Continue to summary" }).click();
  await expect(page).toHaveURL(/\/book\/review\//);
  const holdId = page.url().split("/").pop()!;
  // F28: the real settings (24 hours, $25 fee, capped at the deposit), and where card details go.
  await expect(page.getByTestId("pay-terms")).toContainText("Cancel or move the booking up to 24 hours before and the deposit is refunded in full. Closer to the time, $25 of it is kept.");
  await expect(page.getByTestId("pay-terms")).toContainText("Card details are entered on the payment provider's page and never stored by us.");
  // F23
  await page.getByRole("link", { name: "Change something" }).click();
  await expect(page).toHaveURL(`/book?hold=${holdId}`);
  await expect(page.getByLabel("Make")).toHaveValue("Skoda");
  await expect(page.getByLabel("Model")).toHaveValue("Octavia");
  await expect(page.getByLabel("Sedan", { exact: true })).toBeChecked();
  await expect(page.locator(`input[type=radio][value="${ids.serviceId}"]`)).toBeChecked();
  await expect(page.getByLabel("Shop drop-off")).toBeChecked();
  await expect(page.getByLabel("Anything we should know?")).toHaveValue("Roof box stays on");
  await expect(page.locator(".wiz-days")).toHaveAttribute("data-week", "2027-03-15");
  // The held time is still offered to its holder, and still chosen.
  await expect(day(page, "2027-03-17").getByLabel("13:00", { exact: true })).toBeChecked();
  await expect(page.getByTestId("wiz-bar")).toContainText("17 Mar 13:00");
  // Change the time only; the summary follows.
  await day(page, "2027-03-17").getByLabel("14:00", { exact: true }).check();
  await page.getByRole("button", { name: "Continue to summary" }).click();
  await expect(page).toHaveURL(/\/book\/review\//);
  await expect(page.getByTestId("sum-when")).toContainText("17 Mar 2027");
  await expect(page.getByTestId("sum-when")).toContainText("14:00");
});

async function fillWeek(request: APIRequestContext, monday: number) {
  for (let d = monday; d <= monday + 5; d++)
    for (let s = 480; s <= 990; s += 120)
      await request.post("/api/test/booking", { data: { customerId: null, serviceId: ids.serviceId, date: `2027-03-${String(d).padStart(2, "0")}`, startMin: s } });
}

test("F18 — when this week is full the form opens on the first week with times, and says so", async ({ page, request }) => {
  await fillWeek(request, 1); // Mon 1 – Sat 6 March
  await vehicleAndService(page);
  await expect(page.locator(".wiz-days")).toHaveAttribute("data-week", "2027-03-08");
  await expect(page.getByRole("status").filter({ hasText: "is full, so this shows the first week with open times" })).toContainText("1 Mar 2027");
  await expect(day(page, "2027-03-08").getByLabel("08:00", { exact: true })).toBeAttached();
  // Going back shows the full week as it is, and the form doesn't jump away again.
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.locator(".wiz-days")).toHaveAttribute("data-week", "2027-03-01");
  await expect(page.getByText("No open times this week.")).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByText("No open times this week.")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "is full" })).toHaveCount(0);
});
