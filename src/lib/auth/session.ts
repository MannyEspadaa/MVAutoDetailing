import { and, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { sessions, users } from "@/db/schema";
import { now, MINUTE, DAY } from "@/lib/clock";
import { randomToken, sha256 } from "@/lib/crypto";

// D-10: 30 minutes idle, 7 days absolute.
export const SESSION_IDLE_MS = 30 * MINUTE;
export const SESSION_ABSOLUTE_MS = 7 * DAY;
export const SESSION_COOKIE = "ads_session";

export type SessionUser = {
  id: string;
  email: string;
  name: string | null;
  role: "customer" | "staff" | "admin";
  /** D-09 grants (staff only). Read from the database on every request, so a change applies at once. */
  permissions?: readonly string[];
};

export async function createSession(db: DB, userId: string): Promise<string> {
  const token = randomToken();
  const t = now();
  await db.insert(sessions).values({
    id: sha256(token),
    userId,
    createdAt: t,
    lastSeenAt: t,
    expiresAt: new Date(t.getTime() + SESSION_ABSOLUTE_MS),
  });
  return token;
}

/** Resolves a cookie token to its user, enforcing idle and absolute expiry. */
export async function readSession(db: DB, token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null;
  const id = sha256(token);
  const [row] = await db
    .select({ s: sessions, u: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id));
  if (!row) return null;
  const t = now();
  const idleExpired = t.getTime() - row.s.lastSeenAt.getTime() > SESSION_IDLE_MS;
  if (idleExpired || row.s.expiresAt <= t || row.u.deletedAt) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }
  await db.update(sessions).set({ lastSeenAt: t }).where(eq(sessions.id, id));
  return { id: row.u.id, email: row.u.email, name: row.u.name, role: row.u.role, permissions: row.u.role === "staff" ? row.u.permissions : [] };
}

export async function destroySession(db: DB, token: string | undefined | null): Promise<void> {
  if (!token) return;
  await db.delete(sessions).where(eq(sessions.id, sha256(token)));
}

export async function destroyAllSessions(db: DB, userId: string): Promise<void> {
  await db.delete(sessions).where(and(eq(sessions.userId, userId)));
}
