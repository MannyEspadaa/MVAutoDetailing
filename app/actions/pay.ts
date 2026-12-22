"use server";
import { getDb } from "@/db";
import { submitFakeCard } from "@/server/payments/fake";
import { paymentProvider } from "@/server/payments";
import { checked, str, type FormState } from "@/lib/form";

// The local payment stand-in's card form (D-13). Not used when Stripe is configured.
export async function fakePayAction(_p: FormState, fd: FormData): Promise<FormState> {
  if (paymentProvider()?.name !== "fake") return { error: "This payment page isn't available." };
  const r = await submitFakeCard(await getDb(), str(fd, "session"), {
    number: str(fd, "number"),
    expiry: str(fd, "expiry"),
    cvc: str(fd, "cvc"),
    saveCard: checked(fd, "saveCard"),
  });
  // Like a real provider, send the customer back with a full page load (the client navigates).
  if (r.ok) return { ok: true, redirectTo: r.returnUrl, at: Date.now() };
  return { error: r.error, at: Date.now() };
}
