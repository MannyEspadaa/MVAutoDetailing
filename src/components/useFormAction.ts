"use client";
import { startTransition, useActionState, type FormEvent } from "react";
import type { FormState } from "@/lib/form";

/**
 * useActionState without React's automatic form reset, so a failed save keeps what the admin
 * typed. The form still posts normally if scripts haven't loaded (action prop).
 * Forms that should clear after success use key={state.at}.
 */
export function useFormAction(action: (prev: FormState, fd: FormData) => Promise<FormState>) {
  const [state, dispatch, pending] = useActionState(action, {} as FormState);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  return { state, dispatch, onSubmit, pending };
}
