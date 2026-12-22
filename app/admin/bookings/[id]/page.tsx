import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { requirePage } from "@/server/web";
import { FlashOnChange } from "@/components/FlashOnChange";
import { canAccess } from "@/lib/auth/policy";
import {
  balanceDue,
  getBooking,
  paymentsFor,
  STATUS_LABEL,
} from "@/server/booking/service";
import {
  adminCancelTerms,
  CANCEL_REASONS,
  eligibleStaff,
} from "@/server/booking/admin";
import { ledger } from "@/server/booking/money";
import { BookingSummary } from "@/components/BookingSummary";
import { minutesToTime } from "@/lib/dates";
import {
  AssignForm,
  CancelForm,
  ConfirmForm,
  MoveForm,
  NoteForm,
  RecordPaymentForm,
  RefundForm,
} from "./AdminControls";

export const metadata: Metadata = { title: "Booking" };

// UC-14 step 3–4, UC-16, FR-A3d: one booking, with what the admin can do to it.
export default async function AdminBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const { id } = await params;
  const { created } = await searchParams;
  const user = await requirePage("manageBookings", `/admin/bookings/${id}`);
  const adminMoney = canAccess(user, "refunds"); // A-74: refunds and fee waivers stay with admins
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getDb();
  const b = await getBooking(db, id);
  if (!b) notFound();
  const [paid, [customer], [staff]] = await Promise.all([
    paymentsFor(db, b.id),
    b.customerId
      ? db
          .select({ name: users.name, email: users.email, phone: users.phone })
          .from(users)
          .where(eq(users.id, b.customerId))
      : Promise.resolve([]),
    b.assignedStaffId
      ? db
          .select({ name: users.name, email: users.email })
          .from(users)
          .where(eq(users.id, b.assignedStaffId))
      : Promise.resolve([]),
  ]);
  const who = customer ?? {
    name: b.guestName ?? "",
    email: b.guestEmail ?? "",
    phone: b.guestPhone ?? "",
  };
  const active = ["booked", "confirmed", "in_progress", "ready"].includes(
    b.status,
  );
  const movable = b.status === "booked" || b.status === "confirmed";
  const options = active ? await eligibleStaff(db, b) : [];
  const money = ledger(b, paid);
  const cancelTerms: Record<string, { feeCents: number; refundCents: number }> =
    {};
  let cutoffNote = "";
  if (active) {
    const variants = [
      ["fee", "customer_request", false],
      ["waived", "customer_request", true],
      ["no_show", "no_show", false],
    ] as const;
    for (const [key, reason, waive] of variants) {
      const t = await adminCancelTerms(db, b, reason, waive);
      cancelTerms[key] = { feeCents: t.feeCents, refundCents: t.refundCents };
      cutoffNote = `This is ${t.inside ? "inside" : "outside"} the ${t.cutoffHours}-hour cutoff.`;
    }
  }
  if (
    staff &&
    b.assignedStaffId &&
    !options.some((o) => o.id === b.assignedStaffId)
  )
    options.unshift({
      id: b.assignedStaffId,
      label: staff.name || staff.email,
    });
  return (
    <>
      <p>
        <Link className="link" href="/admin/calendar">
          ← Calendar
        </Link>
      </p>
      {created && (
        <div className="form-ok" role="status">
          Booking added.
        </div>
      )}
      <h1>
        {b.serviceName} · {b.ref}
      </h1>
      <FlashOnChange value={`${b.status}:${b.assignedStaffId ?? ""}`} className="flash-row" testId="booking-facts-row">
      <p className="booking-facts">
        <span data-testid="admin-status">{STATUS_LABEL[b.status]}</span>
        {" · "}
        <span data-testid="admin-staff">
          {staff ? staff.name || staff.email : "Unassigned"}
        </span>
        {b.source === "admin" && " · entered by phone or walk-in"}
        {b.cancelReason &&
          ` · ${CANCEL_REASONS[b.cancelReason as keyof typeof CANCEL_REASONS] ?? b.cancelReason}`}
      </p>
      </FlashOnChange>
      <section aria-labelledby="cust-h">
        <h2 id="cust-h">Customer{!b.customerId && " (guest)"}</h2>
        <p data-testid="booking-customer">
          {b.customerId ? (
            <Link className="link" href={`/admin/customers/${b.customerId}`}>
              {who.name || who.email}
            </Link>
          ) : (
            who.name
          )}
          {who.email && (
            <>
              <br />
              <a className="link" href={`mailto:${who.email}`}>
                {who.email}
              </a>
            </>
          )}
          {who.phone && (
            <>
              <br />
              {who.phone}
            </>
          )}
        </p>
      </section>
      <BookingSummary b={b} paid={paid} balanceCents={balanceDue(b, paid)} />
      <p className="row-actions">
        <a
          className="link"
          href={`/admin/bookings/${b.id}/invoice`}
          data-testid="admin-invoice-link"
        >
          Invoice (PDF)
        </a>
        <a className="link" href={`/admin/bookings/${b.id}/receipt`}>
          Receipt (PDF)
        </a>
        <a className="link" href={`/admin/jobs/${b.id}`} data-testid="job-page-link">
          Job page (status, checklist, photos)
        </a>
      </p>
      <div className="admin-panels">
        <RecordPaymentForm
          id={b.id}
          dueCents={b.status === "cancelled" ? 0 : money.due}
        />
        {adminMoney && <RefundForm id={b.id} maxCents={money.credit} />}
      </div>
      {b.internalNote && (
        <section aria-labelledby="note-h">
          <h2 id="note-h">Team note</h2>
          <p data-testid="admin-note">{b.internalNote}</p>
        </section>
      )}
      {/* One grid, always rendered: CancelForm keeps its place, so its result stays on screen
          after the booking becomes Cancelled (and the other panels go). */}
      <div className="admin-panels">
        {active && (
          <>
            {b.status === "booked" && (
              <section aria-labelledby="confirm-h">
                <h2 id="confirm-h">Confirm</h2>
                <ConfirmForm id={b.id} />
              </section>
            )}
            <section aria-labelledby="assign-h">
              <h2 id="assign-h">Assign</h2>
              <AssignForm
                id={b.id}
                current={b.assignedStaffId}
                options={options}
              />
            </section>
            {movable && (
              <section aria-labelledby="move-h">
                <h2 id="move-h">Move</h2>
                <MoveForm
                  id={b.id}
                  date={b.date}
                  time={minutesToTime(b.startMin)}
                />
              </section>
            )}
            <section aria-labelledby="notes-h">
              <h2 id="notes-h">
                {b.internalNote ? "Edit team note" : "Add a team note"}
              </h2>
              <NoteForm id={b.id} note={b.internalNote} />
            </section>
          </>
        )}
        <CancelForm id={b.id} reasons={CANCEL_REASONS} terms={cancelTerms} cutoffNote={cutoffNote} available={active} canWaive={adminMoney} />
      </div>
    </>
  );
}
