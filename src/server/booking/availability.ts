import { and, gt, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import type { DB } from "@/db";
import { bookings, holds, staffDaysOff, staffHours, users } from "@/db/schema";
import { getSettings, type Hours } from "@/lib/settings";
import { addDays, daysBetween, localParts, timeToMinutes, weekdayOf } from "@/lib/dates";
import { now } from "@/lib/clock";

/** Start times are offered every 30 minutes (A-26). */
export const SLOT_STEP_MIN = 30;
/** Same-day starts need at least this much notice (A-26). */
export const SAME_DAY_NOTICE_MIN = 60;

export type Rules = {
  hours: Hours;
  closedDates: { date: string }[];
  slotsPerHour: number;
  bufferMin: number;
  horizonDays: number;
};
export type StaffSchedule = { id?: string; hours: { weekday: string; start: string; end: string }[]; daysOff: Set<string> };
export type Occupied = { date: string; startMin: number; durationMin: number; id?: string; staffId?: string | null };

/**
 * FR-C4c / FR-A4 / D-21. A start time on `date` is offered when:
 * - the date is open: within today … today + horizon (day 30 included, D-20), not a closed date,
 *   and the weekday isn't closed;
 * - the job fits inside business hours (start ≥ open, start + duration ≤ close);
 * - same-day starts are at least SAME_DAY_NOTICE_MIN ahead;
 * - bookings and holds starting in that clock hour are fewer than slots per hour;
 * - more staff are working (whole job inside their hours, not a day off) than there are jobs
 *   overlapping the candidate widened by the buffer on both sides.
 */
export function offeredTimes(date: string, durationMin: number, rules: Rules, staff: StaffSchedule[], occupied: Occupied[], today: { date: string; minutes: number }): number[] {
  const ahead = daysBetween(today.date, date);
  if (ahead < 0 || ahead > rules.horizonDays) return [];
  if (rules.closedDates.some((c) => c.date === date)) return [];
  const wd = weekdayOf(date);
  const day = rules.hours[wd];
  if (!day) return []; // closed that weekday
  const open = timeToMinutes(day.open);
  const close = timeToMinutes(day.close);
  const sameDay = occupied.filter((o) => o.date === date);
  const out: number[] = [];
  for (let s = Math.ceil(open / SLOT_STEP_MIN) * SLOT_STEP_MIN; s + durationMin <= close; s += SLOT_STEP_MIN) {
    if (ahead === 0 && s < today.minutes + SAME_DAY_NOTICE_MIN) continue;
    const hour = Math.floor(s / 60);
    if (sameDay.filter((o) => Math.floor(o.startMin / 60) === hour).length >= rules.slotsPerHour) continue;
    const working = staff.filter(
      (st) => !st.daysOff.has(date) && st.hours.some((h) => h.weekday === wd && timeToMinutes(h.start) <= s && s + durationMin <= timeToMinutes(h.end)),
    ).length;
    if (working === 0) continue;
    const from = s - rules.bufferMin;
    const to = s + durationMin + rules.bufferMin;
    const overlapping = sameDay.filter((o) => o.startMin < to && o.startMin + o.durationMin > from).length;
    if (overlapping >= working) continue;
    out.push(s);
  }
  return out;
}

export type Context = { rules: Rules & { timeZone: string }; staff: StaffSchedule[]; occupied: Occupied[]; today: { date: string; minutes: number } };

/**
 * Loads what offeredTimes needs for a range of dates. `exceptOwner` ignores that owner's holds;
 * `exceptBooking` ignores one booking (a customer rescheduling it, UC-08, P6).
 */
export async function loadContext(db: DB, from: string, to: string, exceptOwner?: string, exceptBooking?: string): Promise<Context> {
  const s = await getSettings(db, ["hours", "closedDates", "slotsPerHour", "bufferMin", "horizonDays", "timeZone"]);
  const t = now();
  const team = await db
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.role, ["staff", "admin"]), isNull(users.deletedAt)));
  const ids = team.map((u) => u.id);
  const [hours, off, booked, held] = await Promise.all([
    ids.length ? db.select().from(staffHours).where(inArray(staffHours.staffId, ids)) : [],
    ids.length ? db.select().from(staffDaysOff).where(and(inArray(staffDaysOff.staffId, ids), gte(staffDaysOff.date, from), lte(staffDaysOff.date, to))) : [],
    db
      .select({ date: bookings.date, startMin: bookings.startMin, durationMin: bookings.durationMin, id: bookings.id, staffId: bookings.assignedStaffId })
      .from(bookings)
      .where(and(gte(bookings.date, from), lte(bookings.date, to), ne(bookings.status, "cancelled"))),
    db
      .select({ date: holds.date, startMin: holds.startMin, durationMin: holds.durationMin, ownerKey: holds.ownerKey })
      .from(holds)
      .where(and(gte(holds.date, from), lte(holds.date, to), gt(holds.expiresAt, t))),
  ]);
  const staff = ids.map((id) => ({
    id,
    hours: hours.filter((h) => h.staffId === id),
    daysOff: new Set(off.filter((d) => d.staffId === id).map((d) => d.date)),
  }));
  return {
    rules: s,
    staff,
    occupied: [...booked.filter((b) => b.id !== exceptBooking), ...held.filter((h) => h.ownerKey !== exceptOwner)],
    today: localParts(s.timeZone, t),
  };
}

export type WeekSlots = { days: { date: string; times: number[] }[]; nextAvailable: string[] };

/**
 * UC-07 step 5 and alternate 5a: the times for the 7 days from `start`; when that week has none,
 * the next dates (up to 3) that do, searched to the end of the booking window.
 */
export async function weekSlots(db: DB, start: string, durationMin: number, exceptOwner?: string, exceptBooking?: string): Promise<WeekSlots> {
  const ctxProbe = await getSettings(db, ["horizonDays", "timeZone"]);
  const today = localParts(ctxProbe.timeZone, now()).date;
  const last = addDays(today, ctxProbe.horizonDays);
  const ctx = await loadContext(db, start < today ? today : start, last < start ? start : last, exceptOwner, exceptBooking);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((date) => ({
    date,
    times: offeredTimes(date, durationMin, ctx.rules, ctx.staff, ctx.occupied, ctx.today),
  }));
  const nextAvailable: string[] = [];
  if (days.every((d) => d.times.length === 0)) {
    for (let d = addDays(start, 7); d <= last && nextAvailable.length < 3; d = addDays(d, 1)) {
      if (offeredTimes(d, durationMin, ctx.rules, ctx.staff, ctx.occupied, ctx.today).length) nextAvailable.push(d);
    }
  }
  return { days, nextAvailable };
}

export async function isOffered(db: DB, date: string, startMin: number, durationMin: number, exceptOwner?: string, exceptBooking?: string): Promise<boolean> {
  const ctx = await loadContext(db, date, date, exceptOwner, exceptBooking);
  return offeredTimes(date, durationMin, ctx.rules, ctx.staff, ctx.occupied, ctx.today).includes(startMin);
}

