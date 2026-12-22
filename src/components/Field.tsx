import type { InputHTMLAttributes } from "react";

type Props = InputHTMLAttributes<HTMLInputElement> & {
  name: string;
  label: string;
  error?: string;
  hint?: string;
};

/** Labelled input with its error tied by aria-describedby (NFR-10: labels on all form fields). */
export function Field({ name, label, error, hint, id, ...rest }: Props) {
  const inputId = id ?? `f-${name}`;
  const describedBy = [hint ? `${inputId}-hint` : null, error ? `${inputId}-err` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      <input id={inputId} name={name} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...rest} />
      {hint && (
        <span id={`${inputId}-hint`} className="hint muted">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${inputId}-err`} className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
