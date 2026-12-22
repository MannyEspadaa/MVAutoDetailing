"use client";
import { Field } from "@/components/Field";
import { Checkbox, FileField } from "@/components/FormFields";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import type { FormState } from "@/lib/form";

export type VehicleValues = { id?: string; make: string; model: string; year: string; color: string; size: string; plate: string; hasPhoto: boolean };

const SIZES = [
  ["sedan", "Sedan"],
  ["suv", "SUV"],
  ["truck", "Truck"],
  ["van", "Van"],
] as const;

export function VehicleForm({ action, v, submitLabel }: { action: (p: FormState, fd: FormData) => Promise<FormState>; v: VehicleValues; submitLabel: string }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(action);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages error={s.error} />
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <div className="form-grid">
        <Field name="year" label="Year" inputMode="numeric" maxLength={4} defaultValue={v.year} error={e.year} required />
        <Field name="make" label="Make" defaultValue={v.make} error={e.make} maxLength={40} required />
        <Field name="model" label="Model" defaultValue={v.model} error={e.model} maxLength={40} required />
        <Field name="color" label="Color" defaultValue={v.color} error={e.color} maxLength={30} required />
        <Field name="plate" label="License plate" defaultValue={v.plate} error={e.plate} maxLength={12} autoCapitalize="characters" required />
      </div>
      <fieldset className="plain">
        <legend>Size</legend>
        <div className="row-actions" role="radiogroup" aria-describedby={e.size ? "f-size-err" : undefined}>
          {SIZES.map(([value, label]) => (
            <label key={value} className="choice">
              <input type="radio" name="size" value={value} defaultChecked={v.size === value} /> {label}
            </label>
          ))}
        </div>
        {e.size && (
          <span id="f-size-err" className="field-error" role="alert">
            {e.size}
          </span>
        )}
        <p className="hint muted">The size decides which price applies when you book.</p>
      </fieldset>
      <FileField name="photo" label={v.hasPhoto ? "Replace photo" : "Photo (optional)"} error={e.photo} />
      {v.hasPhoto && <Checkbox name="removePhoto" label="Remove the photo" />}
      <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
    </form>
  );
}
