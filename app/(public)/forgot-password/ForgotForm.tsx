"use client";
import { useActionState } from "react";
import { forgotPasswordAction, type FormState } from "@app/actions/auth";
import { Field } from "@/components/Field";
import { SubmitButton } from "@/components/SubmitButton";
import { FormMessages } from "@/components/FormMessages";

export function ForgotForm() {
  const [state, action] = useActionState<FormState, FormData>(forgotPasswordAction, {});
  if (state.ok) return <FormMessages ok message={state.message} />;
  return (
    <form action={action} noValidate>
      <p className="muted">Enter your account email and we'll send you a reset link.</p>
      <Field name="email" label="Email" type="email" autoComplete="email" required />
      <SubmitButton>Send reset link</SubmitButton>
    </form>
  );
}
