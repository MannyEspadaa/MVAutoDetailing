import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach, vi } from "vitest";
import { getDb } from "@/db";
import { bookings, outbox } from "@/db/schema";
import { sendEmail } from "@/lib/notify/outbox";
import { messageCustomer } from "@/server/messages";
import { notifications } from "@/db/schema";
import { eq } from "drizzle-orm";
import { HSTS, httpsRedirectTarget, visitorScheme } from "@/lib/https";
import { ensureDailyBackup, listBackups, pgDumpCommand, pruneBackups, restoreEmbeddedBackup, retainDays } from "@/server/backup";
import { seedBooking, seedBookingSetup } from "@/server/booking/seed";
import { createVerifiedUser } from "@/server/users-admin";
import { setClockOffsetMs } from "@/lib/clock";
import { addDays, localToInstant } from "@/lib/dates";

const ON = { HTTPS_ONLY: "1" };
const u = (s: string) => new URL(s);

describe("NFR-5 / TC-013 s2: HTTPS only", () => {
  it("with HTTPS_ONLY=1, a plain-HTTP request for any page is sent to the same address on https://", () => {
    for (const p of ["/", "/account", "/admin/bookings?day=2027-01-04", "/sign-in"])
      expect(httpsRedirectTarget(u(`http://shop.example${p}`), null, ON)).toBe(`https://shop.example${p}`);
  });

  it("an https request is served, and the HSTS value asks for two years including subdomains", () => {
    expect(httpsRedirectTarget(u("https://shop.example/"), null, ON)).toBeNull();
    expect(HSTS).toBe("max-age=63072000; includeSubDomains");
  });

  it("behind a trusted TLS proxy, X-Forwarded-Proto decides; without TRUSTED_PROXY_HOPS a client's header is ignored", () => {
    const env = { ...ON, TRUSTED_PROXY_HOPS: "1" };
    // The proxy ends TLS and talks plain HTTP to the app.
    expect(httpsRedirectTarget(u("http://app:3000/book"), "https", env)).toBeNull();
    expect(httpsRedirectTarget(u("http://app:3000/book"), "http", env)).toBe("https://app:3000/book");
    // A client claiming https straight to the app (no trusted proxy) is still redirected.
    expect(httpsRedirectTarget(u("http://shop.example/book"), "https", ON)).toBe("https://shop.example/book");
    // With one trusted hop, only the last value (the one our proxy appended) counts.
    expect(visitorScheme(u("http://app/"), "https, http", env)).toBe("http");
    expect(visitorScheme(u("http://app/"), "http, https", env)).toBe("https");
  });

  it("the redirect goes to APP_URL's host when it is https, so a forged Host header can't pick the target", () => {
    expect(httpsRedirectTarget(u("http://evil.example/sign-in?next=/account"), null, { ...ON, APP_URL: "https://shop.example" })).toBe(
      "https://shop.example/sign-in?next=/account",
    );
  });

  it("off unless HTTPS_ONLY=1 (development and the local test server use plain HTTP)", () => {
    expect(httpsRedirectTarget(u("http://localhost:3000/"), null, {})).toBeNull();
    expect(httpsRedirectTarget(u("http://localhost:3000/"), null, { HTTPS_ONLY: "0" })).toBeNull();
  });
});

