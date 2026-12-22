"use client";
import { useState } from "react";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import {
  assignStaffAction,
  cancelBookingAction,
  confirmBookingAction,
  moveBookingAction,
  recordPaymentAction,
  refundAction,
  saveNoteAction,
} from "@app/actions/admin-bookings";

export function ConfirmForm({ id }: { id: string }) {
  const {
    state: s,
    dispatch,
    onSubmit,
    pending,
  } = useFormAction(confirmBookingAction);
  return (
    <form action={dispatch} onSubmit={onSubmit} className="admin-form">
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <SubmitButton pending={pending}>Confirm booking</SubmitButton>
    </form>
  );
}

export function AssignForm({
  id,
  current,
  options,
}: {
  id: string;
  current: string | null;
  options: { id: string; label: string }[];
}) {
  const {
    state: s,
    dispatch,
    onSubmit,
    pending,
  } = useFormAction(assignStaffAction);
  return (
    <form action={dispatch} onSubmit={onSubmit} className="admin-form">
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <div className="field">
        <label htmlFor="f-staff">Assigned to</label>
        <select
          id="f-staff"
          name="staffId"
          defaultValue={current ?? ""}
          key={current ?? "none"}
        >
          <option value="">Nobody yet</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="hint muted">
          Only people working then, not off that day, and free at that time are
          listed.
        </span>
      </div>
      <SubmitButton pending={pending}>Save assignment</SubmitButton>
    </form>
  );
}

export function MoveForm({
  id,
  date,
  time,
}: {
  id: string;
  date: string;
  time: string;
}) {
  const {
    state: s,
    dispatch,
    onSubmit,
    pending,
  } = useFormAction(moveBookingAction);
  const e = s.errors ?? {};
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      className="admin-form"
      noValidate
    >
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <div className="form-grid">
        <div className="field">
          <label htmlFor="f-date">New date</label>
          <input
            id="f-date"
            type="date"
            name="date"
            defaultValue={date}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="f-time">New start time</label>
          <input
            id="f-time"
            type="time"
            name="time"
            step={1800}
            defaultValue={time}
            required
            aria-invalid={e.time ? true : undefined}
          />
        </div>
      </div>
      <label className="check">
        <input type="checkbox" name="notify" defaultChecked /> Email the
        customer about the new time
      </label>
      <SubmitButton pending={pending}>Move booking</SubmitButton>
    </form>
  );
}

export function NoteForm({ id, note }: { id: string; note: string }) {
  const {
    state: s,
    dispatch,
    onSubmit,
    pending,
  } = useFormAction(saveNoteAction);
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      className="admin-form"
      noValidate
    >
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <div className="field">
        <label htmlFor="f-note">Note for the team</label>
        <textarea
          id="f-note"
          name="note"
          rows={3}
          maxLength={2000}
          defaultValue={note}
        />
        <span className="hint muted">
          Shown to admins and the assigned staff member, not the customer.
        </span>
      </div>
      <SubmitButton pending={pending}>Save note</SubmitButton>
    </form>
  );
}

type CancelTerms = Record<string, { feeCents: number; refundCents: number }>;
const money = (c: number) =>
  c % 100 === 0 ? `$${c / 100}` : `$${(c / 100).toFixed(2)}`;

/** FR-A3d with D-23: the money outcome is shown for the chosen reason before cancelling. */
// The money forms below are always rendered in the same place, with `available` saying whether
// they apply now. After a successful action the booking may no longer qualify (cancelled, paid),
// and keeping the form mounted lets it show its result instead of vanishing.
export function CancelForm({
  id,
  reasons,
  terms,
  cutoffNote,
  available,
  canWaive = true,
}: {
  id: string;
  reasons: Record<string, string>;
  terms: CancelTerms;
  cutoffNote: string;
  available: boolean;
  canWaive?: boolean;
}) {
  const {
    state: s,
    dispatch,
    onSubmit,
    pending,
  } = useFormAction(cancelBookingAction);
  const e = s.errors ?? {};
  const [sure, setSure] = useState(false); // second step before cancelling (review L-4)
  const [reason, setReason] = useState("");
  const [waive, setWaive] = useState(false);
  if (!available)
    return s.ok ? <FormMessages ok={s.ok} message={s.message} /> : null;
  const t = reason
    ? terms[reason === "no_show" ? "no_show" : waive ? "waived" : "fee"]
    : null;
  return (
    <section aria-labelledby="cancel-h">
      <h2 id="cancel-h">Cancel</h2>
      <form
        action={dispatch}
        onSubmit={onSubmit}
        className="admin-form"
        noValidate
      >
        <FormMessages ok={s.ok} message={s.message} error={s.error} />
        <input type="hidden" name="id" value={id} />
        <div className="field">
          <label htmlFor="f-reason">Reason</label>
          <select
            id="f-reason"
            name="reason"
            value={reason}
            onChange={(x) => setReason(x.target.value)}
            aria-invalid={e.reason ? true : undefined}
          >
            <option value="" disabled>
              Choose a reason
            </option>
            {Object.entries(reasons).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        {/* Review F-5: the outcome shown is sent back and checked on the server. */}
        {t && <input type="hidden" name="expectFeeCents" value={String(t.feeCents)} />}
        {t && <input type="hidden" name="expectRefundCents" value={String(t.refundCents)} />}
        {canWaive && reason && reason !== "no_show" && terms.fee.feeCents > 0 && (
          <label className="check">
            <input
              type="checkbox"
              name="waiveFee"
              checked={waive}
              onChange={(x) => setWaive(x.target.checked)}
            />{" "}
            Waive the late-cancellation fee
          </label>
        )}
        <label className="check">
          <input type="checkbox" name="notify" defaultChecked /> Email the
          customer that it's cancelled
        </label>
        <p className="hint muted" data-testid="cancel-money">
          {t
            ? [
                t.feeCents
                  ? `${money(t.feeCents)} of the deposit is kept.`
                  : "Nothing is kept.",
                t.refundCents
                  ? `${money(t.refundCents)} is refunded to where it was paid.`
                  : "Nothing to refund.",
              ].join(" ")
            : cutoffNote}
        </p>
        {sure ? (
          <div
            className="row-actions"
            role="group"
            aria-label="Confirm cancellation"
          >
            <SubmitButton pending={pending} className="btn-danger">
              Yes, cancel this booking
            </SubmitButton>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setSure(false)}
            >
              Keep it
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => setSure(true)}
          >
            Cancel booking…
          </button>
        )}
      </form>
    </section>
  );
}

