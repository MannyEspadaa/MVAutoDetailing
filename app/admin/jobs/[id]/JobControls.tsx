"use client";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import {
  addNoteAction,
  addPhotoAction,
  advanceJobAction,
  requestExtraWorkAction,
  saveChecklistAction,
  withdrawExtraWorkAction,
} from "@app/actions/jobs";

const money = (c: number) =>
  `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;

/** FR-A7c: the one forward move this job can make, if any. Stays mounted so its message shows. */
export function JobStatusForm({
  id,
  next,
  label,
  blocked,
}: {
  id: string;
  next: string | null;
  label: string;
  blocked: string | null;
}) {
  const { state: s, dispatch, onSubmit, pending } =
    useFormAction(advanceJobAction);
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      className="job-status-form"
      data-testid="job-status-form"
    >
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      {next ? (
        <>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="to" value={next} />
          {blocked && <p className="warn">{blocked}</p>}
          <SubmitButton pending={pending}>{label}</SubmitButton>
        </>
      ) : null}
    </form>
  );
}

export function ChecklistForm({
  id,
  items,
  editable,
}: {
  id: string;
  items: { item: string; done: boolean }[];
  editable: boolean;
}) {
  const { state: s, dispatch, onSubmit, pending } =
    useFormAction(saveChecklistAction);
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      className="admin-form"
      data-testid="checklist-form"
    >
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <fieldset className="choice-group checklist">
        <legend className="sr-only">Checklist</legend>
        {items.map((i) => (
          <label key={i.item} className="check">
            <input
              type="checkbox"
              name="item"
              value={i.item}
              defaultChecked={i.done}
              disabled={!editable}
            />{" "}
            {i.item}
          </label>
        ))}
      </fieldset>
      {editable ? (
        <SubmitButton pending={pending} className="btn-ghost">
          Save checklist
        </SubmitButton>
      ) : (
        <p className="hint muted">
          The checklist can be ticked once the job is In progress.
        </p>
      )}
    </form>
  );
}

export function NoteForm({ id }: { id: string }) {
  const { state: s, dispatch, onSubmit, pending } =
    useFormAction(addNoteAction);
  const e = s.errors ?? {};
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      className="admin-form"
      key={s.ok ? s.at : "note"}
      noValidate
    >
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <div className="field">
        <label htmlFor={`f-note-${id}`}>Add a note for the team</label>
        <textarea
          id={`f-note-${id}`}
          name="note"
          rows={3}
          maxLength={2000}
          aria-invalid={e.note ? true : undefined}
          aria-describedby={`f-note-hint-${id}`}
        />
        <p id={`f-note-hint-${id}`} className="hint">
          For example, damage found on arrival. The customer doesn&apos;t
          see notes.
        </p>
      </div>
      <SubmitButton pending={pending} className="btn-ghost">
        Add note
      </SubmitButton>
    </form>
  );
}

export function PhotoForm({ id, defaultKind }: { id: string; defaultKind: "before" | "after" }) {
  const { state: s, dispatch, onSubmit, pending } =
    useFormAction(addPhotoAction);
  const e = s.errors ?? {};
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      className="admin-form"
      key={s.ok ? s.at : "photo"}
      noValidate
      data-testid="photo-form"
    >
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <fieldset className="choice-group">
        <legend>Photo of the vehicle</legend>
        <label className="check">
          <input
            type="radio"
            name="kind"
            value="before"
            defaultChecked={defaultKind === "before"}
          />{" "}
          Before
        </label>
        <label className="check">
          <input
            type="radio"
            name="kind"
            value="after"
            defaultChecked={defaultKind === "after"}
          />{" "}
          After
        </label>
      </fieldset>
      <div className="field">
        <label htmlFor={`f-photo-${id}`}>Photo (JPEG, PNG or WebP, up to 8 MB)</label>
        <input
          id={`f-photo-${id}`}
          name="photo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-invalid={e.photo ? true : undefined}
        />
      </div>
      <SubmitButton pending={pending} className="btn-ghost">
        Upload photo
      </SubmitButton>
    </form>
  );
}

export function ExtraWorkForm({
  id,
  choices,
  totalCents,
}: {
  id: string;
  /** newTotalCents comes from the server, with tax at the booking's rate (review F-1). */
  choices: { id: string; name: string; priceCents: number; newTotalCents: number }[];
  totalCents: number;
}) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(
    requestExtraWorkAction,
  );
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      className="admin-form"
      data-testid="extra-work-form"
    >
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      {choices.length ? (
        <>
          <div className="field">
            <label htmlFor={`f-addon-${id}`}>Add-on</label>
            <select id={`f-addon-${id}`} name="addOnId" defaultValue="">
              <option value="" disabled>
                Choose…
              </option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (+{money(c.priceCents)}, new total{" "}
                  {money(c.newTotalCents)})
                </option>
              ))}
            </select>
          </div>
          <SubmitButton pending={pending} className="btn-ghost">
            Send to the customer to approve
          </SubmitButton>
        </>
      ) : (
        <p className="muted">No other add-ons to offer.</p>
      )}
    </form>
  );
}

export function WithdrawExtraForm({ id, extraId }: { id: string; extraId: string }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(
    withdrawExtraWorkAction,
  );
  return (
    <form action={dispatch} onSubmit={onSubmit} className="inline-form">
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="extraId" value={extraId} />
      <SubmitButton pending={pending} className="btn-ghost btn-small">
        Withdraw
      </SubmitButton>
    </form>
  );
}
