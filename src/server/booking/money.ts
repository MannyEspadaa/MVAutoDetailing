import { and, asc, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { bookings, payments, savedCards } from "@/db/schema";
import { now, HOUR, MINUTE } from "@/lib/clock";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { providerByName, paymentProvider } from "@/server/payments";
import { balanceDue, type BookingRow } from "./service";

/**
 * Phase 6 money rules: the ledger, the cancellation cutoff (UC-08, D-04 to D-07, D-23), refunds to
 * the original card, payments recorded by the business (UC-18, FR-A9, D-02) and the customer's
 * balance payment with a saved card (UC-10, D-24). Every change writes an audit entry (FR-A15).
 */

export type PaymentRow = typeof payments.$inferSelect;
type Actor = { id: string; role: "admin" | "staff" | "customer" };
type Fail = { ok: false; error: string };

const MONEY_IN = ["deposit", "balance"];

export function ledger(b: { totalCents: number }, rows: Pick<PaymentRow, "kind" | "amountCents">[]) {
  const sum = (k: string[]) => rows.filter((r) => k.includes(r.kind)).reduce((a, r) => a + r.amountCents, 0);
  const paid = sum(MONEY_IN);
  const refunded = sum(["refund"]);
  const fees = sum(["fee"]);
  const due = balanceDue(b, rows);
  return { paid, refunded, fees, received: paid - refunded, credit: paid - refunded - fees, due, state: due === 0 ? ("paid" as const) : ("outstanding" as const) };
}

export async function paymentRows(db: DB, bookingId: string): Promise<PaymentRow[]> {
  return db.select().from(payments).where(eq(payments.bookingId, bookingId)).orderBy(asc(payments.createdAt));
}

/** How much of each money-in payment is left (not refunded, not kept as a fee). */
function remaining(rows: PaymentRow[]) {
  return rows
    .filter((r) => MONEY_IN.includes(r.kind))
    .map((p) => ({ p, left: p.amountCents - rows.filter((r) => r.refundOf === p.id && (r.kind === "refund" || r.kind === "fee")).reduce((a, r) => a + r.amountCents, 0) }));
}

/**
 * UC-08 step 3: inside the cutoff means strictly less than the cutoff before the start (D-04:
 * exactly at the cutoff is outside). The fee is kept from the deposit, so it is at most what is
 * left of the deposit.
 */
export async function cutoffFor(db: DB, b: Pick<BookingRow, "id" | "startsAt">) {
  const s = await getSettings(db, ["cancelCutoffHours", "cancelFeeCents"]);
  // A-50: compared to the minute (bookings start on whole minutes), so "exactly at the cutoff"
  // is the whole minute D-1 10:00 for a 10:00 booking, and it counts as outside (D-04).
  const t = now().getTime();
  const msLeft = b.startsAt.getTime() - (t - (t % MINUTE));
  const inside = msLeft < s.cancelCutoffHours * HOUR;
  const rows = await paymentRows(db, b.id);
  const depositLeft = remaining(rows)
    .filter((x) => x.p.kind === "deposit")
    .reduce((a, x) => a + x.left, 0);
  return { inside, cutoffHours: s.cancelCutoffHours, feeCents: inside ? Math.min(s.cancelFeeCents, depositLeft) : 0, depositLeftCents: depositLeft, rows };
}

/** Marks part of the deposit as kept (a fee row; no money moves). */
export async function keepFee(db: DB, bookingId: string, cents: number, actorId: string | null, note: string): Promise<void> {
  if (cents <= 0) return;
  const rows = await paymentRows(db, bookingId);
  let left = cents;
  for (const { p, left: avail } of remaining(rows).filter((x) => x.p.kind === "deposit")) {
    const take = Math.min(left, avail);
    if (take <= 0) continue;
    await db.insert(payments).values({ bookingId, kind: "fee", amountCents: take, provider: p.provider, providerRef: p.providerRef, method: p.method, refundOf: p.id, recordedBy: actorId, note, createdAt: now() });
    left -= take;
    if (!left) break;
  }
  await audit(db, { actorId, action: "payment.fee", entity: "payment", entityId: bookingId, summary: `${formatMoney(cents)} cancellation fee kept from the deposit (${note})` });
}

type RefundRow = typeof payments.$inferInsert;
type DoneRefund = { row: RefundRow; summary: string };

/**
 * Thrown when the provider refuses a refund part-way (review F-1, F-2). Throwing rolls back the
 * whole transaction (the cancel included); `moneyTransaction` then records any provider refunds
 * that had already gone through, because that money has really moved.
 */
export class RefundFailed extends Error {
  constructor(
    message: string,
    readonly bookingId: string,
    readonly actorId: string | null,
    readonly done: DoneRefund[],
  ) {
    super(message);
  }
  get doneCents() {
    return this.done.reduce((a, d) => a + d.row.amountCents, 0);
  }
}

/**
 * Runs `fn` in a transaction. If a provider refund fails inside it, the transaction is rolled back,
 * the refunds that did go through are recorded in a new transaction, the failure is written to the
 * audit log, and the RefundFailed is returned for the caller to explain.
 */
export async function moneyTransaction<T>(db: DB, fn: (t: DB) => Promise<T>): Promise<T | RefundFailed> {
  try {
    return await db.transaction(async (tx) => fn(tx as unknown as DB));
  } catch (e) {
    if (!(e instanceof RefundFailed)) throw e;
    const rowsById = new Map((await paymentRows(db, e.bookingId)).map((p) => [p.id, p.providerRef]));
    await db.transaction(async (tx) => {
      const t = tx as unknown as DB;
      for (const d of e.done) {
        await t.insert(payments).values(d.row);
        const original = rowsById.get(d.row.refundOf ?? "");
        if (original) await providerByName(d.row.provider)?.restoreRefund?.(t, original, d.row.amountCents, d.row.providerRef);
        await audit(t, { actorId: e.actorId, action: "payment.refund", entity: "payment", entityId: e.bookingId, summary: d.summary });
      }
      await audit(t, {
        actorId: e.actorId,
        action: "payment.refund_failed",
        entity: "payment",
        entityId: e.bookingId,
        summary: `Refund failed at the payment provider: ${e.message}${e.done.length ? ` (${formatMoney(e.doneCents)} had already been refunded)` : ""}. Nothing else was changed.`,
      });
    });
    return e;
  }
}

/**
 * Refunds up to `cents`: card payments go back through the provider to the card they came from
 * (UC-08 3b); cash payments are recorded as cash refunds. Returns what was refunded. A provider
 * failure throws RefundFailed (use inside moneyTransaction).
 */
export async function refund(db: DB, bookingId: string, cents: number, actorId: string | null, opts: { to: "original" | "cash"; note: string }): Promise<{ ok: true; refundedCents: number } | Fail> {
  const rows = await paymentRows(db, bookingId);
  const pool = remaining(rows).filter((x) => x.left > 0);
  const total = pool.reduce((a, x) => a + x.left, 0);
  if (cents <= 0) return { ok: true, refundedCents: 0 };
  if (cents > total) return { ok: false, error: `Only ${formatMoney(total)} can be refunded on this booking.` };
  let left = cents;
  const done: DoneRefund[] = [];
  // Card payments first when refunding to the original method; cash refunds use any payment.
  const order = opts.to === "cash" ? pool : [...pool.filter((x) => x.p.method === "card"), ...pool.filter((x) => x.p.method !== "card")];
  for (const { p, left: avail } of order) {
    if (!left) break;
    const take = Math.min(left, avail);
    if (opts.to === "original" && p.method === "card") {
      const provider = providerByName(p.provider);
      if (!provider) throw new RefundFailed("The payment provider for this card isn't set up.", bookingId, actorId, done);
      // The same refund retried (after a timeout, say) carries the same key: this payment, what was
      // already taken back from it, and the amount.
      const r = await provider.refund(db, p.providerRef, take, `refund:${p.id}:${p.amountCents - avail}:${take}`);
      if (!r.ok) throw new RefundFailed(r.error, bookingId, actorId, done);
      const row: RefundRow = { bookingId, kind: "refund", amountCents: take, provider: p.provider, providerRef: r.ref, cardBrand: p.cardBrand, cardLast4: p.cardLast4, method: "card", refundOf: p.id, recordedBy: actorId, note: opts.note, createdAt: now() };
      const summary = `${formatMoney(take)} refunded to the card ending ${p.cardLast4 ?? "?"} (${opts.note})`;
      done.push({ row, summary });
      await db.insert(payments).values(row);
      await audit(db, { actorId, action: "payment.refund", entity: "payment", entityId: bookingId, summary });
    } else {
      await db.insert(payments).values({ bookingId, kind: "refund", amountCents: take, provider: "manual", providerRef: `cash_${now().getTime()}`, method: "cash", refundOf: p.id, recordedBy: actorId, note: opts.note, createdAt: now() });
      await audit(db, { actorId, action: "payment.refund", entity: "payment", entityId: bookingId, summary: `${formatMoney(take)} refunded in cash (${opts.note})` });
    }
    left -= take;
  }
  return { ok: true, refundedCents: cents - left };
}

/**
 * The money side of a cancellation. `feeCents` is kept from the deposit; everything else
 * received is refunded to where it came from (D-06: the remainder after a fee is refunded).
 */
export async function settleCancellation(db: DB, bookingId: string, feeCents: number, actorId: string | null, note: string) {
  await keepFee(db, bookingId, feeCents, actorId, note);
  const rows = await paymentRows(db, bookingId);
  const left = remaining(rows).reduce((a, x) => a + Math.max(0, x.left), 0);
  return refund(db, bookingId, left, actorId, { to: "original", note });
}

// ---------------------------------------------------------------------------------------------
// UC-18 / FR-A9: payments recorded by the business.

async function lockBooking(tx: DB, id: string) {
  const [b] = await tx.select().from(bookings).where(eq(bookings.id, id)).for("update");
  return b;
}

/**
 * Records a balance payment taken in person: cash, or a card on the shop's own terminal.
 * Admins may record it on any booking; staff only on a job assigned to them (D-02, TC-066).
 */
export async function recordPayment(db: DB, actor: Actor, bookingId: string, input: { amount: string; method: string }): Promise<{ ok: true } | Fail> {
  const method = input.method === "cash" || input.method === "in_person_card" ? input.method : null;
  if (!method) return { ok: false, error: "Choose cash or card." };
  const cents = parseCents(input.amount);
  if (cents === null) return { ok: false, error: "Enter the amount in dollars, for example 30." };
  return db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const b = await lockBooking(t, bookingId);
    if (!b) return { ok: false, error: "This booking no longer exists." } as Fail;
    if (actor.role === "staff" && b.assignedStaffId !== actor.id) return { ok: false, error: "You can only record payments for your own jobs." } as Fail;
    if (actor.role !== "admin" && actor.role !== "staff") return { ok: false, error: "Not allowed." } as Fail;
    if (b.status === "cancelled") return { ok: false, error: "This booking is cancelled." } as Fail;
    const due = balanceDue(b, await paymentRows(t, b.id));
    if (cents > due) return { ok: false, error: due === 0 ? "Nothing is owed on this booking." : `Only ${formatMoney(due)} is owed.` } as Fail;
    await t.insert(payments).values({ bookingId, kind: "balance", amountCents: cents, provider: "manual", providerRef: `${method}_${now().getTime()}`, method, recordedBy: actor.id, createdAt: now() });
    await audit(t, { actorId: actor.id, action: "payment.record", entity: "payment", entityId: bookingId, summary: `Booking ${b.ref}: ${formatMoney(cents)} ${method === "cash" ? "cash" : "card (in person)"} payment recorded` });
    return { ok: true } as const;
  });
}

