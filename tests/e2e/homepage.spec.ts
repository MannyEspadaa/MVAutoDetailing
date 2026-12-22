import { test, expect, type Page, type Locator } from "@playwright/test";
import sharp from "sharp";
import {
  addFaqUi,
  addGalleryPairUi,
  createAddOnUi,
  createServiceUi,
  fixtureImage,
  saveHoursUi,
  saveSettingsUi,
  signInAdmin,
} from "./admin";

// Preconditions from TC-001–007 and TC-086/087, entered through the admin dashboard.
const BEFORE = "#c00000"; // before-01.jpg: solid red
const AFTER = "#0050c0"; // after-01.jpg: solid blue
const FAQ = [
  ["Do you work when it rains?", "Shop jobs go ahead in any weather. Mobile jobs move to the next dry slot at no charge."],
  ["How long does a detail take?", "From 90 minutes for an exterior wash to about 4 hours for a full detail."],
  ["What should I remove from the car?", "Take out valuables, child seats and anything loose in the boot."],
  ["How can I pay?", "Card online for the deposit; card or cash for the balance."],
] as const;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser, request }, testInfo) => {
  // About 15 admin form steps: give setup its own budget so a slow machine can't push it into TC-001 (review F-2).
  testInfo.setTimeout(240_000);
  const page = await browser.newPage();
  await page.route(/openstreetmap\.org/, (r) => r.fulfill({ contentType: "text/html", body: "<p>map</p>" }));
  await signInAdmin(page, request);
  await saveSettingsUi(page, {
    name: "Redline Detailing",
    phone: "+1 555 0100",
    address: "100 Test St",
    lat: "40.7128",
    lng: "-74.006",
    mobile: true,
    social: "Instagram | https://www.instagram.com/example\nFacebook | https://www.facebook.com/example",
  });
  await page.goto("/admin/content");
  await page.getByLabel("Headline").fill("Hand detailing for daily drivers");
  await page.getByLabel("One-line promise").fill("Book a slot online and pay the balance when you collect.");
  await page.getByRole("button", { name: "Save headline" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Headline saved." })).toBeVisible();
  await page.getByLabel("Cancellation policy").fill("Cancel more than 24 hours ahead for a full refund.");
  await page.getByLabel("Privacy policy").fill("We keep your name, phone and vehicle details to run your booking.");
  await page.getByLabel("Terms of service").fill("Prices include labour and products.");
  await page.getByRole("button", { name: "Save policies" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Policies saved." })).toBeVisible();
  await saveHoursUi(page, {
    Monday: ["08:00", "18:00"],
    Tuesday: ["08:00", "18:00"],
    Wednesday: ["08:00", "18:00"],
    Thursday: ["08:00", "18:00"],
    Friday: ["08:00", "18:00"],
    Saturday: ["08:00", "18:00"],
    Sunday: "closed",
  });
  for (const [q, a] of FAQ) await addFaqUi(page, q, a);
  // TC-002 / TC-003 services.
  await createAddOnUi(page, { name: "Engine bay", price: "30", extraMin: "30" });
  await createServiceUi(page, {
    name: "Exterior",
    duration: "90",
    prices: ["80", "100", "110", "120"],
    inclusions: ["hand wash", "tire shine"],
    addOns: ["Engine bay"],
  });
  await createServiceUi(page, { name: "Full detail", duration: "240", prices: ["220", "250", "270", "290"] });
  await createServiceUi(page, { name: "Paint correction", duration: "480", prices: ["600", "700", "750", "800"], active: false });
  // TC-004 pair.
  await addGalleryPairUi(page, {
    before: await fixtureImage("before-01.jpg", BEFORE),
    after: await fixtureImage("after-01.jpg", AFTER),
    caption: "Pair 01",
  });
  await page.close();
});

test.beforeEach(async ({ context }) => {
  // The map is a third-party frame; keep the suite off the network.
  await context.route(/openstreetmap\.org/, (r) => r.fulfill({ contentType: "text/html", body: "<p>map</p>" }));
});

async function inFirstScreen(page: Page, l: Locator) {
  await expect(l).toBeVisible();
  const box = (await l.boundingBox())!;
  const vh = page.viewportSize()!.height;
  expect(box.y, "starts on screen").toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, "ends within the first screen").toBeLessThanOrEqual(vh);
}

async function scrolledIntoView(page: Page, l: Locator) {
  await expect
    .poll(async () => {
      const b = await l.boundingBox();
      return b !== null && b.y >= 0 && b.y < page.viewportSize()!.height / 2;
    })
    .toBe(true);
}

test("TC-001 steps 1–4 — the film's first screen and the sticky header at 1440 × 900", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  // Step 1. Since the design review the film is the first screen (owner's choice), with the
  // headline, promise and the one Book now over its opening frame; the name is in the logo (F2).
  // The section is three screens of scrolling; its sticky stage is what fills the first screen.
  const film = page.getByTestId("detail-film").locator(".film-stage");
  await inFirstScreen(page, film);
  expect((await film.boundingBox())!.width).toBe(1440);
  const intro = page.getByTestId("film-intro");
  await inFirstScreen(page, intro.getByRole("heading", { level: 1, name: "Hand detailing for daily drivers" }));
  await inFirstScreen(page, page.getByText("Book a slot online and pay the balance when you collect."));
  await inFirstScreen(page, intro.getByRole("link", { name: "Book now" }));
  // Step 2. The header's Book now waits until the film's has gone, so the first screen has one (F3).
  const header = page.locator("header.site-header");
  await expect(header.getByRole("link", { name: "Redline Detailing, home" })).toBeVisible();
  const sections = header.getByRole("navigation", { name: "Sections", exact: true });
  for (const s of ["Services", "Before & after", "How it works", "Location & hours", "FAQ"]) await expect(sections.getByRole("link", { name: s })).toBeVisible();
  await expect(header.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(header.getByRole("link", { name: "Book now" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Book now" }).filter({ visible: true })).toHaveCount(1);
  // Step 3
  await page.mouse.wheel(0, 1800);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(1700);
  expect((await header.boundingBox())!.y).toBe(0);
  await expect(header.getByRole("link", { name: "Book now" })).toBeVisible();
  await expect(header.getByRole("link", { name: "Book now" })).toBeInViewport();
  await expect(intro).toHaveAttribute("inert", "");
  await expect(intro).toHaveCSS("opacity", "0");
  // Step 4
  await sections.getByRole("link", { name: "FAQ" }).click();
  await expect(page).toHaveURL(/#faq$/);
  await scrolledIntoView(page, page.getByRole("heading", { name: "Questions people ask us" }));
});

test("TC-001 steps 5–6 — at 360 × 800 the section links collapse into a menu", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  // Step 5
  await inFirstScreen(page, page.getByRole("link", { name: "Redline Detailing, home" }));
  await inFirstScreen(page, page.getByRole("heading", { level: 1, name: "Hand detailing for daily drivers" }));
  await inFirstScreen(page, page.getByText("Book a slot online and pay the balance when you collect."));
  await inFirstScreen(page, page.getByTestId("film-intro").getByRole("link", { name: "Book now" }));
  await expect(page.getByRole("navigation", { name: "Sections", exact: true })).toBeHidden();
  const menu = page.getByRole("button", { name: "Menu" });
  await inFirstScreen(page, menu);
  expect((await menu.boundingBox())!.x + (await menu.boundingBox())!.width, "menu button inside the screen").toBeLessThanOrEqual(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), "no sideways scrolling").toBeLessThanOrEqual(360);
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  // Step 6
  await menu.click();
  const list = page.getByRole("navigation", { name: "Sections (menu)" });
  for (const s of ["Services", "Before & after", "How it works", "Location & hours", "FAQ"]) await expect(list.getByRole("link", { name: s })).toBeVisible();
  await list.getByRole("link", { name: "Location & hours" }).click();
  await expect(page).toHaveURL(/#location$/);
  await expect(list).toBeHidden();
  await scrolledIntoView(page, page.getByRole("heading", { name: "Location & hours" }));
});

test("TC-002 — services list each active service with price, duration, inclusions and add-ons", async ({ page }) => {
  await page.goto("/");
  const services = page.locator("#services");
  // Step 1
  await expect(services.getByRole("heading", { name: "Exterior", exact: true })).toBeVisible();
  await expect(services.getByRole("heading", { name: "Full detail", exact: true })).toBeVisible();
  await expect(services).not.toContainText("Paint correction");
  // Step 2
  const ext = page.getByTestId("service-Exterior");
  await expect(ext.getByTestId("price")).toHaveText("$80");
  await expect(ext.getByTestId("duration")).toHaveText("90 min");
  const inc = ext.getByRole("list", { name: "Included in Exterior" });
  await expect(inc.getByRole("listitem")).toHaveText(["hand wash", "tire shine"]);
  await expect(ext.getByRole("list", { name: "Add-ons for Exterior" })).toContainText("Engine bay +$30");
  // Step 3
  const full = page.getByTestId("service-Full detail");
  await expect(full.getByTestId("price")).toHaveText("$220");
  await expect(full.getByTestId("duration")).toHaveText("240 min");
});

test("TC-003 — changing the vehicle type updates every service price without a reload", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 1));
  const price = page.getByTestId("service-Exterior").getByTestId("price");
  for (const [type, expected, full] of [
    ["Sedan", "$80", "$220"],
    ["SUV", "$100", "$250"],
    ["Truck", "$110", "$270"],
    ["Van", "$120", "$290"],
  ] as const) {
    await page.getByRole("radio", { name: type, exact: true }).check();
    await expect(price).toHaveText(expected);
    await expect(page.getByTestId("service-Full detail").getByTestId("price")).toHaveText(full);
  }
  expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload)).toBe(1);
});

