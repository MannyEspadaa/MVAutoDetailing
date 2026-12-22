import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listTeam } from "@/server/staff";
import { formatTime } from "@/lib/hours";
import { WEEKDAYS } from "@/lib/settings";
import { NewMemberForm } from "./forms";

export const metadata: Metadata = { title: "Staff" };

const SHORT: Record<string, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

// UC-16 / FR-A6: team accounts, roles, working hours. Admin only.
export default async function StaffPage({ searchParams }: { searchParams: Promise<{ removed?: string }> }) {
  await requirePage("manageStaff", "/admin/staff");
  const team = await listTeam(await getDb());
  const { removed } = await searchParams;
  return (
    <>
      <h1>Staff</h1>
      {removed && (
        <div className="form-ok" role="status">
          Team member removed.
        </div>
      )}
      <table className="data">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Email</th>
            <th scope="col">Role</th>
            <th scope="col">Working days</th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {team.map((m) => {
            const days = WEEKDAYS.filter((d) => m.hours.some((h) => h.weekday === d));
            return (
              <tr key={m.id} data-testid={`member-${m.email}`}>
                <th scope="row">{m.name || "—"}</th>
                <td>{m.email}</td>
                <td>
                  {m.role === "admin" ? "Admin" : "Staff"}
                  {!m.passwordSet && <span className="muted"> · invited</span>}
                </td>
                <td>
                  {days.length
                    ? days.map((d) => {
                        const h = m.hours.find((x) => x.weekday === d)!;
                        return `${SHORT[d]} ${formatTime(h.start)}–${formatTime(h.end)}`;
                      }).join(", ")
                    : <span className="muted">Not set</span>}
                </td>
                <td>
                  <Link href={`/admin/staff/${m.id}`} className="btn btn-ghost btn-small" aria-label={`Manage ${m.name || m.email}`}>
                    Manage
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <section className="admin-section" aria-labelledby="new-h">
        <h2 id="new-h">Add a team member</h2>
        <NewMemberForm />
      </section>
    </>
  );
}
