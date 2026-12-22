import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db";
import { users, authTokens, bookings } from "@/db/schema";
import { sha256 } from "@/lib/crypto";
import { now } from "@/lib/clock";
import { hashPassword, verifyPassword, passwordProblem, burnPasswordCheck } from "@/lib/auth/password";
import { issueToken, consumeToken } from "@/lib/auth/tokens";
import { createSession, destroyAllSessions } from "@/lib/auth/session";
import { LIMITS, reserve, lockIfExhausted, lockedUntil, clear } from "@/lib/auth/rate-limit";
import { sendEmail, appUrl } from "@/lib/notify/outbox";
import { getSetting } from "@/lib/settings";
import type { Role } from "@/lib/auth/policy";

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email());

export type FieldErrors = Partial<Record<"name" | "email" | "password" | "form", string>>;
export type Result<T = object> = ({ ok: true } & T) | { ok: false; errors: FieldErrors };

function parseEmail(raw: unknown): string | null {
  const r = emailSchema.safeParse(raw ?? "");
  return r.success ? r.data : null;
}

async function findActiveUser(db: DB, email: string) {
  const [u] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, email), isNull(users.deletedAt)));
  return u ?? null;
}

/** F-6: at most 3 account emails of one kind per address per 15 minutes; extra requests send nothing. */
async function mayEmail(db: DB, kind: string, email: string): Promise<boolean> {
  return (await reserve(db, `mail:${kind}:${email}`, LIMITS.accountEmail)).allowed;
}

async function sendVerification(db: DB, userId: string, email: string): Promise<void> {
  if (!(await mayEmail(db, "verify_email", email))) return;
  const token = await issueToken(db, userId, "verify_email");
  const business = await getSetting(db, "businessName");
  await sendEmail(db, {
    to: email,
    userId,
    template: "verify_email",
    subject: `Verify your email for ${business}`,
    body: `Confirm your email address to finish setting up your account:\n${appUrl(`/verify?token=${token}`)}\n\nThe link works for 24 hours.`,
  });
}

/** UC-04 / FR-C1: register with email and password; a verification email is sent. */
export async function register(
  db: DB,
  input: { name?: string; email: string; password: string },
): Promise<Result> {
  const errors: FieldErrors = {};
  const email = parseEmail(input.email);
  if (!email) errors.email = "Enter a valid email address.";
  const pw = passwordProblem(input.password ?? "");
  if (pw) errors.password = pw;
  const name = input.name?.trim() || null;
  if (name && name.length > 120) errors.name = "Name is too long.";
  if (Object.keys(errors).length) return { ok: false, errors };

  if (await findActiveUser(db, email!)) {
    return { ok: false, errors: { email: "An account with this email already exists. Sign in or reset your password." } };
  }
  const passwordHash = await hashPassword(input.password);
  let userId: string;
  try {
    const [row] = await db
      .insert(users)
      .values({ email: email!, name, passwordHash, role: "customer", createdAt: now() })
      .returning({ id: users.id });
    userId = row.id;
  } catch {
    // Unique index on email: a concurrent registration won the race.
    return { ok: false, errors: { email: "An account with this email already exists. Sign in or reset your password." } };
  }
  await sendVerification(db, userId, email!);
  return { ok: true };
}

/**
 * FR-C1: email verification link. "already" covers a link that was used before (for example
 * by a mail scanner) when the account is in fact verified (review F-8).
 */
export async function verifyEmail(db: DB, token: string): Promise<"verified" | "already" | "invalid"> {
  if (!token) return "invalid";
  const userId = await consumeToken(db, token, "verify_email");
  if (userId) {
    await db.update(users).set({ emailVerifiedAt: now() }).where(eq(users.id, userId));
    return "verified";
  }
  const [row] = await db
    .select({ verifiedAt: users.emailVerifiedAt })
    .from(authTokens)
    .innerJoin(users, eq(users.id, authTokens.userId))
    .where(and(eq(authTokens.tokenHash, sha256(token)), eq(authTokens.kind, "verify_email")));
  return row?.verifiedAt ? "already" : "invalid";
}

export type SignInResult =
  | { ok: true; token: string; role: Role }
  | { ok: false; code: "invalid" | "locked" | "unverified"; message: string };

const INVALID = "Email or password is incorrect.";

