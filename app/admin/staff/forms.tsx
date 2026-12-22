"use client";
import { Field } from "@/components/Field";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { addDayOffAction, createTeamMemberAction, deactivateTeamMemberAction, saveWorkingHoursAction, setTeamPermissionsAction, setTeamRoleAction } from "@app/actions/admin-team";

const WEEK = [
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
  ["sun", "Sunday"],
] as const;

export function NewMemberForm() {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(createTeamMemberAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages error={s.error} />
      <div className="form-grid">
        <Field name="name" label="Name" error={e.name} maxLength={80} required autoComplete="off" />
        <Field name="email" label="Email" type="email" error={e.email} required autoComplete="off" />
        <div className="field">
          <label htmlFor="f-role">Role</label>
          <select id="f-role" name="role" defaultValue="staff" aria-invalid={e.role ? true : undefined}>
            <option value="staff">Staff (detailer)</option>
            <option value="admin">Admin</option>
          </select>
          {e.role && (
            <span className="field-error" role="alert">
              {e.role}
            </span>
          )}
        </div>
      </div>
      <p className="hint muted">They'll get an email with a link to choose their own password.</p>
      <SubmitButton pending={pending}>Add team member</SubmitButton>
    </form>
  );
}

export function WorkingHoursForm({ id, hours }: { id: string; hours: { weekday: string; start: string; end: string }[] }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(saveWorkingHoursAction);
  const e = s.errors ?? {};
  const byDay = new Map(hours.map((h) => [h.weekday, h]));
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <table className="data">
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Working</th>
            <th scope="col">Starts</th>
            <th scope="col">Ends</th>
          </tr>
        </thead>
        <tbody>
          {WEEK.map(([d, label]) => {
            const h = byDay.get(d);
            return (
              <tr key={d}>
                <th scope="row">{label}</th>
                <td>
                  <label className="sr-only" htmlFor={`f-${d}_working`}>
                    Works on {label}
                  </label>
                  <input id={`f-${d}_working`} name={`${d}_working`} type="checkbox" defaultChecked={!!h} />
                </td>
                <td>
                  <label className="sr-only" htmlFor={`f-${d}_start`}>
                    {label} starts
                  </label>
                  <input id={`f-${d}_start`} name={`${d}_start`} type="time" defaultValue={h?.start ?? "09:00"} aria-invalid={e[d] ? true : undefined} />
                </td>
                <td>
                  <label className="sr-only" htmlFor={`f-${d}_end`}>
                    {label} ends
                  </label>
                  <input id={`f-${d}_end`} name={`${d}_end`} type="time" defaultValue={h?.end ?? "17:00"} aria-invalid={e[d] ? true : undefined} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p />
      <SubmitButton pending={pending}>Save working hours</SubmitButton>
    </form>
  );
}

export function DayOffForm({ id, min }: { id: string; min: string }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(addDayOffAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate key={s.at ?? 0}>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <div className="form-grid">
        <Field name="date" label="Day off" type="date" min={min} error={e.date} required />
        <Field name="note" label="Note (optional)" maxLength={80} error={e.note} />
      </div>
      <SubmitButton pending={pending}>Add day off</SubmitButton>
    </form>
  );
}

export function RemoveMemberForm({ id, name }: { id: string; name: string }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(deactivateTeamMemberAction);
  return (
    <form
      action={act}
      onSubmit={(ev) => {
        if (!window.confirm(`Remove ${name}? They will be signed out and can no longer sign in.`)) {
          ev.preventDefault();
          return;
        }
        onSubmit(ev);
      }}
      noValidate
    >
      <FormMessages error={s.error} />
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="btn btn-ghost" disabled={pending}>
        Remove {name}
      </button>
    </form>
  );
}

/** D-29: Staff or Admin. */
export function RoleForm({ id, role }: { id: string; role: "staff" | "admin" }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(setTeamRoleAction);
  return (
    <form action={act} onSubmit={onSubmit} noValidate data-testid="role-form">
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <fieldset className="choice-group">
        <legend>Role</legend>
        <label className="check">
          <input type="radio" name="role" value="staff" defaultChecked={role === "staff"} /> Staff: their own jobs, plus anything granted below
        </label>
        <label className="check">
          <input type="radio" name="role" value="admin" defaultChecked={role === "admin"} /> Admin: everything, including settings and staff
        </label>
      </fieldset>
      <SubmitButton pending={pending} className="btn-ghost">
        Save role
      </SubmitButton>
    </form>
  );
}

/** D-09 / ACCESS-4: per-staff grants. */
export function PermissionsForm({ id, grants, held }: { id: string; grants: { key: string; label: string; hint: string }[]; held: readonly string[] }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(setTeamPermissionsAction);
  return (
    <form action={act} onSubmit={onSubmit} noValidate data-testid="permissions-form">
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <fieldset className="choice-group">
        <legend className="sr-only">Permissions</legend>
        {grants.map((g) => (
          <label key={g.key} className="check">
            <input type="checkbox" name={`grant_${g.key}`} defaultChecked={held.includes(g.key)} /> {g.label}
            <span className="muted"> · {g.hint}</span>
          </label>
        ))}
      </fieldset>
      <SubmitButton pending={pending} className="btn-ghost">
        Save permissions
      </SubmitButton>
    </form>
  );
}
