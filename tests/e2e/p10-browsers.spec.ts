import { test, expect, type Page } from "@playwright/test";
import { PW, seedUser, signInUi, setClock } from "./hooks";
import { addGalleryPairUi, fixtureImage, signInAdmin } from "./admin";

// TC-079 (NFR-4): in each browser, view the homepage, then TC-015 steps 1–6. This file runs in
// every Playwright project: bundled Chromium ("desktop-chromium") and the installed Google Chrome
// stable ("chrome-stable", channel "chrome"). Safari, Edge and Firefox aren't installed on this
// machine; see the Phase 10 report. Each project books its own day so the runs don't collide.

const PINNED = Date.parse("2027-02-15T12:00:00Z"); // Mon 15 Feb 2027, 07:00 in New York
const DAY: Record<string, string> = { "desktop-chromium": "2027-02-17", "chrome-stable": "2027-02-18" };

async function showWeek(page: Page, date: string) {
  await expect(page.locator(".wiz-days[data-week]")).toBeVisible();
  await expect(page.locator(`fieldset[data-date="${date}"]`)).toBeVisible();
}

test("TC-079 — the homepage works and a signed-in customer books and pays the deposit", async ({ page, request, browserName }, info) => {
  const project = info.project.name;
  const date = DAY[project];
  expect(date, `no day set for project ${project}`).toBeTruthy();
  const version = page.context().browser()!.version();
  info.annotations.push({ type: "browser", description: `${project}: ${browserName} ${version}` });
  const setup = await request.post("/api/test/booking-setup", { data: {} });
  expect(setup.ok(), await setup.text()).toBeTruthy();
  // The homepage shows the gallery only once a pair is published; add one if this database has none.
  if (!(await (await request.get("/")).text()).includes('id="gallery"')) {
    const admin = await page.context().browser()!.newContext();
    const ap = await admin.newPage();
    await signInAdmin(ap, request);
    await addGalleryPairUi(ap, { before: await fixtureImage("p10-before.jpg", "#5a2a2a"), after: await fixtureImage("p10-after.jpg", "#2a5a2a"), caption: "P10 pair" });
    await admin.close();
  }
  await setClock(request, { offsetMs: PINNED - Date.now() });
  try {
    // The homepage: every section is there and the before/after slider moves.
    await page.goto("/");
    // Every section the header links to is on the page (the FAQ shows only when questions exist).
    const targets = await page.getByRole("navigation", { name: "Sections", exact: true }).getByRole("link").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).hash));
    for (const id of ["#services", "#gallery", "#how-it-works", "#location"]) expect(targets).toContain(id);
    for (const h of targets) await expect(page.locator(`section${h}`)).toBeVisible();
    const frame = page.locator("#gallery .ba-frame").first();
    await frame.scrollIntoViewIfNeeded();
    const box = (await frame.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 20, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(frame).toHaveAttribute("data-pos", "0");

    // TC-015 steps 1–6, with this project's own customer and saved Civic.
    const email = `tc079-${project}@example.test`;
    await seedUser(request, email, "customer");
    await signInUi(page, email, PW);
    await page.waitForURL(/\/account$/);
    const [u] = await (await request.get(`/api/test/users?email=${encodeURIComponent(email)}`)).json();
    await request.post("/api/test/vehicle", { data: { ownerId: u.id, make: "Honda", model: "Civic", year: 2020, size: "sedan" } });
    // Step 1.
    await page.goto("/account");
    await page.getByRole("link", { name: "Book a detail" }).click();
    await expect(page).toHaveURL(/\/book$/);
    // Step 2.
    await page.getByLabel("2020 Honda Civic").check();
    await page.getByTestId("wiz-service-Exterior").click();
    await page.getByLabel(/Engine bay \(/).check();
    await expect(page.getByTestId("wiz-total")).toHaveText("$110");
    // Step 3.
    await page.getByLabel("Shop drop-off").check();
    await expect(page.getByLabel("Address")).toHaveCount(0);
    // Step 4.
    await showWeek(page, date);
    await page.locator(`fieldset[data-date="${date}"]`).getByLabel("10:00", { exact: true }).check();
    await page.getByRole("button", { name: "Continue to summary" }).click();
    await expect(page).toHaveURL(/\/book\/review\//);
    await expect(page.getByTestId("hold-timer")).toBeVisible();
    // Step 5.
    await expect(page.getByTestId("sum-total")).toHaveText("$110");
    await expect(page.getByTestId("sum-deposit")).toHaveText("$50");
    await expect(page.getByTestId("sum-balance")).toHaveText("$60");
    // Step 6.
    await page.getByRole("button", { name: "Pay $50 deposit" }).click();
    await expect(page).toHaveURL(/\/pay\/cs_test_/);
    await page.getByLabel("Card number").fill("4242 4242 4242 4242");
    await page.getByLabel("Expiry (MM / YY)").fill("12 / 30");
    await page.getByLabel("Security code").fill("987");
    await page.getByRole("button", { name: /^Pay \$/ }).click();
    await expect(page).toHaveURL(/\/book\/confirmed\//);
    await expect(page.getByTestId("booking-status")).toHaveText("Booked");
    const id = page.url().split("/book/confirmed/")[1];

    // Cleanup: cancel the booking (the deposit is refunded to the test card).
    await page.goto(`/account/appointments/${id}`);
    await page.getByRole("button", { name: "Cancel booking…" }).click();
    await page.getByRole("button", { name: "Yes, cancel this booking" }).click();
    await page.reload();
    await expect(page.getByTestId("booking-status")).toHaveText("Cancelled");
  } finally {
    await setClock(request, { offsetMs: 0 });
  }
});
