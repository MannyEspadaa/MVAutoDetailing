import { describe, it, expect } from "vitest";
import { safeNext, nextFor } from "@/lib/safe-next";

// Review F-1: the post-sign-in destination must stay on this site.
describe("safeNext", () => {
  it.each([
    "//evil.com",
    "/\\evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "/\t\\evil.com",
    "/%2F%2Fevil.com",
    "/%2f/evil.com",
    "/%5Cevil.com",
    "/%09/evil.com",
    "https://evil.com",
    "http:evil.com",
    "javascript:alert(1)",
    " /account",
    "account",
    "",
    "/%E0%A4%A",
    // Review R-1: dot segments that normalise to "//evil.com"
    "/a/..//evil.com",
    "/..//evil.com",
    "/.//evil.com",
    "/%2e%2e//evil.com",
    "/%2E/%2Fevil.com",
    "/account/..//evil.com",
    "/account/../admin",
  ])("rejects %j", (v) => {
    expect(safeNext(v)).toBeNull();
  });

  it("rejects non-strings", () => {
    expect(safeNext(null)).toBeNull();
    expect(safeNext(undefined)).toBeNull();
    expect(safeNext(42)).toBeNull();
  });

  it.each([
    ["/account", "/account"],
    ["/admin/jobs?day=2026-12-12", "/admin/jobs?day=2026-12-12"],
    ["/account#next", "/account#next"],
  ])("accepts %j as %j", (v, out) => {
    expect(safeNext(v)).toBe(out);
  });
});

describe("safeNext never returns a protocol-relative path", () => {
  it("holds for a sweep of generated inputs", () => {
    const parts = ["", "/", "//", ".", "..", "%2e", "%2E%2e", "%2f", "a", "evil.com", "?", "#", "%09"];
    for (const a of parts) for (const b of parts) for (const c of parts) {
      const out = safeNext(`/${a}/${b}/${c}`);
      if (out !== null) {
        expect(out.startsWith("//"), `/${a}/${b}/${c} -> ${out}`).toBe(false);
        expect(new URL(out, "http://internal.invalid").origin).toBe("http://internal.invalid");
      }
    }
  });
});

describe("nextFor keeps each role inside its own dashboard", () => {
  it("falls back to the role's home for unsafe or other-area paths", () => {
    expect(nextFor("customer", "//evil.com", "/account")).toBe("/account");
    expect(nextFor("customer", "/admin", "/account")).toBe("/account");
    expect(nextFor("staff", "/account", "/admin/jobs")).toBe("/admin/jobs");
    expect(nextFor("admin", "/admin/jobs", "/admin")).toBe("/admin/jobs");
    expect(nextFor("customer", "/account?tab=1", "/account")).toBe("/account?tab=1");
    expect(nextFor("customer", "/", "/account")).toBe("/");
    expect(nextFor("customer", "/a/..//evil.com", "/account")).toBe("/account");
  });
});