/** Colour of the slider frame at 9 points across its middle row: "before", "after" or "?" each. */
async function frameColours(frame: Locator): Promise<string[]> {
  await frame.locator("img").first().evaluate((i: HTMLImageElement) => i.decode());
  const png = await frame.screenshot({ animations: "disabled" });
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const y = Math.floor(info.height * 0.6);
  const out: string[] = [];
  for (let k = 1; k <= 9; k++) {
    const x = Math.floor((info.width * k) / 10);
    const i = (y * info.width + x) * info.channels;
    const [r, , b] = [data[i], data[i + 1], data[i + 2]];
    out.push(r > 150 && b < 80 ? "before" : b > 150 && r < 80 ? "after" : "?");
  }
  return out;
}

test("TC-004 steps 1–2 — the before/after slider follows the mouse to both ends", async ({ page }) => {
  await page.goto("/#gallery");
  const fig = page.locator("#gallery figure").filter({ hasText: "Pair 01" });
  const frame = fig.locator(".ba-frame");
  await frame.scrollIntoViewIfNeeded();
  await expect(frame.locator(".ba-handle")).toBeAttached(); // step 1: handle shown
  const box = (await frame.boundingBox())!;
  const midY = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, midY);
  await page.mouse.down();
  await page.mouse.move(box.x - 20, midY, { steps: 8 });
  await page.mouse.up();
  await expect(frame).toHaveAttribute("data-pos", "0");
  expect(await frameColours(frame)).toEqual(Array(9).fill("after"));
  await page.mouse.move(box.x + 5, midY);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 20, midY, { steps: 8 });
  await page.mouse.up();
  await expect(frame).toHaveAttribute("data-pos", "100");
  expect(await frameColours(frame)).toEqual(Array(9).fill("before"));
});

