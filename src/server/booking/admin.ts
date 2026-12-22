import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { messageCustomer } from "@/server/messages";
import { ratingSummary } from "@/server/reviews";
import type { DB } from "@/db";
import { hasGrant, type Role } from "@/lib/auth/policy";
import { bookingDays, bookings, payments, users, type PriceSnapshot } from "@/db/schema";
import { now, HOUR } from "@/lib/clock";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { addDays, formatDate, isIsoDate, localParts, localToInstant, minutesToTime, timeToMinutes, weekdayOf, weekStart } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { scheduleJob, cancelJob } from "@/lib/jobs";
import { appUrl, sendEmail } from "@/lib/notify/outbox";
import { emailSchema } from "@/server/accounts";
import { PHONE } from "@/server/profile";
import { listPublicServices, SIZE_LABEL, VEHICLE_SIZES, type VehicleSize } from "@/server/catalog";
import { loadContext, SLOT_STEP_MIN } from "./availability";
import { quote } from "./pricing";
import { balanceDue, sendBookingEmail, STATUS_LABEL, type BookingRow } from "./service";
import { cutoffFor, ledger, moneyTransaction, RefundFailed, settleCancellation } from "./money";
import { tellStaff } from "./notices";
import { randomToken } from "@/lib/crypto";

export type Fail = { ok: false; error: string; errors?: Record<string, string> };
type Ok<T = object> = { ok: true } & T;

const ACTIVE = ["booked", "confirmed", "in_progress", "ready"] as const;

async function staffName(db: DB, id: string): Promise<string> {
  const [u] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, id));
  return u?.name || u?.email || "That staff member";
}

/** Locks the date rows in a fixed order so two admin moves can't deadlock (NFR-8). */
async function lockDates(tx: DB, dates: string[]) {
  for (const d of [...new Set(dates)].sort()) {
    await tx.insert(bookingDays).values({ date: d }).onConflictDoNothing();
    await tx.select().from(bookingDays).where(eq(bookingDays.date, d)).for("update");
  }
}

/**
 * UC-14 step 4 / alternate 4a, UC-16: can a job of `durationMin` start at `date` `startMin`?
 * Unlike the customer wizard, there is no booking window or same-day notice for the admin, but
 * the business must be open, and:
 * - with a staff member: they work that whole time, aren't off that day, and none of their
 *   other jobs overlaps it (buffer included);
 * - in every case, D-21 still holds (hour cap, and fewer overlapping jobs than staff working).
 * `excludeId` leaves the booking being moved out of the count. With `assignOnly` (assigning
 * without changing the time, A-49) only the person is checked: the time, opening hours, closed
 * dates and the business-wide caps are skipped. Returns the reason when refused.
 */
