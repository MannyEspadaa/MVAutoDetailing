import type { Role } from "@/lib/auth/policy";

const BASE = "http://internal.invalid";
// Control characters and backslashes: browsers strip or rewrite them when resolving URLs,
// which turns "/\t/evil.com" into "//evil.com" (review F-1).
const UNSAFE = /[\u0000-\u001f\u007f\\]/;
// "." and ".." segments are refused outright: URL normalisation can turn "/a/..//x" into "//x" (review R-1).
const DOT_SEGMENT = /(^|\/)\.{1,2}(\/|$|\?|#)/;

/**
 * Post-sign-in destination: only a same-origin path, returned in normalised form.
 * Anything else (absolute URLs, protocol-relative, encoded or whitespace tricks) gives null.
 */
export function safeNext(next: unknown): string | null {
  if (typeof next !== "string" || next.length === 0 || next.length > 2048) return null;
  if (!next.startsWith("/") || next.startsWith("//") || UNSAFE.test(next)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return null;
  }
  if (decoded.startsWith("//") || UNSAFE.test(decoded)) return null;
  if (DOT_SEGMENT.test(next) || DOT_SEGMENT.test(decoded)) return null;
  let url: URL;
  try {
    url = new URL(next, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  const out = url.pathname + url.search + url.hash;
  // Check the normalised result too, whatever the input looked like.
  if (!out.startsWith("/") || out.startsWith("//") || UNSAFE.test(out)) return null;
  return out;
}

/** Destination after sign-in: `next` if it is safe and in the role's own area, else the role's home. */
export function nextFor(role: Role, next: unknown, home: string): string {
  const path = safeNext(next);
  if (!path) return home;
  const inAdmin = path === "/admin" || path.startsWith("/admin/") || path.startsWith("/admin?");
  const inAccount = path === "/account" || path.startsWith("/account/") || path.startsWith("/account?");
  if (inAdmin && role === "customer") return home;
  if (inAccount && role !== "customer") return home;
  return path;
}
