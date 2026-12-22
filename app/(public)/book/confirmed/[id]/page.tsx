import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { bookingOwner } from "@/server/web";
import { accountExists, getOwnBooking, STATUS_LABEL } from "@/server/booking/service";
import { formatMoney } from "@/lib/money";
import { formatDate, minutesToTime } from "@/lib/dates";
import { OfferForm } from "./OfferForm";

export const metadata: Metadata = { title: "Booking confirmed", robots: { index: false } };
export const dynamic = "force-dynamic";

// UC-07 step 8; alternate 7b offers a guest an account (FR-H13b).
export default async function ConfirmedPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owner = await bookingOwner(false);
  if (!owner || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getDb();
  const b = await getOwnBooking(db, owner, id);
  if (!b) notFound();
  const guest = !b.customerId && !!b.guestEmail;
  const showOffer = guest && !(await accountExists(db, b.guestEmail!));
  return (
    <div className="wrap narrow prose">
      <h1>Booking confirmed</h1>
      <p role="status">
        Thanks{b.guestName ? `, ${b.guestName}` : ""}. Your booking is <strong data-testid="booking-status">{STATUS_LABEL[b.status]}</strong>. Reference{" "}
        <strong data-testid="booking-ref">{b.ref}</strong>.
      </p>
      <dl className="summary-list">
        <div>
          <dt>Service</dt>
          <dd>{b.serviceName}</dd>
        </div>
        <div>
          <dt>Vehicle</dt>
          <dd>{b.vehicleLabel}</dd>
        </div>
        <div>
          <dt>When</dt>
          <dd>
            {formatDate(b.date)}, {minutesToTime(b.startMin)}
          </dd>
        </div>
        <div>
          <dt>Where</dt>
          <dd>{b.location === "mobile" ? `Mobile service at ${b.address}` : "Shop drop-off"}</dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>{formatMoney(b.totalCents)}</dd>
        </div>
        <div>
          <dt>Deposit paid</dt>
          <dd>{formatMoney(b.depositCents)}</dd>
        </div>
        <div>
          <dt>Balance due at the visit</dt>
          <dd>{formatMoney(b.totalCents - b.depositCents)}</dd>
        </div>
      </dl>
      <p>A confirmation email is on its way.</p>
      {showOffer && (
        <section className="offer" aria-labelledby="offer-h">
          <h2 id="offer-h">Save time next time</h2>
          <OfferForm bookingId={b.id} email={b.guestEmail!} />
        </section>
      )}
      {guest && !showOffer && (
        <p>
          <Link className="link" href="/sign-in">
            Sign in
          </Link>{" "}
          to see your bookings.
        </p>
      )}
      {b.customerId && (
        <p>
          <Link className="btn btn-primary" href="/account/appointments">
            See my appointments
          </Link>
        </p>
      )}
    </div>
  );
}
