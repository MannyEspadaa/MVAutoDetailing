import { expect, type Page, type Request } from "@playwright/test";

// Booking-wizard steps for specs after Phase 4 (the same steps as p4.spec.ts, which keeps its own copy).

function day(page: Page, date: string) {
  return page.locator(`fieldset[data-date="${date}"]`);
}
function mondayOf(date: string) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
async function showWeekOf(page: Page, date: string) {
  const target = mondayOf(date);
  const days = page.locator(".wiz-days[data-week]");
  for (let i = 0; i < 8; i++) {
    await expect(days).toBeVisible();
    const shown = await days.getAttribute("data-week");
    if (shown === target) break;
    await page.getByRole("button", { name: "Next week" }).click();
    await expect(page.locator(`.wiz-days[data-week]:not([data-week="${shown}"])`)).toBeVisible();
  }
  await expect(day(page, date)).toBeVisible();
}

/** A new sedan, Exterior, shop drop-off, the given day and time; pays the $50 deposit by card. */
export async function bookViaUi(page: Page, date: string, time: string, onStep: (step: string) => Promise<void> = async () => {}) {
  await page.goto("/book");
  await expect(page.getByRole("heading", { level: 1, name: "Book a detail" })).toBeVisible();
  const another = page.getByLabel("Another vehicle");
  if (await another.count()) await another.check();
  await page.getByLabel("Make").fill("Honda");
  await page.getByLabel("Model").fill("Civic");
  await page.getByLabel("Sedan", { exact: true }).check();
  await page.getByTestId("wiz-service-Exterior").click();
  await page.getByLabel("Shop drop-off").check();
  await showWeekOf(page, date);
  await day(page, date).getByLabel(time, { exact: true }).check();
  await onStep("choices");
  await page.getByRole("button", { name: "Continue to summary" }).click();
  await expect(page).toHaveURL(/\/book\/review\//);
  await onStep("summary");
  await page.getByRole("button", { name: /Pay \$\d+ deposit/ }).click();
  await expect(page).toHaveURL(/\/pay\/cs_test_/);
  await onStep("payment");
  await page.getByLabel("Card number").fill("4242 4242 4242 4242");
  await page.getByLabel("Expiry (MM / YY)").fill("12 / 30");
  await page.getByLabel("Security code").fill("123");
  await page.getByRole("button", { name: /^Pay \$/ }).click();
  await expect(page).toHaveURL(/\/book\/confirmed\//);
  await onStep("confirmed");
  return page.url().split("/book\/confirmed\/")[1];
}

/** Waits for the next server-action POST that `submit` causes, and returns it. */
export async function capture(page: Page, submit: () => Promise<void>): Promise<Request> {
  const [req] = await Promise.all([page.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]), submit()]);
  return req;
}

/** Replays a captured server-action request with text in its body swapped (ids, values). */
export async function replay(
  ctx: { post: (url: string, o: object) => Promise<{ status(): number; text(): Promise<string> }> },
  req: Request,
  swaps: [string | RegExp, string][],
) {
  const h = await req.allHeaders();
  const headers: Record<string, string> = {};
  for (const k of ["next-action", "content-type", "next-router-state-tree", "accept"]) if (h[k]) headers[k] = h[k];
  let body = (req.postDataBuffer() ?? Buffer.alloc(0)).toString("latin1");
  for (const [from, to] of swaps) body = typeof from === "string" ? body.split(from).join(to) : body.replace(from, to);
  return ctx.post(req.url(), { headers, data: Buffer.from(body, "latin1"), maxRedirects: 0 });
}
