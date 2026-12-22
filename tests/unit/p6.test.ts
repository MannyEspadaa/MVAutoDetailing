import { describe, it, expect, afterEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { auditLog, bookings, fakeProviderEvents, fakeProviderSessions, jobs, payments, savedCards, staffDaysOff } from "@/db/schema";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { createVerifiedUser } from "@/server/users-admin";
import { isOffered } from "@/server/booking/availability";
import { adminCancelTerms, cancelByAdmin, moveBooking, overview, } from "@/server/booking/admin";
import { changePreview, customerCancel, customerReschedule, rescheduleTimes } from "@/server/booking/changes";
import { balanceKey, ledger, parseCents, paymentRows, payBalance, recordPayment, refundByAdmin } from "@/server/booking/money";
import { invoicePdf, receiptPdf } from "@/server/booking/documents";
import { renderPdf } from "@/lib/pdf";
import { getBooking } from "@/server/booking/service";
import { listServicesAdmin, updateService } from "@/server/catalog";
import { saveBusiness } from "@/server/site";
import { seedBooking, seedBookingSetup, seedCardPayment, seedSavedCard, seedStaff } from "@/server/booking/seed";
import { AREAS, canAccess } from "@/lib/auth/policy";
import { getSettings, setSetting } from "@/lib/settings";
import { localToInstant } from "@/lib/dates";
import { setClockOffsetMs, now, HOUR, MINUTE } from "@/lib/clock";
import { mailTo } from "./helpers";

const PW = "correct-horse-9";
const D = "2027-01-13"; // Wednesday
const D1 = "2027-01-14"; // D+1, Thursday
const TZ = "America/New_York";
const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
afterEach(() => setClockOffsetMs(0));

/** Sets the clock `ms` before D at `hhmm` (New York time). */
function before(ms: number, date = D, hhmm = "10:00") {
  setClockOffsetMs(localToInstant(date, min(hhmm), TZ).getTime() - ms - Date.now());
}

let n = 0;
async function setup(opts: { status?: "booked" | "confirmed" | "in_progress" | "ready" | "completed" | "cancelled"; hoursBefore?: number; deposit?: boolean; assigned?: boolean } = {}) {
  before((opts.hoursBefore ?? 72) * HOUR);
  const db = await getDb();
  const s = await seedBookingSetup(db);
  await setSetting(db, "cancelCutoffHours", 24);
  await setSetting(db, "cancelFeeCents", 2500);
  const tag = `${Date.now().toString(36)}${n++}`;
  const custEmail = `c6-${tag}@example.test`;
  const custId = await createVerifiedUser(db, { email: custEmail, password: PW, role: "customer", name: "Cust Six" });
  const adminId = await createVerifiedUser(db, { email: `a6-${tag}@example.test`, password: PW, role: "admin", name: "Admin One" });
  // Each test uses its own empty day, so earlier tests' bookings never get in the way.
  await db.delete(bookings).where(eq(bookings.date, D));
  await db.delete(bookings).where(eq(bookings.date, D1));
  const id = await seedBooking(db, { customerId: custId, serviceId: s.serviceId, date: D, startMin: min("10:00"), status: opts.status ?? "booked", assignedStaffId: opts.assigned === false ? null : s.staffId });
  if (opts.deposit !== false) await seedCardPayment(db, id, "deposit", 5000);
  const owner = { key: `user:${custId}`, userId: custId };
  return { db, ...s, staff01: s.staffId, custId, custEmail, adminId, id, owner };
}
const row = async (db: DB, id: string) => (await db.select().from(bookings).where(eq(bookings.id, id)))[0];
const events = async (db: DB) => db.select().from(fakeProviderEvents);
/** Provider events made since `before`, by id (timestamps follow the moving test clock). */
const since = async (db: DB, before: { id: string }[]) => {
  const seen = new Set(before.map((e) => e.id));
  return (await events(db)).filter((e) => !seen.has(e.id));
};
const refundsOf = async (db: DB, id: string) => (await paymentRows(db, id)).filter((p) => p.kind === "refund");

describe("UC-08 reschedule outside the cutoff (TC-029)", () => {
  for (const status of ["booked", "confirmed"] as const) {
    it(`${status}: no fee; moves to D+1 14:00 keeping its status; old slot free; customer and staff told; no money moves`, async () => {
      const { db, id, owner, custEmail, staff01 } = await setup({ status, hoursBefore: 72 });
      const pre = await changePreview(db, owner, id);
      expect(pre).toMatchObject({ ok: true, inside: false, feeCents: 0 });
      const times = await rescheduleTimes(db, owner, id, "2027-01-11");
      expect(times.ok && times.days.find((d) => d.date === D1)?.times).toContain(min("14:00"));
      const onD = times.ok ? times.days.find((d) => d.date === D)!.times : [];
      expect(onD).not.toContain(min("10:00")); // its own current time isn't offered
      expect(onD).toContain(min("12:00"));
      const ev0 = await events(db);
      const r = await customerReschedule(db, owner, id, D1, min("14:00"), null);
      expect(r).toEqual({ ok: true, feeCents: 0, refundedCents: 0 });
      const b = await row(db, id);
      expect([b.date, b.startMin, b.status, b.assignedStaffId]).toEqual([D1, min("14:00"), status, staff01]);
      expect(b.startsAt.toISOString()).toBe(localToInstant(D1, min("14:00"), TZ).toISOString());
      expect(await isOffered(db, D, min("10:00"), 90)).toBe(true); // step 3
      expect((await mailTo(db, custEmail, "booking_rescheduled")).at(-1)?.body).toMatch(/Was: Wed, 13 Jan 2027 10:00\nNow: Thu, 14 Jan 2027 14:00/);
      expect((await mailTo(db, "staff01@example.test", "job_changed")).at(-1)?.subject).toBe("Job moved to Thu, 14 Jan 2027 14:00");
      expect(await since(db, ev0)).toEqual([]); // step 5
      expect((await paymentRows(db, id)).map((p) => p.kind)).toEqual(["deposit"]);
      // The reminder follows the new time (24 h before).
      const [job] = await db.select().from(jobs).where(eq(jobs.id, b.reminderJobId!));
      expect(job.runAt.toISOString()).toBe(new Date(b.startsAt.getTime() - 24 * HOUR).toISOString());
      const [a] = await db.select().from(auditLog).where(and(eq(auditLog.entityId, id), eq(auditLog.action, "booking.reschedule")));
      expect(a.actorUserId).toBe(owner.userId);
    });
  }

  it("a time that is taken, or the same time, is refused and nothing changes", async () => {
    const { db, id, owner, serviceId } = await setup();
    await seedBooking(db, { customerId: null, serviceId, date: D1, startMin: min("14:00") });
    expect(await customerReschedule(db, owner, id, D1, min("14:00"), null)).toEqual({ ok: false, error: "Sorry, that time is no longer available. Pick another time." });
    expect(await customerReschedule(db, owner, id, D, min("10:00"), null)).toMatchObject({ ok: false });
    expect((await row(db, id)).date).toBe(D);
  });

  it("A-51: the assigned staff member is dropped, and told, when they can't take the new time", async () => {
    const { db, id, owner, staff01 } = await setup();
    await seedStaff(db, `s6-${Date.now()}@example.test`, "Staff Two", ["thu"]);
    await db.insert(staffDaysOff).values({ staffId: staff01, date: D1, note: "" }).onConflictDoNothing();
    try {
      expect(await customerReschedule(db, owner, id, D1, min("14:00"), null)).toMatchObject({ ok: true });
      expect((await row(db, id)).assignedStaffId).toBeNull();
      expect((await mailTo(db, "staff01@example.test", "job_changed")).at(-1)?.subject).toBe("Job moved off your schedule");
    } finally {
      await db.delete(staffDaysOff).where(and(eq(staffDaysOff.staffId, staff01), eq(staffDaysOff.date, D1)));
    }
  });
});

describe("UC-08 3b: cancel outside the cutoff refunds the deposit to the card (TC-030)", () => {
  it("48 hours before: no fee; Cancelled; $50 refund to the card ending 4242 at the provider and in payments; slot free", async () => {
    const { db, id, owner } = await setup({ hoursBefore: 48 });
    expect(await changePreview(db, owner, id)).toMatchObject({ ok: true, inside: false, feeCents: 0, refundCents: 5000 });
    const ev0 = await events(db);
    const r = await customerCancel(db, owner, id, null);
    expect(r).toEqual({ ok: true, feeCents: 0, refundedCents: 5000 });
    expect((await row(db, id)).status).toBe("cancelled");
    const [ev, ...more] = await since(db, ev0);
    expect(more).toEqual([]);
    expect([ev.kind, ev.amountCents, ev.cardLast4]).toEqual(["refund", 5000, "4242"]);
    const refunds = await refundsOf(db, id);
    expect(refunds.map((p) => [p.amountCents, p.cardLast4, p.providerRef])).toEqual([[5000, "4242", ev.ref]]);
    expect(await isOffered(db, D, min("10:00"), 90)).toBe(true);
    expect(ledger((await row(db, id))!, await paymentRows(db, id))).toMatchObject({ received: 0, fees: 0 });
  });
});

describe("UC-08 3a: cancel inside the cutoff shows and keeps the fee (TC-031, D-06)", () => {
  it("12 hours before: $25 fee asked for; declining leaves it Confirmed; confirming keeps $25 and refunds only the $25 remainder", async () => {
    const { db, id, owner } = await setup({ status: "confirmed", hoursBefore: 12 });
    expect(await changePreview(db, owner, id)).toMatchObject({ ok: true, inside: true, feeCents: 2500, refundCents: 2500 });
    // Step 1: without accepting the fee, the server asks for confirmation.
    const ask = await customerCancel(db, owner, id, null);
    expect(ask).toMatchObject({ ok: false, needsConfirm: true, feeCents: 2500 });
    // Step 2: declined — unchanged.
    let b = await row(db, id);
    expect([b.status, b.date, b.startMin]).toEqual(["confirmed", D, min("10:00")]);
    expect(await paymentRows(db, id)).toHaveLength(1);
    // Step 3: confirmed.
    expect(await customerCancel(db, owner, id, 2500)).toEqual({ ok: true, feeCents: 2500, refundedCents: 2500 });
    b = await row(db, id);
    expect(b.status).toBe("cancelled");
    // Step 4: a $25 fee against the deposit; no $50 refund.
    const rows = await paymentRows(db, id);
    const deposit = rows.find((p) => p.kind === "deposit")!;
    expect(rows.filter((p) => p.kind === "fee").map((p) => [p.amountCents, p.refundOf])).toEqual([[2500, deposit.id]]);
    expect(rows.filter((p) => p.kind === "refund").map((p) => p.amountCents)).toEqual([2500]);
    expect(rows.some((p) => p.kind === "refund" && p.amountCents === 5000)).toBe(false);
  });

  it("a fee that differs from the one shown (stale page or tampered request) is asked for again", async () => {
    const { db, id, owner } = await setup({ hoursBefore: 12 });
    expect(await customerCancel(db, owner, id, 0)).toMatchObject({ needsConfirm: true, feeCents: 2500 });
    expect(await customerCancel(db, owner, id, 2000)).toMatchObject({ needsConfirm: true, feeCents: 2500 });
    expect((await row(db, id)).status).toBe("booked");
  });
});

describe("D-05: reschedule inside the cutoff carries the same fee (TC-032)", () => {
  it("12 hours before: fee asked for; after confirming, moved to D+1 14:00 with $25 kept and nothing refunded", async () => {
    const { db, id, owner } = await setup({ hoursBefore: 12 });
    expect(await customerReschedule(db, owner, id, D1, min("14:00"), null)).toMatchObject({ ok: false, needsConfirm: true, feeCents: 2500 });
    expect((await row(db, id)).date).toBe(D);
    expect(await customerReschedule(db, owner, id, D1, min("14:00"), 2500)).toEqual({ ok: true, feeCents: 2500, refundedCents: 0 });
    const b = await row(db, id);
    expect([b.date, b.startMin]).toEqual([D1, min("14:00")]);
    const rows = await paymentRows(db, id);
    expect(rows.map((p) => [p.kind, p.amountCents])).toEqual([
      ["deposit", 5000],
      ["fee", 2500],
    ]);
    // Balance due grows by the fee: $80 total, $25 credit left.
    expect(ledger(b, rows).due).toBe(5500);
  });
});

describe("D-04: exactly at the cutoff is outside (TC-033)", () => {
  const cases: [string, number, boolean][] = [
    ["25 hours", 25 * HOUR, false],
    ["exactly 24 hours", 24 * HOUR, false],
    ["24 hours less one minute", 24 * HOUR - MINUTE, true],
    ["23 hours", 23 * HOUR, true],
  ];
  for (const [label, ms, inside] of cases) {
    it(`${label} before: ${inside ? "inside, $25 fee" : "outside, no fee, full refund"}`, async () => {
      const { db, id, owner } = await setup({ hoursBefore: 72 });
      before(ms);
      expect(await changePreview(db, owner, id)).toMatchObject({ ok: true, inside, feeCents: inside ? 2500 : 0 });
      const r = await customerCancel(db, owner, id, inside ? 2500 : null);
      expect(r).toEqual({ ok: true, feeCents: inside ? 2500 : 0, refundedCents: inside ? 2500 : 5000 });
    });
  }
});

describe("UC-08 precondition: only Booked or Confirmed, own bookings, signed in (TC-034, TC-074 s2, D-25)", () => {
  for (const status of ["in_progress", "ready", "completed", "cancelled"] as const) {
    it(`${status}: neither reschedule nor cancel is offered or accepted; unchanged`, async () => {
      const { db, id, owner } = await setup({ status, hoursBefore: 72 });
      expect((await changePreview(db, owner, id)).ok).toBe(false);
      expect(await customerCancel(db, owner, id, 0)).toMatchObject({ ok: false });
      expect(await customerReschedule(db, owner, id, D1, min("14:00"), 0)).toMatchObject({ ok: false });
      const b = await row(db, id);
      expect([b.status, b.date, b.startMin]).toEqual([status, D, min("10:00")]);
      expect((await paymentRows(db, id)).map((p) => p.kind)).toEqual(["deposit"]);
    });
  }

  it("another customer's booking reads as missing and is unchanged (TC-074 s2)", async () => {
    const { db, id } = await setup();
    const other = await createVerifiedUser(db, { email: `c6-other-${Date.now()}@example.test`, password: PW, role: "customer" });
    const o = { key: `user:${other}`, userId: other };
    expect(await customerCancel(db, o, id, 0)).toEqual({ ok: false, error: "This booking no longer exists." });
    expect(await customerReschedule(db, o, id, D1, min("14:00"), 0)).toEqual({ ok: false, error: "This booking no longer exists." });
    expect((await row(db, id)).status).toBe("booked");
  });

  it("D-25: a guest (no account) can't change a booking online", async () => {
    const { db, serviceId } = await setup();
    const g = await seedBooking(db, { customerId: null, guestName: "Guest", guestEmail: "g6@example.test", serviceId, date: D, startMin: min("12:00") });
    const guest = { key: "guest:abc", userId: null };
    expect(await customerCancel(db, guest, g, 0)).toEqual({ ok: false, error: "Sign in to change a booking." });
    expect((await row(db, g)).status).toBe("booked");
  });
});

describe("PT-04: cancelling notifies the customer and the assigned staff member", () => {
  it("both get a notice; the customer's says what was refunded", async () => {
    const { db, id, owner, custEmail } = await setup({ hoursBefore: 48 });
    await customerCancel(db, owner, id, null);
    expect((await mailTo(db, custEmail, "booking_cancelled")).at(-1)?.body).toMatch(/\$50 is being refunded to your card ending 4242/);
    expect((await mailTo(db, "staff01@example.test", "job_changed")).at(-1)?.subject).toBe("Job cancelled: Wed, 13 Jan 2027 10:00");
  });
});

describe("UC-10: the customer pays the balance with a saved card (TC-040)", () => {
  it("Ready, $80 total, $50 deposit: $30 due; paying charges $30 to the card ending 4242; due $0; invoice paid; PDFs show $80, $50 and $30", async () => {
    const { db, id, custId } = await setup({ status: "ready", hoursBefore: 72 });
    const card = await seedSavedCard(db, custId, "4242");
    let b = (await getBooking(db, id))!;
    expect(ledger(b, await paymentRows(db, id))).toMatchObject({ due: 3000, state: "outstanding" });
    const ev0 = await events(db);
    expect(await payBalance(db, custId, id, card)).toEqual({ ok: true, cents: 3000 });
    const ev = await since(db, ev0);
    expect(ev.map((e) => [e.kind, e.amountCents, e.cardLast4])).toEqual([["charge", 3000, "4242"]]);
    b = (await getBooking(db, id))!;
    expect(ledger(b, await paymentRows(db, id))).toMatchObject({ due: 0, state: "paid" });
    const text = (u: Uint8Array) => Buffer.from(u).toString("latin1");
    const inv = text(await invoicePdf(db, b));
    const rec = text(await receiptPdf(db, b));
    for (const pdf of [inv, rec]) {
      expect(pdf.startsWith("%PDF-1.4")).toBe(true);
      expect(pdf).toContain("(Total) Tj");
      expect(pdf).toContain("($80.00) Tj");
      expect(pdf).toContain("($50.00) Tj");
      expect(pdf).toContain("($30.00) Tj");
      expect(pdf).toContain("(Status: PAID) Tj");
    }
    // A second attempt charges nothing.
    expect(await payBalance(db, custId, id, card)).toEqual({ ok: false, error: "Nothing is owed on this booking." });
    expect(await since(db, ev0)).toHaveLength(1);
  });

  it("refused before the job is ready, with another customer's card, or for someone else's booking", async () => {
    const { db, id, custId } = await setup({ status: "confirmed" });
    const card = await seedSavedCard(db, custId);
    expect(await payBalance(db, custId, id, card)).toEqual({ ok: false, error: "The balance can be paid online once your vehicle is ready." });
    await db.update(bookings).set({ status: "ready" }).where(eq(bookings.id, id));
    const other = await createVerifiedUser(db, { email: `c6-o2-${Date.now()}@example.test`, password: PW, role: "customer" });
    const otherCard = await seedSavedCard(db, other);
    expect(await payBalance(db, custId, id, otherCard)).toEqual({ ok: false, error: "Choose one of your saved cards." });
    expect(await payBalance(db, other, id, otherCard)).toEqual({ ok: false, error: "This booking no longer exists." });
  });

  it("TC-041 (unit part): payment and saved-card rows hold only references, brand and last four", async () => {
    const { db, id, custId } = await setup({ status: "ready" });
    const card = await seedSavedCard(db, custId);
    await payBalance(db, custId, id, card);
    const dump = JSON.stringify([await paymentRows(db, id), await db.select().from(savedCards).where(eq(savedCards.userId, custId))]);
    expect(dump).not.toMatch(/4242\s?4242\s?4242\s?4242/);
    expect(dump).not.toMatch(/"cvc"|"cardNumber"/i);
  });
});

describe("UC-18: admin records payments and refunds; the invoice follows (TC-065)", () => {
  it("B7 $80 with $50 card deposit: Outstanding $30 → $30 cash → Paid $0 → $30 refund to the card → Outstanding $30, provider shows the refund", async () => {
    const { db, id, adminId } = await setup({ status: "confirmed" });
    const state = async () => {
      const l = ledger((await row(db, id))!, await paymentRows(db, id));
      return [l.state, l.due];
    };
    expect(await state()).toEqual(["outstanding", 3000]);
    expect(await recordPayment(db, { id: adminId, role: "admin" }, id, { amount: "30", method: "cash" })).toEqual({ ok: true });
    expect(await state()).toEqual(["paid", 0]);
    const ev0 = await events(db);
    expect(await refundByAdmin(db, adminId, id, { amount: "30", to: "original" })).toEqual({ ok: true });
    expect(await state()).toEqual(["outstanding", 3000]);
    const ev = await since(db, ev0);
    expect(ev.map((e) => [e.kind, e.amountCents, e.cardLast4])).toEqual([["refund", 3000, "4242"]]);
    const audit = await db.select().from(auditLog).where(eq(auditLog.entityId, id));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["payment.record", "payment.refund"]));
    expect(audit.every((a) => a.actorUserId === adminId)).toBe(true);
  });

  it("bad amounts, more than is owed, and refunds beyond what was received are refused", async () => {
    const { db, id, adminId } = await setup();
    const admin = { id: adminId, role: "admin" as const };
    expect(await recordPayment(db, admin, id, { amount: "abc", method: "cash" })).toMatchObject({ ok: false, error: "Enter the amount in dollars, for example 30." });
    expect(await recordPayment(db, admin, id, { amount: "0", method: "cash" })).toMatchObject({ ok: false });
    expect(await recordPayment(db, admin, id, { amount: "30", method: "cheque" })).toMatchObject({ ok: false, error: "Choose cash or card." });
    expect(await recordPayment(db, admin, id, { amount: "30.01", method: "cash" })).toEqual({ ok: false, error: "Only $30 is owed." });
    expect(await refundByAdmin(db, adminId, id, { amount: "50.01", to: "original" })).toEqual({ ok: false, error: "Only $50 can be refunded on this booking." });
    expect(await refundByAdmin(db, adminId, id, { amount: "20", to: "cash" })).toEqual({ ok: true });
    expect((await refundsOf(db, id)).map((p) => [p.amountCents, p.method])).toEqual([[2000, "cash"]]);
    expect(parseCents("$1,250.5")).toBe(125050);
  });
});

