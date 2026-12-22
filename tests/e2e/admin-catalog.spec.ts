import sharp from "sharp";
import path from "node:path";
import { test, expect, type Page, type Request } from "@playwright/test";
import {
  addFaqUi,
  addGalleryPairUi,
  createAddOnUi,
  createServiceUi,
  fixtureImage,
  saveHoursUi,
  saveSettingsUi,
  serviceRow,
  signInAdmin,
  signInAs,
} from "./admin";

function card(page: Page, name: string) {
  return page.getByTestId(`service-${name}`);
}

test("TC-060 steps 1–2 — a new service with per-size prices appears on the homepage", async ({ page, request }) => {
  await signInAdmin(page, request);
  await createAddOnUi(page, { name: "Odor removal", price: "40", extraMin: "30" });
  await createServiceUi(page, {
    name: "Interior Deep Clean",
    duration: "120",
    prices: ["150", "170", "180", "190"],
    inclusions: ["vacuum", "steam"],
    addOns: ["Odor removal"],
    photo: await fixtureImage("int.jpg", "#3a5f7a"),
    photoAlt: "Clean car interior",
  });
  // Step 1: listed as Active.
  await expect(serviceRow(page, "Interior Deep Clean")).toContainText("Active");
  await expect(serviceRow(page, "Interior Deep Clean")).toContainText("$150");
  // Step 2: homepage services section.
  await page.goto("/");
  const c = card(page, "Interior Deep Clean");
  await expect(c.getByTestId("price")).toHaveText("$150");
  await expect(c.getByTestId("duration")).toHaveText("120 min");
  await expect(c.getByRole("list", { name: "Included in Interior Deep Clean" })).toContainText("vacuum");
  await expect(c.getByRole("list", { name: "Included in Interior Deep Clean" })).toContainText("steam");
  await expect(c.getByRole("list", { name: "Add-ons for Interior Deep Clean" })).toContainText("Odor removal");
  const photo = c.getByRole("img", { name: "Clean car interior" });
  // Lazy-loaded: the services section sits below the scroll film, so bring it into view first.
  await photo.scrollIntoViewIfNeeded();
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  // Step 3 (wizard, SUV $170, slots fit 120 min) is Phase 4.
});

test("TC-061 — a hidden service disappears from the homepage", async ({ page, request }) => {
  await signInAdmin(page, request);
  await createServiceUi(page, { name: "Hide Me 061", duration: "60", prices: ["50", "60", "70", "80"] });
  await page.goto("/");
  await expect(card(page, "Hide Me 061")).toBeVisible();
  // Step 1: set Hidden.
  await page.goto("/admin/services");
  await page.getByRole("button", { name: "Hide Hide Me 061" }).click();
  await expect(serviceRow(page, "Hide Me 061")).toContainText("Hidden");
  // Step 2: gone from the homepage (wizard part: Phase 4).
  await page.goto("/");
  await expect(card(page, "Hide Me 061")).toHaveCount(0);
  await expect(page.locator("#main")).not.toContainText("Hide Me 061");
  // Cleanup: Active again.
  await page.goto("/admin/services");
  await page.getByRole("button", { name: "Show Hide Me 061" }).click();
  await expect(serviceRow(page, "Hide Me 061")).toContainText("Active");
});

