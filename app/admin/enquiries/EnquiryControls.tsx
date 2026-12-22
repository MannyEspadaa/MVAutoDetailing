"use client";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { deleteEnquiryAction, markEnquiryAction } from "@app/actions/admin-enquiries";

export function MarkEnquiry({ id, handled }: { id: string; handled: boolean }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(markEnquiryAction);
  return (
    <form action={dispatch} onSubmit={onSubmit} className="inline-form">
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="handled" value={handled ? "0" : "1"} />
      <SubmitButton pending={pending} className="btn-ghost btn-small">
        {handled ? "Mark as new" : "Mark as handled"}
      </SubmitButton>
    </form>
  );
}

export function DeleteEnquiry({ id, name }: { id: string; name: string }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(deleteEnquiryAction);
  return (
    <form
      action={dispatch}
      onSubmit={(ev) => {
        if (!window.confirm(`Delete the enquiry from ${name}?`)) {
          ev.preventDefault();
          return;
        }
        onSubmit(ev);
      }}
      className="inline-form"
    >
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <input type="hidden" name="id" value={id} />
      <SubmitButton pending={pending} className="btn-ghost btn-small">
        Delete
      </SubmitButton>
    </form>
  );
}
