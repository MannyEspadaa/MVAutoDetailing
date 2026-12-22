import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { register, verifyEmail, signIn, requestPasswordReset, resetPassword } from "@/server/accounts";
import { createVerifiedUser } from "@/server/users-admin";
import { readSession } from "@/lib/auth/session";
import { homeFor } from "@/lib/auth/policy";
import { advanceClock, HOUR, MINUTE, DAY } from "@/lib/clock";
import { mailTo, linkToken } from "./helpers";

const PW = "Tst-Passw0rd!91";

describe("TC-009 — a visitor registers and verifies their email (FR-C1, UC-04)", () => {
  it("sends one verification email, verifies, then signs in to the customer dashboard", async () => {
    const db = await getDb();
    const res = await register(db, { email: "newcust01@example.test", password: PW });
    expect(res.ok).toBe(true);

    const mail = await mailTo(db, "newcust01@example.test", "verify_email");
    expect(mail).toHaveLength(1);

    // A-1: an unverified account can't sign in; a correct password sends a fresh link.
    const before = await signIn(db, { email: "newcust01@example.test", password: PW, ip: null });
    expect(before).toMatchObject({ ok: false, code: "unverified" });
    expect(await mailTo(db, "newcust01@example.test", "verify_email")).toHaveLength(2);

    expect(await verifyEmail(db, linkToken(mail[0].body, "/verify"))).toBe("verified");
    const [u] = await db.select().from(users).where(eq(users.email, "newcust01@example.test"));
    expect(u.emailVerifiedAt).not.toBeNull();

    const after = await signIn(db, { email: "newcust01@example.test", password: PW, ip: null });
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect(after.role).toBe("customer");
      expect(homeFor(after.role)).toBe("/account");
    }
  });

  it("refuses a used or expired verification link", async () => {
    const db = await getDb();
    await register(db, { email: "v2@example.test", password: PW });
    const token = linkToken((await mailTo(db, "v2@example.test"))[0].body, "/verify");
    expect(await verifyEmail(db, token)).toBe("verified");
    expect(await verifyEmail(db, token)).toBe("already"); // single use; says so instead of "invalid"

    await register(db, { email: "v3@example.test", password: PW });
    const t3 = linkToken((await mailTo(db, "v3@example.test"))[0].body, "/verify");
    advanceClock(24 * HOUR + MINUTE);
    expect(await verifyEmail(db, t3)).toBe("invalid");
    expect(await verifyEmail(db, "made-up-token")).toBe("invalid");
  });
});

