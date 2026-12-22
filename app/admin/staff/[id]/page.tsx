import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { getTeamMember } from "@/server/staff";
import { getSetting } from "@/lib/settings";
import { formatDate, todayIn } from "@/lib/dates";
import { removeDayOffAction, resendInviteAction } from "@app/actions/admin-team";
import { DayOffForm, PermissionsForm, RemoveMemberForm, RoleForm, WorkingHoursForm } from "../forms";
import { GRANTS, GRANT_KEYS } from "@/lib/auth/policy";

// D-09: what each grant opens, in words.
const GRANT_HINT: Record<string, string> = {
  reports: "revenue and booking reports, and their CSV export",
  catalog: "services, prices and add-ons",
  allJobs: "see every job on the job board, read-only; they still update only their own",
  bookings: "bookings, the calendar and phone or walk-in entry; cancelling applies the usual fee rules (no manual refunds or fee waivers)",
};

export const metadata: Metadata = { title: "Team member" };

export default async function MemberPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string; resent?: string }> }) {
  const { id } = await params;
  const user = await requirePage("manageStaff", `/admin/staff/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getDb();
  const m = await getTeamMember(db, id);
  if (!m) notFound();
  const today = todayIn(await getSetting(db, "timeZone"));
  const { created, resent } = await searchParams;
  const label = m.name || m.email;
  return (
    <>
      <h1>{label}</h1>
      {created && (
        <div className="form-ok" role="status">
          Account created. An email with a link to choose a password was sent to {m.email}.
        </div>
      )}
      {resent && (
        <div className="form-ok" role="status">
          A new link was sent to {m.email}.
        </div>
      )}
      <p>
        {m.email} · {m.role === "admin" ? "Admin" : "Staff"}
        {!m.passwordSet && " · hasn't set a password yet"}
      </p>
      {!m.passwordSet && (
        <form action={resendInviteAction}>
          <input type="hidden" name="id" value={m.id} />
          <button type="submit" className="btn btn-ghost btn-small">
            Send the link again
          </button>
        </form>
      )}
      {m.id !== user.id && (
        <section className="admin-section" aria-labelledby="role-h">
          <h2 id="role-h">Role</h2>
          <RoleForm id={m.id} role={m.role === "admin" ? "admin" : "staff"} />
        </section>
      )}
      {m.role === "staff" && (
        <section className="admin-section" aria-labelledby="perm-h">
          <h2 id="perm-h">Permissions</h2>
          <p className="muted">Staff always see their own jobs. Business settings, staff, customer records and refunds stay with admins.</p>
          <PermissionsForm id={m.id} held={m.permissions} grants={GRANT_KEYS.map((k) => ({ key: k, label: GRANTS[k].label, hint: GRANT_HINT[k] }))} />
        </section>
      )}
      <section className="admin-section" aria-labelledby="hours-h">
        <h2 id="hours-h">Working hours</h2>
        <WorkingHoursForm id={m.id} hours={m.hours} />
      </section>
      <section className="admin-section" aria-labelledby="off-h">
        <h2 id="off-h">Days off</h2>
        {m.daysOff.filter((d) => d.date >= today).length === 0 ? (
          <p className="muted">No days off coming up.</p>
        ) : (
          <ul className="plain-list" aria-label="Upcoming days off">
            {m.daysOff
              .filter((d) => d.date >= today)
              .map((d) => (
                <li key={d.date} className="row-actions">
                  <span>
                    <strong>{formatDate(d.date)}</strong>
                    {d.note && <span className="muted"> · {d.note}</span>}
                  </span>
                  <form action={removeDayOffAction}>
                    <input type="hidden" name="id" value={m.id} />
                    <input type="hidden" name="date" value={d.date} />
                    <button type="submit" className="btn btn-ghost btn-small" aria-label={`Remove day off ${formatDate(d.date)}`}>
                      Remove
                    </button>
                  </form>
                </li>
              ))}
          </ul>
        )}
        <h3>Add a day off</h3>
        <DayOffForm id={m.id} min={today} />
      </section>
      {m.id !== user.id && (
        <section className="admin-section" aria-labelledby="remove-h">
          <h2 id="remove-h">Remove access</h2>
          <p className="muted">They'll be signed out and won't be able to sign in. Their schedule stays in the records.</p>
          <RemoveMemberForm id={m.id} name={label} />
        </section>
      )}
    </>
  );
}