describe("NFR-9 / TC-085: daily backups kept 30 days and restorable", () => {
  const tmp: string[] = [];
  afterEach(() => {
    for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true });
    delete process.env.BACKUP_RETAIN_DAYS;
  });
  const dir = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "ads-backup-"));
    tmp.push(d);
    return d;
  };
  // 02:30 shop time on each day (America/New_York, the default setting).
  const at = (date: string) => setClockOffsetMs(localToInstant(date, 150, "America/New_York").getTime() - Date.now());

  it("retention is 35 days by default and never under 30", () => {
    expect(retainDays()).toBe(35);
    process.env.BACKUP_RETAIN_DAYS = "7";
    expect(retainDays()).toBe(30);
    process.env.BACKUP_RETAIN_DAYS = "60";
    expect(retainDays()).toBe(60);
  });

  it("after 40 days of running: one backup per day for the last 30 days, none missing; the day-after-X backup restores B9 into a separate copy", async () => {
    const db = await getDb();
    const backups = dir();
    const X = "2027-05-03";
    const start = addDays(X, -5);
    at(start);
    const s = await seedBookingSetup(db);
    const customer = await createVerifiedUser(db, { email: "b9@example.test", password: "Tst-Passw0rd!91", role: "customer" });
    let b9 = "";
    for (let i = 0; i < 40; i++) {
      const day = addDays(start, i);
      at(day);
      if (day === X) b9 = await seedBooking(db, { customerId: customer, serviceId: s.serviceId, date: addDays(X, 3), startMin: 600 });
      // The worker ticks every 30 s; a second tick the same day makes nothing new.
      expect(await ensureDailyBackup(backups)).not.toBeNull();
      expect(await ensureDailyBackup(backups)).toBeNull();
      // B9 is removed later, so only a backup can bring it back.
      if (day === addDays(X, 10)) await db.delete(bookings).where(eq(bookings.id, b9));
    }
    const today = addDays(start, 39);
    // Step 1: list backups.
    const listed = listBackups(backups).map((b) => b.date);
    const last30 = Array.from({ length: 30 }, (_, i) => addDays(today, -29 + i));
    for (const d of last30) expect(listed).toContain(d);
    expect(listed).toHaveLength(35); // the default 35-day window; older ones were deleted
    expect(listed[0]).toBe(addDays(today, -34));
    // Step 2: restore the backup from the day after X into a separate copy.
    const copy = path.join(dir(), "restore");
    const file = listBackups(backups).find((b) => b.date === addDays(X, 1))!.file;
    const client = await restoreEmbeddedBackup(file, copy);
    const rows = await client.query<{ id: string }>("select id from bookings where id = $1", [b9]);
    expect(rows.rows).toEqual([{ id: b9 }]);
    await client.close();
    // The live database no longer has B9; the restore didn't touch it.
    expect(await db.select().from(bookings).where(eq(bookings.id, b9))).toEqual([]);
  }, 600_000);

  it("review F-5: pg_dump gets the password in its environment, never on the command line", () => {
    const { args, env } = pgDumpCommand("postgres://shop:s%40cret@db.internal:5432/detailing?sslmode=require", "/b/x.dump");
    expect(args.join(" ")).not.toContain("cret");
    expect(args).toEqual(["--format=custom", "--file=/b/x.dump", "--dbname=postgres://shop@db.internal:5432/detailing?sslmode=require"]);
    expect(env.PGPASSWORD).toBe("s@cret");
  });

  it("pruning keeps the whole retention window, counted in shop days", () => {
    const d = dir();
    for (let i = 0; i < 50; i++) fs.writeFileSync(path.join(d, `backup-${addDays("2027-01-01", i)}.tar.gz`), "x");
    fs.writeFileSync(path.join(d, "notes.txt"), "not a backup");
    const removed = pruneBackups(addDays("2027-01-01", 49), d, 30);
    expect(removed).toHaveLength(20);
    expect(listBackups(d)).toHaveLength(30);
    expect(fs.existsSync(path.join(d, "notes.txt"))).toBe(true);
    // A window set under 30 days still keeps 30.
    expect(pruneBackups(addDays("2027-01-01", 49), d, 7)).toEqual([]);
    expect(listBackups(d)).toHaveLength(30);
  });
});