/** UC-18 refund by the admin (TC-065): to the original card through the provider, or in cash. */
export async function refundByAdmin(db: DB, actorId: string, bookingId: string, input: { amount: string; to: string; note?: string }): Promise<{ ok: true } | Fail> {
  const cents = parseCents(input.amount);
  if (cents === null) return { ok: false, error: "Enter the amount in dollars, for example 30." };
  if (input.to !== "original" && input.to !== "cash") return { ok: false, error: "Choose where the refund goes." };
  const r = await moneyTransaction(db, async (t) => {
    if (!(await lockBooking(t, bookingId))) return { ok: false, error: "This booking no longer exists." } as Fail;
    if (input.to === "original") {
      // Review F-3: "to the card" refunds card payments only; the rest has to be chosen as cash.
      const pool = remaining(await paymentRows(t, bookingId));
      const onCards = pool.filter((x) => x.p.method === "card").reduce((a, x) => a + Math.max(0, x.left), 0);
      const total = pool.reduce((a, x) => a + Math.max(0, x.left), 0);
      // More than was received at all gets refund()'s own message.
      if (cents > onCards && cents <= total)
        return { ok: false, error: onCards ? `Only ${formatMoney(onCards)} can go back to a card. Refund the rest in cash.` : "Nothing on this booking was paid by card. Refund it in cash." } as Fail;
    }
    return refund(t, bookingId, cents, actorId, { to: input.to as "original" | "cash", note: input.note?.trim().slice(0, 200) || "refund by the business" });
  });
  if (r instanceof RefundFailed)
    return { ok: false, error: `The payment provider refused the refund: ${r.message}${r.doneCents ? ` ${formatMoney(r.doneCents)} was refunded before that and has been recorded.` : ""}` };
  return r.ok ? { ok: true } : r;
}