test("TC-004 step 3 — the handle follows a finger at 360 × 800", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, screen: { width: 360, height: 800 }, hasTouch: true, isMobile: true });
  await ctx.route(/openstreetmap\.org/, (r) => r.fulfill({ contentType: "text/html", body: "<p>map</p>" }));
  const page = await ctx.newPage();
  await page.goto("/");
  const frame = page.locator("#gallery figure").filter({ hasText: "Pair 01" }).locator(".ba-frame");
  await frame.scrollIntoViewIfNeeded();
  const box = (await frame.boundingBox())!;
  const cdp = await ctx.newCDPSession(page);
  const touch = async (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: box.y + box.height / 2 }] });
  const drag = async (fromX: number, toX: number) => {
    await touch("touchStart", fromX);
    for (let k = 1; k <= 10; k++) await touch("touchMove", fromX + ((toX - fromX) * k) / 10);
    await touch("touchEnd");
  };
  await drag(box.x + box.width / 2, box.x + 1);
  await expect(frame).toHaveAttribute("data-pos", "0");
  expect(await frameColours(frame)).toEqual(Array(9).fill("after"));
  await drag(box.x + 2, box.x + box.width - 1);
  await expect(frame).toHaveAttribute("data-pos", "100");
  expect(await frameColours(frame)).toEqual(Array(9).fill("before"));
  await ctx.close();
});

