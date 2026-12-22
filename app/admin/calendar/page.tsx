import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { calendarItems, calendarRange, type CalendarView } from "@/server/booking/admin";
import { listTeam } from "@/server/staff";
import { listServicesAdmin } from "@/server/catalog";
import { addDays, formatDate, isIsoDate, localParts, minutesToTime, timeToMinutes, weekdayOf } from "@/lib/dates";
import { getSettings } from "@/lib/settings";
import { CalendarBoard } from "./CalendarBoard";

export const metadata: Metadata = { title: "Calendar" };

type Q = { view?: string; date?: string; staff?: string; service?: string };

// FR-A2 / UC-14 steps 1–2 and 4: the booking calendar by day, week or month, with filters.
export default async function CalendarPage({ searchParams }: { searchParams: Promise<Q> }) {
  await requirePage("manageBookings", "/admin/calendar");
  const db = await getDb();
  const q = await searchParams;
  const { timeZone, hours } = await getSettings(db, ["timeZone", "hours"]);
  const today = localParts(timeZone).date;
  const view: CalendarView = q.view === "day" || q.view === "month" ? q.view : "week";
  const date = q.date && isIsoDate(q.date) ? q.date : today;
  const uuidRe = /^[0-9a-f-]{36}$/i;
  const staffId = q.staff && uuidRe.test(q.staff) ? q.staff : null;
  const serviceId = q.service && uuidRe.test(q.service) ? q.service : null;
  const range = calendarRange(view, date);
  const [items, team, services] = await Promise.all([calendarItems(db, range, { staffId, serviceId }), listTeam(db), listServicesAdmin(db)]);

  const step = view === "day" ? 1 : view === "week" ? 7 : 0;
  const shift = (n: number) => {
    if (view !== "month") return addDays(date, n * step);
    const d = new Date(`${date.slice(0, 7)}-01T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n);
    return d.toISOString().slice(0, 10);
  };
  const href = (o: Partial<Q>) => {
    const p = new URLSearchParams();
    const m = { view, date, staff: staffId ?? "", service: serviceId ?? "", ...o };
    for (const [k, v] of Object.entries(m)) if (v) p.set(k, v);
    return `/admin/calendar?${p}`;
  };

  // Rows span the earliest opening to the latest closing in the week (08:00–18:00 if none set).
  const open = Object.values(hours).filter(Boolean) as { open: string; close: string }[];
  const first = open.length ? Math.min(...open.map((h) => timeToMinutes(h.open))) : 8 * 60;
  const last = open.length ? Math.max(...open.map((h) => timeToMinutes(h.close))) : 18 * 60;
  const days: string[] = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) days.push(d);
  const title =
    view === "day" ? formatDate(date) : view === "week" ? `${formatDate(range.from)} – ${formatDate(range.to)}` : new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${range.from}T12:00:00Z`));

  return (
    <>
      <div className="cal-head">
        <h1>Calendar</h1>
        <Link className="btn btn-primary btn-small" href={`/admin/bookings/new?date=${view === "day" ? date : today >= range.from && today <= range.to ? today : range.from}`}>
          New phone or walk-in booking
        </Link>
      </div>
      <nav className="cal-tabs" aria-label="Calendar view">
        {(["day", "week", "month"] as const).map((v) => (
          <Link key={v} href={href({ view: v })} aria-current={v === view ? "page" : undefined}>
            {v[0].toUpperCase() + v.slice(1)}
          </Link>
        ))}
      </nav>
      <div className="cal-bar">
        <Link className="btn btn-ghost btn-small" href={href({ date: shift(-1) })} aria-label={`Previous ${view}`}>
          ←
        </Link>
        <Link className="btn btn-ghost btn-small" href={href({ date: today })}>
          Today
        </Link>
        <Link className="btn btn-ghost btn-small" href={href({ date: shift(1) })} aria-label={`Next ${view}`}>
          →
        </Link>
        <h2 className="cal-title" data-testid="cal-title">
          {title}
        </h2>
        <form method="get" className="cal-filters">
          <input type="hidden" name="view" value={view} />
          <input type="hidden" name="date" value={date} />
          <label htmlFor="cal-staff">Staff</label>
          <select id="cal-staff" name="staff" defaultValue={staffId ?? ""}>
            <option value="">Everyone</option>
            {team.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name || t.email}
              </option>
            ))}
          </select>
          <label htmlFor="cal-service">Service</label>
          <select id="cal-service" name="service" defaultValue={serviceId ?? ""}>
            <option value="">All services</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button className="btn btn-ghost btn-small" type="submit">
            Filter
          </button>
        </form>
      </div>
      {view === "month" ? (
        <MonthGrid from={range.from} to={range.to} items={items} today={today} href={href} />
      ) : (
        <CalendarBoard
          days={days.map((d) => ({ date: d, label: formatDate(d), closed: !hours[weekdayOf(d)] }))}
          items={items}
          first={first}
          last={last}
          today={today}
        />
      )}
      <p className="muted hint">
        Drag a booking to another time to move it, or open it to change it from its page. Select an empty time to add a phone or walk-in booking.
      </p>
    </>
  );
}

function MonthGrid({ from, to, items, today, href }: { from: string; to: string; items: Awaited<ReturnType<typeof calendarItems>>; today: string; href: (o: Partial<Q>) => string }) {
  const lead = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].indexOf(weekdayOf(from));
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = from; d <= to; d = addDays(d, 1)) cells.push(d);
  return (
    <div className="cal-month" data-testid="calendar" data-view="month">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
        <div key={d} className="cal-month-dow" aria-hidden="true">
          {d}
        </div>
      ))}
      {cells.map((d, i) =>
        d ? (
          <section key={d} className={`cal-month-day${d === today ? " is-today" : ""}`} aria-label={formatDate(d)}>
            <Link className="cal-month-num" href={href({ view: "day", date: d })}>
              {Number(d.slice(8))}
            </Link>
            <ul>
              {items
                .filter((it) => it.date === d)
                .map((it) => (
                  <li key={it.id}>
                    <Link href={`/admin/bookings/${it.id}`} data-testid="cal-item" data-ref={it.ref} data-date={it.date} data-start={minutesToTime(it.startMin)}>
                      {minutesToTime(it.startMin)} {it.serviceName}
                    </Link>
                  </li>
                ))}
            </ul>
          </section>
        ) : (
          <div key={`x${i}`} className="cal-month-pad" />
        ),
      )}
    </div>
  );
}
