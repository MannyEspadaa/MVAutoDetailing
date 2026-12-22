import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listCustomerBookings, nextAppointment, STATUS_LABEL } from "@/server/booking/service";
import { formatDate, minutesToTime } from "@/lib/dates";

export const metadata: Metadata = { title: "My account" };

// CUST-HOME: next appointment and one-tap rebook of the last completed or booked service.
export default async function AccountPage() {
  const user = await requirePage("customerDashboard", "/account");
  const db = await getDb();
  const [next, all] = await Promise.all([nextAppointment(db, user.id), listCustomerBookings(db, user.id)]);
  const last = [...all].reverse().find((b) => b.status !== "cancelled");
  return (
    <>
      <h1>Customer dashboard</h1>
      <p>Welcome{user.name ? `, ${user.name}` : ""}.</p>
      <section aria-labelledby="next-h" className="next-appt">
        <h2 id="next-h">Next appointment</h2>
        {next ? (
          <p data-testid="next-appointment">
            <Link className="link" href={`/account/appointments/${next.id}`}>
              {next.serviceName}, {formatDate(next.date)} at {minutesToTime(next.startMin)}
            </Link>{" "}
            · {next.vehicleLabel} · {STATUS_LABEL[next.status]}
          </p>
        ) : (
          <p className="muted">You have no upcoming appointments.</p>
        )}
      </section>
      <p className="row-actions">
        <Link className="btn btn-primary" href="/book">
          Book a detail
        </Link>
        {last && (
          <Link className="btn btn-ghost" href={`/book?rebook=${last.id}`}>
            Book {last.serviceName} again
          </Link>
        )}
      </p>
    </>
  );
}