test("TC-006 — information sections and footer show the business details", async ({ page }) => {
  await page.goto("/");
  // Step 1
  const stages = page.locator("#how-it-works ol > li h3");
  await expect(stages).toHaveText(["Choose a service", "Pick a time", "Drop off or mobile visit", "Drive away clean"]);
  // Step 2
  const loc = page.locator("#location");
  await expect(loc).toContainText("100 Test St");
  // D-27: nothing from the map provider until the visitor asks.
  await expect(loc.locator("iframe")).toHaveCount(0);
  await loc.getByRole("button", { name: "Show map" }).click();
  await expect(loc.locator("iframe.map")).toHaveAttribute("title", "Map showing 100 Test St");
  await expect(loc.locator("iframe.map")).toHaveAttribute("src", /openstreetmap\.org\/export\/embed\.html\?.*marker=40\.7128,-74\.006/);
  await expect(page.getByTestId("location-hours")).toContainText(/Mon–Sat\s*8:00–18:00/);
  await expect(page.getByTestId("mobile-service")).toHaveText("Mobile detailing available.");
  // Step 3
  const faq = page.locator("#faq");
  for (const [q, a] of FAQ) {
    await faq.getByText(q).click();
    await expect(faq.getByText(a)).toBeVisible();
  }
  // Step 4
  const footer = page.locator("footer.site-footer");
  await expect(footer.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", "https://www.instagram.com/example");
  await expect(footer.getByRole("link", { name: "Facebook" })).toHaveAttribute("href", "https://www.facebook.com/example");
  await expect(page.getByTestId("footer-hours")).toContainText(/Mon–Sat\s*8:00–18:00/);
  await expect(page.getByTestId("footer-hours")).toContainText(/Sun\s*Closed/);
  for (const [name, text] of [
    ["Cancellation policy", "Cancel more than 24 hours ahead"],
    ["Privacy policy", "We keep your name"],
    ["Terms of service", "Prices include labour"],
  ] as const) {
    await page.goto("/");
    await page.locator("footer.site-footer").getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page.locator("article")).toContainText(text);
  }
});

test("TC-007 — click-to-call and click-to-text use the business phone number (phone emulation)", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, screen: { width: 360, height: 800 }, hasTouch: true, isMobile: true });
  await ctx.route(/openstreetmap\.org/, (r) => r.fulfill({ contentType: "text/html", body: "<p>map</p>" }));
  const page = await ctx.newPage();
  await page.goto("/#location");
  const call = page.locator("#location").getByRole("link", { name: "Call +1 555 0100" });
  const text = page.locator("#location").getByRole("link", { name: "Text us" });
  await expect(call).toBeVisible();
  await expect(call).toHaveAttribute("href", "tel:+15550100");
  await expect(text).toHaveAttribute("href", "sms:+15550100");
  // A tel:/sms: tap is handed to the operating system, which an automated browser can't observe;
  // the check is that both links carry the business number in the dialable form.
  await ctx.close();
});

test("TC-086 — the privacy policy is reachable and no cookies are set before any choice", async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.route(/openstreetmap\.org/, (r) => r.fulfill({ contentType: "text/html", body: "<p>map</p>" }));
  const page = await ctx.newPage();
  // Step 2 first, with a clean cookie jar. D-27: no request may reach the map provider (or any
  // other site) before the visitor makes a choice.
  const offSite: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://localhost:3100/") && !r.url().startsWith("data:")) offSite.push(r.url());
  });
  await page.goto("/");
  await page.locator("footer").scrollIntoViewIfNeeded();
  expect(await ctx.cookies()).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe("");
  expect(offSite, "third-party requests before any choice").toEqual([]);
  await expect(page.getByRole("dialog")).toHaveCount(0); // no consent prompt: nothing to consent to
  // Step 1
  await page.locator("footer").getByRole("link", { name: "Privacy policy" }).click();
  await expect(page).toHaveURL(/\/policies\/privacy$/);
  await expect(page.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeVisible();
  await ctx.close();
});

test("TC-087 — pages are server-rendered and carry search metadata", async ({ request }) => {
  const meta = (html: string) => ({
    title: html.match(/<title>([^<]+)<\/title>/)?.[1],
    description: html.match(/<meta name="description" content="([^"]+)"/)?.[1],
  });
  // Steps 1–3: homepage HTML without running scripts.
  const home = await (await request.get("/")).text();
  expect(home).toContain("Exterior");
  expect(home).toContain("Full detail");
  expect(home).toContain("hand wash");
  expect(meta(home).title).toBeTruthy();
  expect(meta(home).description).toBeTruthy();
  const ld = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
  expect(ld).toMatchObject({
    "@context": "https://schema.org",
    "@type": "AutomotiveBusiness",
    name: "Redline Detailing",
    telephone: "+1 555 0100",
    address: "100 Test St",
  });
  expect(ld.openingHoursSpecification).toHaveLength(6);
  for (const k of ["cancellation", "privacy", "terms"]) {
    const html = await (await request.get(`/policies/${k}`)).text();
    expect(meta(html).title, k).toMatch(/policy|Terms/i);
    expect(meta(html).description, k).toBeTruthy();
  }
  // Step 4
  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const p of ["/", "/policies/cancellation", "/policies/privacy", "/policies/terms"]) {
    expect(sitemap).toContain(`<loc>http://localhost:3100${p}</loc>`);
  }
  expect(sitemap).not.toContain("/admin");
});
