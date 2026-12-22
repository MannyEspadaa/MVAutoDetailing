"use client";
import { useEffect, useState } from "react";

/**
 * Shows how long the slot stays held (UC-07 step 6). Counts down from the server's figure, so a
 * wrong clock on the customer's device can't misreport the time left.
 */
export function HoldTimer({ msLeft }: { msLeft: number }) {
  const [left, setLeft] = useState(msLeft);
  useEffect(() => {
    const start = performance.now();
    const id = setInterval(() => setLeft(Math.max(0, msLeft - (performance.now() - start))), 1000);
    return () => clearInterval(id);
  }, [msLeft]);
  if (left <= 0) return <p className="form-error" role="alert">Your hold has run out. Pick a time again.</p>;
  const m = Math.floor(left / 60000);
  const s = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
  return (
    <p className="hold-timer" data-testid="hold-timer">
      We&apos;re holding this time for you for {m}:{s} more. Pay the deposit before then to confirm it.
    </p>
  );
}
