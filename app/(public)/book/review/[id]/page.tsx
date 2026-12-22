import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { bookingOwner } from "@/server/web";
import { getHold, holdActive } from "@/server/booking/service";
import { SIZE_LABEL } from "@/server/catalog";
import { formatMoney } from "@/lib/money";
import { formatDate, minutesToTime } from "@/lib/dates";
import { getSettings } from "@/lib/settings";
import { now } from "@/lib/clock";
import { CheckoutForm } from "./CheckoutForm";
import { HoldTimer } from "./HoldTimer";

export const metadata: Metadata = { title: "Review and pay", robots: { index: false } };
export const dynamic = "force-dynamic";

// UC-07 step 7 / FR-C5: summary with total, deposit due now and balance due at the visit.
export default async function ReviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ unpaid?: string }> }) {
  const { id } = await params;
  const { unpaid } = await searchParams;
  const db = await getDb();
  const owner = await bookingOwner(false);
  const h = owner && /^[0-9a-f-]{36}$/i.test(id) ? await getHold(db, owner, id) : null;
  if (!h || !holdActive(h)) {
    return (
      <div className="wrap narrow prose">
        <h1>Your hold has run out</h1>
        <p>The time you picked was held for 10 minutes and has been released. No payment was taken.</p>
        <Link href="/book" className="btn btn-primary">
          Pick a time again
        </Link>
      </div>
    );
  }
  const s = await getSettings(db, ["address", "cancelCutoffHours", "cancelFeeCents", "policies"]);
  const p = h.price;
  return (
    <div className="wrap narrow">
      <h1>Review and pay</h1>
      {unpaid && (
        <div className="form-error" role="alert">
          The payment wasn&apos;t completed. Your time is still held; you can try again.
        </div>
      )}
      <HoldTimer msLeft={h.expiresAt.getTime() - now().getTime()} />
      <section className="summary" aria-labelledby="sum-h">
        <h2 id="sum-h">Summary</h2>
        <dl className="summary-list">
          <div>
            <dt>Vehicle</dt>
            <dd>
              {h.vehicleLabel} ({SIZE_LABEL[h.size]})
            </dd>
          </div>
          <div>
            <dt>When</dt>
            <dd data-testid="sum-when">
              {formatDate(h.date)}, {minutesToTime(h.startMin)}
            </dd>
          </div>
          <div>
            <dt>Where</dt>
            <dd>{h.location === "mobile" ? `Mobile service at ${h.address}` : `Shop drop-off${s.address ? `, ${s.address}` : ""}`}</dd>
          </div>
          {h.notes && (
            <div>
              <dt>Notes</dt>
              <dd>{h.notes}</dd>
            </div>
          )}
        </dl>
        <table className="data price-table">
          <tbody>
            {p.lines.map((l, i) => (
              <tr key={i}>
                <th scope="row">{l.label}</th>
                <td>{formatMoney(l.cents)}</td>
              </tr>
            ))}
            {p.taxRateBps > 0 && (
              <tr>
                <th scope="row">Tax ({(p.taxRateBps / 100).toFixed(2).replace(/\.?0+$/, "")}%)</th>
                <td data-testid="sum-tax">{formatMoney(p.taxCents)}</td>
              </tr>
            )}
            <tr className="total">
              <th scope="row">Total</th>
              <td data-testid="sum-total">{formatMoney(p.totalCents)}</td>
            </tr>
            <tr>
              <th scope="row">Deposit due now</th>
              <td data-testid="sum-deposit">{formatMoney(p.depositCents)}</td>
            </tr>
            <tr>
              <th scope="row">Balance due at the visit</th>
              <td data-testid="sum-balance">{formatMoney(p.balanceCents)}</td>
            </tr>
          </tbody>
        </table>
      </section>
      <CheckoutForm
        holdId={h.id}
        guest={!owner!.userId}
        canSaveCard={!!owner!.userId && p.depositCents > 0}
        depositLabel={p.depositCents > 0 ? `Pay ${formatMoney(p.depositCents)} deposit` : "Confirm booking"}
      />
      {/* Review F28: what happens to the deposit, said where the customer pays. */}
      {p.depositCents > 0 && (
        <p className="muted pay-terms" data-testid="pay-terms">
          {s.cancelFeeCents > 0
            ? `Cancel or move the booking up to ${s.cancelCutoffHours} hours before and the deposit is refunded in full. Closer to the time, ${formatMoney(Math.min(s.cancelFeeCents, p.depositCents))} of it is kept.`
            : `Cancel or move the booking up to ${s.cancelCutoffHours} hours before and the deposit is refunded in full.`}{" "}
          Card details are entered on the payment provider&apos;s page and never stored by us.
          {s.policies.cancellation && (
            <>
              {" "}
              <Link href="/policies/cancellation" className="link">
                Cancellation policy
              </Link>
            </>
          )}
        </p>
      )}
      <p>
        <Link href={`/book?hold=${h.id}`} className="link" prefetch={false}>
          Change something
        </Link>
      </p>
    </div>
  );
}