export async function checkSlot(
  db: DB,
  p: { date: string; startMin: number; durationMin: number; staffId: string | null; excludeId?: string; assignOnly?: boolean },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!isIsoDate(p.date) || !Number.isInteger(p.startMin) || p.startMin % SLOT_STEP_MIN !== 0 || p.startMin < 0 || p.startMin >= 24 * 60)
    return { ok: false, reason: "Choose a date and a start time on the half hour." };
  const ctx = await loadContext(db, p.date, p.date);
  const { rules, today } = ctx;
  // Assigning (or reassigning) keeps the booking's time, so only the person matters (review M-1):
  // a job already started today, or In progress, can still be handed to someone else (A-42).
  if (!p.assignOnly && (p.date < today.date || (p.date === today.date && p.startMin < today.minutes))) return { ok: false, reason: "That time has already passed." };
  const closed = rules.closedDates.find((c) => c.date === p.date);
  if (closed && !p.assignOnly) return { ok: false, reason: `The business is closed on ${formatDate(p.date)}.` };
  const wd = weekdayOf(p.date);
  const day = rules.hours[wd];
  if (!day && !p.assignOnly) return { ok: false, reason: `The business is closed on ${formatDate(p.date)}.` };
  if (day && !p.assignOnly && (p.startMin < timeToMinutes(day.open) || p.startMin + p.durationMin > timeToMinutes(day.close)))
    return { ok: false, reason: `The job wouldn't fit inside opening hours (${day.open}–${day.close}).` };
  const end = p.startMin + p.durationMin;
  const others = ctx.occupied.filter((o) => o.date === p.date && o.id !== p.excludeId);
  const from = p.startMin - rules.bufferMin;
  const to = end + rules.bufferMin;
  const overlaps = (o: { startMin: number; durationMin: number }) => o.startMin < to && o.startMin + o.durationMin > from;
  const works = (st: (typeof ctx.staff)[number]) =>
    !st.daysOff.has(p.date) && st.hours.some((h) => h.weekday === wd && timeToMinutes(h.start) <= p.startMin && end <= timeToMinutes(h.end));

  if (p.staffId) {
    const st = ctx.staff.find((s) => s.id === p.staffId);
    const name = await staffName(db, p.staffId);
    if (!st) return { ok: false, reason: `${name} can't be assigned jobs.` };
    if (st.daysOff.has(p.date)) return { ok: false, reason: `${name} is off on ${formatDate(p.date)}.` };
    if (!works(st)) return { ok: false, reason: `${name} isn't working from ${minutesToTime(p.startMin)} to ${minutesToTime(end)} on ${formatDate(p.date)}.` };
    const clash = others.find((o) => o.staffId === p.staffId && overlaps(o));
    if (clash)
      return {
        ok: false,
        reason: `That clashes with ${name}'s job at ${minutesToTime(clash.startMin)}–${minutesToTime(clash.startMin + clash.durationMin)} (with the ${rules.bufferMin}-minute buffer).`,
      };
  }
  // The time isn't changing, so the business-wide caps were already met when it was booked.
  if (p.assignOnly) return { ok: true };
  const hour = Math.floor(p.startMin / 60);
  if (others.filter((o) => Math.floor(o.startMin / 60) === hour).length >= rules.slotsPerHour)
    return { ok: false, reason: `${minutesToTime(hour * 60)}–${minutesToTime(hour * 60 + 60)} is full (${rules.slotsPerHour} per hour).` };
  const working = ctx.staff.filter(works).length;
  if (working === 0) return { ok: false, reason: "No staff member is working then." };
  if (others.filter(overlaps).length >= working) return { ok: false, reason: "Every staff member working then is already busy." };
  return { ok: true };
}

/** Staff who could take this booking at its time (TC-063 s3: someone off that day isn't offered). */
export async function eligibleStaff(db: DB, b: BookingRow) {
  const team = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(inArray(users.role, ["staff", "admin"]), isNull(users.deletedAt)))
    .orderBy(asc(users.name));
  const out: { id: string; label: string }[] = [];
  for (const t of team) {
    const r = await checkSlot(db, { date: b.date, startMin: b.startMin, durationMin: b.durationMin, staffId: t.id, excludeId: b.id, assignOnly: true });
    if (r.ok) out.push({ id: t.id, label: t.name || t.email });
  }
  return out;
}

async function getActive(db: DB, id: string): Promise<BookingRow | Fail> {
  const [b] = await db.select().from(bookings).where(eq(bookings.id, id));
  if (!b) return { ok: false, error: "This booking no longer exists." };
  if (!(ACTIVE as readonly string[]).includes(b.status)) return { ok: false, error: `This booking is ${STATUS_LABEL[b.status].toLowerCase()} and can't be changed.` };
  return b;
}

/** UC-14 step 3: Booked → Confirmed (lifecycle). */
export async function confirmBooking(db: DB, actorId: string, id: string): Promise<Ok | Fail> {
  const b = await getActive(db, id);
  if ("ok" in b) return b;
  if (b.status !== "booked") return { ok: false, error: "Only a Booked booking can be confirmed." };
  // Review L-1: the update only applies if the booking is still Booked.
  const done = await db.update(bookings).set({ status: "confirmed", updatedAt: now() }).where(and(eq(bookings.id, id), eq(bookings.status, "booked"))).returning({ id: bookings.id });
  if (!done.length) return { ok: false, error: "This booking changed while you were looking at it. Reload and try again." };
  await audit(db, { actorId, action: "booking.confirm", entity: "booking", entityId: id, summary: `Booking ${b.ref}: Booked → Confirmed` });
  return { ok: true };
}

