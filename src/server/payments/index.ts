import { fakeProvider } from "./fake";
import { stripeProvider } from "./stripe";
import type { PaymentProvider } from "./types";

/**
 * PAYMENT_PROVIDER=stripe uses Stripe (needs STRIPE_SECRET_KEY); PAYMENT_PROVIDER=fake uses the
 * local stand-in. With neither set, Stripe is used when a key is present; the fake provider is used
 * only outside production. A production server with no provider takes no online bookings, so the
 * stand-in can never accept "payments" on a live site by accident.
 */
export function paymentProvider(): PaymentProvider | null {
  const choice = process.env.PAYMENT_PROVIDER;
  if (choice === "stripe") return process.env.STRIPE_SECRET_KEY ? stripeProvider : null;
  if (choice === "fake") return fakeProvider;
  if (process.env.STRIPE_SECRET_KEY) return stripeProvider;
  return process.env.NODE_ENV === "production" ? null : fakeProvider;
}

export function providerByName(name: string | null | undefined): PaymentProvider | null {
  if (name === "fake") return fakeProvider;
  if (name === "stripe") return stripeProvider;
  return null;
}
export type { PaymentProvider } from "./types";
