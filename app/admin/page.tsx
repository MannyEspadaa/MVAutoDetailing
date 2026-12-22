import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { currentUser, requirePage } from "@/server/web";
import { overview, STATUS_LABEL } from "@/server/booking/admin";
import { formatDate, minutesToTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";

export const metadata: Metadata = { title: "Overview" };

// ADMIN-HOME and FR-A1 (TC-011 row 3, TC-052, PT-10). Staff are sent to their job board.
export default async function AdminOverviewPage() {
  const u = await currentUser();
  if (u?.role === "staff") redirect("/admin/jobs");
  await requirePage("adminOverview", "/admin");
  const o = await overview(await getDb());
  const figures: [string, string, string][] = [
    ["fig-today", "Bookings today", String(o.todayCount)],
    ["fig-week", "Bookings this week", String(o.weekCount)],
    ["fig-revenue", "Received today", formatMoney(o.revenueCents)],
    ["fig-new", "New customers this week", String(o.newCustomers)],
    ["fig-rating", "Average rating", o.averageRating === null ? "No reviews yet" : o.averageRating.toFixed(1)],
    ["fig-progress", "Jobs in progress", String(o.inProgress)],
  ];
  return (
    <>
      <h1>Overview</h1>
      <p className="muted">
        Today is {formatDate(o.today)}. This week runs {formatDate(o.weekFrom)} to {formatDate(o.weekTo)}.
      </p>
      <dl className="figures">
        {figures.map(([id, label, value]) => (
          <div key={id}>
            <dt>{label}</dt>
            <dd data-testid={id} className={/^[$\d]/.test(value) ? undefined : "is-text"}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <section aria-labelledby="today-h">
        <h2 id="today-h">Today's jobs</h2>
        {o.todayJobs.length === 0 ? (
          <p className="muted">Nothing booked today.</p>
        ) : (
          <div className="table-scroll">
            <table className="data" data-testid="today-jobs">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Service</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Assigned to</th>
                  <th scope="col">Status</th>
                  <th scope="col">Unpaid</th>
                </tr>
              </thead>
              <tbody>
                {o.todayJobs.map((j) => (
                  <tr key={j.id} data-ref={j.ref}>
                    <td>
                      <Link className="link" href={`/admin/bookings/${j.id}`}>
                        {minutesToTime(j.startMin)}
                      </Link>
                    </td>
                    <td>{j.serviceName}</td>
                    <td>{j.customer}</td>
                    <td>{j.staffName ?? <span className="warn-text">Unassigned</span>}</td>
                    <td>{STATUS_LABEL[j.status as keyof typeof STATUS_LABEL]}</td>
                    <td>{j.unpaidCents ? formatMoney(j.unpaidCents) : "Paid"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
