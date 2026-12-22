"use client";
import Link from "next/link";
import { useActionState } from "react";
import { registerAction, type FormState } from "@app/actions/auth";
import { Field } from "@/components/Field";
import { SubmitButton } from "@/components/SubmitButton";
import { FormMessages } from "@/components/FormMessages";

export function RegisterForm() {
  const [state, action] = useActionState<FormState, FormData>(registerAction, {});
  if (state.ok) return <FormMessages ok message={state.message} />;
  return (
    <form action={action} noValidate>
      <FormMessages error={state.errors?.form} />
      <Field name="name" label="Name (optional)" autoComplete="name" defaultValue={state.values?.name} error={state.errors?.name} />
      <Field name="email" label="Email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.errors?.email} />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        hint="At least 10 characters."
        error={state.errors?.password}
      />
      <SubmitButton>Create account</SubmitButton>
      <p className="muted">
        Already have an account?{" "}
        <Link href="/sign-in" className="link">
          Sign in
        </Link>
      </p>
    </form>
  );
}
