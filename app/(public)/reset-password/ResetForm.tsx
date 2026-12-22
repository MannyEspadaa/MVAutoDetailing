"use client";
import Link from "next/link";
import { useActionState } from "react";
import { resetPasswordAction, type FormState } from "@app/actions/auth";
import { Field } from "@/components/Field";
import { SubmitButton } from "@/components/SubmitButton";
import { FormMessages } from "@/components/FormMessages";

export function ResetForm({ token }: { token: string }) {
  const [state, action] = useActionState<FormState, FormData>(resetPasswordAction, {});
  if (state.ok)
    return (
      <>
        <FormMessages ok message={state.message} />
        <Link href="/sign-in" className="btn btn-primary">
          Sign in
        </Link>
      </>
    );
  return (
    <form action={action} noValidate>
      <FormMessages error={state.errors?.form} />
      <input type="hidden" name="token" value={token} />
      <Field
        name="password"
        label="New password"
        type="password"
        autoComplete="new-password"
        required
        hint="At least 10 characters."
        error={state.errors?.password}
      />
      <SubmitButton>Change password</SubmitButton>
    </form>
  );
}
