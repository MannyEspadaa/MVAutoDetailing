/** Shape returned by every admin form action (used with useActionState). */
export type FormState = { ok?: boolean; message?: string; error?: string; errors?: Record<string, string>; at?: number; redirectTo?: string };

export function str(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}

export function file(fd: FormData, name: string): File | null {
  const v = fd.get(name);
  return v instanceof File && v.size > 0 ? v : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A form field that must hold a record id; null when it doesn't look like one (review F-6). */
export function uuid(fd: FormData, name: string): string | null {
  const v = str(fd, name);
  return UUID.test(v) ? v : null;
}

export function checked(fd: FormData, name: string): boolean {
  return fd.get(name) === "on";
}
