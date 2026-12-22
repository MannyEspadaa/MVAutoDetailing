import { eq, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { rateLimits } from "@/db/schema";
import { now, MINUTE } from "@/lib/clock";

// D-10 (approved defaults), plus F-6 send limits for account emails.
export const LIMITS = {
  signInAccount: { max: 5, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  signInIp: { max: 20, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  bookingHoldIp: { max: 10, windowMs: 60 * MINUTE, lockMs: 60 * MINUTE },
  accountEmail: { max: 3, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
} as const;

export type Limit = { max: number; windowMs: number; lockMs: number };

export type Reservation = { allowed: boolean; count: number; lockedUntil: Date | null };

/**
 * Atomically counts one attempt for `key` and says whether it may proceed.
 * One INSERT … ON CONFLICT DO UPDATE statement: concurrent callers serialize on the row,
 * so N parallel requests get counts 1..N and only the first `max` are allowed (review F-2).
 * The window restarts once it has passed, or once an expired lock has run out.
 */
export async function reserve(db: DB, key: string, limit: Limit): Promise<Reservation> {
  const t = now();
  const windowStart = new Date(t.getTime() - limit.windowMs);
  const res = await db.execute<{ count: number; locked_until: Date | string | null }>(sql`
    INSERT INTO rate_limits (key, window_start, count, locked_until)
    VALUES (${key}, ${t}, 1, NULL)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE
        WHEN rate_limits.locked_until IS NOT NULL AND rate_limits.locked_until <= ${t} THEN 1
        WHEN rate_limits.locked_until IS NULL AND rate_limits.window_start <= ${windowStart} THEN 1
        ELSE rate_limits.count + 1 END,
      window_start = CASE
        WHEN rate_limits.locked_until IS NOT NULL AND rate_limits.locked_until <= ${t} THEN ${t}
        WHEN rate_limits.locked_until IS NULL AND rate_limits.window_start <= ${windowStart} THEN ${t}
        ELSE rate_limits.window_start END,
      locked_until = CASE
        WHEN rate_limits.locked_until IS NOT NULL AND rate_limits.locked_until <= ${t} THEN NULL
        ELSE rate_limits.locked_until END
    RETURNING count, locked_until
  `);
  const row = (res as unknown as { rows: { count: number; locked_until: Date | string | null }[] }).rows[0];
  const lockedUntil = row.locked_until ? new Date(row.locked_until) : null;
  const locked = !!lockedUntil && lockedUntil > t;
  return { allowed: !locked && Number(row.count) <= limit.max, count: Number(row.count), lockedUntil: locked ? lockedUntil : null };
}

/** Starts the lockout once the key has used up its allowance. */
export async function lockIfExhausted(db: DB, key: string, limit: Limit): Promise<void> {
  const t = now();
  await db.execute(sql`
    UPDATE rate_limits SET locked_until = ${new Date(t.getTime() + limit.lockMs)}
    WHERE key = ${key} AND count >= ${limit.max}
      AND (locked_until IS NULL OR locked_until <= ${t})
  `);
}

/** Returns the lockout end if the key is locked now, otherwise null. */
export async function lockedUntil(db: DB, key: string): Promise<Date | null> {
  const [row] = await db.select().from(rateLimits).where(eq(rateLimits.key, key));
  if (row?.lockedUntil && row.lockedUntil > now()) return row.lockedUntil;
  return null;
}

export async function clear(db: DB, key: string): Promise<void> {
  await db.delete(rateLimits).where(eq(rateLimits.key, key));
}