describe("D-02: staff record a balance on their own assigned job only (TC-066)", () => {
  it("staff01 records $30 cash on an assigned Ready job; staff02 is refused; refunds stay admin only", async () => {
    const { db, id, staff01 } = await setup({ status: "ready" });
    const staff02 = await seedStaff(db, `s6b-${Date.now()}@example.test`, "Staff Two");
    expect(await recordPayment(db, { id: staff02, role: "staff" }, id, { amount: "30", method: "cash" })).toEqual({ ok: false, error: "You can only record payments for your own jobs." });
    expect(await recordPayment(db, { id: staff01, role: "staff" }, id, { amount: "30", method: "cash" })).toEqual({ ok: true });
    const rows = await paymentRows(db, id);
    expect(rows.filter((p) => p.kind === "balance").map((p) => [p.amountCents, p.method, p.recordedBy])).toEqual([[3000, "cash", staff01]]);
    expect(canAccess({ role: "staff" } as never, "recordPayment")).toBe(true);
    expect(canAccess({ role: "staff" } as never, "manageBookings")).toBe(false);
    expect(AREAS.recordPayment).toEqual(["staff", "admin"]);
  });
});

describe("FR-A15: the audit log names who changed a booking, price or payment (TC-071)", () => {
  it("moving B1 an hour, changing the price to $85 and recording $10 cash each leave an entry by admin01", async () => {
    const { db, id, adminId, serviceId, engineBayId } = await setup();
    const t0 = Date.now();
    expect((await moveBooking(db, adminId, id, D, min("11:00"), false)).ok).toBe(true);
    const svc = (await listServicesAdmin(db)).find((s) => s.id === serviceId)!;
    await updateService(db, serviceId, { name: svc.name, description: svc.description, inclusions: svc.inclusions.join("\n"), durationMin: String(svc.durationMin), prices: { sedan: "85", suv: "100", truck: "110", van: "120" }, active: true, addOnIds: [engineBayId] }, adminId);
    expect(await recordPayment(db, { id: adminId, role: "admin" }, id, { amount: "10", method: "cash" })).toEqual({ ok: true });
    const rows = (await db.select().from(auditLog).where(eq(auditLog.actorUserId, adminId))).filter((a) => a.at.getTime() >= t0 - 60 * MINUTE);
    const by = (action: string) => rows.find((r) => r.action === action);
    expect(by("booking.move")).toBeTruthy();
    expect((by("service.price")!.details as { summary: string }).summary).toMatch(/Sedan \$80 → \$85/);
    expect((by("payment.record")!.details as { summary: string }).summary).toMatch(/\$10 cash payment recorded/);
    // restore the price for later tests
    await updateService(db, serviceId, { name: svc.name, description: svc.description, inclusions: svc.inclusions.join("\n"), durationMin: String(svc.durationMin), prices: { sedan: "80", suv: "100", truck: "110", van: "120" }, active: true, addOnIds: [engineBayId] }, adminId);
  });
});

