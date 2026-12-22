"use client";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { decideExtraWorkAction } from "@app/actions/jobs";
import { submitReviewAction } from "@app/actions/reviews";

const money = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;

/** UC-17 3a: the customer approves or declines extra work (TC-048, TC-049 / D-08). */
export function ExtraWorkAnswer({
  id,
  extra,
  totalCents,
  newTotalCents,
  open,
}: {
  id: string;
  extra: { id: string; name: string; priceCents: number; status: string };
  totalCents: number;
  /** From the server, with tax at the booking's rate (review F-1). */
  newTotalCents: number;
  open: boolean;
}) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(decideExtraWorkAction);
  return (
    <div className="extra-ask" id={`extra-${extra.id}`} data-testid="extra-ask" data-status={extra.status}>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      {open && extra.status === "pending" ? (
        <>
          <p>
            We found your vehicle would benefit from <strong>{extra.name}</strong> ({money(extra.priceCents)}). If you approve, your total goes from{" "}
            {money(totalCents)} to <strong>{money(newTotalCents)}</strong>.
          </p>
          <div className="row-actions">
            {(["approve", "decline"] as const).map((answer) => (
              <form key={answer} action={dispatch} onSubmit={onSubmit} className="inline-form">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="extraId" value={extra.id} />
                <input type="hidden" name="answer" value={answer} />
                <SubmitButton pending={pending} className={answer === "approve" ? "btn-primary" : "btn-ghost"}>
                  {answer === "approve" ? `Approve ${extra.name}` : "No thanks"}
                </SubmitButton>
              </form>
            ))}
          </div>
        </>
      ) : (
        !s.ok && (
          <p>
            {extra.name} ({money(extra.priceCents)}): {extra.status === "approved" ? "you approved it." : extra.status === "declined" ? "you declined it." : "waiting for your answer. Please call us to answer now."}
          </p>
        )
      )}
    </div>
  );
}

/**
 * UC-11 / FR-C11a: rate a Completed booking from 1 to 5 stars. Always mounted for a Completed
 * booking, so the thank-you message survives the refresh that replaces the form (`existing`).
 */
export function ReviewForm({ id, existing }: { id: string; existing: string | null }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(submitReviewAction);
  const e = s.errors ?? {};
  if (s.ok) return <FormMessages ok message={s.message} />;
  if (existing) return <p data-testid="my-review">{existing}</p>;
  return (
    <form action={dispatch} onSubmit={onSubmit} className="admin-form review-form" noValidate data-testid="review-form">
      <FormMessages error={s.error} />
      <input type="hidden" name="id" value={id} />
      <fieldset className="stars-input" aria-invalid={e.rating ? true : undefined}>
        <legend>Your rating</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="check">
            <input type="radio" name="rating" value={n} required /> {n} {n === 1 ? "star" : "stars"}
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor="f-review-text">What did you think? (optional)</label>
        <textarea id="f-review-text" name="text" rows={4} maxLength={1000} aria-invalid={e.text ? true : undefined} />
      </div>
      <SubmitButton pending={pending}>Send review</SubmitButton>
    </form>
  );
}
