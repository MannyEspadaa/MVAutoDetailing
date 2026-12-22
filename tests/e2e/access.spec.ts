import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { seedUser, signInUi, signOutUi, PW } from "./hooks";

// PT-01 (proposed), browser part. The route list is read from disk (review F-4), and every
// discovered route must have an expectation below, so a new protected page can't slip through.
// Per role: the page heading when allowed, null when refused (403), or 404 for a dynamic page
// opened with an id that doesn't exist (the guard runs first, so refused roles still get 403).
type Outcome = string | null | 404;
type Expect = { customer: Outcome; staff: Outcome; admin: Outcome };
const ADMIN_ONLY = (heading: Outcome): Expect => ({ customer: null, staff: null, admin: heading });
const EXPECTED: Record<string, Expect> = {
  "/account": { customer: "Customer dashboard", staff: null, admin: null },
  // Phase 3: profile and garage are the customer's own (FR-C2, FR-C3).
  "/account/profile": { customer: "Profile", staff: null, admin: null },
  "/account/garage": { customer: "My garage", staff: null, admin: null },
  "/account/garage/[id]": { customer: 404, staff: null, admin: null },
  // Phase 4: a customer's own appointments (FR-C6); another customer's id reads as missing.
  "/account/appointments": { customer: "My appointments", staff: null, admin: null },
  "/account/appointments/[id]": { customer: 404, staff: null, admin: null },
  "/admin": { customer: null, staff: "My jobs", admin: "Overview" }, // staff are redirected to their job board
  "/admin/jobs": { customer: null, staff: "My jobs", admin: "Job board" },
  "/admin/mailbox": ADMIN_ONLY("Mailbox"),
  // Phase 2 (ACCESS-2, TC-073): pricing, content and settings are admin only.
  "/admin/services": ADMIN_ONLY("Services"),
  "/admin/services/new": ADMIN_ONLY("Add service"),
  "/admin/services/[id]": ADMIN_ONLY(404),
  "/admin/add-ons": ADMIN_ONLY("Add-ons"),
  "/admin/add-ons/[id]": ADMIN_ONLY(404),
  "/admin/content": ADMIN_ONLY("Site content"),
  "/admin/gallery": ADMIN_ONLY("Gallery"),
  "/admin/settings": ADMIN_ONLY("Business settings"),
  // Phase 3 (UC-15, UC-16): staff never see other staff members' data or booking rules.
  "/admin/staff": ADMIN_ONLY("Staff"),
  "/admin/staff/[id]": ADMIN_ONLY(404),
  "/admin/availability": ADMIN_ONLY("Availability"),
  // Phase 4: the booking list carries customer contact details and money (admin until D-09).
  "/admin/bookings": ADMIN_ONLY("Bookings"),
  "/admin/bookings/[id]": ADMIN_ONLY(404),
  // Phase 5 (TC-074 s1, s3; D-03 for TC-058): calendar, walk-in entry, customer records and the
  // audit log are admin only.
  "/admin/bookings/new": ADMIN_ONLY("New phone or walk-in booking"),
  "/admin/calendar": ADMIN_ONLY("Calendar"),
  "/admin/customers": ADMIN_ONLY("Customers"),
  "/admin/customers/[id]": ADMIN_ONLY(404),
  "/admin/audit": ADMIN_ONLY("Audit log"),
  // Phase 6: the stand-in payment provider's dashboard (dev and test only, like the mailbox).
  "/admin/provider": ADMIN_ONLY("Payment provider (dev)"),
  // Phase 7: the notification centre is the customer's own (FR-C15); a job page is for its
  // assigned staff member or an admin (ACCESS-3: another staff member's job is 403, TC-051);
  // review moderation and message templates are admin only (FR-A11, FR-A14).
  "/account/notifications": { customer: "Notifications", staff: null, admin: null },
  "/admin/jobs/[id]": { customer: null, staff: 404, admin: 404 },
  "/admin/reviews": ADMIN_ONLY("Reviews"),
  "/admin/templates": ADMIN_ONLY("Message templates"),
  // Phase 8: reports, discount codes and enquiries are admin only unless a grant says otherwise
  // (D-09; a staff member without grants is refused, TC-073; with "View reports", TC-075 in p8.spec.ts).
  "/admin/reports": ADMIN_ONLY("Reports"),
  "/admin/promotions": ADMIN_ONLY("Discount codes"),
  "/admin/promotions/[id]": ADMIN_ONLY(404),
  "/admin/enquiries": ADMIN_ONLY("Enquiries"),
};
const MISSING_ID = "00000000-0000-4000-8000-000000000000";
const pathFor = (route: string) => route.replace(/\[id\]/g, MISSING_ID);

