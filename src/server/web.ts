import "server-only";
import { cookies, headers } from "next/headers";
import { redirect, forbidden } from "next/navigation";
import { getDb } from "@/db";
import { readSession, SESSION_COOKIE, SESSION_ABSOLUTE_MS, type SessionUser } from "@/lib/auth/session";
import { canAccess, type Area } from "@/lib/auth/policy";
import { ipFromForwarded } from "@/lib/client-ip";
import { randomToken, sha256 } from "@/lib/crypto";

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  return readSession(await getDb(), jar.get(SESSION_COOKIE)?.value);
}

/**
 * Page guard. Anonymous visitors go to sign-in; signed-in users without access get a 403
 * and no data is read. Call it before loading any data for the page.
 */
export async function requirePage(area: Area, here: string): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(here)}`);
  if (!canAccess(user, area)) forbidden();
  return user;
}

/**
 * Layout guard. Layouts can't see the requested path, so an anonymous visitor is left to the
 * page's own requirePage() (which redirects to sign-in with the right ?next=). Signed-in users
 * without access get a 403 here. Returns null only for anonymous visitors.
 */
export async function guardLayout(area: Area): Promise<SessionUser | null> {
  const user = await currentUser();
  if (user && !canAccess(user, area)) forbidden();
  return user;
}

/**
 * Guard for route handlers (files served under protected folders, such as vehicle photos).
 * Returns the user, or a 401/403 response to send back before anything is read.
 */
export async function requireRoute(area: Area): Promise<SessionUser | Response> {
  const user = await currentUser();
  if (!user) return new Response("Sign-in required", { status: 401 });
  if (!canAccess(user, area)) return new Response("Access refused", { status: 403 });
  return user;
}

export async function setSessionCookie(token: string): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE !== "0",
    path: "/",
    maxAge: Math.floor(SESSION_ABSOLUTE_MS / 1000),
  });
}

const GUEST_COOKIE = "ads_guest";

/**
 * Who is booking (UC-07): a signed-in customer, or a guest identified by a random cookie (7b).
 * Staff and admins using the public wizard book as guests. With `create`, a guest cookie is set
 * if missing (server actions only; pages can't set cookies).
 */
export async function bookingOwner(create = false): Promise<{ key: string; userId: string | null } | null> {
  const user = await currentUser();
  if (user?.role === "customer") return { key: `user:${user.id}`, userId: user.id };
  const jar = await cookies();
  let token = jar.get(GUEST_COOKIE)?.value;
  if (!token || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) {
    if (!create) return null;
    token = randomToken();
    jar.set(GUEST_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.COOKIE_SECURE !== "0", path: "/", maxAge: 30 * 24 * 3600 });
  }
  return { key: `guest:${sha256(token)}`, userId: null };
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

/**
 * Client IP for per-IP rate limiting (D-10). Forwarded headers can be forged, so they're used only
 * when TRUSTED_PROXY_HOPS is set to the number of reverse proxies in front of the app. Each proxy
 * appends the address it saw, so the client is the entry that many places from the right; entries
 * further left were written by the client and are ignored (review F-3). Unset: null, and per-IP
 * limiting is off (decision D-26 pending); the per-account limit always applies.
 */
export async function clientIp(): Promise<string | null> {
  return ipFromForwarded((await headers()).get("x-forwarded-for"), process.env.TRUSTED_PROXY_HOPS);
}

