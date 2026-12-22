import { test, expect, type Page } from "@playwright/test";

// Phase 10. TC-013 s2 runs against the second test server (playwright.config.ts): the same
// production build with HTTPS_ONLY=1, behind one trusted TLS-terminating proxy, whose public address
// is https://shop.example.test. The proxy is simulated by sending X-Forwarded-Proto as it would.
const HTTPS_APP = "http://localhost:3101";

test.describe("TC-013 s2 — pages are served only over HTTPS (NFR-5)", () => {
  // The homepage, a dashboard page, the sign-in page, plus a script file and an image.
  const PATHS = ["/", "/account", "/admin/bookings", "/sign-in?next=%2Faccount", "/film/poster.webp"];

  for (const p of PATHS)
    test(`plain HTTP ${p} gets no content and a permanent redirect to the same address on https://`, async ({ request }) => {
      for (const headers of [{ "x-forwarded-proto": "http" }, {}] as Record<string, string>[]) {
        const res = await request.get(`${HTTPS_APP}${p}`, { headers, maxRedirects: 0 });
        expect(res.status()).toBe(308);
        expect(res.headers()["location"]).toBe(`https://shop.example.test${p}`);
        const body = await res.text();
        expect(body).not.toMatch(/<html|<body|Book a detail|Sign in/i);
        expect(body.length).toBeLessThan(100);
      }
    });

  test("a script bundle is not served over plain HTTP either", async ({ request }) => {
    const html = await (await request.get(`${HTTPS_APP}/sign-in`, { headers: { "x-forwarded-proto": "https" } })).text();
    const script = /\/_next\/static\/[^"]+\.js/.exec(html)![0];
    const res = await request.get(`${HTTPS_APP}${script}`, { headers: { "x-forwarded-proto": "http" }, maxRedirects: 0 });
    expect(res.status()).toBe(308);
    expect(res.headers()["location"]).toBe(`https://shop.example.test${script}`);
  });

  test("over HTTPS the same pages are served, each with HSTS (two years, subdomains)", async ({ request }) => {
    for (const p of PATHS) {
      const res = await request.get(`${HTTPS_APP}${p}`, { headers: { "x-forwarded-proto": "https" }, maxRedirects: 0 });
      // Dashboards send a signed-out visitor to sign in (on https, same host).
      expect([200, 307]).toContain(res.status());
      if (res.status() === 307) expect(res.headers()["location"]).toMatch(/^\/sign-in\?next=|^https:\/\/shop\.example\.test\/sign-in/);
      expect(res.headers()["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains");
    }
    const home = await request.get(`${HTTPS_APP}/`, { headers: { "x-forwarded-proto": "https" } });
    expect(await home.text()).toContain("<html");
  });

  test("a browser that asks for http:// ends on https://, with nothing shown from the http answer", async ({ page }) => {
    // The public host doesn't exist here, so the browser's final https request can't connect; what
    // matters is that the browser was sent there and the plain-HTTP answer had no page in it.
    await page.setExtraHTTPHeaders({ "x-forwarded-proto": "http" });
    for (const p of ["/", "/account", "/sign-in"]) {
      const httpsReq = page.waitForRequest(`https://shop.example.test${p}`);
      const err = await page.goto(`${HTTPS_APP}${p}`).then(() => null, (e: Error) => e.message);
      const req = await httpsReq;
      expect(req.redirectedFrom()?.url()).toBe(`${HTTPS_APP}${p}`);
      expect((await req.redirectedFrom()!.response())!.status()).toBe(308);
      expect(err).toMatch(/ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED/);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// PT-09 / TC-088 (NFR-13, D-19): a new customer books from the homepage. A step is one wizard
// screen that needs the user's input. The scripted run is the proxy D-19 names; a session with real
// participants is left to the owner. Keystrokes and clicks are counted, and a keystroke-level
// estimate of a person's time is recorded beside the scripted time (A-99).

import fs from "node:fs";
import path from "node:path";
import { setClock } from "./hooks";

const EVIDENCE = path.resolve(import.meta.dirname, "../../docs/evidence");

test("PT-09 / TC-088 — a new customer books Exterior for a sedan next week in under 3 minutes and at most 6 steps", async ({ page, request }) => {
  const setup = await request.post("/api/test/booking-setup", { data: {} });
  expect(setup.ok(), await setup.text()).toBeTruthy();
  await setClock(request, { offsetMs: Date.parse("2027-02-22T12:00:00Z") - Date.now() }); // Mon 22 Feb, 07:00 New York
  try {
    let keys = 0;
    let clicks = 0;
    const fields: string[] = [];
    const type = async (label: string, text: string) => {
      await page.getByLabel(label, { exact: true }).fill(text);
      keys += text.length;
      clicks++; // into the field
      fields.push(label);
    };
    const click = async (l: ReturnType<Page["locator"]>) => {
      await l.click();
      clicks++;
    };
    const screens: string[] = [];
    const t0 = Date.now();
    await page.goto("/");
    await click(page.getByRole("link", { name: /^Book/ }).first());
    // Screen 1: vehicle, service, place and time.
    await expect(page).toHaveURL(/\/book$/);
    screens.push(new URL(page.url()).pathname);
    await type("Make", "Toyota");
    await type("Model", "Camry");
    await click(page.getByLabel("Sedan", { exact: true }));
    await click(page.getByTestId("wiz-service-Exterior"));
    await click(page.getByLabel("Shop drop-off"));
    await click(page.getByRole("button", { name: "Next week" }));
    await expect(page.locator('fieldset[data-date="2027-03-02"]')).toBeVisible();
    await click(page.locator('fieldset[data-date="2027-03-02"]').getByLabel("10:00", { exact: true }));
    await click(page.getByRole("button", { name: "Continue to summary" }));
    // Screen 2: summary and contact details.
    await expect(page).toHaveURL(/\/book\/review\//);
    screens.push("/book/review/…");
    await type("Name", "New Customer");
    await type("Email", "pt09-new@example.test");
    await type("Phone", "+1 555 0109");
    await click(page.getByRole("button", { name: "Pay $50 deposit" }));
    // Screen 3: card payment (the provider's page).
    await expect(page).toHaveURL(/\/pay\/cs_test_/);
    screens.push("/pay/…");
    await type("Card number", "4242 4242 4242 4242");
    await type("Expiry (MM / YY)", "12 / 30");
    await type("Security code", "987");
    await click(page.getByRole("button", { name: /^Pay \$/ }));
    // Confirmation: no input needed.
    await expect(page).toHaveURL(/\/book\/confirmed\//);
    await expect(page.getByTestId("booking-status")).toHaveText("Booked");
    const scriptedMs = Date.now() - t0;

    expect(screens).toHaveLength(3);
    expect(screens.length).toBeLessThanOrEqual(6);
    expect(scriptedMs).toBeLessThan(180_000);
    // Keystroke-level estimate (Card, Moran and Newell's operator times): typing 0.28 s a key,
    // pointing 1.1 s and clicking 0.2 s per action, 1.35 s to think before each action, plus 10 s
    // to read each screen and the homepage.
    const estimateS = keys * 0.28 + clicks * (1.1 + 0.2 + 1.35) + (screens.length + 1) * 10;
    expect(estimateS).toBeLessThan(180);
    fs.mkdirSync(EVIDENCE, { recursive: true });
    fs.writeFileSync(
      path.join(EVIDENCE, "p10-pt09-booking-run.json"),
      JSON.stringify({ steps: screens.length, screens, scriptedMs, keystrokes: keys, clicks, fieldsTyped: fields, humanEstimateS: Math.round(estimateS) }, null, 2),
    );

    // Cleanup (TC-088 postcondition): the booking is marked cancelled so its slot is free again.
    const id = page.url().split("/book/confirmed/")[1];
    expect((await request.post("/api/test/booking-status", { data: { id, status: "cancelled" } })).ok()).toBeTruthy();
  } finally {
    await setClock(request, { offsetMs: 0 });
  }
});
