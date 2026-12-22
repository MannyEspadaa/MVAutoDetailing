"use client";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { resetTemplateAction, saveTemplateAction } from "@app/actions/reviews";

export function TemplateForm({ k, label, subject, body, edited }: { k: string; label: string; subject: string; body: string; edited: boolean }) {
  const save = useFormAction(saveTemplateAction);
  const reset = useFormAction(resetTemplateAction);
  const e = save.state.errors ?? {};
  return (
    <section className="admin-section template" aria-labelledby={`t-${k}`} data-template={k}>
      <h2 id={`t-${k}`}>
        {label} {edited && <span className="muted small">(edited)</span>}
      </h2>
      <form action={save.dispatch} onSubmit={save.onSubmit} className="admin-form" noValidate key={reset.state.at ?? "t"}>
        <FormMessages ok={save.state.ok} message={save.state.message} error={save.state.error} />
        <FormMessages ok={reset.state.ok} message={reset.state.message} error={reset.state.error} />
        <input type="hidden" name="key" value={k} />
        <div className="field">
          <label htmlFor={`f-subj-${k}`}>Subject</label>
          <input id={`f-subj-${k}`} name="subject" defaultValue={subject} maxLength={200} aria-invalid={e.subject ? true : undefined} aria-describedby={e.subject ? `f-subj-err-${k}` : undefined} />
          {e.subject && <p id={`f-subj-err-${k}`} className="field-error">{e.subject}</p>}
        </div>
        <div className="field">
          <label htmlFor={`f-body-${k}`}>Message</label>
          <textarea id={`f-body-${k}`} name="body" defaultValue={body} rows={8} maxLength={5000} aria-invalid={e.body ? true : undefined} aria-describedby={e.body ? `f-body-err-${k}` : undefined} />
          {e.body && <p id={`f-body-err-${k}`} className="field-error">{e.body}</p>}
        </div>
        <SubmitButton pending={save.pending}>Save {label.toLowerCase()}</SubmitButton>
      </form>
      {edited && (
        <form action={reset.dispatch} onSubmit={reset.onSubmit} className="inline-form">
          <input type="hidden" name="key" value={k} />
          <SubmitButton pending={reset.pending} className="btn-ghost btn-small">
            Use the default wording
          </SubmitButton>
        </form>
      )}
    </section>
  );
}
