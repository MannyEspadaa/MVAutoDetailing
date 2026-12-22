import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listJobs, STATUS_LABEL } from "@/server/booking/admin";
import { formatDate, localParts, minutesToTime } from "@/lib/dates";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { dueFor } from "@/server/booking/money";
import Link from "next/link";
import { checklistFor } from "@/server/booking/jobwork";
import { RecordPaymentForm } from "../bookings/[id]/AdminControls";

export const metadata: Metadata = { title: "Job board" };

// FR-A7a, own-jobs list (P5). Staff see only jobs assigned to them. P6: the amount to collect,
// and recording it (D-02). P7: each job's checklist, and a link to its page (photos, notes,
// status, extra work).
export default async function JobBoardPage() {
  const user = await requirePage("staffJobBoard", "/admin/jobs");
  const db = await getDb();
  const { timeZone } = await getSettings(db, ["timeZone"]);
  const jobs = await listJobs(db, user, localParts(timeZone).date);
  const mine = user.role === "staff";
  const due = await dueFor(db, jobs);
  const lists = new Map(await Promise.all(jobs.map(async (j) => [j.id, await checklistFor(db, j)] as const)));
  return (
    <>
      <h1>{mine ? "My jobs" : "Job board"}</h1>
      {jobs.length === 0 ? (
        <p className="muted">
          {mine ? "No jobs assigned to you yet." : "No upcoming jobs."}
        </p>
      ) : (
        <ul className="job-list" data-testid="job-board">
          {jobs.map((j) => (
            <li
              key={j.id}
              className="job-card"
              data-ref={j.ref}
              data-date={j.date}
              data-start={minutesToTime(j.startMin)}
            >
              <h2>
                <Link href={`/admin/jobs/${j.id}`} className="job-link">
                  {formatDate(j.date)}, {minutesToTime(j.startMin)} ·{" "}
                  {j.serviceName}
                </Link>
              </h2>
              <p>
                {j.vehicleLabel} ·{" "}
                {j.location === "mobile"
                  ? `Mobile: ${j.address}`
                  : "At the shop"}{" "}
                · {STATUS_LABEL[j.status]}
                {!mine && ` · ${j.staffName ?? "Unassigned"}`}
              </p>
              <p>
                {j.customerName}
                {j.customerPhone && ` · ${j.customerPhone}`}
              </p>
              {j.notes && <p className="muted">Customer notes: {j.notes}</p>}
              {j.internalNote && (
                <p className="job-note">Team note: {j.internalNote}</p>
              )}
              {(lists.get(j.id) ?? []).length > 0 && (
                <div className="job-checklist" data-testid="job-checklist">
                  <h3>
                    Checklist ({(lists.get(j.id) ?? []).filter((c) => c.done).length} of{" "}
                    {(lists.get(j.id) ?? []).length} done)
                  </h3>
                  <ul>
                    {(lists.get(j.id) ?? []).map((c) => (
                      <li key={c.item} className={c.done ? "done" : undefined}>
                        {c.done ? "✓ " : ""}
                        {c.item}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p data-testid="job-due">
                {(due.get(j.id) ?? 0) > 0
                  ? `To collect: ${formatMoney(due.get(j.id) ?? 0)}`
                  : "Paid in full"}
              </p>
              <p>
                <Link className="btn btn-primary btn-small" href={`/admin/jobs/${j.id}`}>
                  Open job
                </Link>
              </p>
              {(j.assignedStaffId === user.id || user.role === "admin") && (
                <RecordPaymentForm
                  id={j.id}
                  dueCents={due.get(j.id) ?? 0}
                  compact
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
