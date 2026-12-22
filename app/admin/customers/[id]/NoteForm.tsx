"use client";
import { useEffect, useRef } from "react";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { addCustomerNoteAction } from "@app/actions/admin-bookings";

export function CustomerNoteForm({ customerId }: { customerId: string }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(addCustomerNoteAction);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (s.ok) form.current?.reset();
  }, [s]);
  return (
    <form ref={form} action={dispatch} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="customerId" value={customerId} />
      <div className="field">
        <label htmlFor="cn-body">New note</label>
        <textarea id="cn-body" name="body" rows={2} maxLength={2000} aria-invalid={s.errors?.body ? true : undefined} />
      </div>
      <SubmitButton pending={pending}>Add note</SubmitButton>
    </form>
  );
}