describe("P10 / A-100: production email transport (Postmark or Resend over HTTPS)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const k of ["MAIL_TRANSPORT", "MAIL_API_KEY", "MAIL_FROM"]) delete process.env[k];
  });
  const calls: { url: string; init: RequestInit }[] = [];
  const provider = (status: number, text = "{}") =>
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(text, { status });
    });
  const msg = { to: "Cust@Example.test", template: "password_reset", subject: "Reset", body: "Open https://shop/reset-password?token=SECRET123 to reset." };

  it("Postmark: the full message goes to the API with the server token; the stored copy is redacted and sent", async () => {
    Object.assign(process.env, { MAIL_TRANSPORT: "postmark", MAIL_API_KEY: "pm-key", MAIL_FROM: "Shop <hello@shop.example>" });
    calls.length = 0;
    provider(200);
    const db = await getDb();
    await sendEmail(db, msg);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.postmarkapp.com/email");
    expect((calls[0].init.headers as Record<string, string>)["X-Postmark-Server-Token"]).toBe("pm-key");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ From: "Shop <hello@shop.example>", To: "Cust@Example.test", Subject: "Reset", TextBody: msg.body, MessageStream: "outbound" });
    const [row] = await db.select().from(outbox);
    expect([row.status, row.error, row.body.includes("SECRET123"), row.sentAt !== null]).toEqual(["sent", null, false, true]);
  });

  it("Resend: bearer key and its JSON shape", async () => {
    Object.assign(process.env, { MAIL_TRANSPORT: "resend", MAIL_API_KEY: "re-key", MAIL_FROM: "hello@shop.example" });
    calls.length = 0;
    provider(200);
    await sendEmail(await getDb(), msg);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer re-key");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ from: "hello@shop.example", to: ["Cust@Example.test"], subject: "Reset", text: msg.body });
  });

  it("a refused or unreachable send is stored as failed with the reason, and doesn't break the caller", async () => {
    Object.assign(process.env, { MAIL_TRANSPORT: "postmark", MAIL_API_KEY: "pm-key", MAIL_FROM: "hello@shop.example" });
    provider(422, '{"Message":"Sender signature not confirmed"}');
    const db = await getDb();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sendEmail(db, msg)).resolves.toBe(false);
    vi.stubGlobal("fetch", async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    });
    await expect(sendEmail(db, msg)).resolves.toBe(false);
    delete process.env.MAIL_API_KEY;
    await sendEmail(db, msg);
    err.mockRestore();
    const rows = await db.select().from(outbox);
    expect(rows.map((r) => [r.status, r.sentAt])).toEqual([["failed", null], ["failed", null], ["failed", null]]);
    expect(rows.map((r) => r.error)).toEqual([
      'postmark answered 422: {"Message":"Sender signature not confirmed"}',
      "postmark unreachable: getaddrinfo ENOTFOUND",
      "MAIL_API_KEY and MAIL_FROM must be set",
    ]);
    expect(rows.every((r) => !r.body.includes("SECRET123"))).toBe(true);
  });

  it("review F-4: when the email fails, the customer's notification says so instead of 'sent'", async () => {
    const db = await getDb();
    const s = await seedBookingSetup(db);
    const customer = await createVerifiedUser(db, { email: "f4@example.test", password: "Tst-Passw0rd!91", role: "customer" });
    const id = await seedBooking(db, { customerId: customer, serviceId: s.serviceId, date: "2027-06-01", startMin: 600 });
    const b = { id, customerId: customer, guestEmail: null };
    const note = { template: "job_ready", kind: "update" as const, subject: "Ready", body: "Your car is ready." };
    Object.assign(process.env, { MAIL_TRANSPORT: "postmark", MAIL_API_KEY: "pm-key", MAIL_FROM: "hello@shop.example" });
    provider(200);
    expect(await messageCustomer(db, b, note)).toBe(true);
    provider(500, "down");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await messageCustomer(db, b, note)).toBe(false);
    err.mockRestore();
    const rows = await db.select().from(notifications).where(eq(notifications.userId, customer));
    expect(rows.map((n) => n.status).sort()).toEqual(["email_failed", "sent"]);
  });
});