function discoverRoutes(): string[] {
  const root = path.resolve(import.meta.dirname, "../../app");
  const out: string[] = [];
  const walk = (dir: string, route: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        const seg = e.name.startsWith("(") ? "" : `/${e.name}`; // route groups add no segment
        walk(path.join(dir, e.name), route + seg);
      } else if (e.name === "page.tsx") out.push(route || "/");
    }
  };
  for (const top of ["admin", "account"]) walk(path.join(root, top), `/${top}`);
  return out.sort();
}

test("PT-01 — every protected route on disk has an expectation", () => {
  expect(discoverRoutes()).toEqual(Object.keys(EXPECTED).sort());
});

test("PT-01 — anonymous visitors are sent to sign-in and see no dashboard content", async ({ page }) => {
  for (const route of discoverRoutes()) {
    await page.goto(pathFor(route));
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=${encodeURIComponent(pathFor(route))}$`));
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  }
});

test("PT-01 — each role is refused the areas the access rule doesn't give it", async ({ page, request }) => {
  const accounts = {
    customer: "pt01-cust@example.test",
    staff: "pt01-staff@example.test",
    admin: "pt01-admin@example.test",
  } as const;
  for (const [role, email] of Object.entries(accounts)) await seedUser(request, email, role as keyof typeof accounts);

  for (const [role, email] of Object.entries(accounts) as [keyof typeof accounts, string][]) {
    await signInUi(page, email, PW);
    await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
    for (const route of discoverRoutes()) {
      const heading = EXPECTED[route][role];
      const res = await page.goto(pathFor(route));
      if (heading === 404) {
        expect(res?.status(), `${role} ${route}`).toBe(404);
      } else if (heading === null) {
        expect(res?.status(), `${role} ${route}`).toBe(403);
        await expect(page.getByRole("heading", { name: "Access refused" })).toBeVisible();
        await expect(page.locator("h1")).toHaveText("Access refused");
      } else {
        expect(res?.status(), `${role} ${route}`).toBe(200);
        await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
      }
    }
    await page.goto(role === "customer" ? "/account" : "/admin/jobs");
    await signOutUi(page);
  }
});

test("Review F-1 — sign-in follows a safe ?next= and ignores an off-site one", async ({ page, request }) => {
  await seedUser(request, "next-staff@example.test", "staff");
  // Anonymous visit to a protected page, then sign in: back to that page.
  await page.goto("/admin/jobs");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fadmin%2Fjobs$/);
  await page.getByLabel("Email").fill("next-staff@example.test");
  await page.getByLabel("Password").fill(PW);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin\/jobs$/);
  await signOutUi(page);

  for (const evil of ["/%09/evil.example", "//evil.example", "https://evil.example/", "/%5Cevil.example", "/a/..//evil.example"]) {
    await page.goto(`/sign-in?next=${encodeURIComponent(decodeURIComponent(evil))}`);
    await page.getByLabel("Email").fill("next-staff@example.test");
    await page.getByLabel("Password").fill(PW);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
    expect(new URL(page.url()).host, evil).toBe("localhost:3100");
    await expect(page).toHaveURL(/\/admin\/jobs$/);
    await signOutUi(page);
  }
});

test("Review F-5 — sign-out ends the session on the server", async ({ page, request, context }) => {
  await seedUser(request, "signout@example.test", "customer");
  await signInUi(page, "signout@example.test", PW);
  await expect(page).toHaveURL(/\/account$/);
  const cookie = (await context.cookies()).find((c) => c.name === "ads_session");
  expect(cookie).toBeTruthy();

  await signOutUi(page);
  await context.addCookies([cookie!]); // replay the old session cookie
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount$/);
});