/**
 * UC-10 / TC-040: the customer pays what is owed with a card they saved with the provider. Only
 * once the job is Ready for pickup or Completed (A-52). The booking row is locked while the card is
 * charged, so a double submit can't charge twice.
 */
export async function payBalance(db: DB, userId: string, bookingId: string, savedCardId: string): Promise<{ ok: true; cents: number } | Fail> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const b = await lockBooking(t, bookingId);
    if (!b || b.customerId !== userId) return { ok: false, error: "This booking no longer exists." } as Fail;
    if (b.status !== "ready" && b.status !== "completed") return { ok: false, error: "The balance can be paid online once your vehicle is ready." } as Fail;
    const rows = await paymentRows(t, b.id);
    const due = balanceDue(b, rows);
    if (due === 0) return { ok: false, error: "Nothing is owed on this booking." } as Fail;
    const [card] = await t.select().from(savedCards).where(and(eq(savedCards.id, savedCardId), eq(savedCards.userId, userId)));
    if (!card) return { ok: false, error: "Choose one of your saved cards." } as Fail;
    const provider = providerByName(card.provider) ?? paymentProvider();
    if (!provider) return { ok: false, error: "Online payment isn't set up. Please pay at pickup." } as Fail;
    const r = await provider.chargeSaved(t, { customerRef: card.customerRef, paymentMethodRef: card.paymentMethodRef, amountCents: due, description: `Balance for booking ${b.ref}`, key: balanceKey(b.id, rows, due) });
    if (!r.ok) return { ok: false, error: r.error } as Fail;
    await t.insert(payments).values({ bookingId, kind: "balance", amountCents: due, provider: provider.name, providerRef: r.ref, cardBrand: r.cardBrand ?? card.brand, cardLast4: r.cardLast4 ?? card.last4, method: "card", recordedBy: userId, createdAt: now() });
    await audit(t, { actorId: userId, action: "payment.balance", entity: "payment", entityId: bookingId, summary: `Booking ${b.ref}: ${formatMoney(due)} balance paid online with the card ending ${card.last4}` });
    return { ok: true, cents: due } as const;
  });
}

