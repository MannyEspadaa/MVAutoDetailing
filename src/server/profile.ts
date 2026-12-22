import { and, eq, isNull, ne } from "drizzle-orm";
import type { DB } from "@/db";
import { users } from "@/db/schema";
import { emailSchema } from "@/server/accounts";
import { issueToken, consumeTokenWithPayload, voidTokens } from "@/lib/auth/tokens";
import { LIMITS, reserve } from "@/lib/auth/rate-limit";
import { appUrl, sendEmail } from "@/lib/notify/outbox";
import { getSetting } from "@/lib/settings";

export type Errors = Record<string, string>;
type Result = { ok: true } | { ok: false; errors: Errors };

export const PHONE = /^\+?[0-9 ()\-.]{7,25}$/;

export async function getProfile(db: DB, userId: string) {
  const [u] = await db
    .select({ name: users.name, email: users.email, phone: users.phone, defaultAddress: users.defaultAddress, notifyEmail: users.notifyEmail, notifySms: users.notifySms })
    .from(users)
    .where(eq(users.id, userId));
  return u ?? null;
}

export type ProfileInput = { name: string; phone: string; defaultAddress: string; notifyEmail: boolean; notifySms: boolean };

/** FR-C2: name, phone, default address for mobile service, notification preferences. */
export async function saveProfile(db: DB, userId: string, input: ProfileInput): Promise<Result> {
  const errors: Errors = {};
  const name = input.name.trim();
  if (name.length > 80) errors.name = "Keep your name under 80 characters.";
  const phone = input.phone.trim();
  if (phone && !PHONE.test(phone)) errors.phone = "Enter a phone number using digits, spaces and an optional leading +, for example +1 555 0103.";
  const address = input.defaultAddress.trim();
  if (address.length > 200) errors.defaultAddress = "Keep the address under 200 characters.";
  if (Object.keys(errors).length) return { ok: false, errors };
  await db
    .update(users)
    .set({ name: name || null, phone: phone || null, defaultAddress: address || null, notifyEmail: input.notifyEmail, notifySms: input.notifySms })
    .where(eq(users.id, userId));
  return { ok: true };
}

/**
 * FR-C2 email change: the new address must be confirmed by a link sent to it (A-20). The account
 * keeps its current address until then. Silent when the address is already taken, so this can't be
 * used to find out which addresses have accounts.
 */
export async function requestEmailChange(db: DB, userId: string, rawEmail: string): Promise<Result> {
  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) return { ok: false, errors: { newEmail: "Enter a valid email address." } };
  const email = parsed.data;
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
  if (!me) return { ok: false, errors: { newEmail: "Your account wasn't found." } };
  if (me.email === email) return { ok: false, errors: { newEmail: "That's already your email address." } };
  const [taken] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, userId)));
  if (taken) return { ok: true };
  if (!(await reserve(db, `mail:change_email:${email}`, LIMITS.accountEmail)).allowed) return { ok: true };
  const token = await issueToken(db, userId, "change_email", email);
  const business = await getSetting(db, "businessName");
  await sendEmail(db, {
    to: email,
    userId,
    template: "change_email",
    subject: `Confirm your new email for ${business}`,
    body: `Confirm this address for your ${business} account:\n${appUrl(`/confirm-email?token=${token}`)}\n\nThe link works for 24 hours. Your old address stays in use until you confirm.`,
  });
  return { ok: true };
}

export async function confirmEmailChange(db: DB, token: string): Promise<"changed" | "taken" | "invalid"> {
  const t = await consumeTokenWithPayload(db, token, "change_email");
  if (!t?.payload) return "invalid";
  const [taken] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, t.payload), ne(users.id, t.userId)));
  if (taken) return "taken";
  const rows = await db.update(users).set({ email: t.payload }).where(and(eq(users.id, t.userId), isNull(users.deletedAt))).returning({ id: users.id });
  if (!rows.length) return "invalid";
  // Review P3 F-2: links already sent to the old address stop working.
  await voidTokens(db, t.userId, ["verify_email", "reset_password", "change_email"]);
  return "changed";
}
