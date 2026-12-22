"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Dashboard motion (TC-084 step 3): when `value` changes after the page has loaded (a status
 * saved by a form on the same page), the row is briefly highlighted. No highlight on first load.
 */
export function FlashOnChange({ value, children, className, testId }: { value: string; children: React.ReactNode; className?: string; testId?: string }) {
  const first = useRef(value);
  const [flash, setFlash] = useState(0);
  useEffect(() => {
    if (value === first.current) return;
    first.current = value;
    setFlash((n) => n + 1);
  }, [value]);
  return (
    <div key={flash} className={className} data-flash={flash ? "1" : undefined} data-testid={testId}>
      {children}
    </div>
  );
}
