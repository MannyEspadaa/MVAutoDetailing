import { and, eq, inArray } from "drizzle-orm";
import { messageCustomer } from "@/server/messages";
import type { DB } from "@/db";
import { bookingDays, bookings, users } from "@/db/schema";
import { now, HOUR } from "@/lib/clock";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { formatDate, localToInstant, minutesToTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { cancelJob, scheduleJob } from "@/lib/jobs";
import { appUrl, sendEmail } from "@/lib/notify/outbox";
import { isOffered, weekSlots } from "./availability";
import { checkSlot } from "./admin";
import { cutoffFor, keepFee, moneyTransaction, RefundFailed, settleCancellation } from "./money";
import { getOwnBooking, type BookingRow, type Owner } from "./service";
import { tellStaff } from "./notices";

/**
 * UC-08: a signed-in customer reschedules or cancels a Booked or Confirmed booking (FR-C7).
 * - Inside the cutoff (strictly less than it before the start, D-04) the fee is shown and must be
 *   accepted: the request carries the fee the customer saw, and anything else is answered with the
 *   current fee to confirm (UC-08 3a, TC-031 s1–s2). The fee is kept from the deposit.
 * - Cancel: everything received except the fee is refunded to the original card (3b, D-06, D-07).
 * - Reschedule: same fee inside the cutoff (D-05); the old time is freed.
 * - Guests without an account can't change bookings online (D-25).
 * The customer and the assigned staff member are told (UC-08 step 4, TC-029 s4, PT-04).
 */

export const CHANGEABLE = ["booked", "confirmed"] as const;
export type ChangeResult =
  | { ok: true; feeCents: number; refundedCents: number }
  | { ok: false; error: string }
  | { ok: false; needsConfirm: true; feeCents: number; error: string };

async function loadOwn(db: DB, owner: Owner, id: string): Promise<BookingRow | { ok: false; error: string }> {
  if (!owner.userId) return { ok: false, error: "Sign in to change a booking." };
  const b = await getOwnBooking(db, owner, id);
  if (!b || b.customerId !== owner.userId) return { ok: false, error: "This booking no longer exists." };
  if (!(CHANGEABLE as readonly string[]).includes(b.status)) return { ok: false, error: "This booking can't be changed online any more. Please contact us." };
  return b;
}

/** What the customer sees before choosing (UC-08 step 3): inside the cutoff or not, and the fee. */
export async function changePreview(db: DB, owner: Owner, id: string) {
  const b = await loadOwn(db, owner, id);
  if ("ok" in b) return b;
  const c = await cutoffFor(db, b);
  return { ok: true as const, inside: c.inside, feeCents: c.feeCents, cutoffHours: c.cutoffHours, refundCents: Math.max(0, c.depositLeftCents - c.feeCents) };
}

function needsConfirm(feeCents: number, accepted: number | null): ChangeResult | null {
  if (feeCents > 0 && accepted !== feeCents)
    return { ok: false, needsConfirm: true, feeCents, error: `This is inside the cancellation cutoff, so a ${formatMoney(feeCents)} fee applies. Confirm to go ahead.` };
  return null;
}

async function lockDates(tx: DB, dates: string[]) {
  for (const d of [...new Set(dates)].sort()) {
    await tx.insert(bookingDays).values({ date: d }).onConflictDoNothing();
    await tx.select().from(bookingDays).where(eq(bookingDays.date, d)).for("update");
  }
}

export async function customerCancel(db: DB, owner: Owner, id: string, acceptedFeeCents: number | null): Promise<ChangeResult> {
  const b = await loadOwn(db, owner, id);
  if ("ok" in b) return b;
  const c = await cutoffFor(db, b);
  const stop = needsConfirm(c.feeCents, acceptedFeeCents);
  if (stop) return stop;
  const res = await moneyTransaction(db, async (t) => {
    const done = await t
      .update(bookings)
      .set({ status: "cancelled", cancelledAt: now(), cancelReason: "customer_request", updatedAt: now() })
      .where(and(eq(bookings.id, id), inArray(bookings.status, [...CHANGEABLE])))
      .returning({ id: bookings.id });
    if (!done.length) return { ok: false, error: "This booking can't be changed online any more. Please contact us." } as const;
    if (b.reminderJobId) await cancelJob(t, b.reminderJobId);
    await audit(t, {
      actorId: owner.userId,
      action: "booking.cancel",
      entity: "booking",
      entityId: id,
      summary: `Booking ${b.ref}: cancelled by the customer${c.inside ? ` inside the ${c.cutoffHours}-hour cutoff` : ""}`,
    });
    const money = await settleCancellation(t, id, c.feeCents, owner.userId, c.inside ? "late cancellation" : "cancelled outside the cutoff");
    if (!money.ok) throw new RefundFailed(money.error, id, owner.userId, []);
    return { ok: true, refunded: money.refundedCents } as const;
  });
  // Review F-1: a refund the provider refuses leaves the booking in place (nothing is cancelled
  // without the money going back), and the attempt is in the audit log for the business.
  if (res instanceof RefundFailed) return { ok: false, error: "We couldn't refund your card just now, so your booking has not been cancelled. Please try again in a few minutes, or call us." };
  if (!res.ok) return res;
  const money = c.feeCents ? `A ${formatMoney(c.feeCents)} late-cancellation fee was kept from your deposit.` : "";
  const back = res.refunded ? `${formatMoney(res.refunded)} is being refunded to your card${lastFour(c.rows)}.` : "";
  await tellCustomer(db, b, `Booking cancelled: ${b.serviceName}, ${formatDate(b.date)}`, [`Your ${b.serviceName} booking on ${formatDate(b.date)} at ${minutesToTime(b.startMin)} is cancelled.`, money, back].filter(Boolean).join("\n\n"), "booking_cancelled");
  await tellStaff(db, b.assignedStaffId, `Job cancelled: ${formatDate(b.date)} ${minutesToTime(b.startMin)}`, `The customer cancelled ${b.serviceName} (booking ${b.ref}) on ${formatDate(b.date)} at ${minutesToTime(b.startMin)}.`);
  return { ok: true, feeCents: c.feeCents, refundedCents: res.refunded };
}

/** Open times for rescheduling: the customer's rules, with this booking's own time free. */
export async function rescheduleTimes(db: DB, owner: Owner, id: string, weekStart: string) {
  const b = await loadOwn(db, owner, id);
  if ("ok" in b) return b;
  const w = await weekSlots(db, weekStart, b.durationMin, undefined, b.id);
  // The booking's own current time isn't a new time to move to.
  const days = w.days.map((d) => (d.date === b.date ? { ...d, times: d.times.filter((t) => t !== b.startMin) } : d));
  return { ok: true as const, days, nextAvailable: w.nextAvailable };
}

export async function customerReschedule(db: DB, owner: Owner, id: string, date: string, startMin: number, acceptedFeeCents: number | null): Promise<ChangeResult> {
  const b = await loadOwn(db, owner, id);
  if ("ok" in b) return b;
  if (b.date === date && b.startMin === startMin) return { ok: false, error: "That is already your booking's time." };
  const c = await cutoffFor(db, b);
  const stop = needsConfirm(c.feeCents, acceptedFeeCents);
  if (stop) return stop;
  const { timeZone } = await getSettings(db, ["timeZone"]);
  const res = await db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    await lockDates(t, [b.date, date]);
    if (!(await isOffered(t, date, startMin, b.durationMin, undefined, b.id))) return { ok: false, error: "Sorry, that time is no longer available. Pick another time." } as const;
    // A-51: the assigned staff member keeps the job only if they can take the new time.
    let staffId = b.assignedStaffId;
    if (staffId && !(await checkSlot(t, { date, startMin, durationMin: b.durationMin, staffId, excludeId: b.id, assignOnly: true })).ok) staffId = null;
    const startsAt = localToInstant(date, startMin, timeZone);
    if (b.reminderJobId) await cancelJob(t, b.reminderJobId);
    const runAt = new Date(startsAt.getTime() - 24 * HOUR);
    const reminderJobId = runAt > now() ? await scheduleJob(t, "booking_reminder", runAt, { bookingId: b.id }) : null;
    const done = await t
      .update(bookings)
      .set({ date, startMin, startsAt, reminderJobId, assignedStaffId: staffId, updatedAt: now() })
      .where(and(eq(bookings.id, id), inArray(bookings.status, [...CHANGEABLE])))
      .returning({ id: bookings.id });
    if (!done.length) return { ok: false, error: "This booking can't be changed online any more. Please contact us." } as const;
    const from = `${formatDate(b.date)} ${minutesToTime(b.startMin)}`;
    const to = `${formatDate(date)} ${minutesToTime(startMin)}`;
    await audit(t, {
      actorId: owner.userId,
      action: "booking.reschedule",
      entity: "booking",
      entityId: id,
      summary: `Booking ${b.ref}: rescheduled by the customer ${from} → ${to}${staffId !== b.assignedStaffId ? " (unassigned: not available then)" : ""}`,
    });
    await keepFee(t, id, c.feeCents, owner.userId, "late reschedule");
    return { ok: true, from, to, staffId } as const;
  });
  if (!res.ok) return res;
  const fee = c.feeCents ? `\n\nA ${formatMoney(c.feeCents)} late-change fee was kept from your deposit.` : "";
  await tellCustomer(db, b, `Booking moved to ${res.to}`, `Your ${b.serviceName} booking has moved.\n\nWas: ${res.from}\nNow: ${res.to}${fee}`, "booking_rescheduled");
  if (b.assignedStaffId && res.staffId === b.assignedStaffId)
    await tellStaff(db, b.assignedStaffId, `Job moved to ${res.to}`, `The customer moved ${b.serviceName} (booking ${b.ref}).\n\nWas: ${res.from}\nNow: ${res.to}`);
  else if (b.assignedStaffId)
    await tellStaff(db, b.assignedStaffId, `Job moved off your schedule`, `The customer moved ${b.serviceName} (booking ${b.ref}) from ${res.from} to ${res.to}, when you aren't free, so it's no longer assigned to you.`);
  return { ok: true, feeCents: c.feeCents, refundedCents: 0 };
}

function lastFour(rows: { kind: string; cardLast4: string | null }[]) {
  const d = rows.find((r) => r.kind === "deposit" && r.cardLast4);
  return d ? ` ending ${d.cardLast4}` : "";
}

async function tellCustomer(db: DB, b: BookingRow, subject: string, body: string, template: string) {
  if (!b.customerId) return;
  // PT-03: emailed unless turned off; always in the notification centre.
  await messageCustomer(db, b, { template, kind: "update", subject, body: `${body}\n\nBooking reference: ${b.ref}\nSee your booking: ${appUrl(`/account/appointments/${b.id}`)}` });
}
