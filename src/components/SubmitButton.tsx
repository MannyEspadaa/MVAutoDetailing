"use client";
import { useFormStatus } from "react-dom";

export function SubmitButton({ children, pending, className = "btn-primary" }: { children: React.ReactNode; pending?: boolean; className?: string }) {
  const status = useFormStatus();
  const busy = pending ?? status.pending;
  return (
    <button type="submit" className={`btn ${className}`} disabled={busy} aria-busy={busy}>
      {busy ? "Please wait…" : children}
    </button>
  );
}