test("PT-06 (service card part) — an add-on is created, edited, and shown on the card", async ({ page, request }) => {
  await signInAdmin(page, request);
  await createAddOnUi(page, { name: "Wax PT06", price: "25", extraMin: "15" });
  await createServiceUi(page, { name: "Wash PT06", duration: "60", prices: ["40", "50", "60", "70"], addOns: ["Wax PT06"] });
  await page.goto("/");
  await expect(card(page, "Wash PT06").getByRole("list", { name: "Add-ons for Wash PT06" })).toContainText("Wax PT06 +$25");
  await page.goto("/admin/add-ons");
  await page.getByRole("link", { name: "Edit Wax PT06" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Edit Wax PT06" })).toBeVisible();
  await page.getByLabel("Price (USD)").fill("27.50");
  await page.getByLabel("Extra time (minutes)").fill("20");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/admin\/add-ons\?saved=1$/);
  await expect(page.getByRole("row", { name: /Wax PT06/ })).toContainText("$27.50");
  await expect(page.getByRole("row", { name: /Wax PT06/ })).toContainText("20 min");
  await page.goto("/");
  await expect(card(page, "Wash PT06").getByRole("list", { name: "Add-ons for Wash PT06" })).toContainText("Wax PT06 +$27.50");
});

test("UC-13 validation — a bad price is refused and the form keeps what was typed", async ({ page, request }) => {
  await signInAdmin(page, request);
  await page.goto("/admin/services/new");
  await page.getByLabel("Service name").fill("Typo Service");
  await page.getByLabel("Duration (minutes)").fill("90");
  await page.getByLabel("Sedan", { exact: true }).fill("80");
  await page.getByLabel("SUV", { exact: true }).fill("abc");
  await page.getByRole("button", { name: "Save service" }).click();
  await expect(page.locator(".form-error")).toContainText("Fix the highlighted fields.");
  await expect(page.locator("#f-price_suv-err")).toContainText("Enter a price for SUV");
  await expect(page.getByLabel("Service name")).toHaveValue("Typo Service");
  await expect(page.getByLabel("Sedan", { exact: true })).toHaveValue("80");
});

test("Review F-1 / F-7 — a rejected form keeps no upload, and an iPhone HEIC photo is refused", async ({ page, request }) => {
  const mediaCount = async () => ((await (await request.get("/api/test/media")).json()) as { count: number }).count;
  await signInAdmin(page, request);
  const before = await mediaCount();
  // Service form with a valid photo but a bad price.
  await page.goto("/admin/services/new");
  await page.getByLabel("Service name").fill("Orphan Check");
  await page.getByLabel("Duration (minutes)").fill("60");
  for (const s of ["Sedan", "SUV", "Truck"]) await page.getByLabel(s, { exact: true }).fill("50");
  await page.getByLabel("Photo", { exact: true }).setInputFiles(await fixtureImage("orphan.jpg", "#445566"));
  await page.getByLabel("Photo description").fill("Test photo");
  await page.getByRole("button", { name: "Save service" }).click();
  await expect(page.locator("#f-price_van-err")).toBeVisible();
  // Settings form with a valid logo but a bad phone number.
  await page.goto("/admin/settings");
  await page.getByLabel(/^(Replace logo|Logo)$/).setInputFiles(await fixtureImage("orphan-logo.png", "#d7141a", 200, 60));
  await page.getByLabel("Business phone", { exact: true }).fill("call me");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.locator("#f-phone-err")).toBeVisible();
  expect(await mediaCount()).toBe(before);
  // HEIC (HEVC) logo refused with a message, nothing stored.
  await page.goto("/admin/settings");
  await page.getByLabel(/^(Replace logo|Logo)$/).setInputFiles(path.resolve(import.meta.dirname, "../fixtures/hevc-photo.heic"));
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.locator("#f-logo-err")).toContainText("HEIC");
  expect(await mediaCount()).toBe(before);
});

test("TC-072 steps 1–2 — business name and logo show on the homepage", async ({ page, request }) => {
  await signInAdmin(page, request);
  await saveSettingsUi(page, { name: "Test Detail Co", logo: await fixtureImage("logo-test.png", "#d7141a", 300, 80) });
  await page.goto("/");
  const logo = page.getByRole("link", { name: "Test Detail Co, home" });
  await expect(logo).toBeVisible();
  const img = logo.locator("img");
  // Served as the 320 px WebP/AVIF copy since Phase 9 (NFR-2); a 300 px logo is not enlarged.
  await expect(img).toHaveAttribute("src", /^\/media\/[0-9a-f-]{36}\?w=320&f=webp$/);
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(300);
  expect(await img.evaluate((i: HTMLImageElement) => i.currentSrc)).toMatch(/\?w=320&f=(avif|webp)$/);
  // The name is no longer repeated over the homepage film (design review F2): the logo carries it.
  // Steps 3–4 (deposit $40, 48 h cutoff, $20 fee) are Phases 4 and 6.
});

