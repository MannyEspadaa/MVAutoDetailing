import { describe, it, expect, afterEach } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { auditLog, bookings, customerNotes, enquiries, rateLimits, notifications, outbox, payments, promotions, reviews, savedCards, sessions, users, vehicles } from "@/db/schema";
import { createVerifiedUser } from "@/server/users-admin";
import { buildReport, csvField, parseRange, rate, toCsv, CSV_REPORTS, type CsvReport } from "@/server/reports";
import { createPromotion, getPromotion, updatePromotion } from "@/server/promotions";
import { setTeamPermissions, setTeamRole } from "@/server/staff";
import { ENQUIRY_EMAIL_KEY, ENQUIRY_LIMITS, submitEnquiry } from "@/server/enquiries";
import { deleteAccount, exportPersonalData } from "@/server/privacy";
import { signIn } from "@/server/accounts";
import { listCustomers } from "@/server/customers";
import { listJobs } from "@/server/booking/admin";
import { addNote, advanceJob, jobDetail, loadJob, saveChecklist } from "@/server/booking/jobwork";
import { seedBooking, seedBookingSetup, seedCardPayment, seedSavedCard, seedStaff, seedVehicle } from "@/server/booking/seed";
import { createSession, readSession } from "@/lib/auth/session";
import { canAccess } from "@/lib/auth/policy";
import { setSetting } from "@/lib/settings";
import { localToInstant } from "@/lib/dates";
import { setClockOffsetMs } from "@/lib/clock";
import { mailTo } from "./helpers";

const PW = "correct-horse-9";
const TZ = "America/New_York";
afterEach(() => setClockOffsetMs(0));
/** Sets the clock to 09:00 on `date` (New York). */
function at(date: string) {
  setClockOffsetMs(localToInstant(date, 9 * 60, TZ).getTime() - Date.now());
}
let n = 0;
const tag = () => `${Date.now().toString(36)}${n++}`;
const customer = (db: DB, name = "Casey Eight") => createVerifiedUser(db, { email: `c8-${tag()}@example.test`, password: PW, role: "customer", name });

/** Clears every booking on the given dates (the unit database is shared by this file's tests). */
async function clearDates(db: DB, dates: string[]) {
  for (const d of dates) await db.delete(bookings).where(eq(bookings.date, d));
}
const week = (from: string) => Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