function lockedResult(until: Date | null): SignInResult {
  const ms = (until?.getTime() ?? now().getTime() + 15 * 60_000) - now().getTime();
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return { ok: false, code: "locked", message: `Too many sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
}

/** UC-05 / FR-C1 sign-in with NFR-5 rate limiting (D-10). */
export async function signIn(
  db: DB,
  input: { email: string; password: string; ip: string | null },
): Promise<SignInResult> {
  const email = parseEmail(input.email) ?? String(input.email ?? "").trim().toLowerCase();
  const accountKey = `signin:account:${email}`;
  const ipKey = input.ip ? `signin:ip:${input.ip}` : null;

  // Count the attempt before any password check, atomically (review F-2).
  if (ipKey) {
    const ipRes = await reserve(db, ipKey, LIMITS.signInIp);
    if (ipRes.count >= LIMITS.signInIp.max) await lockIfExhausted(db, ipKey, LIMITS.signInIp);
    if (!ipRes.allowed) return lockedResult(ipRes.lockedUntil ?? (await lockedUntil(db, ipKey)));
  }
  const acct = await reserve(db, accountKey, LIMITS.signInAccount);
  if (!acct.allowed) return lockedResult(acct.lockedUntil ?? (await lockedUntil(db, accountKey)));

  const fail = async (): Promise<SignInResult> => {
    await lockIfExhausted(db, accountKey, LIMITS.signInAccount);
    return { ok: false, code: "invalid", message: INVALID };
  };

  const user = await findActiveUser(db, email);
  if (!user) {
    await burnPasswordCheck(input.password ?? "");
    return fail();
  }
  const good = await verifyPassword(user.passwordHash, input.password ?? "");
  if (!good) return fail();
  if (!user.emailVerifiedAt) {
    await sendVerification(db, user.id, user.email);
    return {
      ok: false,
      code: "unverified",
      message: "Please verify your email first. We have sent you a new verification link.",
    };
  }
  await clear(db, accountKey);
  const token = await createSession(db, user.id);
  return { ok: true, token, role: user.role };
}

/** UC-05: request a reset link. Always reports success so it can't be used to test which emails exist. */
export async function requestPasswordReset(db: DB, rawEmail: string): Promise<void> {
  const email = parseEmail(rawEmail);
  if (!email) return;
  const user = await findActiveUser(db, email);
  if (!user) return;
  if (!(await mayEmail(db, "reset_password", email))) return;
  const token = await issueToken(db, user.id, "reset_password");
  const business = await getSetting(db, "businessName");
  await sendEmail(db, {
    to: user.email,
    userId: user.id,
    template: "reset_password",
    subject: `Reset your ${business} password`,
    body: `Use this link to choose a new password:\n${appUrl(`/reset-password?token=${token}`)}\n\nThe link works for 1 hour. If you didn't ask for this, ignore this email.`,
  });
}

/**
 * UC-05: set a new password from a reset link, or from a staff invitation link (FR-A6, A-19).
 * Signs out every existing session. Using a link sent to the address also proves the address,
 * so an unverified account becomes verified.
 */
export async function resetPassword(db: DB, token: string, password: string): Promise<Result> {
  const pw = passwordProblem(password ?? "");
  if (pw) return { ok: false, errors: { password: pw } };
  const userId = await consumeToken(db, token, ["reset_password", "set_password"]);
  if (!userId) return { ok: false, errors: { form: "This link is invalid or has expired. Request a new one." } };
  const [u] = await db.select({ v: users.emailVerifiedAt, deletedAt: users.deletedAt }).from(users).where(eq(users.id, userId));
  // Review P3 F-1: a removed account's leftover links do nothing.
  if (!u || u.deletedAt) return { ok: false, errors: { form: "This link is invalid or has expired. Request a new one." } };
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(password), ...(u && !u.v ? { emailVerifiedAt: now() } : {}) })
    .where(eq(users.id, userId));
  await destroyAllSessions(db, userId);
  // FR-H13b: the link proved the address, so bookings made as a guest with it join the account.
  const [owner] = await db.select({ email: users.email, role: users.role }).from(users).where(eq(users.id, userId));
  if (owner?.role === "customer")
    await db.update(bookings).set({ customerId: userId, guestOwnerKey: null }).where(and(isNull(bookings.customerId), eq(bookings.guestEmail, owner.email)));
  await clear(db, `signin:account:${(await db.select({ e: users.email }).from(users).where(eq(users.id, userId)))[0]?.e}`);
  return { ok: true };
}
