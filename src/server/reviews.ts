import { and, asc, avg, count, desc, eq, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { bookings, reviews, users } from "@/db/schema";
import { now } from "@/lib/clock";
import { audit } from "@/lib/audit";

// FR-C11 / UC-11 (customer reviews), FR-A11 / UC-20 (moderation), FR-H5 (homepage section).

type Fail = { ok: false; error: string; errors?: Record<string, string> };
const MAX_TEXT = 1000;
const MAX_REPLY = 1000;

/**
 * FR-C11a: the rating must be a whole number from 1 to 5, checked here on the server (TC-042 sends
 * 0 and 6 in captured requests). A database check constraint backs it up.
 */
export function parseRating(raw: string): number | null {
  if (!/^\d$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return n >= 1 && n <= 5 ? n : null;
}

/** "Alex Perez" → "Alex P." The homepage shows no more than this (A-65). */
export function displayName(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "A customer";
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}

export async function reviewForBooking(db: DB, bookingId: string) {
  const [r] = await db.select().from(reviews).where(eq(reviews.bookingId, bookingId));
  return r ?? null;
}

/**
 * UC-11: the customer reviews their own Completed booking, once (FR-C11b, TC-043). Pending until
 * an admin approves it (TC-042 s2).
 */
export async function submitReview(db: DB, userId: string, bookingId: string, input: { rating: string; text: string }): Promise<{ ok: true } | Fail> {
  const rating = parseRating(input.rating);
  const text = input.text.replace(/\r\n/g, "\n").trim();
  const errors: Record<string, string> = {};
  if (rating === null) errors.rating = "Choose a rating from 1 to 5 stars.";
  if (text.length > MAX_TEXT) errors.text = "Keep the review under 1,000 characters.";
  if (Object.keys(errors).length) return { ok: false, error: Object.values(errors)[0], errors };
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) return { ok: false, error: "This booking no longer exists." };
  const [b] = await db.select().from(bookings).where(and(eq(bookings.id, bookingId), eq(bookings.customerId, userId)));
  if (!b) return { ok: false, error: "This booking no longer exists." };
  if (b.status !== "completed") return { ok: false, error: "You can review a booking once the job is completed." };
  const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
  // The unique index on booking_id makes a second review impossible even if two arrive together.
  const inserted = await db
    .insert(reviews)
    .values({ bookingId: b.id, customerId: userId, authorName: displayName(u?.name ?? null), rating: rating!, text, status: "pending", createdAt: now() })
    .onConflictDoNothing({ target: reviews.bookingId })
    .returning({ id: reviews.id });
  if (!inserted.length) return { ok: false, error: "You've already reviewed this booking." };
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------
// Moderation (FR-A11, UC-20, TC-005).

export const REVIEW_STATUS_LABEL: Record<string, string> = { pending: "Waiting for approval", approved: "Shown on the homepage", hidden: "Hidden" };

export async function listReviewsAdmin(db: DB, filter: "all" | "pending" | "approved" | "hidden" = "all") {
  const rows = await db
    .select({ r: reviews, ref: bookings.ref, serviceName: bookings.serviceName, date: bookings.date, email: users.email, name: users.name })
    .from(reviews)
    .innerJoin(bookings, eq(bookings.id, reviews.bookingId))
    .leftJoin(users, eq(users.id, reviews.customerId))
    .where(filter === "all" ? undefined : eq(reviews.status, filter))
    // Waiting ones first, then newest.
    .orderBy(sql`case when ${reviews.status} = 'pending' then 0 else 1 end`, desc(reviews.createdAt))
    .limit(300);
  return rows.map((x) => ({ ...x.r, ref: x.ref, serviceName: x.serviceName, date: x.date, customer: x.name || x.email || "" }));
}

export async function moderateReview(
  db: DB,
  actorId: string,
  id: string,
  action: "approve" | "hide" | "reply",
  reply = "",
): Promise<{ ok: true } | Fail> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "This review no longer exists." };
  const [r] = await db.select().from(reviews).where(eq(reviews.id, id));
  if (!r) return { ok: false, error: "This review no longer exists." };
  if (action === "reply") {
    const text = reply.replace(/\r\n/g, "\n").trim();
    if (text.length > MAX_REPLY) return { ok: false, error: "Keep the reply under 1,000 characters.", errors: { reply: "Keep the reply under 1,000 characters." } };
    await db.update(reviews).set({ reply: text, moderatedAt: now(), moderatedBy: actorId }).where(eq(reviews.id, id));
    await audit(db, { actorId, action: "review.reply", entity: "review", entityId: id, summary: text ? "Reply to a review saved" : "Reply to a review removed", details: { from: r.reply, to: text } });
    return { ok: true };
  }
  const status = action === "approve" ? "approved" : "hidden";
  await db.update(reviews).set({ status, moderatedAt: now(), moderatedBy: actorId }).where(eq(reviews.id, id));
  await audit(db, { actorId, action: `review.${action}`, entity: "review", entityId: id, summary: `Review (${r.rating} stars) ${status === "approved" ? "approved" : "hidden"}` });
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------
// Homepage (FR-H5, D-28) and the admin overview's average rating.

export async function approvedReviews(db: DB, limit = 12) {
  return db
    .select({ id: reviews.id, authorName: reviews.authorName, rating: reviews.rating, text: reviews.text, reply: reviews.reply, createdAt: reviews.createdAt })
    .from(reviews)
    .where(eq(reviews.status, "approved"))
    .orderBy(desc(reviews.createdAt), asc(reviews.id))
    .limit(limit);
}

/** Average and count of approved reviews; null average when there are none. */
export async function ratingSummary(db: DB): Promise<{ average: number | null; count: number }> {
  const [r] = await db.select({ a: avg(reviews.rating), n: count() }).from(reviews).where(eq(reviews.status, "approved"));
  const n = Number(r?.n ?? 0);
  return { average: n ? Math.round(Number(r.a) * 10) / 10 : null, count: n };
}
