"use client";
import { useFormAction } from "@/components/useFormAction";
import { Field } from "@/components/Field";
import { TextArea } from "@/components/FormFields";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form";
import type { Settings } from "@/lib/settings";
import { addFaqAction, saveFilmChaptersAction, saveHeroAction, savePoliciesAction } from "@app/actions/admin-site";
import { FILM_CHAPTERS } from "@/lib/film";


/** The headline and promise over the homepage film's opening screen. */
export function HeroForm({ v }: { v: Pick<Settings, "heroHeadline" | "heroPromise"> }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(saveHeroAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <Field name="headline" label="Headline" defaultValue={v.heroHeadline} error={e.headline} maxLength={120} required />
      <Field name="promise" label="One-line promise" defaultValue={v.heroPromise} error={e.promise} maxLength={160} />
      <SubmitButton pending={pending}>Save headline</SubmitButton>
    </form>
  );
}

export function FaqForm() {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(addFaqAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate key={s.at ?? 0}>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <Field name="q" label="Question" error={e.q} maxLength={300} required />
      <TextArea name="a" label="Answer" error={e.a} rows={3} maxLength={3000} required />
      <SubmitButton pending={pending}>Add question</SubmitButton>
    </form>
  );
}

export function PoliciesForm({ v }: { v: Settings["policies"] }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(savePoliciesAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <TextArea name="cancellation" label="Cancellation policy" defaultValue={v.cancellation} error={e.cancellation} rows={6} />
      <TextArea name="privacy" label="Privacy policy" defaultValue={v.privacy} error={e.privacy} rows={6} />
      <TextArea name="terms" label="Terms of service" defaultValue={v.terms} error={e.terms} rows={6} />
      <p className="hint muted">Plain text. Blank lines start a new paragraph.</p>
      <SubmitButton pending={pending}>Save policies</SubmitButton>
    </form>
  );
}

/** The card shown at each chapter of the homepage film, and the service its button books. */
export function FilmChaptersForm({ v, services }: { v: Settings["filmChapters"]; services: { id: string; name: string; active: boolean }[] }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(saveFilmChaptersAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      {FILM_CHAPTERS.map((ch, i) => (
        <fieldset key={ch.key} className="film-chapter-fields">
          <legend>
            {ch.name} <span className="muted">(from {ch.at.toFixed(1)} s in the film)</span>
          </legend>
          <Field name={`title${i}`} id={`fc-title${i}`} label="Title" defaultValue={v[i]?.title} error={e[`title${i}`]} maxLength={40} required />
          <TextArea name={`text${i}`} id={`fc-text${i}`} label="Description" defaultValue={v[i]?.text} error={e[`text${i}`]} rows={2} maxLength={200} />
          <div className="field">
            <label htmlFor={`fc-service${i}`}>Button books</label>
            <select id={`fc-service${i}`} name={`service${i}`} defaultValue={v[i]?.serviceId ?? ""} aria-invalid={e[`service${i}`] ? true : undefined}>
              <option value="">The service with the same name as the title, if there is one</option>
              <option value="none">No particular service (the booking form)</option>
              {services.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                  {x.active ? "" : " (hidden: the button opens the booking form)"}
                </option>
              ))}
            </select>
            {e[`service${i}`] && (
              <span className="field-error" role="alert">
                {e[`service${i}`]}
              </span>
            )}
          </div>
        </fieldset>
      ))}
      <SubmitButton pending={pending}>Save film chapters</SubmitButton>
    </form>
  );
}