/** UC-16 / FR-A6c: assign (or unassign with null). Refused when the person can't take it. */
export async function assignStaff(db: DB, actorId: string, id: string, staffId: string | null): Promise<Ok | Fail> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const b = await getActive(t, id);
    if ("ok" in b) return b;
    await lockDates(t, [b.date]);
    if (staffId) {
      const [u] = await t.select({ role: users.role, deletedAt: users.deletedAt }).from(users).where(eq(users.id, staffId));
      if (!u || u.deletedAt || (u.role !== "staff" && u.role !== "admin")) return { ok: false, error: "Choose a current staff member." };
      const r = await checkSlot(t, { date: b.date, startMin: b.startMin, durationMin: b.durationMin, staffId, excludeId: b.id, assignOnly: true });
      if (!r.ok) return { ok: false, error: r.reason };
    }
    await t.update(bookings).set({ assignedStaffId: staffId, updatedAt: now() }).where(eq(bookings.id, id));
    const who = staffId ? await staffName(t, staffId) : "nobody";
    const was = b.assignedStaffId ? await staffName(t, b.assignedStaffId) : "nobody";
    await audit(t, { actorId, action: "booking.assign", entity: "booking", entityId: id, summary: `Booking ${b.ref}: assigned ${was} → ${who}`, details: { from: b.assignedStaffId, to: staffId } });
    return { ok: true } as const;
  });
}

/**
 * UC-14 step 4: move a booking (drag on the calendar, or the form on the booking page). Refused
 * with the reason on a clash or a day off (4a). Reminder rescheduled; the customer is notified
 * only if the admin chose to (TC-055).
 */
export async function moveBooking(db: DB, actorId: string, id: string, date: string, startMin: number, notify: boolean): Promise<Ok | Fail> {
  const res = await db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const b = await getActive(t, id);
    if ("ok" in b) return b;
    if (b.status === "in_progress" || b.status === "ready") return { ok: false, error: "A job that has started can't be moved." } as Fail;
    if (b.date === date && b.startMin === startMin) return { ok: false, error: "That is already the booking's time." } as Fail;
    await lockDates(t, [b.date, date]);
    const r = await checkSlot(t, { date, startMin, durationMin: b.durationMin, staffId: b.assignedStaffId, excludeId: b.id });
    if (!r.ok) return { ok: false, error: r.reason } as Fail;
    const { timeZone } = await getSettings(t, ["timeZone"]);
    const startsAt = localToInstant(date, startMin, timeZone);
    if (b.reminderJobId) await cancelJob(t, b.reminderJobId);
    const runAt = new Date(startsAt.getTime() - 24 * HOUR);
    const reminderJobId = runAt > now() ? await scheduleJob(t, "booking_reminder", runAt, { bookingId: b.id }) : null;
    await t.update(bookings).set({ date, startMin, startsAt, reminderJobId, updatedAt: now() }).where(eq(bookings.id, id));
    const from = `${formatDate(b.date)} ${minutesToTime(b.startMin)}`;
    const to = `${formatDate(date)} ${minutesToTime(startMin)}`;
    await audit(t, { actorId, action: "booking.move", entity: "booking", entityId: id, summary: `Booking ${b.ref}: moved ${from} → ${to}`, details: { from: { date: b.date, startMin: b.startMin }, to: { date, startMin }, notified: notify } });
    return { ok: true as const, b, from, to };
  });
  if (!res.ok) return res;
  if (notify) await notifyCustomer(db, id, "booking_moved", `Your booking has moved to ${res.to}`, `Your ${res.b.serviceName} booking has moved.\n\nWas: ${res.from}\nNow: ${res.to}`);
  return { ok: true };
}

export const CANCEL_REASONS = { customer_request: "Customer asked to cancel", no_show: "No-show", business: "Business had to cancel" } as const;
export type CancelReason = keyof typeof CANCEL_REASONS;

/**
 * What an admin cancel does with the money (D-23), shown before cancelling: the customer's cutoff
 * rule (fee inside the cutoff, D-04) for any reason, unless the admin waives the fee; a no-show
 * keeps the deposit in full (no waiver). Whatever isn't kept is refunded to where it came from (D-06).
 */
export async function adminCancelTerms(db: DB, b: BookingRow, reason: string, waiveFee: boolean) {
  const c = await cutoffFor(db, b);
  const received = ledger(b, c.rows).received;
  let feeCents = 0;
  if (reason === "no_show") feeCents = c.depositLeftCents;
  else if (!waiveFee) feeCents = c.feeCents;
  return { feeCents, refundCents: Math.max(0, received - feeCents), inside: c.inside, cutoffHours: c.cutoffHours };
}

/**
 * FR-A3d: admin cancels. Status Cancelled, the slot is free again, the reminder is dropped, and
 * the money is settled by adminCancelTerms (D-23). The assigned staff member is told.
 */
