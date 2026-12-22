import type { InputHTMLAttributes, TextareaHTMLAttributes } from "react";

function describedBy(id: string, hint?: string, error?: string) {
  return [hint ? `${id}-hint` : null, error ? `${id}-err` : null].filter(Boolean).join(" ") || undefined;
}

function Extras({ id, hint, error }: { id: string; hint?: string; error?: string }) {
  return (
    <>
      {hint && (
        <span id={`${id}-hint`} className="hint muted">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${id}-err`} className="field-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

type AreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { name: string; label: string; error?: string; hint?: string };

export function TextArea({ name, label, error, hint, id, rows = 4, ...rest }: AreaProps) {
  const i = id ?? `f-${name}`;
  return (
    <div className="field">
      <label htmlFor={i}>{label}</label>
      <textarea id={i} name={name} rows={rows} aria-invalid={error ? true : undefined} aria-describedby={describedBy(i, hint, error)} {...rest} />
      <Extras id={i} hint={hint} error={error} />
    </div>
  );
}

type CheckProps = InputHTMLAttributes<HTMLInputElement> & { name: string; label: string; hint?: string };

export function Checkbox({ name, label, hint, id, ...rest }: CheckProps) {
  const i = id ?? `f-${name}`;
  return (
    <div className="field field-check">
      <input type="checkbox" id={i} name={name} aria-describedby={hint ? `${i}-hint` : undefined} {...rest} />
      <label htmlFor={i}>{label}</label>
      <Extras id={i} hint={hint} />
    </div>
  );
}

type FileProps = InputHTMLAttributes<HTMLInputElement> & { name: string; label: string; error?: string; hint?: string };

export function FileField({ name, label, error, hint = "JPEG, PNG, WebP or AVIF, up to 8 MB.", id, ...rest }: FileProps) {
  const i = id ?? `f-${name}`;
  return (
    <div className="field">
      <label htmlFor={i}>{label}</label>
      <input
        type="file"
        id={i}
        name={name}
        accept="image/jpeg,image/png,image/webp,image/avif"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(i, hint, error)}
        {...rest}
      />
      <Extras id={i} hint={hint} error={error} />
    </div>
  );
}
