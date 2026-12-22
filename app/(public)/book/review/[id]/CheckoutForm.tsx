"use client";
import { checkoutAction } from "@app/actions/booking";
import { useFormAction } from "@/components/useFormAction";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { Field } from "@/components/Field";
import { Checkbox } from "@/components/FormFields";

export function CheckoutForm({ holdId, guest, depositLabel, canSaveCard }: { holdId: string; guest: boolean; depositLabel: string; canSaveCard: boolean }) {
  const { state, dispatch, onSubmit, pending } = useFormAction(checkoutAction);
  const e = state.errors ?? {};
  return (
    <form action={dispatch} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages error={state.error} />
      <input type="hidden" name="holdId" value={holdId} />
      {guest && (
        <fieldset className="plain">
          <legend>Your details</legend>
          <Field name="guestName" label="Name" autoComplete="name" required error={e.guestName} maxLength={80} />
          <Field name="guestEmail" label="Email" type="email" autoComplete="email" required error={e.guestEmail} />
          <Field name="guestPhone" label="Phone" type="tel" autoComplete="tel" required error={e.guestPhone} />
        </fieldset>
      )}
      {canSaveCard && <Checkbox name="saveCard" label="Save this card with the payment provider for paying the balance" />}
      <SubmitButton pending={pending}>{depositLabel}</SubmitButton>
    </form>
  );
}
