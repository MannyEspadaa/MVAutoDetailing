import { and, eq, isNull, gt, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { authTokens } from "@/db/schema";
import { now, HOUR, DAY } from "@/lib/clock";
import { randomToken, sha256 } from "@/lib/crypto";

export type TokenKind = "verify_email" | "reset_password" | "set_password" | "change_email";

const TTL: Record<TokenKind, number> = {
  verify_email: DAY,
  reset_password: HOUR,
  set_password: 3 * DAY, // staff invitation (FR-A6, assumption A-19)
  change_email: DAY,
};

export function tokenTtlMs(kind: TokenKind): number {
  return TTL[kind];
}

export async function issueToken(db: DB, userId: string, kind: TokenKind, payload?: string): Promise<string> {
  const token = randomToken();
  const t = now();
  await db.insert(authTokens).values({
    userId,
    kind,
    tokenHash: sha256(token),
    payload: payload ?? null,
    createdAt: t,
    expiresAt: new Date(t.getTime() + TTL[kind]),
  });
  return token;
}

/** Marks a valid token used and returns its user id and payload; null if missing, used, expired or of another kind. */
export async function consumeTokenWithPayload(
  db: DB,
  token: string,
  kinds: TokenKind | TokenKind[],
): Promise<{ userId: string; payload: string | null } | null> {
  if (!token) return null;
  const t = now();
  const list = Array.isArray(kinds) ? kinds : [kinds];
  const rows = await db
    .update(authTokens)
    .set({ usedAt: t })
    .where(and(eq(authTokens.tokenHash, sha256(token)), inArray(authTokens.kind, list), isNull(authTokens.usedAt), gt(authTokens.expiresAt, t)))
    .returning({ userId: authTokens.userId, payload: authTokens.payload });
  return rows[0] ?? null;
}

/** Voids every unused link of the given kinds for a user (account removed, email changed). */
export async function voidTokens(db: DB, userId: string, kinds: TokenKind[]): Promise<void> {
  await db
    .update(authTokens)
    .set({ usedAt: now() })
    .where(and(eq(authTokens.userId, userId), inArray(authTokens.kind, kinds), isNull(authTokens.usedAt)));
}

export async function consumeToken(db: DB, token: string, kinds: TokenKind | TokenKind[]): Promise<string | null> {
  return (await consumeTokenWithPayload(db, token, kinds))?.userId ?? null;
}