export async function cancelByAdmin(
  db: DB,
  actorId: string,
  id: string,
  reason: string,
  notify: boolean,
  waiveFee = false,
  expect?: { feeCents: number; refundCents: number },
): Promise<Ok<{ feeCents: number; refundedCents: number }> | Fail> {
  if (!(reason in CANCEL_REASONS)) return { ok: false, error: "Choose a reason." };
  const b = await getActive(db, id);
  if ("ok" in b) return b;
  const terms = await adminCancelTerms(db, b, reason, waiveFee);
  // Review F-5: the money outcome the admin saw must still be the outcome (the cutoff may have
  // passed, or a payment been recorded, since the page loaded).
  if (expect && (expect.feeCents !== terms.feeCents || expect.refundCents !== terms.refundCents))
    return {
      ok: false,
      error: `The money for this cancellation has changed: now ${terms.feeCents ? `${formatMoney(terms.feeCents)} kept` : "nothing kept"} and ${terms.refundCents ? `${formatMoney(terms.refundCents)} refunded` : "nothing refunded"}. Reload, check and try again.`,
    };
  const res = await moneyTransaction(db, async (t) => {
    const done = await t
      .update(bookings)
      .set({ status: "cancelled", cancelledAt: now(), cancelReason: reason, updatedAt: now() })
      .where(and(eq(bookings.id, id), eq(bookings.status, b.status)))
      .returning({ id: bookings.id });
    if (!done.length) return { ok: false, error: "This booking changed while you were looking at it. Reload and try again." } as Fail;
    if (b.reminderJobId) await cancelJob(t, b.reminderJobId);
    await audit(t, {
      actorId,
      action: "booking.cancel",
      entity: "booking",
      entityId: id,
      summary: `Booking ${b.ref}: ${STATUS_LABEL[b.status]} → Cancelled (${CANCEL_REASONS[reason as CancelReason]}${waiveFee && reason !== "no_show" && terms.inside ? ", fee waived" : ""})`,
      details: { reason, notified: notify, waiveFee },
    });
    const money = await settleCancellation(t, id, terms.feeCents, actorId, `cancelled by the business: ${CANCEL_REASONS[reason as CancelReason].toLowerCase()}`);
    if (!money.ok) throw new RefundFailed(money.error, id, actorId, []);
    return { ok: true, refunded: money.refundedCents } as const;
  });
  // Review F-2: a refused refund rolls the whole cancel back (throwing, not returning, inside the
  // transaction); refunds that had gone through are recorded by moneyTransaction.
  if (res instanceof RefundFailed)
    return {
      ok: false,
      error: `The payment provider refused the refund (${res.message}), so the booking was not cancelled.${res.doneCents ? ` ${formatMoney(res.doneCents)} was refunded before that and has been recorded.` : ""} Try again, or refund in cash first.`,
    };
  if (!res.ok) return res;
  await tellStaff(db, b.assignedStaffId, `Job cancelled: ${formatDate(b.date)} ${minutesToTime(b.startMin)}`, `${b.serviceName} (booking ${b.ref}) on ${formatDate(b.date)} at ${minutesToTime(b.startMin)} was cancelled by the office.`);
  const result = { ok: true as const, feeCents: terms.feeCents, refundedCents: res.refunded };
  const money = [terms.feeCents ? `${formatMoney(terms.feeCents)} of your deposit was kept.` : "", res.refunded ? `${formatMoney(res.refunded)} is being refunded to you.` : ""].filter(Boolean).join(" ");
  if (notify)
    await notifyCustomer(db, id, "booking_cancelled", `Your booking on ${formatDate(b.date)} is cancelled`, `Your ${b.serviceName} booking on ${formatDate(b.date)} at ${minutesToTime(b.startMin)} has been cancelled.${money ? `\n\n${money}` : ""}`);
  return result;
}

/** TC-059 s1: the internal note, shown to admin and the assigned staff member. */
export async function setInternalNote(db: DB, actorId: string, id: string, note: string): Promise<Ok | Fail> {
  const text = note.trim();
  if (text.length > 2000) return { ok: false, error: "Keep the note under 2,000 characters.", errors: { note: "Keep the note under 2,000 characters." } };
  const [b] = await db.select({ ref: bookings.ref, old: bookings.internalNote }).from(bookings).where(eq(bookings.id, id));
  if (!b) return { ok: false, error: "This booking no longer exists." };
  await db.update(bookings).set({ internalNote: text, updatedAt: now() }).where(eq(bookings.id, id));
  await audit(db, { actorId, action: "booking.note", entity: "booking", entityId: id, summary: `Booking ${b.ref}: note changed`, details: { from: b.old, to: text } });
  return { ok: true };
}

