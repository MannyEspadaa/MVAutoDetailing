import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { fakeProviderSessions } from "@/db/schema";
import { paymentProvider } from "@/server/payments";
import { formatMoney } from "@/lib/money";
import { now } from "@/lib/clock";
import { PayForm } from "./PayForm";

export const metadata: Metadata = { title: "Test payment", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * Stands in for the payment provider's hosted checkout page (D-13) when PAYMENT_PROVIDER=fake.
 * Clearly marked as a test page; it is never served when Stripe is the provider.
 */
export default async function FakePayPage({ params }: { params: Promise<{ id: string }> }) {
  if (paymentProvider()?.name !== "fake") notFound();
  const { id } = await params;
  const [s] = await (await getDb()).select().from(fakeProviderSessions).where(eq(fakeProviderSessions.id, id));
  if (!s) notFound();
  const expired = s.status === "open" && s.expiresAt <= now();
  return (
    <div className="wrap narrow">
      <p className="test-banner" role="note">
        Test payment page. No real card is charged. Use 4242 4242 4242 4242 with any future expiry and any 3-digit code.
      </p>
      <h1>Pay {formatMoney(s.amountCents)}</h1>
      <p>{s.description}</p>
      {s.status !== "open" ? (
        <p>
          This payment is already complete.{" "}
          <a className="link" href={s.returnUrl}>
            Return to the booking
          </a>
        </p>
      ) : expired ? (
        <p role="alert">
          This payment page has expired. No payment was taken.{" "}
          <a className="link" href={s.returnUrl}>
            Return to the booking
          </a>
        </p>
      ) : (
        <>
          <PayForm session={s.id} label={`Pay ${formatMoney(s.amountCents)}`} allowSave={s.allowSaveCard} />
          <p>
            <a className="link" href={s.returnUrl}>
              Cancel and go back
            </a>
          </p>
        </>
      )}
    </div>
  );
}
