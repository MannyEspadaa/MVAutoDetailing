"use client";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { moderateReviewAction } from "@app/actions/reviews";

/** UC-20: approve, hide and reply. One action state per review, so its message stays with it. */
export function ReviewControls({ id, status, reply }: { id: string; status: string; reply: string }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(moderateReviewAction);
  const e = s.errors ?? {};
  return (
    <div className="review-controls">
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <div className="row-actions">
        {status !== "approved" && (
          <form action={dispatch} onSubmit={onSubmit} className="inline-form">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="do" value="approve" />
            <SubmitButton pending={pending} className="btn-primary btn-small">
              Approve
            </SubmitButton>
          </form>
        )}
        {status !== "hidden" && (
          <form action={dispatch} onSubmit={onSubmit} className="inline-form">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="do" value="hide" />
            <SubmitButton pending={pending} className="btn-ghost btn-small">
              Hide
            </SubmitButton>
          </form>
        )}
      </div>
      <form action={dispatch} onSubmit={onSubmit} className="admin-form reply-form" noValidate>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="do" value="reply" />
        <div className="field">
          <label htmlFor={`f-reply-${id}`}>Your reply (shown under the review)</label>
          <textarea id={`f-reply-${id}`} name="reply" rows={2} maxLength={1000} defaultValue={reply} aria-invalid={e.reply ? true : undefined} />
        </div>
        <SubmitButton pending={pending} className="btn-ghost btn-small">
          Save reply
        </SubmitButton>
      </form>
    </div>
  );
}