test("TC-068 — content edits appear on the homepage without code changes", async ({ page, request }) => {
  await signInAdmin(page, request);
  // Row 1: the headline, now over the film's opening screen. Row 2 (the hero photo) was retired
  // when the film became the first screen (owner's choice after the design review).
  await page.goto("/admin/content");
  await page.getByLabel("Headline").fill("Test headline 01");
  await expect(page.getByLabel(/hero image/i)).toHaveCount(0);
  await page.getByRole("button", { name: "Save headline" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Headline saved." })).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Test headline 01");
  await expect(page.getByTestId("film-intro").getByRole("heading", { level: 1 })).toBeVisible();

  // Row 3: gallery pair before-04 / after-04.
  await addGalleryPairUi(page, {
    before: await fixtureImage("before-04.jpg", "#7a3a3a"),
    after: await fixtureImage("after-04.jpg", "#3a7a4a"),
    caption: "Pair 04",
  });
  // Row 4: FAQ.
  await addFaqUi(page, "Test question?", "Test answer.");
  // Row 5: cancellation policy.
  await page.goto("/admin/content");
  await page.getByLabel("Cancellation policy").fill("Test policy");
  await page.getByRole("button", { name: "Save policies" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Policies saved." })).toBeVisible();
  // Row 6: Saturday 9:00–14:00 (other days set so the expected line is unambiguous).
  await saveHoursUi(page, {
    Monday: ["08:00", "18:00"],
    Tuesday: ["08:00", "18:00"],
    Wednesday: ["08:00", "18:00"],
    Thursday: ["08:00", "18:00"],
    Friday: ["08:00", "18:00"],
    Saturday: ["09:00", "14:00"],
    Sunday: "closed",
  });

  await page.goto("/");
  await expect(page.locator("#gallery figure").filter({ hasText: "Pair 04" })).toBeVisible();
  await expect(page.locator("#faq")).toContainText("Test question?");
  for (const where of ["location-hours", "footer-hours"]) {
    await expect(page.getByTestId(where).locator("div").filter({ hasText: "Sat" })).toHaveText(/Sat\s*9:00–14:00/);
  }
  await page.goto("/policies/cancellation");
  await expect(page.getByRole("heading", { name: "Cancellation policy" })).toBeVisible();
  await expect(page.locator("article")).toContainText("Test policy");
});

// TC-073, rows "Service prices" and "Business settings". Requests are captured from a real admin
// session and replayed with staff01's session (and with none).
async function capture(page: Page, submit: () => Promise<void>): Promise<Request> {
  const [req] = await Promise.all([
    page.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]),
    submit(),
  ]);
  return req;
}

async function replay(ctx: { post: (url: string, o: object) => Promise<{ status(): number }> }, req: Request) {
  const h = await req.allHeaders();
  const headers: Record<string, string> = {};
  for (const k of ["next-action", "content-type", "next-router-state-tree", "accept"]) if (h[k]) headers[k] = h[k];
  return ctx.post(req.url(), { headers, data: req.postDataBuffer() ?? Buffer.alloc(0), maxRedirects: 0 });
}

test("TC-073 — staff are refused pricing and business settings, in the interface and on the server", async ({ page, request, browser }) => {
  await signInAdmin(page, request);
  await createServiceUi(page, { name: "Exterior 073", duration: "90", prices: ["80", "100", "110", "120"] });
  await saveSettingsUi(page, { name: "Name Before 073" });

  // Capture a price change (sedan 80 → 95) and a settings save, then put both back.
  await page.goto("/admin/services");
  await page.getByRole("link", { name: "Edit Exterior 073" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Edit Exterior 073" })).toBeVisible();
  const editUrl = page.url();
  await page.getByLabel("Sedan", { exact: true }).fill("95");
  const priceReq = await capture(page, () => page.getByRole("button", { name: "Save changes" }).click());
  await expect(page).toHaveURL(/\/admin\/services\?saved=/);
  await page.goto(editUrl);
  await page.getByLabel("Sedan", { exact: true }).fill("80");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(serviceRow(page, "Exterior 073")).toContainText("$80");

  await page.goto("/admin/settings");
  await page.getByLabel("Business name", { exact: true }).fill("Hijacked 073");
  const settingsReq = await capture(page, () => page.getByRole("button", { name: "Save settings" }).click());
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  await saveSettingsUi(page, { name: "Name Before 073" });

  // Step 1: staff01 sees neither area in the navigation, and direct addresses are refused.
  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  await signInAs(staff, request, "staff");
  const nav = staff.getByRole("navigation", { name: "Staff" });
  await expect(nav).toBeVisible();
  for (const label of ["Services", "Add-ons", "Business settings", "Site content", "Gallery"]) {
    await expect(nav.getByRole("link", { name: label })).toHaveCount(0);
  }
  for (const path of ["/admin/services", "/admin/settings", new URL(editUrl).pathname]) {
    const res = await staff.goto(path);
    expect(res?.status(), path).toBe(403);
    await expect(staff.locator("body")).not.toContainText("$80");
  }

  // Step 2: replayed requests are refused by the server.
  expect((await replay(staffCtx.request, priceReq)).status()).toBe(403);
  expect((await replay(staffCtx.request, settingsReq)).status()).toBe(403);
  const anon = await browser.newContext();
  expect((await replay(anon.request, priceReq)).status()).toBe(401);
  expect((await replay(anon.request, settingsReq)).status()).toBe(401);
  await anon.close();
  await staffCtx.close();

  // ...and, as admin, the data is unchanged.
  await page.goto("/admin/services");
  await expect(serviceRow(page, "Exterior 073")).toContainText("$80");
  await expect(serviceRow(page, "Exterior 073")).not.toContainText("$95");
  await page.goto("/admin/settings");
  await expect(page.getByLabel("Business name", { exact: true })).toHaveValue("Name Before 073");

  // Step 3: admin opens each area.
  for (const [path, heading] of [
    ["/admin/services", "Services"],
    ["/admin/add-ons", "Add-ons"],
    ["/admin/settings", "Business settings"],
  ] as const) {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
  // Revenue reports row: Phase 8.
});
