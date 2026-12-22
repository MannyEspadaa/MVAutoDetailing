import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { getSettings } from "@/lib/settings";
import { formatDate, todayIn } from "@/lib/dates";
import { removeClosedDateAction } from "@app/actions/admin-availability";
import { ClosedDateForm, HoursForm, RulesForm } from "./forms";

export const metadata: Metadata = { title: "Availability" };

// UC-15 / FR-A4: business hours, closed days, bookings per slot, buffer, booking window.
// Saved here in Phase 3; Phase 4 uses them to decide which times are offered.
export default async function AvailabilityPage() {
  await requirePage("availability", "/admin/availability");
  const s = await getSettings(await getDb(), ["hours", "closedDates", "slotsPerHour", "bufferMin", "horizonDays", "timeZone"]);
  const today = todayIn(s.timeZone);
  const upcoming = s.closedDates.filter((d) => d.date >= today);
  return (
    <>
      <h1>Availability</h1>
      <p className="muted">These rules decide which times customers can book. The hours also show on the website.</p>
      <section className="admin-section" aria-labelledby="hours-h">
        <h2 id="hours-h">Business hours</h2>
        <HoursForm v={s.hours} />
      </section>
      <section className="admin-section" aria-labelledby="rules-h">
        <h2 id="rules-h">Booking rules</h2>
        <RulesForm v={s} />
      </section>
      <section className="admin-section" aria-labelledby="closed-h">
        <h2 id="closed-h">Closed dates</h2>
        {upcoming.length === 0 ? (
          <p className="muted">No closed dates coming up.</p>
        ) : (
          <ul className="plain-list" aria-label="Upcoming closed dates">
            {upcoming.map((d) => (
              <li key={d.date} className="row-actions">
                <span>
                  <strong>{formatDate(d.date)}</strong>
                  {d.note && <span className="muted"> · {d.note}</span>}
                </span>
                <form action={removeClosedDateAction}>
                  <input type="hidden" name="date" value={d.date} />
                  <button type="submit" className="btn btn-ghost btn-small" aria-label={`Remove closed date ${formatDate(d.date)}`}>
                    Remove
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <h3>Add a closed date</h3>
        <ClosedDateForm min={today} />
      </section>
    </>
  );
}
