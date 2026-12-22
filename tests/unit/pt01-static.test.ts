import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { withAccess } from "@/lib/auth/with-access";
import { AccessError } from "@/lib/auth/policy";

// PT-01 (proposed), grows by itself (review F-4): it finds every protected page and every
// server-action file on disk, so a new one that skips the access check fails this test.
const ROOT = path.resolve(import.meta.dirname, "../..");
const PROTECTED_DIRS = ["app/admin", "app/account"];
// Action files that are public by design: sign-in, registration, reset, sign-out (auth.ts);
// booking, which guests may do without an account (FR-H13a, UC-07 7b), where every action checks
// that the hold or booking belongs to the caller's session or guest cookie (booking.ts); and the
// local payment stand-in's card form, which answers only when PAYMENT_PROVIDER=fake (pay.ts).
// Phase 8: the contact form (contact.ts), which only adds an enquiry, rate-limited (UC-03).
const PUBLIC_ACTION_FILES = ["app/actions/auth.ts", "app/actions/booking.ts", "app/actions/pay.ts", "app/actions/contact.ts"];

function walk(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );
}

// Strips line and block comments so a guard mentioned only in a comment does not count (review R-2).
function code(file: string): string {
  return fs
    .readFileSync(path.join(ROOT, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

describe("PT-01 — every protected page checks access before reading data", () => {
  const pages = PROTECTED_DIRS.flatMap(walk).filter((f) => f.endsWith("page.tsx"));
  it("finds the protected pages", () => {
    expect(pages.length).toBeGreaterThanOrEqual(4);
  });
  for (const file of pages) {
    it(file, () => {
      const src = code(file);
      const guard = src.indexOf("await requirePage(");
      expect(guard, "page must call requirePage()").toBeGreaterThan(-1);
      const firstData = src.search(/getDb\(|\.select\(|\.insert\(|\.update\(|\.delete\(/);
      if (firstData > -1) expect(guard, "requirePage() must come before any data access").toBeLessThan(firstData);
    });
  }
});

describe("PT-01 — every non-public server action is built with protectedAction()", () => {
  // Searches app/ and src/ (review R-2).
  const files = [...walk("app"), ...walk("src")].filter((f) => /\.(ts|tsx)$/.test(f) && /^\s*["']use server["']/m.test(code(f)));
  it("finds the server-action files", () => {
    expect(files).toContain("app/actions/auth.ts");
  });
  for (const file of files.filter((f) => !PUBLIC_ACTION_FILES.includes(f))) {
    it(file, () => {
      const src = code(file);
      expect(src, "no plain exported functions").not.toMatch(/export\s+(async\s+)?function/);
      const exportsConst = [...src.matchAll(/export\s+const\s+(\w+)\s*=\s*([^\n]*)/g)];
      for (const [, name, rhs] of exportsConst) {
        expect(rhs.trim().startsWith("protectedAction("), `${name} must use protectedAction()`).toBe(true);
      }
    });
  }
});

describe("withAccess — the server-action guard", () => {
  const customer = { id: "c", email: "c@example.test", name: null, role: "customer" as const };
  const admin = { id: "a", email: "a@example.test", name: null, role: "admin" as const };

  it("refuses anonymous and wrong-role callers without running the action", async () => {
    let ran = 0;
    const action = (getUser: () => Promise<typeof admin | typeof customer | null>) =>
      withAccess(getUser, "adminOverview", async () => void ran++);
    await expect(action(async () => null)()).rejects.toBeInstanceOf(AccessError);
    await expect(action(async () => customer)()).rejects.toBeInstanceOf(AccessError);
    expect(ran).toBe(0);
    await action(async () => admin)();
    expect(ran).toBe(1);
  });
});
