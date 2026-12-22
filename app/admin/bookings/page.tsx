import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listBookingsForDay, listUpcomingBookings, STATUS_LABEL } from "@/server/booking/service";
import { formatDate, isIsoDate, localParts, minutesToTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { getSettings } from "@/lib/settings";

export const metadata: Metadata = { title: "Bookings" };

// FR-A5a (booking list) and the admin side of UC-07's postcondition: new bookings appear here.
export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  await requirePage("manageBookings", "/admin/bookings");
  const db = await getDb();
  const { date } = await searchParams;
  const { timeZone } = await getSettings(db, ["timeZone"]);
  const day = date && isIsoDate(date) ? date : null;
  const rows = day ? await listBookingsForDay(db, day) : await listUpcomingBookings(db, localParts(timeZone).date);
  return (
    <>
      <h1>Bookings</h1>
      <form className="row-actions" method="get">
        <label htmlFor="b-date">Day</label>
        <input id="b-date" type="date" name="date" defaultValue={day ?? ""} />
        <button className="btn btn-ghost btn-small" type="submit">
          Show day
        </button>
        {day && (
          <Link className="link" href="/admin/bookings">
            All upcoming
          </Link>
        )}
      </form>
      <h2>{day ? formatDate(day) : "Upcoming"}</h2>
      {rows.length === 0 ? (
        <p className="muted">No bookings.</p>
      ) : (
        <div className="table-scroll">
          <table className="data" data-testid="admin-bookings">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Customer</th>
                <th scope="col">Service</th>
                <th scope="col">Vehicle</th>
                <th scope="col">Where</th>
                <th scope="col">Total</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link className="link" href={`/admin/bookings/${b.id}`}>
                      {formatDate(b.date)}, {minutesToTime(b.startMin)}
                    </Link>
                  </td>
                  <td>
                    {b.customerName || b.customerEmail}
                    {b.guest && <span className="tag">Guest</span>}
                  </td>
                  <td>{b.serviceName}</td>
                  <td>{b.vehicleLabel}</td>
                  <td>{b.location === "mobile" ? "Mobile" : "Shop"}</td>
                  <td>{formatMoney(b.totalCents)}</td>
                  <td>{STATUS_LABEL[b.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