/** A notice to the customer (email unless turned off, PT-03a; always in the notification centre, PT-03b). */
async function notifyCustomer(db: DB, id: string, template: string, subject: string, body: string) {
  const [b] = await db.select().from(bookings).where(eq(bookings.id, id));
  if (!b) return;
  const link = b.customerId ? `\n\nSee your booking: ${appUrl(`/account/appointments/${b.id}`)}` : "";
  await messageCustomer(db, b, { template, kind: "update", subject, body: `${body}\n\nBooking reference: ${b.ref}${link}` });
}

export type WalkInInput = {
  customerEmail: string; // optional: links an existing customer
  name: string;
  phone: string;
  make: string;
  model: string;
  size: string;
  serviceId: string;
  addOnIds: string[];
  location: string;
  address: string;
  date: string;
  startMin: number;
  staffId: string | null;
  notes: string;
};

/**
 * UC-14 step 5 / FR-A3b: a phone or walk-in booking entered by the admin. No deposit is taken
 * online (A-40); the whole total is due at the visit. The slot stops being offered at once.
 */
export async function createWalkIn(db: DB, actorId: string, input: WalkInInput): Promise<Ok<{ id: string }> | Fail> {
  const r = await insertWalkIn(db, actorId, input);
  // The customer gets the usual confirmation when there is an email to send it to (A-41).
  if (r.ok) await sendBookingEmail(db, r.id, "booking_confirmation");
  return r;
}

async function insertWalkIn(db: DB, actorId: string, input: WalkInInput): Promise<Ok<{ id: string }> | Fail> {
  const errors: Record<string, string> = {};
  let customerId: string | null = null;
  let guestEmail: string | null = null;
  const email = input.customerEmail.trim();
  if (email) {
    const e = emailSchema.safeParse(email);
    if (!e.success) errors.customerEmail = "Enter a valid email address, or leave it empty.";
    else {
      const [u] = await db.select({ id: users.id, role: users.role, deletedAt: users.deletedAt, hash: users.passwordHash }).from(users).where(eq(users.email, e.data));
      // Review L-2: an unfinished guest-account offer (no password yet) isn't linked.
      if (u && u.role === "customer" && !u.deletedAt && u.hash) customerId = u.id;
      else guestEmail = e.data;
    }
  }
  const name = input.name.trim();
  if (!customerId && (!name || name.length > 80)) errors.name = "Enter the customer's name.";
  const phone = input.phone.trim();
  if (!customerId && !PHONE.test(phone)) errors.phone = "Enter a phone number, for example +1 555 0104.";
  const size = (VEHICLE_SIZES as readonly string[]).includes(input.size) ? (input.size as VehicleSize) : null;
  if (!size) errors.size = "Choose the vehicle size.";
  const service = (await listPublicServices(db)).find((s) => s.id === input.serviceId);
  if (!service) errors.serviceId = "Choose a service.";
  const location = input.location === "mobile" ? "mobile" : "shop";
  const address = input.address.trim();
  if (location === "mobile" && address.length < 5) errors.address = "Enter the address for mobile service.";
  if (input.notes.trim().length > 1000) errors.notes = "Keep notes under 1,000 characters.";
  if (input.make.trim().length > 40 || input.model.trim().length > 40) errors.make = "Keep make and model under 40 characters.";
  const s = await getSettings(db, ["taxRateBps", "timeZone"]);
  let q: ReturnType<typeof quote> | null = null;
  if (service && size) {
    q = quote(service, size, input.addOnIds, { taxRateBps: s.taxRateBps, depositCents: 0 });
    if (!q.ok) errors.addOnIds = q.error;
  }
  if (Object.keys(errors).length || !q?.ok || !service || !size) return { ok: false, error: "Fix the highlighted fields.", errors };
  const snap: PriceSnapshot = q.quote.snapshot;
  const vehicleLabel = [input.make.trim(), input.model.trim()].filter(Boolean).join(" ") || SIZE_LABEL[size];
  return db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    await lockDates(t, [input.date]);
    const r = await checkSlot(t, { date: input.date, startMin: input.startMin, durationMin: q.quote.durationMin, staffId: input.staffId });
    if (!r.ok) return { ok: false, error: r.reason, errors: { time: r.reason } } as Fail;
    const startsAt = localToInstant(input.date, input.startMin, s.timeZone);
    const ts = now();
    const [b] = await t
      .insert(bookings)
      .values({
        ref: randomToken(6).replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase().padEnd(6, "X"),
        customerId,
        guestName: customerId ? null : name,
        guestEmail: customerId ? null : guestEmail,
        guestPhone: customerId ? null : phone,
        serviceId: service.id,
        serviceName: service.name,
        addOnIds: q.quote.addOnIds,
        size,
        vehicleLabel,
        date: input.date,
        startMin: input.startMin,
        durationMin: q.quote.durationMin,
        startsAt,
        location,
        address: location === "mobile" ? address : null,
        notes: input.notes.trim(),
        status: "booked",
        price: snap,
        totalCents: snap.totalCents,
        depositCents: 0,
        assignedStaffId: input.staffId,
        source: "admin",
        createdAt: ts,
        updatedAt: ts,
      })
      .returning({ id: bookings.id, ref: bookings.ref });
    const runAt = new Date(startsAt.getTime() - 24 * HOUR);
    if (runAt > ts && (customerId || guestEmail)) {
      const jobId = await scheduleJob(t, "booking_reminder", runAt, { bookingId: b.id });
      await t.update(bookings).set({ reminderJobId: jobId }).where(eq(bookings.id, b.id));
    }
    await audit(t, {
      actorId,
      action: "booking.create",
      entity: "booking",
      entityId: b.id,
      summary: `Booking ${b.ref} entered by phone/walk-in: ${service.name}, ${formatDate(input.date)} ${minutesToTime(input.startMin)}, ${formatMoney(snap.totalCents)}`,
    });
    return { ok: true as const, id: b.id };
  });
}

