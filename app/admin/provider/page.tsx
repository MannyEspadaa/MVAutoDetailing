import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { fakeProviderEvents } from "@/db/schema";
import { requirePage } from "@/server/web";
import { paymentProvider } from "@/server/payments";
import { formatMoney } from "@/lib/money";

export const metadata: Metadata = { title: "Payment provider (dev)" };

// The stand-in provider's dashboard: every charge and refund it made (TC-029 s5, TC-030 s3,
// TC-065). Only while the fake provider is in use; with Stripe, use the Stripe dashboard.
export default async function ProviderPage() {
  if (paymentProvider()?.name !== "fake") notFound();
  await requirePage("devMailbox", "/admin/provider");
  const rows = await (await getDb()).select().from(fakeProviderEvents).orderBy(desc(fakeProviderEvents.createdAt)).limit(200);
  return (
    <>
      <h1>Payment provider (dev)</h1>
      <p className="muted">Charges and refunds made by the local stand-in for the payment provider.</p>
      <table className="data" data-testid="provider-events">
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">Type</th>
            <th scope="col">Amount</th>
            <th scope="col">Card</th>
            <th scope="col">Reference</th>
            <th scope="col">Description</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-kind={r.kind}>
              <td>{r.createdAt.toISOString().replace("T", " ").slice(0, 16)}</td>
              <td>{r.kind === "refund" ? "Refund" : "Charge"}</td>
              <td>{r.kind === "refund" ? `−${formatMoney(r.amountCents)}` : formatMoney(r.amountCents)}</td>
              <td>{r.cardLast4 ? `${r.cardBrand ?? "Card"} ending ${r.cardLast4}` : ""}</td>
              <td>
                <code>{r.ref}</code>
                {r.paymentRef && (
                  <>
                    <br />
                    <span className="muted">of {r.paymentRef}</span>
                  </>
                )}
              </td>
              <td>{r.description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
