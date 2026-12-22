import { and, asc, eq, gte, inArray, lt, lte } from "drizzle-orm";
import type { DB } from "@/db";
import { bookings, payments, users } from "@/db/schema";
import { addDays, daysBetween, isIsoDate, todayIn, weekStart } from "@/lib/dates";
import { getSetting } from "@/lib/settings";

// UC-19 / FR-A10: reports for a date range. Everything here only reads (TC-067 s4).
//
// Definitions (A-75 to A-78):
// - A booking belongs to the range by its appointment date (business-local), from and to inclusive.
// - Revenue is the pre-tax subtotal of Completed bookings: the work done. Tax collected and
//   cancellation fees kept are shown as their own figures, not inside revenue.
// - Revenue by service puts a booking's whole subtotal (add-ons included) under its main service.
// - Bookings by staff counts the range's bookings that weren't cancelled, by assigned staff member.
// - Cancellation rate: cancelled bookings out of all bookings in the range.
// - Repeat-customer rate: of the distinct customers with a booking in the range (account, or a
//   guest's email), those who had a booking dated before the range that wasn't cancelled.

export const MAX_RANGE_DAYS = 400;

export type Range = { from: string; to: string };
export type Period = { key: string; label: string; revenueCents: number; bookings: number };

export type Report = {
  range: Range;
  revenueCents: number;
  taxCents: number;
  feesCents: number;
  completed: number;
  byDay: Period[];
  byWeek: Period[];
  byMonth: Period[];
  byService: { service: string; bookings: number; revenueCents: number }[];
  byStaff: { staffId: string | null; staff: string; bookings: number }[];
  total: number;
  cancelled: number;
  customers: number;
  repeatCustomers: number;
};

/** Parses ?from=&to=; the default is the current week, Monday to Sunday. */
export async function parseRange(db: DB, from?: string, to?: string): Promise<{ ok: true; range: Range } | { ok: false; error: string; range: Range }> {
  const today = todayIn(await getSetting(db, "timeZone"));
  const fallback = { from: weekStart(today), to: addDays(weekStart(today), 6) };
  if (!from && !to) return { ok: true, range: fallback };
  if (!from || !to || !isIsoDate(from) || !isIsoDate(to)) return { ok: false, error: "Enter both dates.", range: fallback };
  if (to < from) return { ok: false, error: "The end date is before the start date.", range: fallback };
  if (daysBetween(from, to) >= MAX_RANGE_DAYS) return { ok: false, error: `Choose a range of up to ${MAX_RANGE_DAYS} days.`, range: fallback };
  return { ok: true, range: { from, to } };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** Every day, week (from Monday) and month touching the range, so empty periods show as $0. */
function periods(range: Range) {
  const days: string[] = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) days.push(d);
  const weeks = [...new Set(days.map(weekStart))];
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  return {
    days: days.map((d) => ({ key: d, label: dayLabel(d) })),
    weeks: weeks.map((w) => ({ key: w, label: `Week of ${dayLabel(w < range.from ? range.from : w)}` })),
    months: months.map((m) => ({ key: m, label: `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` })),
  };
}

const customerKey = (b: { customerId: string | null; guestEmail: string | null }) =>
  b.customerId ? `u:${b.customerId}` : b.guestEmail ? `g:${b.guestEmail.trim().toLowerCase()}` : null;