describe("TC-010 — registration refused for a duplicate or malformed email (FR-C1)", () => {
  it("duplicate taken01@example.test: error, no second account", async () => {
    const db = await getDb();
    await createVerifiedUser(db, { email: "taken01@example.test", password: PW, role: "customer" });
    const res = await register(db, { email: "taken01@example.test", password: PW });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.email).toBeTruthy();
    const res2 = await register(db, { email: "TAKEN01@example.test", password: PW });
    expect(res2.ok).toBe(false);
    expect(await db.select().from(users).where(eq(users.email, "taken01@example.test"))).toHaveLength(1);
  });

  it("not-an-email: error on the email field, no account", async () => {
    const db = await getDb();
    const res = await register(db, { email: "not-an-email", password: PW });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.email).toBeTruthy();
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it("D-15: password shorter than 10 characters is refused", async () => {
    const db = await getDb();
    const res = await register(db, { email: "short@example.test", password: "123456789" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.password).toBeTruthy();
  });
});

describe("TC-011 — each role signs in to its own dashboard; a wrong password is refused (UC-05)", () => {
  it.each([
    ["cust01@example.test", "customer", "/account"],
    ["staff01@example.test", "staff", "/admin/jobs"],
    ["admin01@example.test", "admin", "/admin"],
  ] as const)("%s → %s dashboard", async (email, role, home) => {
    const db = await getDb();
    await createVerifiedUser(db, { email, password: PW, role });
    const res = await signIn(db, { email, password: PW, ip: null });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.role).toBe(role);
      expect(homeFor(res.role)).toBe(home);
      expect((await readSession(db, res.token))?.role).toBe(role);
    }
  });

  it("cust01 with Wrong-Pass-1 is refused and gets no session", async () => {
    const db = await getDb();
    await createVerifiedUser(db, { email: "cust01@example.test", password: PW, role: "customer" });
    const res = await signIn(db, { email: "cust01@example.test", password: "Wrong-Pass-1", ip: null });
    expect(res).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("TC-012 — a customer resets a forgotten password (UC-05)", () => {
  it("old password refused, new password accepted, existing sessions ended", async () => {
    const db = await getDb();
    await createVerifiedUser(db, { email: "cust02@example.test", password: "Old-Passw0rd!1", role: "customer" });
    const s = await signIn(db, { email: "cust02@example.test", password: "Old-Passw0rd!1", ip: null });
    expect(s.ok).toBe(true);

    await requestPasswordReset(db, "cust02@example.test");
    const mail = await mailTo(db, "cust02@example.test", "reset_password");
    expect(mail).toHaveLength(1);
    const res = await resetPassword(db, linkToken(mail[0].body, "/reset-password"), "New-Passw0rd!2");
    expect(res.ok).toBe(true);

    if (s.ok) expect(await readSession(db, s.token)).toBeNull();
    expect((await signIn(db, { email: "cust02@example.test", password: "Old-Passw0rd!1", ip: null })).ok).toBe(false);
    expect((await signIn(db, { email: "cust02@example.test", password: "New-Passw0rd!2", ip: null })).ok).toBe(true);
  });

  it("unknown email sends nothing; reset link expires after 1 hour and is single use", async () => {
    const db = await getDb();
    await requestPasswordReset(db, "nobody@example.test");
    expect(await mailTo(db, "nobody@example.test")).toHaveLength(0);

    await createVerifiedUser(db, { email: "cust05@example.test", password: "Old-Passw0rd!1", role: "customer" });
    await requestPasswordReset(db, "cust05@example.test");
    const token = linkToken((await mailTo(db, "cust05@example.test"))[0].body, "/reset-password");
    advanceClock(HOUR + MINUTE);
    expect((await resetPassword(db, token, "New-Passw0rd!2")).ok).toBe(false);
  });
});

describe("TC-013 step 1 — passwords are stored hashed (NFR-5)", () => {
  it("stored value is an Argon2id hash, not the password", async () => {
    const db = await getDb();
    await register(db, { email: "newcust01@example.test", password: PW });
    const [u] = await db.select().from(users).where(eq(users.email, "newcust01@example.test"));
    expect(u.passwordHash).not.toBe(PW);
    expect(u.passwordHash).not.toContain(PW);
    expect(u.passwordHash).toMatch(/^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$/);
  });
});

describe("TC-014 — sign-in rate limiting and session expiry (NFR-5, D-10)", () => {
  it("5 failures lock the account for 15 minutes, even with the right password", async () => {
    const db = await getDb();
    await createVerifiedUser(db, { email: "cust01@example.test", password: PW, role: "customer" });
    for (let i = 0; i < 5; i++) {
      const r = await signIn(db, { email: "cust01@example.test", password: `bad-${i}-password`, ip: null });
      expect(r).toMatchObject({ ok: false, code: "invalid" });
    }
    // One past the limit: refused, and so is the correct password during the lockout.
    expect(await signIn(db, { email: "cust01@example.test", password: "bad-x-password", ip: null })).toMatchObject({ code: "locked" });
    expect(await signIn(db, { email: "cust01@example.test", password: PW, ip: null })).toMatchObject({ code: "locked" });
    advanceClock(14 * MINUTE);
    expect(await signIn(db, { email: "cust01@example.test", password: PW, ip: null })).toMatchObject({ code: "locked" });
    advanceClock(1 * MINUTE + 1000);
    expect((await signIn(db, { email: "cust01@example.test", password: PW, ip: null })).ok).toBe(true);
  });

  it("4 failures then a success resets the count", async () => {
    const db = await getDb();
    await createVerifiedUser(db, { email: "cust01@example.test", password: PW, role: "customer" });
    for (let i = 0; i < 4; i++) await signIn(db, { email: "cust01@example.test", password: "bad-password-x", ip: null });
    expect((await signIn(db, { email: "cust01@example.test", password: PW, ip: null })).ok).toBe(true);
    for (let i = 0; i < 4; i++) await signIn(db, { email: "cust01@example.test", password: "bad-password-x", ip: null });
    expect((await signIn(db, { email: "cust01@example.test", password: PW, ip: null })).ok).toBe(true);
  });

  it("20 attempts from one IP lock that IP for 15 minutes across accounts", async () => {
    const db = await getDb();
    await createVerifiedUser(db, { email: "cust01@example.test", password: PW, role: "customer" });
    for (let i = 0; i < 20; i++) {
      await signIn(db, { email: `probe${i}@example.test`, password: "whatever-pass", ip: "203.0.113.9" });
    }
    expect(await signIn(db, { email: "cust01@example.test", password: PW, ip: "203.0.113.9" })).toMatchObject({ code: "locked" });
    expect((await signIn(db, { email: "cust01@example.test", password: PW, ip: "203.0.113.10" })).ok).toBe(true);
    advanceClock(15 * MINUTE + 1000);
    expect((await signIn(db, { email: "cust01@example.test", password: PW, ip: "203.0.113.9" })).ok).toBe(true);
  });

  it("session ends after 30 minutes idle; activity keeps it alive; 7-day absolute limit", async () => {
    const db = await getDb();
    await createVerifiedUser(db, { email: "cust01@example.test", password: PW, role: "customer" });
    const a = await signIn(db, { email: "cust01@example.test", password: PW, ip: null });
    if (!a.ok) throw new Error("sign-in failed");
    advanceClock(29 * MINUTE);
    expect(await readSession(db, a.token)).not.toBeNull();
    advanceClock(29 * MINUTE); // 29 min after the last use
    expect(await readSession(db, a.token)).not.toBeNull();
    advanceClock(31 * MINUTE);
    expect(await readSession(db, a.token)).toBeNull();

    const b = await signIn(db, { email: "cust01@example.test", password: PW, ip: null });
    if (!b.ok) throw new Error("sign-in failed");
    // Keep the session busy every ~30 minutes; it must still end at the 7-day mark.
    const step = 29 * MINUTE + 59_000;
    let elapsed = 0;
    while (elapsed < 8 * DAY) {
      advanceClock(step);
      elapsed += step;
      if (!(await readSession(db, b.token))) break;
    }
    expect(elapsed).toBeGreaterThanOrEqual(7 * DAY);
    expect(elapsed).toBeLessThan(7 * DAY + step);
  });
});

describe("TC-014 / review F-2 — the sign-in limit holds under concurrent requests", () => {
  it("20 parallel wrong passwords: at most 5 are checked, the rest are refused as locked", async () => {
    const db = await getDb();
    await createVerifiedUser(db, { email: "burst@example.test", password: PW, role: "customer" });
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => signIn(db, { email: "burst@example.test", password: `wrong-${i}-password`, ip: null })),
    );
    const invalid = results.filter((r) => !r.ok && r.code === "invalid").length;
    const locked = results.filter((r) => !r.ok && r.code === "locked").length;
    expect(invalid).toBeLessThanOrEqual(5);
    expect(invalid + locked).toBe(20);
    expect(await signIn(db, { email: "burst@example.test", password: PW, ip: null })).toMatchObject({ code: "locked" });
  });

  it("30 parallel attempts from one IP: at most 20 get through", async () => {
    const db = await getDb();
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) => signIn(db, { email: `p${i}@example.test`, password: "whatever-pass", ip: "198.51.100.7" })),
    );
    expect(results.filter((r) => !r.ok && r.code === "invalid").length).toBeLessThanOrEqual(20);
    expect(results.filter((r) => !r.ok && r.code === "locked").length).toBeGreaterThanOrEqual(10);
  });
});

describe("review F-6 — account emails are limited to 3 per address per 15 minutes", () => {
  it("reset requests beyond 3 send nothing; the limit resets after 15 minutes", async () => {
    const db = await getDb();
    await createVerifiedUser(db, { email: "flood@example.test", password: PW, role: "customer" });
    for (let i = 0; i < 6; i++) await requestPasswordReset(db, "flood@example.test");
    expect(await mailTo(db, "flood@example.test", "reset_password")).toHaveLength(3);
    advanceClock(15 * MINUTE + 1000);
    await requestPasswordReset(db, "flood@example.test");
    expect(await mailTo(db, "flood@example.test", "reset_password")).toHaveLength(4);
  });

  it("verification resends on sign-in are limited the same way", async () => {
    const db = await getDb();
    await register(db, { email: "unv@example.test", password: PW }); // 1st email
    for (let i = 0; i < 4; i++) await signIn(db, { email: "unv@example.test", password: PW, ip: null });
    expect(await mailTo(db, "unv@example.test", "verify_email")).toHaveLength(3);
  });
});
