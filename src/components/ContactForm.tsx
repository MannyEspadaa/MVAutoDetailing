"use client";
import { Field } from "@/components/Field";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { sendEnquiryAction } from "@app/actions/contact";

/** UC-03 / FR-H9b: the homepage contact form. */
export function ContactForm() {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(sendEnquiryAction);
  const e = s.errors ?? {};
  if (s.ok) return <FormMessages ok message={s.message} />;
  return (
    <form action={dispatch} onSubmit={onSubmit} noValidate className="contact-form" data-testid="contact-form">
      <FormMessages error={s.error} />
      <Field name="name" label="Your name" autoComplete="name" error={e.name} />
      <Field name="email" label="Email" type="email" autoComplete="email" error={e.email} />
      <Field name="phone" label="Phone (optional)" type="tel" autoComplete="tel" error={e.phone} />
      <div className="field">
        <label htmlFor="f-message">Message</label>
        <textarea id="f-message" name="message" rows={5} maxLength={2000} aria-invalid={e.message ? true : undefined} aria-describedby={e.message ? "f-message-err" : undefined} />
        {e.message && (
          <span id="f-message-err" className="field-error">
            {e.message}
          </span>
        )}
      </div>
      <div className="hp" aria-hidden="true">
        <label htmlFor="f-website">Leave this empty</label>
        <input id="f-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <SubmitButton pending={pending}>Send message</SubmitButton>
    </form>
  );
}
