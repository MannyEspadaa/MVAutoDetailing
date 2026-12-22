"use client";
import { Field } from "@/components/Field";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import type { Hours, Weekday } from "@/lib/settings";
import { addClosedDateAction, saveAvailabilityAction, saveHoursAction } from "@app/actions/admin-availability";

const WEEK: [Weekday, string][] = [
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
  ["sun", "Sunday"],
];

export function RulesForm({ v }: { v: { slotsPerHour: number; bufferMin: number; horizonDays: number; timeZone: string } }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(saveAvailabilityAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <div className="form-grid wide">
        <Field name="slotsPerHour" label="Slots per hour" type="number" min={1} max={20} inputMode="numeric" defaultValue={String(v.slotsPerHour)} error={e.slotsPerHour} hint="How many bookings can start in the same hour." />
        <Field name="bufferMin" label="Buffer between jobs (minutes)" type="number" min={0} max={240} step={5} inputMode="numeric" defaultValue={String(v.bufferMin)} error={e.bufferMin} />
        <Field name="horizonDays" label="Booking window (days ahead)" type="number" min={1} max={365} inputMode="numeric" defaultValue={String(v.horizonDays)} error={e.horizonDays} hint="Customers can book up to this many days ahead." />
        <Field name="timeZone" label="Time zone" defaultValue={v.timeZone} error={e.timeZone} hint="For example America/New_York." />
      </div>
      <SubmitButton pending={pending}>Save booking rules</SubmitButton>
    </form>
  );
}

export function ClosedDateForm({ min }: { min: string }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(addClosedDateAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate key={s.at ?? 0}>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <div className="form-grid">
        <Field name="date" label="Closed date" type="date" min={min} error={e.date} required />
        <Field name="note" label="Note (optional)" maxLength={80} error={e.note} hint="For example: public holiday." />
      </div>
      <SubmitButton pending={pending}>Add closed date</SubmitButton>
    </form>
  );
}

export function HoursForm({ v }: { v: Hours }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(saveHoursAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <table className="data">
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Opens</th>
            <th scope="col">Closes</th>
            <th scope="col">Closed all day</th>
          </tr>
        </thead>
        <tbody>
          {WEEK.map(([d, label]) => (
            <tr key={d}>
              <th scope="row">{label}</th>
              <td>
                <label className="sr-only" htmlFor={`f-${d}_open`}>
                  {label} opens
                </label>
                <input id={`f-${d}_open`} name={`${d}_open`} type="time" defaultValue={v[d]?.open ?? "08:00"} aria-invalid={e[d] ? true : undefined} />
              </td>
              <td>
                <label className="sr-only" htmlFor={`f-${d}_close`}>
                  {label} closes
                </label>
                <input id={`f-${d}_close`} name={`${d}_close`} type="time" defaultValue={v[d]?.close ?? "18:00"} aria-invalid={e[d] ? true : undefined} />
              </td>
              <td>
                <label className="sr-only" htmlFor={`f-${d}_closed`}>
                  {label} closed
                </label>
                <input id={`f-${d}_closed`} name={`${d}_closed`} type="checkbox" defaultChecked={v[d] === null} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p />
      <SubmitButton pending={pending}>Save hours</SubmitButton>
    </form>
  );
}