const dollars = (c: number) =>
  c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2);

/** UC-18 / FR-A9: record a balance taken in person (admin, or staff on their own job: D-02). */
export function RecordPaymentForm({
  id,
  dueCents,
  compact = false,
}: {
  id: string;
  dueCents: number;
  compact?: boolean;
}) {
  const {
    state: s,
    dispatch,
    onSubmit,
    pending,
  } = useFormAction(recordPaymentAction);
  const e = s.errors ?? {};
  if (dueCents <= 0)
    return s.ok ? <FormMessages ok={s.ok} message={s.message} /> : null;
  const form = (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      className="admin-form"
      noValidate
      data-testid="record-payment"
    >
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <div className="field">
        <label htmlFor={`f-amt-${id}`}>Amount ($)</label>
        <input
          id={`f-amt-${id}`}
          name="amount"
          inputMode="decimal"
          defaultValue={dollars(dueCents)}
          aria-invalid={e.amount ? true : undefined}
        />
      </div>
      <fieldset className="choice-group">
        <legend>Paid by</legend>
        <label className="check">
          <input
            type="radio"
            name="method"
            value="in_person_card"
            defaultChecked
          />{" "}
          Card (in person)
        </label>
        <label className="check">
          <input type="radio" name="method" value="cash" /> Cash
        </label>
      </fieldset>
      <SubmitButton pending={pending}>Record payment</SubmitButton>
    </form>
  );
  if (compact)
    return (
      <details className="job-pay">
        <summary>Record a payment</summary>
        {form}
      </details>
    );
  return (
    <section aria-labelledby={`pay-h-${id}`}>
      <h2 id={`pay-h-${id}`}>Record a payment ({money(dueCents)} due)</h2>
      {form}
    </section>
  );
}

/** UC-18 / TC-065: refund, to the original card through the provider or in cash. Admin only. */
export function RefundForm({ id, maxCents }: { id: string; maxCents: number }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(refundAction);
  const e = s.errors ?? {};
  const [sure, setSure] = useState(false);
  if (maxCents <= 0)
    return s.ok ? <FormMessages ok={s.ok} message={s.message} /> : null;
  return (
    <section aria-labelledby="refund-h">
      <h2 id="refund-h">Refund</h2>
      <form
        action={dispatch}
        onSubmit={onSubmit}
        className="admin-form"
        noValidate
        data-testid="refund-form"
      >
        <FormMessages ok={s.ok} message={s.message} error={s.error} />
        <input type="hidden" name="id" value={id} />
        <div className="field">
          <label htmlFor="f-ref-amt">Amount ($)</label>
          <input
            id="f-ref-amt"
            name="amount"
            inputMode="decimal"
            aria-invalid={e.refund ? true : undefined}
            aria-describedby="f-ref-hint"
          />
          <span id="f-ref-hint" className="hint muted">
            Up to {money(maxCents)}.
          </span>
        </div>
        <fieldset className="choice-group">
          <legend>Refund to</legend>
          <label className="check">
            <input type="radio" name="to" value="original" defaultChecked /> The
            card it was paid with
          </label>
          <label className="check">
            <input type="radio" name="to" value="cash" /> Cash
          </label>
        </fieldset>
        <div className="field">
          <label htmlFor="f-ref-note">Note (optional)</label>
          <input id="f-ref-note" name="note" maxLength={200} />
        </div>
        {sure ? (
          <div className="row-actions" role="group" aria-label="Confirm refund">
            <SubmitButton pending={pending} className="btn-danger">
              Yes, refund
            </SubmitButton>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setSure(false)}
            >
              Don't refund
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setSure(true)}
          >
            Refund…
          </button>
        )}
      </form>
    </section>
  );
}