describe("FR-A16a: cutoff and fee settings (TC-072 s4)", () => {
  it("cutoff 48 hours, fee $20: 36 hours before is inside and the $20 fee is shown", async () => {
    const { db, id, owner } = await setup({ hoursBefore: 36 });
    await setSetting(db, "cancelCutoffHours", 48);
    await setSetting(db, "cancelFeeCents", 2000);
    expect(await changePreview(db, owner, id)).toMatchObject({ ok: true, inside: true, feeCents: 2000, cutoffHours: 48 });
  });

  it("the business settings form validates and saves both values", async () => {
    const db = await getDb();
    const base = { businessName: "Test Detail Co", phone: "", address: "", mapLat: "", mapLng: "", socialLinks: "", mobileOffered: false, newLogoId: null, removeLogo: false };
    const bad = await saveBusiness(db, { ...base, cutoffHours: "337", cancelFee: "10001" });
    expect(bad).toMatchObject({ ok: false });
    expect((bad as { errors: Record<string, string> }).errors).toMatchObject({ cutoffHours: "Enter whole hours from 0 to 336, for example 24.", cancelFee: "Enter the fee in dollars, from 0 to 10,000, for example 25." });
    expect(await saveBusiness(db, { ...base, cutoffHours: "48", cancelFee: "20" })).toMatchObject({ ok: true });
    expect(await getSettings(db, ["cancelCutoffHours", "cancelFeeCents"])).toEqual({ cancelCutoffHours: 48, cancelFeeCents: 2000 });
    await setSetting(db, "cancelCutoffHours", 24);
    await setSetting(db, "cancelFeeCents", 2500);
  });
});