describe("UC-19 / FR-A10: reports (TC-067, PT-07)", () => {
  // Range R: Mon 1 – Sun 7 March 2027.
  const R = { from: "2027-03-01", to: "2027-03-07" };
  async function seedR(db: DB) {
    at("2027-03-10");
    await clearDates(db, [...week("2027-03-01"), ...week("2027-03-08"), "2027-02-20"]);
    const s = await seedBookingSetup(db);
    const staff01 = s.staffId;
    const staff02 = await seedStaff(db, "staff02@example.test", "Staff Two");
    const [c1, c2, c3, c4] = [await customer(db), await customer(db), await customer(db), await customer(db)];
    // Of 4 customers, 2 had an earlier booking (completed, before R).
    for (const c of [c1, c2]) await seedBooking(db, { customerId: c, serviceId: s.serviceId, date: "2027-02-20", startMin: 600, status: "completed", assignedStaffId: staff01 });
    const made = [
      await seedBooking(db, { customerId: c1, serviceId: s.serviceId, date: "2027-03-01", startMin: 600, status: "completed", assignedStaffId: staff01, totalCents: 8000, serviceName: "Exterior" }),
      await seedBooking(db, { customerId: c2, serviceId: s.serviceId, date: "2027-03-02", startMin: 600, status: "completed", assignedStaffId: staff01, totalCents: 8000, serviceName: "Exterior" }),
      await seedBooking(db, { customerId: c3, serviceId: s.serviceId, date: "2027-03-03", startMin: 600, status: "completed", assignedStaffId: staff02, totalCents: 22000, serviceName: "Full detail" }),
      await seedBooking(db, { customerId: c4, serviceId: s.serviceId, date: "2027-03-04", startMin: 600, status: "completed", assignedStaffId: staff02, totalCents: 22000, serviceName: "Full detail" }),
      await seedBooking(db, { customerId: c4, serviceId: s.serviceId, date: "2027-03-05", startMin: 600, status: "cancelled", assignedStaffId: staff01, totalCents: 8000, serviceName: "Exterior" }),
    ];
    for (const id of made.slice(0, 4)) await seedCardPayment(db, id, "deposit", 5000);
    return { s, staff01, staff02, made };
  }

  it("TC-067 s1: revenue $600; Exterior $160, Full detail $440; staff01 2, staff02 2; cancellation 1 of 5 (20%); repeat 2 of 4 (50%)", async () => {
    const db = await getDb();
    await seedR(db);
    const r = await buildReport(db, R);
    expect(r.revenueCents).toBe(60000);
    expect(r.byService.map((s) => [s.service, s.revenueCents, s.bookings])).toEqual([
      ["Full detail", 44000, 2],
      ["Exterior", 16000, 2],
    ]);
    expect(r.byStaff.map((s) => [s.staff, s.bookings])).toEqual([
      ["Staff One", 2],
      ["Staff Two", 2],
    ]);
    expect(rate(r.cancelled, r.total)).toBe("1 of 5 (20%)");
    expect(rate(r.repeatCustomers, r.customers)).toBe("2 of 4 (50%)");
    expect(r.byWeek.map((w) => [w.key, w.revenueCents])).toEqual([["2027-03-01", 60000]]);
  });

  it("TC-067 s2: a week with no bookings shows zero everywhere", async () => {
    const db = await getDb();
    await seedR(db);
    const r = await buildReport(db, { from: "2027-03-08", to: "2027-03-14" });
    expect([r.revenueCents, r.completed, r.total, r.cancelled, r.customers, r.repeatCustomers, r.byService.length, r.byStaff.length]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(r.byDay.map((d) => d.revenueCents)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect([rate(r.cancelled, r.total), rate(r.repeatCustomers, r.customers)]).toEqual(["0 of 0", "0 of 0"]);
  });

  it("TC-067 s3: each CSV has the same figures as the report", async () => {
    const db = await getDb();
    await seedR(db);
    const r = await buildReport(db, R);
    const csv = (k: CsvReport) => toCsv(r, k).trim().split("\r\n");
    expect(csv("summary")).toEqual(
      expect.arrayContaining(["Revenue before tax ($),600.00", "Cancellation rate,1 of 5 (20%)", "Repeat-customer rate,2 of 4 (50%)", "Completed bookings,4"]),
    );
    expect(csv("by-service")).toEqual(["Service,Completed bookings,Revenue ($)", "Full detail,2,440.00", "Exterior,2,160.00", "Total,4,600.00"]);
    expect(csv("by-staff")).toEqual(["Staff member,Bookings (not cancelled)", "Staff One,2", "Staff Two,2", "Total,4"]);
    expect(csv("by-week")).toEqual(["Week starting,Completed bookings,Revenue ($)", "2027-03-01,4,600.00", "Total,4,600.00"]);
    expect(csv("by-day").slice(1, 4)).toEqual(["2027-03-01,1,80.00", "2027-03-02,1,80.00", "2027-03-03,1,220.00"]);
    expect(Object.keys(CSV_REPORTS)).toEqual(["summary", "by-day", "by-week", "by-month", "by-service", "by-staff"]);
  });

  it("TC-067 s4: building reports and CSVs changes no booking or payment", async () => {
    const db = await getDb();
    await seedR(db);
    const snap = async () => JSON.stringify([await db.select().from(bookings).orderBy(bookings.id), await db.select().from(payments).orderBy(payments.id)]);
    const before = await snap();
    const r = await buildReport(db, R);
    for (const k of Object.keys(CSV_REPORTS) as CsvReport[]) toCsv(r, k);
    expect(await snap()).toBe(before);
  });

  it("PT-07: revenue by day and by month for a range crossing a month end", async () => {
    const db = await getDb();
    at("2027-04-10");
    const days = ["2027-03-30", "2027-03-31", "2027-04-01", "2027-04-02"];
    await clearDates(db, days);
    const s = await seedBookingSetup(db);
    const c = await customer(db);
    await seedBooking(db, { customerId: c, serviceId: s.serviceId, date: "2027-03-30", startMin: 600, status: "completed", totalCents: 8000 });
    await seedBooking(db, { customerId: c, serviceId: s.serviceId, date: "2027-03-30", startMin: 800, status: "completed", totalCents: 22000, serviceName: "Full detail" });
    await seedBooking(db, { customerId: c, serviceId: s.serviceId, date: "2027-04-02", startMin: 600, status: "completed", totalCents: 8000 });
    await seedBooking(db, { customerId: c, serviceId: s.serviceId, date: "2027-04-01", startMin: 600, status: "confirmed", totalCents: 8000 }); // not done: not revenue
    const r = await buildReport(db, { from: "2027-03-30", to: "2027-04-02" });
    expect(r.byDay.map((d) => [d.key, d.revenueCents])).toEqual([
      ["2027-03-30", 30000],
      ["2027-03-31", 0],
      ["2027-04-01", 0],
      ["2027-04-02", 8000],
    ]);
    expect(r.byMonth.map((m) => [m.label, m.revenueCents])).toEqual([
      ["Mar 2027", 30000],
      ["Apr 2027", 8000],
    ]);
    expect(toCsv(r, "by-month").trim().split("\r\n")).toEqual(["Month,Completed bookings,Revenue ($)", "2027-03,2,300.00", "2027-04,1,80.00", "Total,3,380.00"]);
  });

  it("revenue is before tax; tax and kept cancellation fees are their own figures (A-75)", async () => {
    const db = await getDb();
    at("2027-05-20");
    await clearDates(db, ["2027-05-10", "2027-05-11"]);
    const s = await seedBookingSetup(db);
    const c = await customer(db);
    const a = await seedBooking(db, { customerId: c, serviceId: s.serviceId, date: "2027-05-10", startMin: 600, status: "completed" });
    const b0 = (await db.select().from(bookings).where(eq(bookings.id, a)))[0];
    await db.update(bookings).set({ price: { ...b0.price, taxRateBps: 1000, taxCents: 800, totalCents: 8800 }, totalCents: 8800 }).where(eq(bookings.id, a));
    const x = await seedBooking(db, { customerId: c, serviceId: s.serviceId, date: "2027-05-11", startMin: 600, status: "cancelled" });
    await db.insert(payments).values({ bookingId: x, kind: "fee", amountCents: 2500, provider: "manual", providerRef: "fee", method: "card", createdAt: new Date() });
    const r = await buildReport(db, { from: "2027-05-10", to: "2027-05-11" });
    expect([r.revenueCents, r.taxCents, r.feesCents]).toEqual([8000, 800, 2500]);
  });

  it("the range must be two real dates, in order, up to 400 days; none means this week", async () => {
    const db = await getDb();
    at("2027-03-03"); // a Wednesday
    expect(await parseRange(db)).toEqual({ ok: true, range: { from: "2027-03-01", to: "2027-03-07" } });
    expect(await parseRange(db, "2027-03-07", "2027-03-01")).toMatchObject({ ok: false, error: "The end date is before the start date." });
    expect(await parseRange(db, "2027-02-30", "2027-03-01")).toMatchObject({ ok: false, error: "Enter both dates." });
    expect(await parseRange(db, "2026-01-01", "2027-03-01")).toMatchObject({ ok: false, error: "Choose a range of up to 400 days." });
  });

  it("CSV fields are quoted when needed, and spreadsheet formulas are neutralised", () => {
    expect([csvField("Exterior"), csvField("Wash, wax"), csvField('Say "hi"'), csvField("=HYPERLINK(1)"), csvField("+1"), csvField(-5), csvField("@x")]).toEqual([
      "Exterior",
      '"Wash, wax"',
      '"Say ""hi"""',
      "'=HYPERLINK(1)",
      "'+1",
      "-5",
      "'@x",
    ]);
  });
});

describe("FR-A13a / TC-069: discount codes", () => {
  it("TEST10 (10%, today + 7, limit 5) and TEST5OFF ($5) read back as entered, times used 0", async () => {
    const db = await getDb();
    at("2027-03-03");
    await db.delete(promotions).where(sql`${promotions.code} in ('TEST10', 'TEST5OFF')`);
    const admin = await createVerifiedUser(db, { email: `a8-${tag()}@example.test`, password: PW, role: "admin" });
    const a = await createPromotion(db, admin, { code: "test10", kind: "percent", value: "10", expiresOn: "2027-03-10", usageLimit: "5" });
    const b = await createPromotion(db, admin, { code: "TEST5OFF", kind: "amount", value: "5", expiresOn: "", usageLimit: "" });
    expect(a.ok && b.ok).toBe(true);
    const p1 = await getPromotion(db, a.ok ? a.id : "");
    const p2 = await getPromotion(db, b.ok ? b.id : "");
    expect([p1?.code, p1?.kind, p1?.value, p1?.expiresOn, p1?.usageLimit, p1?.timesUsed]).toEqual(["TEST10", "percent", 10, "2027-03-10", 5, 0]);
    expect([p2?.code, p2?.kind, p2?.value, p2?.expiresOn, p2?.usageLimit, p2?.timesUsed]).toEqual(["TEST5OFF", "amount", 500, null, null, 0]);
    expect(await createPromotion(db, admin, { code: "TEST10", kind: "amount", value: "1", expiresOn: "", usageLimit: "" })).toEqual({ ok: false, errors: { code: "TEST10 already exists." } });
    await db.delete(promotions).where(sql`${promotions.code} in ('TEST10', 'TEST5OFF')`); // cleanup
  });

  it("refuses bad codes, out-of-range amounts, past expiry and bad limits, and stores nothing", async () => {
    const db = await getDb();
    at("2027-03-03");
    const admin = await createVerifiedUser(db, { email: `a8-${tag()}@example.test`, password: PW, role: "admin" });
    const base = { code: "OKCODE", kind: "percent", value: "10", expiresOn: "", usageLimit: "" };
    const cases: [Partial<typeof base>, string, string][] = [
      [{ code: "a b" }, "code", "Use 3 to 20 letters, numbers or hyphens, starting with a letter or number."],
      [{ code: "" }, "code", "Enter a code."],
      [{ value: "0" }, "value", "Enter a whole percent from 1 to 100."],
      [{ value: "101" }, "value", "Enter a whole percent from 1 to 100."],
      [{ value: "12.5" }, "value", "Enter a whole percent from 1 to 100."],
      [{ kind: "amount", value: "0" }, "value", "Enter an amount from $0.01 to $10,000."],
      [{ kind: "amount", value: "10000.01" }, "value", "Enter an amount from $0.01 to $10,000."],
      [{ kind: "bogus" }, "kind", "Choose percent or amount."],
      [{ expiresOn: "2027-03-02" }, "expiresOn", "The expiry can't be before today (Wed, 3 Mar 2027)."],
      [{ usageLimit: "0" }, "usageLimit", "Enter a whole number from 1 to 100,000, or leave it blank for no limit."],
    ];
    for (const [change, field, msg] of cases) {
      const r = await createPromotion(db, admin, { ...base, ...change });
      expect([change, r.ok ? null : r.errors[field]]).toEqual([change, msg]);
    }
    expect((await db.select().from(promotions).where(eq(promotions.code, "OKCODE"))).length).toBe(0);
    // Today is allowed as the last day; an edit keeps an expiry that has since passed.
    const ok = await createPromotion(db, admin, { ...base, expiresOn: "2027-03-03" });
    expect(ok.ok).toBe(true);
    at("2027-03-20");
    expect(await updatePromotion(db, admin, ok.ok ? ok.id : "", { ...base, expiresOn: "2027-03-03", usageLimit: "9" })).toEqual({ ok: true });
    await db.delete(promotions).where(eq(promotions.code, "OKCODE"));
  });
});

describe("D-09 / ACCESS-4 (TC-075) and D-29: grants and roles", () => {
  it("TC-075: granting staff01 reports lets them in from their next request; removing it refuses them again", async () => {
    const db = await getDb();
    const admin = await createVerifiedUser(db, { email: `a8-${tag()}@example.test`, password: PW, role: "admin" });
    const staffId = await createVerifiedUser(db, { email: `s8-${tag()}@example.test`, password: PW, role: "staff" });
    const token = await createSession(db, staffId);
    expect(canAccess(await readSession(db, token), "reports")).toBe(false);
    expect(await setTeamPermissions(db, admin, staffId, ["reports"])).toEqual({ ok: true });
    const granted = await readSession(db, token);
    expect([canAccess(granted, "reports"), canAccess(granted, "businessSettings"), canAccess(granted, "manageCatalog")]).toEqual([true, false, false]);
    expect(await setTeamPermissions(db, admin, staffId, [])).toEqual({ ok: true });
    expect(canAccess(await readSession(db, token), "reports")).toBe(false);
    const audits = await db.select().from(auditLog).where(and(eq(auditLog.entityId, staffId), eq(auditLog.action, "user.permissions")));
    expect(audits.map((a) => (a.details as { summary: string }).summary.split(": ")[1])).toEqual(["permissions none → View reports", "permissions View reports → none"]);
  });

  it("unknown grants and grants for an admin are refused", async () => {
    const db = await getDb();
    const admin = await createVerifiedUser(db, { email: `a8-${tag()}@example.test`, password: PW, role: "admin" });
    const staffId = await createVerifiedUser(db, { email: `s8-${tag()}@example.test`, password: PW, role: "staff" });
    expect(await setTeamPermissions(db, admin, staffId, ["businessSettings"])).toEqual({ ok: false, errors: { form: "Unknown permission." } });
    expect(await setTeamPermissions(db, admin, admin, ["reports"])).toEqual({ ok: false, errors: { form: "Admins already have every permission." } });
  });

  it("'View all jobs' widens a staff member's job board and job pages to every job, read-only (review F-1)", async () => {
    const db = await getDb();
    at("2027-03-15");
    await clearDates(db, ["2027-03-16"]);
    const s = await seedBookingSetup(db);
    const admin = await createVerifiedUser(db, { email: `a8-${tag()}@example.test`, password: PW, role: "admin" });
    const other = await seedStaff(db, "staff02@example.test", "Staff Two");
    const j = await seedBooking(db, { customerId: null, serviceId: s.serviceId, date: "2027-03-16", startMin: 600, status: "confirmed", assignedStaffId: other });
    const staffId = await createVerifiedUser(db, { email: `s8-${tag()}@example.test`, password: PW, role: "staff" });
    const me = async () => (await db.select({ id: users.id, role: users.role, permissions: users.permissions }).from(users).where(eq(users.id, staffId)))[0];
    expect((await listJobs(db, await me(), "2027-03-16")).map((x) => x.id)).not.toContain(j);
    expect(await loadJob(db, await me(), j)).toMatchObject({ forbidden: true });
    await setTeamPermissions(db, admin, staffId, ["allJobs"]);
    expect((await listJobs(db, await me(), "2027-03-16")).map((x) => x.id)).toContain(j);
    expect(await loadJob(db, await me(), j, "view")).toMatchObject({ id: j });
    expect(await jobDetail(db, await me(), j)).toMatchObject({ ok: true, canWork: false });
    // Viewing only: every change still needs the assigned staff member or an admin.
    const refused = { ok: false, error: "This job isn't assigned to you.", forbidden: true };
    expect(await loadJob(db, await me(), j)).toEqual(refused);
    expect(await advanceJob(db, await me(), j, "in_progress")).toEqual(refused);
    expect(await addNote(db, await me(), j, "Not mine")).toEqual(refused);
    expect(await saveChecklist(db, await me(), j, [])).toEqual(refused);
    const [row] = await db.select().from(bookings).where(eq(bookings.id, j));
    expect([row.status, row.internalNote ?? ""]).toEqual(["confirmed", ""]);
    // The assigned staff member and an admin can still work on it.
    expect(await jobDetail(db, { id: other, role: "staff" as const, permissions: [] }, j)).toMatchObject({ ok: true, canWork: true });
    expect(await jobDetail(db, { id: admin, role: "admin" as const }, j)).toMatchObject({ ok: true, canWork: true });
  });

  it("D-29: staff ↔ admin; not your own role; the last admin stays; grants cleared on a change", async () => {
    const db = await getDb();
    const a1 = await createVerifiedUser(db, { email: `a8-${tag()}@example.test`, password: PW, role: "admin" });
    const staffId = await createVerifiedUser(db, { email: `s8-${tag()}@example.test`, password: PW, role: "staff" });
    await setTeamPermissions(db, a1, staffId, ["reports"]);
    expect(await setTeamRole(db, a1, a1, "staff")).toEqual({ ok: false, errors: { form: "You can't change your own role." } });
    expect(await setTeamRole(db, a1, staffId, "admin")).toEqual({ ok: true });
    const [u] = await db.select().from(users).where(eq(users.id, staffId));
    expect([u.role, u.permissions]).toEqual(["admin", []]);
    expect(await setTeamRole(db, a1, staffId, "customer")).toEqual({ ok: false, errors: { role: "Choose a role." } });
    expect(await setTeamRole(db, a1, staffId, "staff")).toEqual({ ok: true });
    // With exactly one admin left, it can't be made staff (even by another admin's request).
    const admins = await db.select({ id: users.id }).from(users).where(and(eq(users.role, "admin"), sql`${users.deletedAt} is null`));
    for (const x of admins.filter((x) => x.id !== a1)) await db.update(users).set({ role: "staff" }).where(eq(users.id, x.id));
    expect(await setTeamRole(db, staffId, a1, "staff")).toEqual({ ok: false, errors: { form: "The last admin can't be made staff." } });
    for (const x of admins.filter((x) => x.id !== a1)) await db.update(users).set({ role: "admin" }).where(eq(users.id, x.id));
  });
});

describe("UC-03 / D-14 (TC-008): contact enquiries", () => {
  it("TC-008: Test Visitor's message is stored and emailed to the business address", async () => {
    const db = await getDb();
    await setSetting(db, "businessEmail", "hello@redline.example");
    try {
      const r = await submitEnquiry(db, { name: "Test Visitor", email: "visitor01@example.test", phone: "", message: "Do you do boats?", website: "", ip: null });
      expect(r).toEqual({ ok: true, name: "Test Visitor", email: "visitor01@example.test" });
      const [e] = await db.select().from(enquiries).where(eq(enquiries.message, "Do you do boats?"));
      expect([e.name, e.email, e.status]).toEqual(["Test Visitor", "visitor01@example.test", "new"]);
      const mail = (await mailTo(db, "hello@redline.example", "enquiry")).at(-1)!;
      expect(mail.subject).toBe("New enquiry from Test Visitor");
      expect(mail.body).toContain("Do you do boats?");
      expect(mail.body).toContain("Email: visitor01@example.test");
      await db.delete(enquiries).where(eq(enquiries.id, e.id)); // cleanup: "Delete the enquiry"
    } finally {
      await setSetting(db, "businessEmail", "");
    }
  });

  it("A-79: with no business email, it goes to every admin", async () => {
    const db = await getDb();
    const adminEmail = `a8-${tag()}@example.test`;
    await createVerifiedUser(db, { email: adminEmail, password: PW, role: "admin" });
    await submitEnquiry(db, { name: "Pat", email: `p-${tag()}@example.test`, phone: "+1 555 0100", message: "Hours on Sunday?", website: "", ip: null });
    expect((await mailTo(db, adminEmail, "enquiry")).at(-1)?.body).toContain("Phone: +1 555 0100");
  });

  it("review F-4: past the business-wide hourly cap, enquiries are still stored but not emailed", async () => {
    const db = await getDb();
    const saved = ENQUIRY_LIMITS.emailsPerHour.max;
    await db.delete(rateLimits).where(eq(rateLimits.key, ENQUIRY_EMAIL_KEY));
    await setSetting(db, "businessEmail", "cap@redline.example");
    ENQUIRY_LIMITS.emailsPerHour.max = 2;
    try {
      const before = (await mailTo(db, "cap@redline.example", "enquiry")).length;
      for (let i = 0; i < 3; i++)
        expect((await submitEnquiry(db, { name: `Cap ${i}`, email: `cap${i}-${tag()}@example.test`, phone: "", message: `Cap test ${i}`, website: "", ip: null })).ok).toBe(true);
      expect((await mailTo(db, "cap@redline.example", "enquiry")).length - before).toBe(2);
      expect((await db.select().from(enquiries).where(sql`${enquiries.message} like 'Cap test %'`)).length).toBe(3);
    } finally {
      ENQUIRY_LIMITS.emailsPerHour.max = saved;
      await db.delete(rateLimits).where(eq(rateLimits.key, ENQUIRY_EMAIL_KEY));
      await db.delete(enquiries).where(sql`${enquiries.message} like 'Cap test %'`);
      await setSetting(db, "businessEmail", "");
    }
  });

  it("checks each field; a filled hidden field stores nothing; a fourth message from one address in an hour is refused", async () => {
    const db = await getDb();
    const bad = await submitEnquiry(db, { name: "", email: "nope", phone: "abc", message: "", website: "", ip: null });
    expect(bad).toEqual({ ok: false, errors: { name: "Enter your name.", email: "Enter a valid email address so we can reply.", phone: "Enter a phone number using digits, spaces and an optional leading +.", message: "Write your message." } });
    const count = async () => (await db.select().from(enquiries)).length;
    const before = await count();
    expect((await submitEnquiry(db, { name: "Bot", email: "bot@example.test", phone: "", message: "Buy now", website: "http://spam", ip: null })).ok).toBe(true);
    expect(await count()).toBe(before);
    const email = `r-${tag()}@example.test`;
    for (let i = 0; i < 3; i++) expect((await submitEnquiry(db, { name: "R", email, phone: "", message: `Message ${i}`, website: "", ip: null })).ok).toBe(true);
    expect(await submitEnquiry(db, { name: "R", email, phone: "", message: "Again", website: "", ip: null })).toEqual({
      ok: false,
      errors: { form: "You've sent several messages in the last hour. Please call us, or try again later." },
    });
    expect(await count()).toBe(before + 3);
  });
});

describe("FR-C16 / TC-046 (D-15): download personal data and delete the account", () => {
  async function cust04(db: DB) {
    at("2027-03-20");
    const s = await seedBookingSetup(db);
    const id = await customer(db, "Cust Four");
    await db.update(users).set({ phone: "+1 555 0104", defaultAddress: "4 Elm St" }).where(eq(users.id, id));
    const v = await seedVehicle(db, id, { make: "Honda", model: "Civic", year: 2020, size: "sedan" });
    const b = await seedBooking(db, { customerId: id, serviceId: s.serviceId, date: "2027-03-10", startMin: 600, status: "completed", vehicleId: v });
    await seedCardPayment(db, b, "deposit", 5000);
    await seedSavedCard(db, id);
    await db.insert(customerNotes).values({ customerId: id, body: "Prefers mornings", createdAt: new Date() });
    const [u] = await db.select().from(users).where(eq(users.id, id));
    return { s, id, email: u.email, v, b };
  }

  it("s1: the download holds the profile, the vehicle and the booking with its payment, and no card number", async () => {
    const db = await getDb();
    const c = await cust04(db);
    const d = await exportPersonalData(db, c.id);
    expect(d?.profile).toMatchObject({ name: "Cust Four", email: c.email, phone: "+1 555 0104", defaultAddress: "4 Elm St" });
    expect(d?.vehicles.map((v) => [v.make, v.model, v.year])).toEqual([["Honda", "Civic", 2020]]);
    expect(d?.bookings.map((b) => [b.date, b.status, b.service, b.total, b.payments.map((p) => [p.type, p.amount, p.card])])).toEqual([["2027-03-10", "Completed", "Exterior", 80, [["deposit", 50, "Visa ending 4242"]]]]);
    expect(JSON.stringify(d)).not.toMatch(/4242 ?4242|password|hash/i);
  });

  it("s2–s4: deleting ends the session, sign-in is refused, and the admin no longer finds an active customer; bookings and payments stay", async () => {
    const db = await getDb();
    const c = await cust04(db);
    const token = await createSession(db, c.id);
    expect(await deleteAccount(db, c.id, { password: "wrong", confirm: true })).toEqual({ ok: false, errors: { password: "That password isn't right." } });
    expect(await deleteAccount(db, c.id, { password: PW, confirm: false })).toEqual({ ok: false, errors: { confirm: "Tick the box to confirm." } });
    expect(await deleteAccount(db, c.id, { password: PW, confirm: true })).toEqual({ ok: true });
    // s2: the deletion itself removes the sessions (counted before readSession, which also refuses a deleted user).
    expect((await db.select().from(sessions).where(eq(sessions.userId, c.id))).length).toBe(0);
    expect(await readSession(db, token)).toBeNull();
    expect((await signIn(db, { email: c.email, password: PW, ip: null })).ok).toBe(false); // s3
    expect((await listCustomers(db, c.email)).length).toBe(0); // s4
    expect((await listCustomers(db, "Cust Four")).length).toBe(0);
    const [u] = await db.select().from(users).where(eq(users.id, c.id));
    expect([u.email, u.name, u.phone, u.defaultAddress, u.passwordHash, !!u.deletedAt]).toEqual([`deleted-${c.id}@deleted.invalid`, null, null, null, null, true]);
    expect((await db.select().from(bookings).where(eq(bookings.id, c.b))).length).toBe(1); // D-15
    expect((await db.select().from(payments).where(eq(payments.bookingId, c.b))).length).toBe(1);
    expect((await db.select().from(savedCards).where(eq(savedCards.userId, c.id))).length).toBe(0);
    expect((await db.select().from(notifications).where(eq(notifications.userId, c.id))).length).toBe(0);
    expect((await db.select().from(customerNotes).where(eq(customerNotes.customerId, c.id))).length).toBe(0); // review F-5
    const [veh] = await db.select().from(vehicles).where(eq(vehicles.id, c.v));
    expect([veh.plate, !!veh.hiddenAt]).toEqual(["", true]);
    expect((await db.select().from(outbox).where(eq(outbox.toAddress, c.email))).length).toBe(0);
    // The address is free again: a new account can use it.
    expect(await createVerifiedUser(db, { email: c.email, password: PW, role: "customer" })).toBeTruthy();
  });

  it("A-80: refused while a booking isn't finished; a review stays, shown as 'A customer'", async () => {
    const db = await getDb();
    const c = await cust04(db);
    const open = await seedBooking(db, { customerId: c.id, serviceId: c.s.serviceId, date: "2027-03-25", startMin: 600, status: "confirmed" });
    const r = await deleteAccount(db, c.id, { password: PW, confirm: true });
    expect(r.ok ? "" : r.errors.form).toMatch(/^You still have a booking that isn't finished \([A-Z0-9]{6}\)\. Cancel it first, or call us/);
    await db.update(bookings).set({ status: "cancelled" }).where(eq(bookings.id, open));
    await db.insert(reviews).values({ bookingId: c.b, customerId: c.id, authorName: "Cust F.", rating: 5, text: "Great", status: "approved", createdAt: new Date() });
    expect(await deleteAccount(db, c.id, { password: PW, confirm: true })).toEqual({ ok: true });
    expect((await db.select().from(reviews).where(eq(reviews.bookingId, c.b))).map((x) => [x.authorName, x.text])).toEqual([["A customer", "Great"]]);
    await db.delete(reviews).where(eq(reviews.bookingId, c.b));
  });
});
