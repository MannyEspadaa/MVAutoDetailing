import { test, expect, type Page } from "@playwright/test";
import { PW, seedUser, signInUi } from "./hooks";

// The owner's logo (15 Dec 2026): with no logo uploaded, the header shows the lion shield and the
// red "MV MOBILE DETAILING" lettering (shield only on phones), the footer shows the shield, and
// the browser tab uses it as the icon. Runs last (file name), as it clears the logo the earlier
// specs uploaded and renames the business.

test.describe.configure({ mode: "serial" });

const setSettings = async (page: Page, data: Record<string, unknown>) => {
  const r = await page.request.post("/api/test/settings", { data });
  expect(r.ok(), await r.text()).toBeTruthy();
};
const loaded = (page: Page, sel: string) =>
  page.locator(sel).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);

test("the header, footer and tab carry the owner's logo", async ({ page }) => {
  await setSettings(page, { logoMediaId: null, businessName: "MV Mobile Detailing" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const logo = page.getByRole("link", { name: "MV Mobile Detailing, home" });
  await expect(logo.locator(".brand-shield")).toBeVisible();
  await expect(logo.locator(".brand-word")).toBeVisible();
  expect(await loaded(page, "header .brand-shield")).toBe(true);
  expect(await loaded(page, "header .brand-word")).toBe(true);
  // 40 px tall, in proportion.
  const shield = (await logo.locator(".brand-shield").boundingBox())!;
  expect(Math.round(shield.height)).toBe(40);
  expect(shield.width).toBeGreaterThan(30);
  await expect(page).toHaveTitle(/^MV Mobile Detailing: /);
  await page.locator(".footer-shield").scrollIntoViewIfNeeded();
  await expect.poll(() => loaded(page, ".footer-shield")).toBe(true);
  // Tab and home-screen icons.
  const icon = await page.locator('link[rel="icon"]').first().getAttribute("href");
  expect((await page.request.get(icon!)).headers()["content-type"]).toContain("image/png");
  const apple = await page.locator('link[rel="apple-touch-icon"]').first().getAttribute("href");
  expect((await page.request.get(apple!)).ok()).toBe(true);
  // Other pages name the business in the tab title.
  await page.goto("/book");
  await expect(page).toHaveTitle(/\| MV Mobile Detailing$/);
});

test("the lettering is never cut off and no section link wraps, down to 1181 px", async ({ page }) => {
  for (const width of [1440, 1181]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.mouse.wheel(0, 400); // the header's Book now shows too
    await expect(page.locator("header .btn-primary")).toBeVisible();
    const m = await page.evaluate(() => {
      const word = document.querySelector("header .brand-word") as HTMLImageElement;
      const logo = document.querySelector("header .logo") as HTMLElement;
      const r = word.getBoundingClientRect();
      return {
        wordShown: r.width > 0,
        wordWhole: Math.abs(r.width / r.height - 500 / 29) < 0.3 && r.right <= logo.getBoundingClientRect().right + 0.5,
        oneLine: [...document.querySelectorAll(".section-nav a")].every((a) => a.getBoundingClientRect().height <= 44),
        noOverflow: document.documentElement.scrollWidth <= innerWidth,
      };
    });
    expect(m, `at ${width} px`).toEqual({ wordShown: true, wordWhole: true, oneLine: true, noOverflow: true });
  }
});

test("on a 360 px phone the header shows the shield alone and nothing overflows", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await expect(page.locator("header .brand-shield")).toBeVisible();
  await expect(page.locator("header .brand-word")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("after a rename the name shows as text, since the lettering would no longer match", async ({ page }) => {
  await setSettings(page, { businessName: "Another Name Detailing" });
  await page.goto("/");
  const logo = page.getByRole("link", { name: "Another Name Detailing, home" });
  await expect(logo.locator(".brand-shield")).toBeVisible();
  await expect(logo.locator(".brand-word")).toHaveCount(0);
  await expect(logo.locator(".brand-name")).toHaveText("Another Name Detailing");
  await setSettings(page, { businessName: "MV Mobile Detailing" });
});

// Admin dashboard (16 Dec 2026): flat dark panels after the owner's reference, company name across the top;
// the customer's account pages keep the light look.
test("the admin dashboard is dark panels with the company name at the top; customer pages stay light", async ({ page, request }) => {
  await setSettings(page, { businessName: "MV Mobile Detailing" });
  const admin = `brand-admin-${Date.now()}@example.test`;
  await seedUser(request, admin, "admin");
  await signInUi(page, admin, PW);
  await page.waitForURL(/\/admin$/);
  const bar = page.getByTestId("dash-brand");
  await expect(bar.getByRole("link", { name: "MV Mobile Detailing, view the website" })).toBeVisible();
  await expect(bar.locator(".brand-shield")).toBeVisible();
  await expect(bar.locator(".brand-word")).toBeVisible();
  expect(await bar.boundingBox().then((b) => b!.y)).toBe(0);
  const look = await page.evaluate(() => {
    const main = getComputedStyle(document.querySelector(".dash-main")!);
    return { root: getComputedStyle(document.querySelector(".dash-panels")!).backgroundColor, main: main.backgroundColor, text: main.color };
  });
  expect(look).toEqual({ root: "rgb(14, 14, 17)", main: "rgb(27, 27, 30)", text: "rgb(228, 225, 230)" });
  // The name stays at the top on a phone, with no sideways scrolling.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(bar.locator(".brand-word")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Same tabs as before, in the same order.
  await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link")).toHaveText([
    "Overview", "Calendar", "Bookings", "Customers", "Enquiries", "Job board", "Reports", "Services", "Add-ons", "Discount codes",
    "Site content", "Gallery", "Reviews", "Message templates", "Staff", "Availability", "Business settings", "Audit log",
    /Mailbox \(dev\)/, /Payments \(dev\)/,
  ]);
  await page.context().clearCookies();
  const cust = `brand-cust-${Date.now()}@example.test`;
  await seedUser(request, cust, "customer");
  await signInUi(page, cust, PW);
  await page.waitForURL(/\/account$/);
  await expect(page.getByTestId("dash-brand")).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".theme-dash")!).backgroundColor)).toBe("rgb(255, 255, 255)");
});