// ---------------------------------------------------------------------------------------------
// Calendar (FR-A2) and overview (FR-A1, ADMIN-HOME).

export type CalendarView = "day" | "week" | "month";
export function calendarRange(view: CalendarView, date: string): { from: string; to: string } {
  if (view === "day") return { from: date, to: date };
  if (view === "week") {
    const from = weekStart(date);
    return { from, to: addDays(from, 6) };
  }
  const from = `${date.slice(0, 7)}-01`;
  const next = new Date(`${from}T12:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { from, to: addDays(next.toISOString().slice(0, 10), -1) };
}

export type CalendarItem = {
  id: string;
  ref: string;
  date: string;
  startMin: number;
  durationMin: number;
  status: string;
  serviceId: string | null;
  serviceName: string;
  customer: string;
  staffId: string | null;
  staffName: string | null;
  vehicleLabel: string;
};

export async function calendarItems(db: DB, range: { from: string; to: string }, filter: { staffId?: string | null; serviceId?: string | null }): Promise<CalendarItem[]> {
  const conds = [gte(bookings.date, range.from), lte(bookings.date, range.to), ne(bookings.status, "cancelled")];
  if (filter.staffId) conds.push(eq(bookings.assignedStaffId, filter.staffId));
  if (filter.serviceId) conds.push(eq(bookings.serviceId, filter.serviceId));
  const rows = await db.select().from(bookings).where(and(...conds)).orderBy(asc(bookings.date), asc(bookings.startMin));
  const ids = [...new Set(rows.flatMap((r) => [r.customerId, r.assignedStaffId]).filter(Boolean))] as string[];
  const people = ids.length ? await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ids)) : [];
  const label = (id: string | null) => {
    const p = people.find((x) => x.id === id);
    return p ? p.name || p.email : null;
  };
  return rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    date: r.date,
    startMin: r.startMin,
    durationMin: r.durationMin,
    status: r.status,
    serviceId: r.serviceId,
    serviceName: r.serviceName,
    customer: label(r.customerId) ?? r.guestName ?? r.guestEmail ?? "",
    staffId: r.assignedStaffId,
    staffName: label(r.assignedStaffId),
    vehicleLabel: r.vehicleLabel,
  }));
}

/** Net money received for each booking: deposits and balances, less refunds. */
export async function paidByBooking(db: DB, ids: string[]): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  if (!ids.length) return m;
  const rows = await db.select({ bookingId: payments.bookingId, kind: payments.kind, amount: payments.amountCents }).from(payments).where(inArray(payments.bookingId, ids));
  // A fee row moves no money (it marks part of the deposit as kept), so it is left out (P6).
  for (const r of rows) if (r.kind !== "fee") m.set(r.bookingId, (m.get(r.bookingId) ?? 0) + (r.kind === "refund" ? -r.amount : r.amount));
  return m;
}

/**
 * FR-A1 / ADMIN-HOME (TC-052, PT-10). "Today" and "this week" (Monday to Sunday) are in the
 * business time zone. Bookings count every status except Cancelled. Revenue is money received
 * today (deposits and balances, less refunds). The average rating arrives with reviews (P7).
 */
export async function overview(db: DB) {
  const { timeZone } = await getSettings(db, ["timeZone"]);
  const today = localParts(timeZone).date;
  const wk = weekStart(today);
  const wkEnd = addDays(wk, 6);
  const dayStart = localToInstant(today, 0, timeZone);
  const dayEnd = localToInstant(addDays(today, 1), 0, timeZone);
  const weekStartAt = localToInstant(wk, 0, timeZone);
  const weekEndAt = localToInstant(addDays(wk, 7), 0, timeZone);
  const live = ne(bookings.status, "cancelled");
  const [[{ n: todayCount }], [{ n: weekCount }], [{ n: inProgress }], [{ c: revenue }], [{ n: newCustomers }]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(bookings).where(and(eq(bookings.date, today), live)),
    db.select({ n: sql<number>`count(*)::int` }).from(bookings).where(and(gte(bookings.date, wk), lte(bookings.date, wkEnd), live)),
    db.select({ n: sql<number>`count(*)::int` }).from(bookings).where(eq(bookings.status, "in_progress")),
    db
      .select({ c: sql<number>`coalesce(sum(case when ${payments.kind} = 'refund' then -${payments.amountCents} else ${payments.amountCents} end), 0)::int` })
      .from(payments)
      .where(and(ne(payments.kind, "fee"), gte(payments.createdAt, dayStart), sql`${payments.createdAt} < ${dayEnd}`)),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.role, "customer"), isNull(users.deletedAt), isNotNull(users.passwordHash), gte(users.createdAt, weekStartAt), sql`${users.createdAt} < ${weekEndAt}`)),
  ]);
  const jobs = await calendarItems(db, { from: today, to: today }, {});
  const ids = jobs.map((j) => j.id);
  const [rows, totals] = ids.length
    ? await Promise.all([
        db.select({ bookingId: payments.bookingId, kind: payments.kind, amountCents: payments.amountCents }).from(payments).where(inArray(payments.bookingId, ids)),
        db.select({ id: bookings.id, totalCents: bookings.totalCents }).from(bookings).where(inArray(bookings.id, ids)),
      ])
    : [[], []];
  const todayJobs = jobs.map((j) => ({
    ...j,
    unpaidCents: balanceDue({ totalCents: totals.find((t) => t.id === j.id)?.totalCents ?? 0 }, rows.filter((r) => r.bookingId === j.id)),
  }));
  return { today, weekFrom: wk, weekTo: wkEnd, todayCount, weekCount, inProgress, revenueCents: revenue, newCustomers, averageRating: (await ratingSummary(db)).average, todayJobs };
}

/** Staff job board, own-jobs list (FR-A7a, list only in P5). Admins see everyone's. */
export async function listJobs(db: DB, viewer: { id: string; role: Role; permissions?: readonly string[] }, fromDate: string) {
  const conds = [gte(bookings.date, fromDate), inArray(bookings.status, [...ACTIVE])];
  if (!hasGrant(viewer, "allJobs")) conds.push(eq(bookings.assignedStaffId, viewer.id)); // D-09
  const rows = await db.select().from(bookings).where(and(...conds)).orderBy(asc(bookings.date), asc(bookings.startMin)).limit(200);
  const ids = [...new Set(rows.flatMap((r) => [r.customerId, r.assignedStaffId]).filter(Boolean))] as string[];
  const people = ids.length ? await db.select({ id: users.id, name: users.name, email: users.email, phone: users.phone }).from(users).where(inArray(users.id, ids)) : [];
  return rows.map((r) => {
    const c = people.find((p) => p.id === r.customerId);
    const s = people.find((p) => p.id === r.assignedStaffId);
    return { ...r, customerName: c?.name || c?.email || r.guestName || "", customerPhone: c?.phone || r.guestPhone || "", staffName: s ? s.name || s.email : null };
  });
}

export { STATUS_LABEL };
