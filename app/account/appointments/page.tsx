import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listCustomerBookings, STATUS_LABEL, type BookingRow } from "@/server/booking/service";
import { formatDate, localParts, minutesToTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { getSettings } from "@/lib/settings";

export const metadata: Metadata = { title: "My appointments" };

// FR-C6: upcoming and past appointments with status.
export default async function AppointmentsPage() {
  const user = await requirePage("customerDashboard", "/account/appointments");
  const db = await getDb();
  const { timeZone } = await getSettings(db, ["timeZone"]);
  const today = localParts(timeZone).date;
  const all = await listCustomerBookings(db, user.id);
  // FR-C6: everything from today on is upcoming, whatever its status (TC-037 lists all six there).
  const upcoming = all.filter((b) => b.date >= today);
  const past = all.filter((b) => !upcoming.includes(b)).reverse();
  return (
    <>
      <h1>My appointments</h1>
      <h2>Upcoming</h2>
      {upcoming.length ? <List rows={upcoming} testid="upcoming" /> : <p className="muted">No upcoming appointments.</p>}
      <h2>Past</h2>
      {past.length ? <List rows={past} testid="past" /> : <p className="muted">No past appointments.</p>}
      <p>
        <Link className="btn btn-primary" href="/book">
          Book a detail
        </Link>
      </p>
    </>
  );
}

function List({ rows, testid }: { rows: BookingRow[]; testid: string }) {
  return (
    <div className="table-scroll">
      <table className="data" data-testid={testid}>
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">Service</th>
            <th scope="col">Vehicle</th>
            <th scope="col">Total</th>
            <th scope="col">Status</th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.id}>
              <td>
                <Link className="link" href={`/account/appointments/${b.id}`}>
                  {formatDate(b.date)}, {minutesToTime(b.startMin)}
                </Link>
              </td>
              <td>{b.serviceName}</td>
              <td>{b.vehicleLabel}</td>
              <td>{formatMoney(b.totalCents)}</td>
              <td>{STATUS_LABEL[b.status]}</td>
              <td>
                <Link className="link" href={`/book?rebook=${b.id}`}>
                  Book again
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
