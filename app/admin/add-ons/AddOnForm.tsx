"use client";
import { useFormAction } from "@/components/useFormAction";
import { Field } from "@/components/Field";
import { Checkbox } from "@/components/FormFields";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form";

export function AddOnForm({
  action,
  values,
  submitLabel,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  values: { id?: string; name: string; price: string; extraMin: string; active: boolean };
  submitLabel: string;
}) {
  const { state, dispatch: formAction, onSubmit, pending } = useFormAction(action);
  const e = state.errors ?? {};
  // A fresh key after each success clears the create form.
  return (
    <form action={formAction} onSubmit={onSubmit} className="admin-form" noValidate key={state.at ?? 0}>
      <FormMessages ok={state.ok} message={state.message} error={state.error} />
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <div className="form-grid">
        <Field name="name" label="Add-on name" defaultValue={values.name} error={e.name} required maxLength={80} />
        <Field name="price" label="Price (USD)" inputMode="decimal" defaultValue={values.price} error={e.price} required />
        <Field
          name="extraMin"
          label="Extra time (minutes)"
          type="number"
          min={0}
          max={480}
          step={5}
          inputMode="numeric"
          defaultValue={values.extraMin}
          error={e.extraMin}
        />
      </div>
      <Checkbox name="active" label="Active (offered to customers)" defaultChecked={values.active} />
      <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
    </form>
  );
}
