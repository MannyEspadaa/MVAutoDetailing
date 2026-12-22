import type { DB } from "@/db";

/**
 * The payment provider boundary (NFR-6, D-13). Cards are entered on the provider's own page; the
 * system only ever receives references, brand and last four. A deposit is authorised at checkout
 * and captured when the customer returns, only if their slot hold is still valid, so a payment for
 * an expired hold is voided rather than charged (UC-07 6a, TC-021).
 */
export type CheckoutRequest = {
  amountCents: number;
  description: string;
  returnUrl: string; // absolute
  expiresAt: Date;
  allowSaveCard: boolean;
  customerEmail: string | null;
};
export type Authorization =
  | { status: "open" | "expired" | "voided" }
  | {
      status: "authorized" | "captured";
      amountCents: number;
      cardBrand: string | null;
      cardLast4: string | null;
      saveCard: boolean;
      customerRef: string | null;
      paymentMethodRef: string | null;
    };

export interface PaymentProvider {
  readonly name: "fake" | "stripe";
  createCheckout(db: DB, req: CheckoutRequest): Promise<{ sessionId: string; url: string }>;
  getAuthorization(db: DB, sessionId: string): Promise<Authorization>;
  /** Captures an authorised payment; returns the provider's payment reference. */
  capture(db: DB, sessionId: string): Promise<string>;
  void(db: DB, sessionId: string): Promise<void>;
  /** Ends a checkout that is no longer wanted: an open page stops accepting cards, and an
   * uncaptured authorisation is released (review L-1). Never touches a captured payment. */
  cancel(db: DB, sessionId: string): Promise<void>;
  /** Phase 6: refunds part or all of a captured charge to the card it came from. */
  // `key` identifies the operation, so a retry isn't done twice by the provider (review F-8).
  /** Optional, for the local stand-in only: puts back the record of a refund that really happened
   * after the transaction it was made in was rolled back (a real provider keeps its own). */
  restoreRefund?(db: DB, paymentRef: string, amountCents: number, ref: string): Promise<void>;
  refund(db: DB, paymentRef: string, amountCents: number, key?: string): Promise<{ ok: true; ref: string } | { ok: false; error: string }>;
  /** Phase 6 (UC-10, D-24): charges a card the customer saved with the provider. */
  chargeSaved(
    db: DB,
    req: { customerRef: string; paymentMethodRef: string; amountCents: number; description: string; key?: string },
  ): Promise<{ ok: true; ref: string; cardBrand: string | null; cardLast4: string | null } | { ok: false; error: string }>;
}