export async function buildReport(db: DB, range: Range): Promise<Report> {
  const rows = await db
    .select({
      id: bookings.id,
      date: bookings.date,
      status: bookings.status,
      serviceName: bookings.serviceName,
      price: bookings.price,
      customerId: bookings.customerId,
      guestEmail: bookings.guestEmail,
      assignedStaffId: bookings.assignedStaffId,
    })
    .from(bookings)
    .where(and(gte(bookings.date, range.from), lte(bookings.date, range.to)))
    .orderBy(asc(bookings.date), asc(bookings.startMin));

  const done = rows.filter((r) => r.status === "completed");
  const sub = (r: (typeof rows)[number]) => r.price.subtotalCents;
  const p = periods(range);
  const sum = (match: (r: (typeof rows)[number]) => boolean) => {
    const hit = done.filter(match);
    return { revenueCents: hit.reduce((t, r) => t + sub(r), 0), bookings: hit.length };
  };

  const byService = new Map<string, { bookings: number; revenueCents: number }>();
  for (const r of done) {
    const s = byService.get(r.serviceName) ?? { bookings: 0, revenueCents: 0 };
    s.bookings += 1;
    s.revenueCents += sub(r);
    byService.set(r.serviceName, s);
  }

  const active = rows.filter((r) => r.status !== "cancelled");
  const staffCounts = new Map<string | null, number>();
  for (const r of active) staffCounts.set(r.assignedStaffId, (staffCounts.get(r.assignedStaffId) ?? 0) + 1);
  const staffIds = [...staffCounts.keys()].filter(Boolean) as string[];
  const people = staffIds.length ? await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, staffIds)) : [];

  const fees = rows.length
    ? await db
        .select({ amountCents: payments.amountCents })
        .from(payments)
        .where(and(eq(payments.kind, "fee"), inArray(payments.bookingId, rows.map((r) => r.id))))
    : [];

  // Repeat customers: anyone in the range with an earlier booking that went ahead.
  const keys = [...new Set(rows.map(customerKey).filter(Boolean))] as string[];
  const earlier = keys.length
    ? await db
        .select({ customerId: bookings.customerId, guestEmail: bookings.guestEmail, status: bookings.status })
        .from(bookings)
        .where(lt(bookings.date, range.from))
    : [];
  const before = new Set(earlier.filter((e) => e.status !== "cancelled").map(customerKey));

  return {
    range,
    revenueCents: done.reduce((t, r) => t + sub(r), 0),
    taxCents: done.reduce((t, r) => t + r.price.taxCents, 0),
    feesCents: fees.reduce((t, f) => t + f.amountCents, 0),
    completed: done.length,
    byDay: p.days.map((d) => ({ ...d, ...sum((r) => r.date === d.key) })),
    byWeek: p.weeks.map((w) => ({ ...w, ...sum((r) => weekStart(r.date) === w.key) })),
    byMonth: p.months.map((m) => ({ ...m, ...sum((r) => r.date.slice(0, 7) === m.key) })),
    byService: [...byService.entries()].map(([service, v]) => ({ service, ...v })).sort((a, b) => b.revenueCents - a.revenueCents || a.service.localeCompare(b.service)),
    byStaff: [...staffCounts.entries()]
      .map(([id, n]) => {
        const u = people.find((x) => x.id === id);
        return { staffId: id, staff: id ? u?.name || u?.email || "Former staff member" : "Unassigned", bookings: n };
      })
      .sort((a, b) => b.bookings - a.bookings || a.staff.localeCompare(b.staff)),
    total: rows.length,
    cancelled: rows.length - active.length,
    customers: keys.length,
    repeatCustomers: keys.filter((k) => before.has(k)).length,
  };
}

/** "1 of 5 (20%)"; "0 of 0" when there is nothing to divide. */
export function rate(n: number, of: number): string {
  if (!of) return "0 of 0";
  const pct = Math.round((n / of) * 1000) / 10;
  return `${n} of ${of} (${pct}%)`;
}

// ---------------------------------------------------------------------------------------------
// CSV export (UC-19 step 3). One file per report; figures identical to the page.

export const CSV_REPORTS = {
  summary: "Summary",
  "by-day": "Revenue by day",
  "by-week": "Revenue by week",
  "by-month": "Revenue by month",
  "by-service": "Revenue by service",
  "by-staff": "Bookings by staff",
} as const;
export type CsvReport = keyof typeof CSV_REPORTS;

const dollars = (c: number) => (c / 100).toFixed(2);

/** One CSV field. Quotes when needed; a leading = + - @ (or tab, CR) is neutralised for spreadsheets. */
export function csvField(v: string | number): string {
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(report: Report, kind: CsvReport): string {
  const rows: (string | number)[][] = [];
  switch (kind) {
    case "summary":
      rows.push(["Figure", "Value"]);
      rows.push(["From", report.range.from], ["To", report.range.to]);
      rows.push(["Revenue before tax ($)", dollars(report.revenueCents)]);
      rows.push(["Completed bookings", report.completed]);
      rows.push(["Tax collected ($)", dollars(report.taxCents)]);
      rows.push(["Cancellation fees kept ($)", dollars(report.feesCents)]);
      rows.push(["Bookings", report.total], ["Cancelled", report.cancelled], ["Cancellation rate", rate(report.cancelled, report.total)]);
      rows.push(["Customers", report.customers], ["Repeat customers", report.repeatCustomers], ["Repeat-customer rate", rate(report.repeatCustomers, report.customers)]);
      break;
    case "by-day":
    case "by-week":
    case "by-month": {
      const list = kind === "by-day" ? report.byDay : kind === "by-week" ? report.byWeek : report.byMonth;
      rows.push([kind === "by-day" ? "Date" : kind === "by-week" ? "Week starting" : "Month", "Completed bookings", "Revenue ($)"]);
      for (const p of list) rows.push([p.key, p.bookings, dollars(p.revenueCents)]);
      rows.push(["Total", report.completed, dollars(report.revenueCents)]);
      break;
    }
    case "by-service":
      rows.push(["Service", "Completed bookings", "Revenue ($)"]);
      for (const s of report.byService) rows.push([s.service, s.bookings, dollars(s.revenueCents)]);
      rows.push(["Total", report.completed, dollars(report.revenueCents)]);
      break;
    case "by-staff":
      rows.push(["Staff member", "Bookings (not cancelled)"]);
      for (const s of report.byStaff) rows.push([s.staff, s.bookings]);
      rows.push(["Total", report.total - report.cancelled]);
      break;
  }
  return rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}
