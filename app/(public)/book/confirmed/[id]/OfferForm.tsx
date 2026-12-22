"use client";
import { offerAccountAction } from "@app/actions/booking";
import { useFormAction } from "@/components/useFormAction";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";

export function OfferForm({ bookingId, email }: { bookingId: string; email: string }) {
  const { state, dispatch, onSubmit, pending } = useFormAction(offerAccountAction);
  if (state.ok) return <FormMessages ok message={state.message} />;
  return (
    <form action={dispatch} onSubmit={onSubmit}>
      <FormMessages error={state.error} />
      <input type="hidden" name="bookingId" value={bookingId} />
      <p>Create an account with {email} to see and manage this booking online.</p>
      <SubmitButton pending={pending}>Create my account</SubmitButton>
    </form>
  );
}
