"use client";
import Link from "next/link";
import { useActionState } from "react";
import { signInAction, type FormState } from "@app/actions/auth";
import { Field } from "@/components/Field";
import { SubmitButton } from "@/components/SubmitButton";
import { FormMessages } from "@/components/FormMessages";

export function SignInForm({ next }: { next: string }) {
  const [state, action] = useActionState<FormState, FormData>(signInAction, {});
  return (
    <form action={action} noValidate>
      <FormMessages error={state.errors?.form} />
      <input type="hidden" name="next" value={next} />
      <Field name="email" label="Email" type="email" autoComplete="email" required defaultValue={state.values?.email} />
      <Field name="password" label="Password" type="password" autoComplete="current-password" required />
      <SubmitButton>Sign in</SubmitButton>
      <p>
        <Link href="/forgot-password" className="link">
          Forgot your password?
        </Link>
      </p>
      <p className="muted">
        New here?{" "}
        <Link href="/register" className="link">
          Create an account
        </Link>
      </p>
    </form>
  );
}
