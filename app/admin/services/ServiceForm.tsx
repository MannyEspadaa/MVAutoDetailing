"use client";
import { useFormAction } from "@/components/useFormAction";
import { Field } from "@/components/Field";
import { TextArea, Checkbox, FileField } from "@/components/FormFields";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form";

const SIZES = [
  ["sedan", "Sedan"],
  ["suv", "SUV"],
  ["truck", "Truck"],
  ["van", "Van"],
] as const;

export type ServiceFormValues = {
  id?: string;
  name: string;
  description: string;
  inclusions: string;
  durationMin: string;
  prices: Record<(typeof SIZES)[number][0], string>;
  active: boolean;
  addOnIds: string[];
};

export function ServiceForm({
  action,
  values,
  addOns,
  submitLabel,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  values: ServiceFormValues;
  addOns: { id: string; name: string; active: boolean }[];
  submitLabel: string;
}) {
  const { state, dispatch: formAction, onSubmit, pending } = useFormAction(action);
  const e = state.errors ?? {};
  return (
    <form action={formAction} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages error={state.error} />
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <Field name="name" label="Service name" defaultValue={values.name} error={e.name} required maxLength={80} />
      <TextArea name="description" label="Description" defaultValue={values.description} error={e.description} rows={3} />
      <TextArea
        name="inclusions"
        label="What's included"
        hint="One item per line, for example: hand wash"
        defaultValue={values.inclusions}
        error={e.inclusions}
        rows={4}
      />
      <Field
        name="durationMin"
        label="Duration (minutes)"
        type="number"
        min={15}
        max={1440}
        step={5}
        inputMode="numeric"
        defaultValue={values.durationMin}
        error={e.durationMin}
        required
      />
      <fieldset className="plain">
        <legend>Price by vehicle size (USD)</legend>
        <div className="form-grid">
          {SIZES.map(([size, label]) => (
            <Field
              key={size}
              name={`price_${size}`}
              label={label}
              inputMode="decimal"
              defaultValue={values.prices[size]}
              error={e[`price_${size}`]}
              required
            />
          ))}
        </div>
      </fieldset>
      <fieldset className="plain">
        <legend>Add-ons offered with this service</legend>
        {addOns.length === 0 && <p className="muted">No add-ons yet. Create them under Add-ons.</p>}
        {addOns.map((a) => (
          <Checkbox
            key={a.id}
            id={`addon-${a.id}`}
            name="addOnIds"
            value={a.id}
            label={a.active ? a.name : `${a.name} (hidden)`}
            defaultChecked={values.addOnIds.includes(a.id)}
          />
        ))}
      </fieldset>
      <fieldset className="plain">
        <legend>Add a photo (optional)</legend>
        <FileField name="photo" label="Photo" error={e.photo} />
        <Field name="photoAlt" label="Photo description" hint="What the photo shows, for screen readers." error={e.photoAlt} maxLength={200} />
      </fieldset>
      <Checkbox name="active" label="Active (shown on the website and in booking)" defaultChecked={values.active} />
      <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
    </form>
  );
}