/**
 * Re-review N-1: the provider idempotency key for a balance charge. It must repeat on a true retry
 * (the transaction rolled back, so the payment rows are as they were) and never after any money
 * moved: a refund puts the amount due back where it was, but always adds a payment row.
 */
export function balanceKey(bookingId: string, rows: { id: string }[], due: number): string {
  return `balance:${bookingId}:${rows.length}:${rows.at(-1)?.id ?? "none"}:${due}`;
}

export async function savedCardsFor(db: DB, userId: string) {
  return db.select({ id: savedCards.id, brand: savedCards.brand, last4: savedCards.last4 }).from(savedCards).where(eq(savedCards.userId, userId)).orderBy(asc(savedCards.createdAt));
}

export function parseCents(raw: string): number | null {
  const t = raw.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 ? cents : null;
}

/** Ledgers for several bookings at once (job board, lists). */
export async function dueFor(db: DB, list: { id: string; totalCents: number }[]): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  if (!list.length) return m;
  const rows = await db.select({ bookingId: payments.bookingId, kind: payments.kind, amountCents: payments.amountCents }).from(payments).where(inArray(payments.bookingId, list.map((b) => b.id)));
  for (const b of list) m.set(b.id, balanceDue(b, rows.filter((r) => r.bookingId === b.id)));
  return m;
}
