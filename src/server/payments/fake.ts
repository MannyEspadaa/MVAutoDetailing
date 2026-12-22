import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { fakeProviderEvents, fakeProviderSessions } from "@/db/schema";
import { now } from "@/lib/clock";
import { randomToken } from "@/lib/crypto";
import { appUrl } from "@/lib/notify/outbox";
import type { Authorization, CheckoutRequest, PaymentProvider } from "./types";

/**
 * Local stand-in for the payment provider, used in development and tests (D-13). It accepts the
 * provider's published test card numbers. Its checkout page (/pay/<id>) plays the provider's
 * hosted page; it keeps a token, brand and last four, never the card number or CVC (TC-041).
 */
export const TEST_CARDS = {
  success: "4242424242424242",
  decline: "4000000000000002",
  insufficientFunds: "4000000000009995",
};

export function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return digits.length >= 13 && digits.length <= 19 && sum % 10 === 0;
}

function brandOf(digits: string): string {
  if (digits.startsWith("4")) return "visa";
  if (/^5[1-5]/.test(digits) || /^2[2-7]/.test(digits)) return "mastercard";
  if (/^3[47]/.test(digits)) return "amex";
  return "card";
}

export type CardResult = { ok: true; returnUrl: string } | { ok: false; error: string; expired?: boolean; returnUrl?: string };

/** Processes the card form on the fake provider's page. */
export async function submitFakeCard(
  db: DB,
  sessionId: string,
  input: { number: string; expiry: string; cvc: string; saveCard: boolean },
): Promise<CardResult> {
  const [s] = await db.select().from(fakeProviderSessions).where(eq(fakeProviderSessions.id, sessionId));
  if (!s) return { ok: false, error: "This payment page doesn't exist." };
  if (s.status !== "open") return { ok: false, error: "This payment has already been completed.", returnUrl: s.returnUrl };
  if (s.expiresAt <= now()) return { ok: false, error: "This payment page has expired. No payment was taken.", expired: true, returnUrl: s.returnUrl };
  const digits = input.number.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(digits) || !luhnValid(digits)) return { ok: false, error: "Your card number is invalid." };
  const m = input.expiry.trim().match(/^(\d{2})\s*\/\s*(\d{2})$/);
  const t = now();
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return { ok: false, error: "Enter the expiry as MM / YY." };
  const expEnd = new Date(Date.UTC(2000 + Number(m[2]), Number(m[1]), 1));
  if (expEnd <= t) return { ok: false, error: "Your card has expired." };
  if (!/^\d{3,4}$/.test(input.cvc.trim())) return { ok: false, error: "Your card's security code is invalid." };
  if (digits === TEST_CARDS.decline || digits === TEST_CARDS.insufficientFunds) {
    await db.update(fakeProviderSessions).set({ declines: s.declines + 1 }).where(eq(fakeProviderSessions.id, s.id));
    return { ok: false, error: digits === TEST_CARDS.decline ? "Your card was declined." : "Your card has insufficient funds." };
  }
  const rows = await db
    .update(fakeProviderSessions)
    .set({
      status: "authorized",
      cardToken: `tok_${randomToken().slice(0, 24)}`,
      cardBrand: brandOf(digits),
      cardLast4: digits.slice(-4),
      saveCard: s.allowSaveCard && input.saveCard,
    })
    .where(and(eq(fakeProviderSessions.id, s.id), eq(fakeProviderSessions.status, "open")))
    .returning({ id: fakeProviderSessions.id });
  if (!rows.length) return { ok: false, error: "This payment has already been completed.", returnUrl: s.returnUrl };
  return { ok: true, returnUrl: s.returnUrl };
}

/**
 * Idempotency keys seen by the stand-in, as Stripe keeps them (re-review N-1): the same key gets
 * the first response again and nothing new happens. Kept in memory, outside any transaction, as
 * Stripe's are outside ours.
 */
const seenKeys = new Map<string, unknown>();