describe("D-23: money when the admin cancels", () => {
  it("inside the cutoff: fee kept unless waived; a no-show keeps the whole deposit; the staff member is told", async () => {
    const a = await setup({ hoursBefore: 12 });
    const b = (await getBooking(a.db, a.id))!;
    expect(await adminCancelTerms(a.db, b, "customer_request", false)).toMatchObject({ feeCents: 2500, refundCents: 2500, inside: true });
    expect(await adminCancelTerms(a.db, b, "business", true)).toMatchObject({ feeCents: 0, refundCents: 5000 });
    expect(await adminCancelTerms(a.db, b, "no_show", true)).toMatchObject({ feeCents: 5000, refundCents: 0 });
    expect(await cancelByAdmin(a.db, a.adminId, a.id, "no_show", false)).toEqual({ ok: true, feeCents: 5000, refundedCents: 0 });
    expect((await paymentRows(a.db, a.id)).map((p) => [p.kind, p.amountCents])).toEqual([
      ["deposit", 5000],
      ["fee", 5000],
    ]);
    expect((await mailTo(a.db, "staff01@example.test", "job_changed")).at(-1)?.body).toMatch(/cancelled by the office/);

    const w = await setup({ hoursBefore: 12 });
    expect(await cancelByAdmin(w.db, w.adminId, w.id, "customer_request", true, true)).toEqual({ ok: true, feeCents: 0, refundedCents: 5000 });
    expect(((await w.db.select().from(auditLog).where(and(eq(auditLog.entityId, w.id), eq(auditLog.action, "booking.cancel"))))[0].details as { summary: string }).summary).toMatch(/fee waived/);
  });

  it("outside the cutoff: a full refund to the card", async () => {
    const { db, id, adminId } = await setup({ hoursBefore: 48 });
    expect(await cancelByAdmin(db, adminId, id, "business", true)).toEqual({ ok: true, feeCents: 0, refundedCents: 5000 });
    expect((await refundsOf(db, id)).map((p) => [p.amountCents, p.cardLast4])).toEqual([[5000, "4242"]]);
  });

  it("a walk-in with nothing paid is cancelled with no money movement", async () => {
    const { db, id, adminId } = await setup({ hoursBefore: 12, deposit: false });
    expect(await cancelByAdmin(db, adminId, id, "customer_request", false)).toEqual({ ok: true, feeCents: 0, refundedCents: 0 });
    expect(await paymentRows(db, id)).toEqual([]);
  });
});

