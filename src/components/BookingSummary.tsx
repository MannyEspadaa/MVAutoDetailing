import { formatMoney } from "@/lib/money";
import { formatDate, minutesToTime } from "@/lib/dates";
import { SIZE_LABEL, type VehicleSize } from "@/server/catalog";
import type { PriceSnapshot } from "@/db/schema";

type B = {
  ref: string;
  status: string;
  serviceName: string;
  vehicleLabel: string;
  size: VehicleSize;
  date: string;
  startMin: number;
  durationMin: number;
  location: "shop" | "mobile";
  address: string | null;
  notes: string;
  price: PriceSnapshot;
};

const STATUS: Record<string, string> = {
  booked: "Booked",
  confirmed: "Confirmed",
  in_progress: "In progress",
  ready: "Ready for pickup",
  completed: "Completed",
  cancelled: "Cancelled",
};

const LABEL: Record<string, string> = { deposit: "Deposit paid", balance: "Balance paid", refund: "Refunded", fee: "Cancellation fee kept" };

/** A booking's details and its price snapshot (FR-A5c): what was agreed at booking time. */
export function BookingSummary({ b, balanceCents, paid }: { b: B; balanceCents: number; paid: { kind: string; amountCents: number; cardBrand: string | null; cardLast4: string | null; method?: string }[] }) {
  return (
    <>
      <dl className="summary-list">
        <div>
          <dt>Reference</dt>
          <dd>{b.ref}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd data-testid="booking-status">{STATUS[b.status]}</dd>
        </div>
        <div>
          <dt>Service</dt>
          <dd>{b.serviceName}</dd>
        </div>
        <div>
          <dt>Vehicle</dt>
          <dd>
            {b.vehicleLabel} ({SIZE_LABEL[b.size]})
          </dd>
        </div>
        <div>
          <dt>When</dt>
          <dd>
            {formatDate(b.date)}, {minutesToTime(b.startMin)}–{minutesToTime(b.startMin + b.durationMin)}
          </dd>
        </div>
        <div>
          <dt>Where</dt>
          <dd>{b.location === "mobile" ? `Mobile service at ${b.address}` : "Shop drop-off"}</dd>
        </div>
        {b.notes && (
          <div>
            <dt>Notes</dt>
            <dd>{b.notes}</dd>
          </div>
        )}
      </dl>
      <table className="data price-table">
        <tbody>
          {b.price.lines.map((l, i) => (
            <tr key={i}>
              <th scope="row">{l.label}</th>
              <td>{formatMoney(l.cents)}</td>
            </tr>
          ))}
          {b.price.taxRateBps > 0 && (
            <tr>
              <th scope="row">Tax</th>
              <td>{formatMoney(b.price.taxCents)}</td>
            </tr>
          )}
          <tr className="total">
            <th scope="row">Total</th>
            <td data-testid="detail-total">{formatMoney(b.price.totalCents)}</td>
          </tr>
          {paid.map((p, i) => (
            <tr key={`p${i}`}>
              <th scope="row">
                {LABEL[p.kind] ?? "Paid"}
                {p.kind === "fee" ? "" : p.cardLast4 ? ` (${p.cardBrand ?? "card"} ending ${p.cardLast4})` : p.method === "cash" ? " (cash)" : ""}
              </th>
              <td>{p.kind === "refund" ? `−${formatMoney(p.amountCents)}` : formatMoney(p.amountCents)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">Balance due</th>
            <td data-testid="detail-balance">{formatMoney(balanceCents)}</td>
          </tr>
          {b.status !== "cancelled" && (
            <tr>
              <th scope="row">Invoice</th>
              <td data-testid="invoice-status">{balanceCents === 0 ? "Paid" : "Outstanding"}</td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}
