"use client";
import { useEffect } from "react";
import { fakePayAction } from "@app/actions/pay";
import { useFormAction } from "@/components/useFormAction";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { Field } from "@/components/Field";
import { Checkbox } from "@/components/FormFields";

export function PayForm({ session, label, allowSave }: { session: string; label: string; allowSave: boolean }) {
  const { state, dispatch, onSubmit, pending } = useFormAction(fakePayAction);
  useEffect(() => {
    if (state.redirectTo) window.location.assign(state.redirectTo);
  }, [state.redirectTo]);
  if (state.redirectTo) return <p role="status">Payment accepted. Returning to the booking…</p>;
  return (
    <form action={dispatch} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages error={state.error} />
      <input type="hidden" name="session" value={session} />
      <Field name="number" label="Card number" inputMode="numeric" autoComplete="cc-number" required />
      <div className="form-grid">
        <Field name="expiry" label="Expiry (MM / YY)" autoComplete="cc-exp" required />
        <Field name="cvc" label="Security code" inputMode="numeric" autoComplete="cc-csc" required />
      </div>
      {allowSave && <Checkbox name="saveCard" label="Save this card for future payments" defaultChecked />}
      <SubmitButton pending={pending}>{label}</SubmitButton>
    </form>
  );
}
