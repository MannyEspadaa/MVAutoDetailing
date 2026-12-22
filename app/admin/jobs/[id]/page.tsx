import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { jobDetail, NEXT_LABEL, NEXT_STATUS } from "@/server/booking/jobwork";
import { STATUS_LABEL } from "@/server/booking/service";
import { formatDate, formatMoment, minutesToTime } from "@/lib/dates";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { RecordPaymentForm } from "../../bookings/[id]/AdminControls";
import { ChecklistForm, ExtraWorkForm, JobStatusForm, NoteForm, PhotoForm, WithdrawExtraForm } from "./JobControls";

export const metadata: Metadata = { title: "Job" };

const EXTRA_LABEL: Record<string, string> = { pending: "Waiting for the customer", approved: "Approved", declined: "Declined", withdrawn: "Withdrawn" };

// UC-17: one job, for its assigned staff member (or an admin). Another staff member's job is
// refused with 403 and nothing about it is shown (ACCESS-3, TC-051 s2).
export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePage("staffJobBoard", `/admin/jobs/${id}`);
  const db = await getDb();
  const [d, { timeZone }] = await Promise.all([jobDetail(db, user, id), getSettings(db, ["timeZone"])]);
  if (!d.ok) {
    if (d.forbidden) forbidden();
    notFound();
  }
  const { b } = d;
  const next = NEXT_STATUS[b.status] ?? null;
  // Review F-1: "View all jobs" (D-09) shows other people's jobs read-only.
  const canWork = d.canWork;
  const working = canWork && (b.status === "in_progress" || b.status === "ready");
  const before = d.photos.filter((p) => p.kind === "before");
  const after = d.photos.filter((p) => p.kind === "after");
  const blocked = next === "completed" && d.dueCents > 0 ? `${formatMoney(d.dueCents)} is still to pay. Record it below first.` : null;
  return (
    <>
      <p>
        <Link className="link" href="/admin/jobs">
          ← {user.role === "staff" ? "My jobs" : "Job board"}
        </Link>
      </p>
      <h1>
        {formatDate(b.date)}, {minutesToTime(b.startMin)} · {b.serviceName}
      </h1>
      <div className="job-head">
        <p>
          <span className={`status status-${b.status}`} data-testid="job-status">
            {STATUS_LABEL[b.status]}
          </span>{" "}
          {b.vehicleLabel} · {b.location === "mobile" ? `Mobile: ${b.address}` : "At the shop"}
        </p>
        <p>
          {d.customerName}
          {d.customerPhone && ` · ${d.customerPhone}`}
          {user.role === "admin" && ` · ${d.staffName ?? "Unassigned"}`}
        </p>
        {/* PT-05b: what the customer wrote in the booking wizard. */}
        {b.notes && <p className="job-customer-notes">Customer notes: {b.notes}</p>}
        {b.internalNote && <p className="job-note">Team note: {b.internalNote}</p>}
        <p data-testid="job-total">
          Total {formatMoney(b.totalCents)} · {d.dueCents > 0 ? `To collect: ${formatMoney(d.dueCents)}` : "Paid in full"}
        </p>
        {canWork ? (
          <JobStatusForm id={b.id} next={next} label={next ? NEXT_LABEL[next] : ""} blocked={blocked} />
        ) : (
          <p className="form-note" data-testid="view-only">
            View only: this job is assigned to {d.staffName ?? "nobody yet"}. Only they or an admin can update it.
          </p>
        )}
        {b.status === "booked" && <p className="muted">This booking isn&apos;t confirmed yet. Work starts once the office confirms it.</p>}
      </div>

      <div className="admin-panels job-panels">
        <section aria-labelledby="check-h">
          <h2 id="check-h">Checklist</h2>
          {d.checklist.length ? (
            <ChecklistForm id={b.id} items={d.checklist} editable={working} />
          ) : (
            <p className="muted">This service has no checklist. Add what it includes on the service page.</p>
          )}
        </section>

        <section aria-labelledby="photos-h">
          <h2 id="photos-h">Photos</h2>
          {[
            ["Before", before],
            ["After", after],
          ].map(([label, list]) => (
            <div key={label as string}>
              <h3>{label as string}</h3>
              {(list as typeof before).length ? (
                <ul className="job-photos" data-testid={`photos-${(label as string).toLowerCase()}`}>
                  {(list as typeof before).map((p) => (
                    <li key={p.id}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/job-photos/${p.id}`} alt={`${label as string} photo of the ${b.vehicleLabel}`} loading="lazy" />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">None yet.</p>
              )}
            </div>
          ))}
          {((canWork && b.status === "confirmed") || working) && <PhotoForm id={b.id} defaultKind={b.status === "confirmed" ? "before" : b.status === "ready" ? "after" : before.length ? "after" : "before"} />}
        </section>

        <section aria-labelledby="notes-h">
          <h2 id="notes-h">Notes and updates</h2>
          {d.updates.length ? (
            <ol className="job-updates" data-testid="job-updates">
              {d.updates.map((u) => (
                <li key={u.id}>
                  <time dateTime={u.createdAt.toISOString()}>
                    {formatMoment(u.createdAt, timeZone)}
                  </time>{" "}
                  {u.by && <span className="muted">{u.by}: </span>}
                  {u.status ? <strong>Marked {STATUS_LABEL[u.status]}</strong> : u.note}
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">Nothing yet.</p>
          )}
          {((canWork && b.status === "confirmed") || working) && <NoteForm id={b.id} />}
        </section>

        <section aria-labelledby="extra-h">
          <h2 id="extra-h">Extra work</h2>
          {d.extras.length > 0 && (
            <ul className="extra-list" data-testid="extra-list">
              {d.extras.map((e) => (
                <li key={e.id} data-status={e.status}>
                  {e.name} (+{formatMoney(e.priceCents)}): {EXTRA_LABEL[e.status]}
                  {e.status === "pending" && canWork && <WithdrawExtraForm id={b.id} extraId={e.id} />}
                </li>
              ))}
            </ul>
          )}
          {!canWork ? null : b.status === "in_progress" ? (
            b.customerId ? (
              <ExtraWorkForm id={b.id} choices={d.addOnChoices} totalCents={b.totalCents} />
            ) : (
              <p className="muted">This customer booked as a guest, so they can&apos;t approve extra work online. Ask them in person or by phone.</p>
            )
          ) : (
            !d.extras.length && <p className="muted">Extra work can be added while the job is In progress.</p>
          )}
        </section>

        <section aria-labelledby="pay-h">
          <h2 id="pay-h">Payment</h2>
          {canWork && <RecordPaymentForm id={b.id} dueCents={d.dueCents} />}
          {d.dueCents <= 0 && <p className="muted">Nothing to collect.</p>}
        </section>
      </div>
    </>
  );
}
