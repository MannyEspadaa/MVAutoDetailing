"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { register, signIn, requestPasswordReset, resetPassword, type FieldErrors } from "@/server/accounts";
import { destroySession } from "@/lib/auth/session";
import { homeFor } from "@/lib/auth/policy";
import { setSessionCookie, clearSessionCookie, sessionToken, clientIp } from "@/server/web";
import { nextFor } from "@/lib/safe-next";

export type FormState = { ok?: boolean; message?: string; errors?: FieldErrors; values?: Record<string, string> };

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

export async function registerAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const values = { name: str(fd, "name"), email: str(fd, "email") };
  const res = await register(await getDb(), { ...values, password: str(fd, "password") });
  if (!res.ok) return { errors: res.errors, values };
  return { ok: true, message: `We've sent a verification email to ${values.email.trim().toLowerCase()}. Open the link in it to activate your account.` };
}

export async function signInAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const values = { email: str(fd, "email") };
  const res = await signIn(await getDb(), { email: values.email, password: str(fd, "password"), ip: await clientIp() });
  if (!res.ok) return { errors: { form: res.message }, values };
  await setSessionCookie(res.token);
  redirect(nextFor(res.role, fd.get("next"), homeFor(res.role)));
}

export async function forgotPasswordAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requestPasswordReset(await getDb(), str(fd, "email"));
  return { ok: true, message: "If an account exists for that email, we've sent a link to reset the password." };
}

export async function resetPasswordAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const res = await resetPassword(await getDb(), str(fd, "token"), str(fd, "password"));
  if (!res.ok) return { errors: res.errors };
  return { ok: true, message: "Your password has been changed. You can now sign in with the new password." };
}

export async function signOutAction(): Promise<void> {
  await destroySession(await getDb(), await sessionToken());
  await clearSessionCookie();
  redirect("/sign-in");
}