describe("P6 money in the overview and the PDF writer", () => {
  it("a kept fee isn't counted as revenue again; refunds are subtracted", async () => {
    const { db, id, owner } = await setup({ hoursBefore: 12 });
    const before = (await overview(db)).revenueCents;
    await customerCancel(db, owner, id, 2500);
    // The day's money: +5000 deposit (seeded today) − 2500 refund. The fee row adds nothing.
    expect((await overview(db)).revenueCents - before).toBe(-2500);
  });

  it("renders a valid single-page PDF with a correct cross-reference table and escaped text", () => {
    const pdf = Buffer.from(renderPdf("T (1)", [{ kind: "text", text: "A (b) \\ c", right: "$1.00" }, { kind: "rule" }])).toString("latin1");
    expect(pdf).toContain("(A \\(b\\) \\\\ c) Tj");
    const xref = Number(pdf.match(/startxref\n(\d+)/)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(pdf.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    const len = Number(pdf.match(/\/Length (\d+)/)![1]);
    const start = pdf.indexOf("stream\n") + 7;
    expect(pdf.slice(start + len, start + len + 10)).toBe("\nendstream");
  });
});

// ---------------------------------------------------------------------------------------------
// Fixes from the Phase 6 independent review.

/** A card payment the provider can't refund (it has no charge record for it). */
async function unrefundableCard(db: DB, bookingId: string, kind: string, cents: number) {
  await db.insert(payments).values({ bookingId, kind, amountCents: cents, provider: "fake", providerRef: `pi_test_gone_${Date.now()}${n++}`, cardBrand: "Visa", cardLast4: "0005", method: "card", createdAt: new Date(now().getTime() + 1000) });
}
const auditOf = async (db: DB, id: string, action: string) => db.select().from(auditLog).where(and(eq(auditLog.entityId, id), eq(auditLog.action, action)));

describe("Review F-1, F-2: a refund the provider refuses leaves the booking as it was", () => {
  it("F-1 customer cancel: not cancelled, nothing kept or refunded, the customer is told to retry, the failure is audited", async () => {
    const { db, id, owner, custEmail } = await setup({ hoursBefore: 48, deposit: false });
    await unrefundableCard(db, id, "deposit", 5000);
    const mails = (await mailTo(db, custEmail, "booking_cancelled")).length;
    const r = await customerCancel(db, owner, id, null);
    expect(r).toEqual({ ok: false, error: "We couldn't refund your card just now, so your booking has not been cancelled. Please try again in a few minutes, or call us." });
    expect((await row(db, id)).status).toBe("booked");
    expect((await paymentRows(db, id)).map((p) => p.kind)).toEqual(["deposit"]);
    expect(await auditOf(db, id, "booking.cancel")).toEqual([]);
    expect((await auditOf(db, id, "payment.refund_failed"))[0].details).toMatchObject({ summary: expect.stringMatching(/^Refund failed at the payment provider: The provider has no record of that payment\./) });
    expect((await mailTo(db, custEmail, "booking_cancelled")).length).toBe(mails);
  });

  it("F-1 inside the cutoff: the fee row is rolled back too", async () => {
    const { db, id, owner } = await setup({ hoursBefore: 12, deposit: false });
    await unrefundableCard(db, id, "deposit", 5000);
    expect(await customerCancel(db, owner, id, 2500)).toMatchObject({ ok: false });
    expect((await row(db, id)).status).toBe("booked");
    expect((await paymentRows(db, id)).map((p) => p.kind)).toEqual(["deposit"]);
  });

  it("F-2 admin cancel: refused with the reason; status, fee and staff notice all unchanged", async () => {
    const { db, id, adminId } = await setup({ hoursBefore: 12, status: "confirmed", deposit: false });
    await unrefundableCard(db, id, "deposit", 5000);
    const staffMails = (await mailTo(db, "staff01@example.test", "job_changed")).length;
    const r = await cancelByAdmin(db, adminId, id, "customer_request", true);
    expect(r).toEqual({ ok: false, error: "The payment provider refused the refund (The provider has no record of that payment.), so the booking was not cancelled. Try again, or refund in cash first." });
    expect((await row(db, id)).status).toBe("confirmed");
    expect((await paymentRows(db, id)).map((p) => p.kind)).toEqual(["deposit"]);
    expect((await mailTo(db, "staff01@example.test", "job_changed")).length).toBe(staffMails);
    expect(await auditOf(db, id, "payment.refund_failed")).toHaveLength(1);
  });

  it("F-2 partial: a refund that went through before the failure is recorded, at the provider and in payments", async () => {
    const { db, id, adminId } = await setup({ hoursBefore: 48, status: "ready" });
    await unrefundableCard(db, id, "balance", 3000);
    const ev0 = await events(db);
    const r = await refundByAdmin(db, adminId, id, { amount: "80", to: "original" });
    expect(r).toEqual({ ok: false, error: "The payment provider refused the refund: The provider has no record of that payment. $50 was refunded before that and has been recorded." });
    expect((await refundsOf(db, id)).map((p) => [p.amountCents, p.cardLast4])).toEqual([[5000, "4242"]]);
    expect((await since(db, ev0)).map((e) => [e.kind, e.amountCents])).toEqual([["refund", 5000]]);
    expect((await auditOf(db, id, "payment.refund")).length).toBe(1);
    expect((await auditOf(db, id, "payment.refund_failed"))[0].details).toMatchObject({ summary: expect.stringMatching(/\(\$50 had already been refunded\)/) });
  });
});

describe("Review F-3: a refund to the card never quietly becomes cash", () => {
  it("$50 card deposit + $30 cash: $80 to the card is refused; $50 to the card and $30 in cash both work", async () => {
    const { db, id, adminId } = await setup({ status: "ready" });
    expect(await recordPayment(db, { id: adminId, role: "admin" }, id, { amount: "30", method: "cash" })).toEqual({ ok: true });
    expect(await refundByAdmin(db, adminId, id, { amount: "80", to: "original" })).toEqual({ ok: false, error: "Only $50 can go back to a card. Refund the rest in cash." });
    expect(await refundsOf(db, id)).toEqual([]);
    expect(await refundByAdmin(db, adminId, id, { amount: "50", to: "original" })).toEqual({ ok: true });
    expect(await refundByAdmin(db, adminId, id, { amount: "30", to: "original" })).toEqual({ ok: false, error: "Nothing on this booking was paid by card. Refund it in cash." });
    expect(await refundByAdmin(db, adminId, id, { amount: "30", to: "cash" })).toEqual({ ok: true });
    expect((await refundsOf(db, id)).map((p) => [p.amountCents, p.method])).toEqual([
      [5000, "card"],
      [3000, "cash"],
    ]);
  });
});

describe("Review F-5: the admin cancel outcome shown is the outcome applied", () => {
  it("terms that changed since the page loaded (the cutoff passed) are refused; matching terms go through", async () => {
    const { db, id, adminId } = await setup({ hoursBefore: 25 });
    const shown = await adminCancelTerms(db, (await getBooking(db, id))!, "customer_request", false);
    expect(shown).toMatchObject({ feeCents: 0, refundCents: 5000 });
    before(23 * HOUR); // the page stayed open past the cutoff
    const r = await cancelByAdmin(db, adminId, id, "customer_request", false, false, { feeCents: shown.feeCents, refundCents: shown.refundCents });
    expect(r).toEqual({ ok: false, error: "The money for this cancellation has changed: now $25 kept and $25 refunded. Reload, check and try again." });
    expect((await row(db, id)).status).toBe("booked");
    expect(await cancelByAdmin(db, adminId, id, "customer_request", false, false, { feeCents: 2500, refundCents: 2500 })).toEqual({ ok: true, feeCents: 2500, refundedCents: 2500 });
  });
});

describe("Review F-1 (migration 0006): deposits captured before Phase 6 can be refunded", () => {
  it("adds a charge record for each captured checkout, once", async () => {
    const db = await getDb();
    const sid = `cs_test_old${Date.now().toString(36)}`;
    await db.insert(fakeProviderSessions).values({ id: sid, amountCents: 5000, description: "Deposit", status: "captured", returnUrl: "/", allowSaveCard: false, saveCard: false, cardToken: "tok_x", cardBrand: "Visa", cardLast4: "4242", expiresAt: new Date(), createdAt: new Date(), capturedAt: new Date() });
    const migration = readFileSync("drizzle/0006_p6_backfill_charges.sql", "utf8");
    await db.execute(sql.raw(migration));
    await db.execute(sql.raw(migration));
    const ref = `pi_test_${sid.slice(8)}`;
    const rows = await db.select().from(fakeProviderEvents).where(eq(fakeProviderEvents.ref, ref));
    expect(rows.map((e) => [e.kind, e.amountCents, e.cardLast4])).toEqual([["charge", 5000, "4242"]]);
  });
});

describe("Review F-8: long documents run onto more pages", () => {
  it("200 lines make a multi-page PDF with a page count, page numbers and a valid cross-reference table", () => {
    const lines = Array.from({ length: 200 }, (_, i) => ({ kind: "text" as const, text: `Line ${i + 1}`, right: "$1.00" }));
    const pdf = Buffer.from(renderPdf("Long", lines)).toString("latin1");
    const count = Number(pdf.match(/\/Count (\d+)/)![1]);
    expect(count).toBeGreaterThan(1);
    expect(pdf.match(/\/Type \/Page \//g)!.length).toBe(count);
    expect(pdf).toContain(`(Page ${count} of ${count}) Tj`);
    expect(pdf).toContain("(Line 200) Tj");
    expect([...pdf.matchAll(/\(Line \d+\) Tj/g)].length).toBe(200);
    const ys = [...pdf.matchAll(/\/F1 11 Tf 56 ([\d.]+) Td \(Line/g)].map((m) => Number(m[1]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(56); // nothing below the bottom margin
    const xref = Number(pdf.match(/startxref\n(\d+)/)![1]);
    const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(pdf.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });
});

describe("Re-review N-1: the balance idempotency key never repeats after money moved", () => {
  it("pay $30, refund $30 to the card, pay $30 again: two real charges at the provider (it honours keys as Stripe does)", async () => {
    const { db, id, custId, adminId } = await setup({ status: "ready" });
    const card = await seedSavedCard(db, custId);
    const ev0 = await events(db);
    expect(await payBalance(db, custId, id, card)).toEqual({ ok: true, cents: 3000 });
    expect(await refundByAdmin(db, adminId, id, { amount: "30", to: "original" })).toEqual({ ok: true });
    expect(await payBalance(db, custId, id, card)).toEqual({ ok: true, cents: 3000 });
    const charges = (await since(db, ev0)).filter((e) => e.kind === "charge");
    expect(charges.map((e) => e.amountCents)).toEqual([3000, 3000]);
    const balances = (await paymentRows(db, id)).filter((p) => p.kind === "balance");
    expect(new Set(balances.map((p) => p.providerRef)).size).toBe(2);
  });

  it("a true retry (same payment rows) gets the same key; any new payment row changes it", () => {
    const rows = [{ id: "a" }];
    expect(balanceKey("b1", rows, 3000)).toBe(balanceKey("b1", [{ id: "a" }], 3000));
    expect(balanceKey("b1", [...rows, { id: "r" }], 3000)).not.toBe(balanceKey("b1", rows, 3000));
  });
});