export const fakeProvider: PaymentProvider = {
  name: "fake",
  async createCheckout(db: DB, req: CheckoutRequest) {
    const id = `cs_test_${randomToken().slice(0, 24)}`;
    await db.insert(fakeProviderSessions).values({
      id,
      amountCents: req.amountCents,
      description: req.description,
      status: "open",
      returnUrl: req.returnUrl,
      allowSaveCard: req.allowSaveCard,
      expiresAt: req.expiresAt,
      createdAt: now(),
    });
    return { sessionId: id, url: appUrl(`/pay/${id}`) };
  },
  async getAuthorization(db: DB, sessionId: string): Promise<Authorization> {
    const [s] = await db.select().from(fakeProviderSessions).where(eq(fakeProviderSessions.id, sessionId));
    if (!s) return { status: "expired" };
    if (s.status === "authorized" || s.status === "captured")
      return {
        status: s.status,
        amountCents: s.amountCents,
        cardBrand: s.cardBrand,
        cardLast4: s.cardLast4,
        saveCard: s.saveCard,
        customerRef: s.saveCard ? `cus_${s.id.slice(8, 20)}` : null,
        paymentMethodRef: s.saveCard ? s.cardToken : null,
      };
    if (s.status === "voided") return { status: "voided" };
    return { status: s.expiresAt <= now() ? "expired" : "open" };
  },
  async capture(db: DB, sessionId: string) {
    const rows = await db
      .update(fakeProviderSessions)
      .set({ status: "captured", capturedAt: now() })
      .where(and(eq(fakeProviderSessions.id, sessionId), eq(fakeProviderSessions.status, "authorized")))
      .returning({ id: fakeProviderSessions.id });
    if (!rows.length) throw new Error("Nothing to capture");
    const ref = `pi_test_${sessionId.slice(8)}`;
    const [s] = await db.select().from(fakeProviderSessions).where(eq(fakeProviderSessions.id, sessionId));
    await db.insert(fakeProviderEvents).values({ kind: "charge", amountCents: s.amountCents, ref, cardBrand: s.cardBrand, cardLast4: s.cardLast4, description: s.description, createdAt: now() });
    return ref;
  },
  async cancel(db: DB, sessionId: string) {
    await db
      .update(fakeProviderSessions)
      .set({ status: "voided" })
      .where(and(eq(fakeProviderSessions.id, sessionId), inArray(fakeProviderSessions.status, ["open", "authorized"])));
  },
  async restoreRefund(db: DB, paymentRef: string, amountCents: number, ref: string) {
    const [charge] = await db.select().from(fakeProviderEvents).where(and(eq(fakeProviderEvents.ref, paymentRef), eq(fakeProviderEvents.kind, "charge")));
    await db.insert(fakeProviderEvents).values({ kind: "refund", amountCents, ref, paymentRef, cardBrand: charge?.cardBrand ?? null, cardLast4: charge?.cardLast4 ?? null, createdAt: now() });
  },
  async refund(db: DB, paymentRef: string, amountCents: number, key?: string) {
    if (key && seenKeys.has(key)) return seenKeys.get(key) as { ok: true; ref: string };
    const [charge] = await db.select().from(fakeProviderEvents).where(and(eq(fakeProviderEvents.ref, paymentRef), eq(fakeProviderEvents.kind, "charge")));
    if (!charge) return { ok: false as const, error: "The provider has no record of that payment." };
    const done = await db.select().from(fakeProviderEvents).where(and(eq(fakeProviderEvents.paymentRef, paymentRef), eq(fakeProviderEvents.kind, "refund")));
    const left = charge.amountCents - done.reduce((a, r) => a + r.amountCents, 0);
    if (amountCents <= 0 || amountCents > left) return { ok: false as const, error: "That is more than is left to refund on this payment." };
    const ref = `re_test_${randomToken().slice(0, 20)}`;
    await db.insert(fakeProviderEvents).values({ kind: "refund", amountCents, ref, paymentRef, cardBrand: charge.cardBrand, cardLast4: charge.cardLast4, createdAt: now() });
    const res = { ok: true as const, ref };
    if (key) seenKeys.set(key, res);
    return res;
  },
  async chargeSaved(db: DB, req: { customerRef: string; paymentMethodRef: string; amountCents: number; description: string; key?: string }) {
    if (req.key && seenKeys.has(req.key)) return seenKeys.get(req.key) as { ok: true; ref: string; cardBrand: string | null; cardLast4: string | null };
    const [s] = await db.select().from(fakeProviderSessions).where(eq(fakeProviderSessions.cardToken, req.paymentMethodRef));
    if (!s || !s.saveCard) return { ok: false as const, error: "The saved card can't be used. Please pay at pickup." };
    const ref = `pi_test_${randomToken().slice(0, 24)}`;
    await db.insert(fakeProviderEvents).values({ kind: "charge", amountCents: req.amountCents, ref, cardBrand: s.cardBrand, cardLast4: s.cardLast4, description: req.description, createdAt: now() });
    const res = { ok: true as const, ref, cardBrand: s.cardBrand, cardLast4: s.cardLast4 };
    if (req.key) seenKeys.set(req.key, res);
    return res;
  },
  async void(db: DB, sessionId: string) {
    await db.update(fakeProviderSessions).set({ status: "voided" }).where(and(eq(fakeProviderSessions.id, sessionId), eq(fakeProviderSessions.status, "authorized")));
  },
};
