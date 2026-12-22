import type { DB } from "@/db";
import type { Authorization, CheckoutRequest, PaymentProvider } from "./types";

/**
 * Stripe Checkout adapter (D-13). Uses Stripe's REST API directly: a Checkout Session in payment
 * mode with manual capture, so the deposit is only charged once the slot hold is confirmed.
 * NOT EXERCISED in this repository's test runs: it needs test-mode keys (STRIPE_SECRET_KEY), which
 * the owner sets in a local .env. Stripe requires a Checkout Session to stay open at least 30
 * minutes, so a session can outlive a 10-minute hold; the authorisation is then voided on return.
 */
const API = "https://api.stripe.com/v1";

function key(): string {
  const k = process.env.STRIPE_SECRET_KEY;
  if (!k) throw new Error("STRIPE_SECRET_KEY is not set");
  return k;
}

async function call<T>(method: "GET" | "POST", path: string, body?: Record<string, string>, idempotencyKey?: string): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key()}`,
      "Content-Type": "application/x-www-form-urlencoded",
      // Review F-8: a retried refund or charge with the same key is not done twice by Stripe.
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: body ? new URLSearchParams(body).toString() : undefined,
  });
  const json = (await res.json()) as T & { error?: { message: string } };
  if (!res.ok) throw new Error(`Stripe: ${json.error?.message ?? res.status}`);
  return json;
}

type Session = {
  id: string;
  url: string;
  status: "open" | "complete" | "expired";
  customer: string | null;
  payment_intent: {
    id: string;
    status: string;
    amount: number;
    payment_method: { id: string; card?: { brand: string; last4: string } } | null;
    setup_future_usage: string | null;
  } | null;
};

export const stripeProvider: PaymentProvider = {
  name: "stripe",
  async createCheckout(_db: DB, req: CheckoutRequest) {
    const minExpiry = Math.ceil(Date.now() / 1000) + 31 * 60;
    const body: Record<string, string> = {
      mode: "payment",
      success_url: req.returnUrl,
      cancel_url: req.returnUrl,
      expires_at: String(Math.max(minExpiry, Math.ceil(req.expiresAt.getTime() / 1000))),
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": String(req.amountCents),
      "line_items[0][price_data][product_data][name]": req.description,
      "payment_intent_data[capture_method]": "manual",
    };
    if (req.customerEmail) body.customer_email = req.customerEmail;
    if (req.allowSaveCard) {
      body.customer_creation = "always";
      body["payment_intent_data[setup_future_usage]"] = "off_session";
    }
    const s = await call<Session>("POST", "/checkout/sessions", body);
    return { sessionId: s.id, url: s.url };
  },
  async getAuthorization(_db: DB, sessionId: string): Promise<Authorization> {
    const s = await call<Session>("GET", `/checkout/sessions/${sessionId}?expand[]=payment_intent.payment_method`);
    const pi = s.payment_intent;
    if (!pi) return { status: s.status === "expired" ? "expired" : "open" };
    if (pi.status === "canceled") return { status: "voided" };
    if (pi.status !== "requires_capture" && pi.status !== "succeeded") return { status: s.status === "expired" ? "expired" : "open" };
    const save = !!pi.setup_future_usage && !!s.customer;
    return {
      status: pi.status === "succeeded" ? "captured" : "authorized",
      amountCents: pi.amount,
      cardBrand: pi.payment_method?.card?.brand ?? null,
      cardLast4: pi.payment_method?.card?.last4 ?? null,
      saveCard: save,
      customerRef: save ? s.customer : null,
      paymentMethodRef: save ? (pi.payment_method?.id ?? null) : null,
    };
  },
  async capture(_db: DB, sessionId: string) {
    const s = await call<Session>("GET", `/checkout/sessions/${sessionId}?expand[]=payment_intent`);
    if (!s.payment_intent) throw new Error("Nothing to capture");
    if (s.payment_intent.status === "requires_capture") await call("POST", `/payment_intents/${s.payment_intent.id}/capture`, {});
    return s.payment_intent.id;
  },
  async cancel(db: DB, sessionId: string) {
    const s = await call<Session>("GET", `/checkout/sessions/${sessionId}?expand[]=payment_intent`);
    if (s.status === "open") await call("POST", `/checkout/sessions/${sessionId}/expire`, {});
    else await stripeProvider.void(db, sessionId);
  },
  // Phase 6. Not run here (D-13 test-key run): refunds against the PaymentIntent, and an
  // off-session charge of the saved payment method.
  async refund(_db: DB, paymentRef: string, amountCents: number, key?: string) {
    try {
      const r = await call<{ id: string }>("POST", "/refunds", { payment_intent: paymentRef, amount: String(amountCents) }, key);
      return { ok: true as const, ref: r.id };
    } catch {
      return { ok: false as const, error: "The payment provider refused the refund." };
    }
  },
  async chargeSaved(_db: DB, req: { customerRef: string; paymentMethodRef: string; amountCents: number; description: string; key?: string }) {
    try {
      const pi = await call<{ id: string; status: string; payment_method?: { card?: { brand: string; last4: string } } }>("POST", "/payment_intents?expand[]=payment_method", {
        amount: String(req.amountCents),
        currency: "usd",
        customer: req.customerRef,
        payment_method: req.paymentMethodRef,
        off_session: "true",
        confirm: "true",
        description: req.description,
      }, req.key);
      if (pi.status !== "succeeded") return { ok: false as const, error: "Your card needs extra confirmation. Please pay at pickup." };
      return { ok: true as const, ref: pi.id, cardBrand: pi.payment_method?.card?.brand ?? null, cardLast4: pi.payment_method?.card?.last4 ?? null };
    } catch {
      return { ok: false as const, error: "Your saved card was declined. Please pay at pickup." };
    }
  },
  async void(_db: DB, sessionId: string) {
    const s = await call<Session>("GET", `/checkout/sessions/${sessionId}?expand[]=payment_intent`);
    if (s.payment_intent?.status === "requires_capture") await call("POST", `/payment_intents/${s.payment_intent.id}/cancel`, {});
  },
};
