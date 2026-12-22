import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listReviewsAdmin, REVIEW_STATUS_LABEL } from "@/server/reviews";
import { formatDate } from "@/lib/dates";
import { Stars } from "@/components/Stars";
import { ReviewControls } from "./ReviewControls";

export const metadata: Metadata = { title: "Reviews" };

// FR-A11 / UC-20 / TC-005: a review shows on the homepage only once approved here.
export default async function ReviewsPage() {
  await requirePage("moderateReviews", "/admin/reviews");
  const rows = await listReviewsAdmin(await getDb());
  const waiting = rows.filter((r) => r.status === "pending").length;
  return (
    <>
      <h1>Reviews</h1>
      <p className="muted">
        {rows.length === 0
          ? "No reviews yet. Customers can review a booking once it's Completed."
          : waiting
            ? `${waiting} waiting for approval. Only approved reviews appear on the homepage.`
            : "Nothing waiting. Only approved reviews appear on the homepage."}
      </p>
      {rows.length > 0 && (
        <ul className="review-admin-list" data-testid="review-admin-list">
          {rows.map((r) => (
            <li key={r.id} data-review={r.id} data-status={r.status} className={`review-admin review-${r.status}`}>
              <div className="review-admin-head">
                <Stars rating={r.rating} />
                <span className={`status status-review-${r.status}`} data-testid="review-state">
                  {REVIEW_STATUS_LABEL[r.status]}
                </span>
              </div>
              {r.text ? <p className="review-text">{r.text}</p> : <p className="muted">(No comment)</p>}
              <p className="muted small">
                {r.customer} · {r.serviceName}, {formatDate(r.date)} · booking {r.ref}
              </p>
              <ReviewControls id={r.id} status={r.status} reply={r.reply} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
