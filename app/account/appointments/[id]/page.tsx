import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { balanceDue, getCustomerBooking, paymentsFor } from "@/server/booking/service";
import { changePreview } from "@/server/booking/changes";
import { savedCardsFor } from "@/server/booking/money";
import { getSettings } from "@/lib/settings";
import { formatMoment, localParts } from "@/lib/dates";
import { BookingSummary } from "@/components/BookingSummary";
import { ChangeControls, PayBalance } from "./ChangeControls";
import { ExtraWorkAnswer, ReviewForm } from "./ProgressControls";
import { customerProgress, totalWithExtra } from "@/server/booking/jobwork";
import { reviewForBooking } from "@/server/reviews";
import { STATUS_LABEL } from "@/server/booking/service";

export const metadata: Metadata = { title: "Appointment" };

export default async function AppointmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePage("customerDashboard", `/account/appointments/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getDb();
  const b = await getCustomerBooking(db, user.id, id);
  if (!b) notFound(); // another customer's booking reads as missing (ACCESS-1)
  const paid = await paymentsFor(db, b.id);
  const due = balanceDue(b, paid);
  const owner = { key: `user:${user.id}`, userId: user.id };
  const terms = await changePreview(db, owner, b.id);
  const { timeZone } = await getSettings(db, ["timeZone"]);
  const canPay = (b.status === "ready" || b.status === "completed") && due > 0;
  const cards = canPay ? await savedCardsFor(db, user.id) : [];
  const progress = await customerProgress(db, b.id);
  const review = b.status === "completed" ? await reviewForBooking(db, b.id) : null;
  const shown = (kind: string) => progress.photos.filter((p) => p.kind === kind);
  return (
    <>
      <p>
        <Link className="link" href="/account/appointments">
          ← My appointments
        </Link>
      </p>
      <h1>{b.serviceName}</h1>
      <BookingSummary b={b} paid={paid} balanceCents={due} />
      <p className="row-actions">
        <a className="link" href={`/account/appointments/${b.id}/invoice`} data-testid="invoice-link">
          Invoice (PDF)
        </a>
        {paid.length > 0 && (
          <a className="link" href={`/account/appointments/${b.id}/receipt`} data-testid="receipt-link">
            Receipt (PDF)
          </a>
        )}
      </p>
      {/* FR-C8 / UC-09: live progress, status changes and photos posted by staff. */}
      {(progress.timeline.length > 0 || progress.photos.length > 0) && (
        <section className="admin-section" aria-labelledby="progress-h" data-testid="job-progress">
          <h2 id="progress-h">Progress</h2>
          {progress.timeline.length > 0 && (
            <ol className="timeline">
              {progress.timeline.map((u, i) => (
                <li key={i}>
                  <strong>{STATUS_LABEL[u.status]}</strong>{" "}
                  <time className="muted" dateTime={u.at.toISOString()}>
                    {formatMoment(u.at, timeZone)}
                  </time>
                </li>
              ))}
            </ol>
          )}
          {(["before", "after"] as const).map((kind) =>
            shown(kind).length ? (
              <div key={kind}>
                <h3>{kind === "before" ? "Before" : "After"}</h3>
                <ul className="job-photos" data-testid={`customer-photos-${kind}`}>
                  {shown(kind).map((ph) => (
                    <li key={ph.id}>
                      <a href={`/job-photos/${ph.id}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/job-photos/${ph.id}`} alt={`${kind === "before" ? "Before" : "After"} photo of your ${b.vehicleLabel}`} loading="lazy" />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
        </section>
      )}
      {progress.extras.length > 0 && (
        <section className="admin-section" aria-labelledby="extra-h">
          <h2 id="extra-h">Extra work</h2>
          {progress.extras.map((e) => (
            <ExtraWorkAnswer key={e.id} id={b.id} extra={e} totalCents={b.totalCents} newTotalCents={totalWithExtra(b.price, e.name, e.priceCents)} open={b.status === "in_progress"} />
          ))}
        </section>
      )}
      {/* UC-11: one review per Completed booking. */}
      {b.status === "completed" && (
        <section className="admin-section" aria-labelledby="review-h" id="review">
          <h2 id="review-h">Your review</h2>
          <ReviewForm
            id={b.id}
            existing={
              review
                ? `You gave this job ${review.rating} ${review.rating === 1 ? "star" : "stars"}. ${review.status === "approved" ? "It's shown on our site." : review.status === "hidden" ? "Thanks for telling us." : "It will appear on our site once we've checked it."}`
                : null
            }
          />
        </section>
      )}
      <ChangeControls id={b.id} terms={terms.ok ? terms : null} today={localParts(timeZone).date} durationMin={b.durationMin} />
      {!terms.ok && (b.status === "in_progress" || b.status === "ready") && <p className="muted">To change this booking now, please call us.</p>}
      <PayBalance id={b.id} dueCents={due} cards={cards} available={canPay} />
      <p>
        <Link className="btn btn-ghost" href={`/book?rebook=${b.id}`}>
          Book this again
        </Link>
      </p>
    </>
  );
}
