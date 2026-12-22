import { test, expect, type Page } from "@playwright/test";
import { signInAdmin } from "./admin";

// User-supplied scroll film (Detail Studio source). Since the design review it is the homepage's
// first screen: its opening shows the headline and Book now, which give way to the chapter cards
// once the visitor scrolls past the first 1.5%, plays the film or picks a chapter.
// Chapters and start times come from the supplied scroll.js.

const film = (page: Page) => page.locator("#film");

/** Scrolls so the film is `fraction` of the way through its scroll distance. */
async function scrollFilmTo(page: Page, fraction: number) {
  await page.evaluate((f) => {
    const section = document.getElementById("film")!;
    const stage = section.querySelector<HTMLElement>(".film-stage")!;
    const header = document.querySelector<HTMLElement>(".site-header")!.offsetHeight;
    const top = section.getBoundingClientRect().top + window.scrollY - header;
    window.scrollTo({ top: Math.round(top + (section.offsetHeight - stage.offsetHeight) * f), behavior: "instant" });
  }, fraction);
}
const currentTime = (page: Page) => page.getByTestId("film-video").evaluate((v: HTMLVideoElement) => v.currentTime);

test.describe("Scroll film", () => {
  test("page load fetches none of the film; it loads once the visitor scrolls towards it", async ({ page }) => {
    // Since Phase 9 (A-96) a film that shows on the first screen starts in idle time after load,
    // except on Save-Data or slow connections; this checks that path (p9.spec.ts checks the other).
    await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true, effectiveType: "4g" } }));
    // Media requests stream and rarely "finish", so count bytes received at the network layer.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    const filmRequests = new Set<string>();
    let filmBytes = 0;
    cdp.on("Network.requestWillBeSent", (e) => {
      if (e.request.url.includes("/film/")) filmRequests.add(e.requestId);
    });
    cdp.on("Network.dataReceived", (e) => {
      if (filmRequests.has(e.requestId)) filmBytes += e.dataLength;
    });
    await page.goto("/");
    await expect(film(page).getByRole("button", { name: "Exterior", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);
    // Only the 35 KB poster; no video bytes.
    expect([...filmRequests].length, "video requests before any scroll").toBeLessThanOrEqual(1);
    expect(filmBytes, "film bytes before any scroll").toBeLessThan(100_000);
    const before = filmBytes;
    expect(await page.getByTestId("film-video").evaluate((v: HTMLVideoElement) => v.preload)).toBe("none");
    await scrollFilmTo(page, 0.1);
    await expect.poll(() => page.getByTestId("film-video").evaluate((v: HTMLVideoElement) => v.preload)).toBe("auto");
    await expect.poll(() => filmBytes, { timeout: 15_000 }).toBeGreaterThan(before + 1_000_000);
  });

  test("scrolling through the section seeks the film and names the chapter", async ({ page }) => {
    await page.goto("/");
    await expect(film(page).getByRole("button", { name: "Exterior", exact: true })).toBeVisible();
    const heading = page.locator("#film-h");
    await expect(heading).toHaveText("Exterior");
    await scrollFilmTo(page, 0); // starts loading the film
    const durationOf = () => page.getByTestId("film-video").evaluate((v: HTMLVideoElement) => v.duration);
    await expect.poll(async () => Number.isFinite(await durationOf())).toBe(true);
    const duration = await durationOf();
    // 60% of the way through: 0.6 × duration ≈ 9 s, inside "Wheels" (8.4–10.3 s).
    await scrollFilmTo(page, 0.6);
    await expect(heading).toHaveText("Wheels");
    await expect.poll(() => currentTime(page)).toBeGreaterThan(0.6 * duration - 0.5);
    await expect(film(page).getByRole("button", { name: "Wheels" })).toHaveAttribute("aria-current", "step");
    // The stage stays pinned directly under the site header.
    const pinned = await page.evaluate(() => {
      const stage = document.querySelector<HTMLElement>("#film .film-stage")!.getBoundingClientRect();
      const header = document.querySelector<HTMLElement>(".site-header")!.getBoundingClientRect();
      return { stageTop: stage.top, headerBottom: header.bottom, stageBottom: stage.bottom, vh: window.innerHeight };
    });
    expect(Math.abs(pinned.stageTop - pinned.headerBottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(pinned.stageBottom - pinned.vh)).toBeLessThanOrEqual(1);
    // Scrolling back to the start returns to the first chapter.
    await scrollFilmTo(page, 0);
    await expect(heading).toHaveText("Exterior");
  });

  test("a chapter pressed before the film has loaded is carried out once it is ready", async ({ page }) => {
    // Save-Data keeps the film unloaded until engaged (A-96), which is the path this checks.
    await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true, effectiveType: "4g" } }));
    await page.goto("/");
    // No scroll: the film hasn't started loading.
    expect(await page.getByTestId("film-video").evaluate((v: HTMLVideoElement) => v.readyState)).toBe(0);
    await film(page).getByRole("button", { name: "Leather" }).click();
    await expect(film(page).getByRole("heading", { level: 2 })).toHaveText("Leather");
    await expect.poll(() => currentTime(page)).toBeGreaterThanOrEqual(12.55 - 0.05);
  });

  test("a chapter button jumps to that chapter", async ({ page }) => {
    await page.goto("/");
    await expect(film(page).getByRole("button", { name: "Exterior", exact: true })).toBeVisible();
    await scrollFilmTo(page, 0.05);
    await film(page).getByRole("button", { name: "Cabin" }).click();
    await expect(film(page).getByRole("heading", { level: 2 })).toHaveText("Cabin");
    await expect.poll(() => currentTime(page)).toBeGreaterThanOrEqual(10.3 - 0.05);
    expect(await currentTime(page)).toBeLessThan(12.55);
  });

  test("the film has no Play or Skip buttons (removed at the owner's request)", async ({ page }) => {
    await page.goto("/");
    await expect(film(page).getByRole("button", { name: /play|pause/i })).toHaveCount(0);
    await expect(film(page).getByRole("link", { name: /skip/i })).toHaveCount(0);
  });

  test("on a 360 px phone the film fits the width and every chapter can be reached", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/");
    await scrollFilmTo(page, 0.3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    for (const name of ["Exterior", "Paint", "Lights", "Wheels", "Cabin", "Leather", "Carpet"]) {
      const b = film(page).getByRole("button", { name, exact: true });
      await expect(b).toBeInViewport();
      const box = (await b.boundingBox())!;
      expect(box.height, name).toBeGreaterThanOrEqual(44);
    }
  });

  test.describe("chapter cards", () => {
    // Keyframes of the card's running entrance animations, read while they run (they last 420 ms).
    const cardMotion = (page: Page) =>
      page.getByTestId("film-card").evaluate((c) => c.getAnimations({ subtree: true }).map((a) => Object.keys((a.effect as KeyframeEffect).getKeyframes()[0])));

    test("each chapter shows a card naming the service; pressing the card opens booking with it chosen", async ({ page, request, browser }) => {
      // The owner picks the service the Exterior card books (Site content → Film chapters).
      const admin = await browser.newPage();
      await signInAdmin(admin, request);
      await admin.goto("/admin/content");
      const pick = admin.getByLabel("Button books").first();
      let options = await pick.locator("option").evaluateAll((os) => os.map((o) => [(o as HTMLOptionElement).value, o.textContent ?? ""]));
      if (!options.some(([v, label]) => v.length === 36 && !label.includes("hidden"))) {
        await request.post("/api/test/service", { data: { name: "Film card service", durationMin: 60, cents: 5000 } });
        await admin.reload();
        options = await pick.locator("option").evaluateAll((os) => os.map((o) => [(o as HTMLOptionElement).value, o.textContent ?? ""]));
      }
      const [serviceId, serviceName] = options.find(([v, label]) => v.length === 36 && !label.includes("hidden"))!;
      await pick.selectOption(serviceId);
      await admin.getByRole("button", { name: "Save film chapters" }).click();
      await expect(admin.getByText("Film chapters saved.")).toBeVisible();

      await page.goto("/");
      const card = page.getByTestId("film-card");
      // On the opening screen the card waits, out of reach, behind the headline and Book now.
      const intro = page.getByTestId("film-intro");
      await expect(intro.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(card).toHaveAttribute("inert", "");
      await expect(card).toHaveCSS("opacity", "0");
      await scrollFilmTo(page, 0.05);
      await expect(intro).toHaveAttribute("inert", "");
      await expect(intro).toHaveCSS("opacity", "0");
      await expect(card).not.toHaveAttribute("inert");
      await expect(card.getByRole("heading", { level: 2 })).toHaveText("Exterior");
      await expect(card).toContainText("Hand wash and dry for the whole body");
      await expect(card.getByRole("link")).toHaveText(`Book ${serviceName.trim()}→`);
      await expect(card.getByRole("link")).toHaveAttribute("href", `/book?service=${serviceId}`);
      await expect.poll(() => page.getByTestId("film-video").evaluate((v: HTMLVideoElement) => Number.isFinite(v.duration))).toBe(true);
      // Reaching a chapter pops its card in: transform and opacity only.
      await scrollFilmTo(page, 0.6);
      await expect(card.getByRole("heading", { level: 2 })).toHaveText("Wheels");
      await expect.poll(() => cardMotion(page), { intervals: [15] }).toContainEqual(expect.arrayContaining(["opacity", "transform"]));
      // Mid-entrance, the middle of the description already belongs to the card's link.
      const mid = (await card.locator(".film-card-text").boundingBox())!;
      expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [mid.x + mid.width / 2, mid.y + mid.height / 2])).toBe("film-card-link");
      await expect(card).toContainText("brake dust");
      // No service is called "Wheels", so this card opens the booking form with nothing chosen.
      await expect(card.getByRole("link")).toHaveText(/Book a detail/);
      await expect(card.getByRole("link")).toHaveAttribute("href", "/book");
      // The entrance ends with the card fully shown.
      await expect.poll(() => card.evaluate((c) => [getComputedStyle(c).opacity, getComputedStyle(c).transform])).toEqual(["1", "none"]);
      // The whole card is the target: pressing its description opens the booking form. A press at
      // the spot on screen, as a visitor would (Playwright's click scrolls first, which here would
      // move the film to another chapter).
      await scrollFilmTo(page, 0.05);
      await expect(card.getByRole("heading", { level: 2 })).toHaveText("Exterior");
      await expect(card).toHaveCSS("opacity", "1");
      // Checked straight away, while the entrance may still run: the whole card is the target throughout.
      const box = (await card.locator(".film-card-text").boundingBox())!;
      expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [box.x + box.width / 2, box.y + box.height / 2])).toBe("film-card-link");
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(page).toHaveURL(`/book?service=${serviceId}`);
      await expect(page.locator(`input[type=radio][value="${serviceId}"]`)).toBeChecked();

      // Put the card back to its default (the service with the same name, if any).
      await pick.selectOption("");
      await admin.getByRole("button", { name: "Save film chapters" }).click();
      await expect(admin.getByText("Film chapters saved.")).toBeVisible();
      await admin.close();
    });

    test.describe("with reduced motion", () => {
      test.use({ reducedMotion: "reduce" });
      test("the card changes with a fade only", async ({ page }) => {
        await page.goto("/");
        await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
        await film(page).getByRole("button", { name: "Cabin" }).click();
        await expect(page.getByTestId("film-card").getByRole("heading", { level: 2 })).toHaveText("Cabin");
        const seen = await (async () => {
          for (let i = 0; i < 40; i++) {
            const m = await cardMotion(page);
            if (m.length) return m;
            await page.waitForTimeout(5);
          }
          return [];
        })();
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.flat()).not.toContain("transform");
      });
    });
  });
});
