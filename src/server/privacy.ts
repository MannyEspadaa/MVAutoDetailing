import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { DB } from "@/db";
import {
  authTokens,
  bookings,
  customerNotes,
  holds,

  notifications,
  outbox,
  payments,
  reviews,
  savedCards,
  sessions,
  users,
  vehicles,
} from "@/db/schema";
import { now } from "@/lib/clock";
import { audit } from "@/lib/audit";
import { verifyPassword } from "@/lib/auth/password";
import { discardMedia } from "@/lib/media";
import { STATUS_LABEL } from "@/server/booking/service";

// FR-C16 / NFR-11c (TC-046): a customer downloads their data and deletes their account.

/** Everything the system holds about the customer, as one JSON document (FR-C16a). */
export async function exportPersonalData(db: DB, userId: string) {
  const [u] = await db.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
  if (!u) return null;
  const [cars, bks, cards, revs, notes] = await Promise.all([
    db.select().from(vehicles).where(eq(vehicles.ownerId, userId)).orderBy(asc(vehicles.createdAt)),
    db.select().from(bookings).where(eq(bookings.customerId, userId)).orderBy(asc(bookings.date), asc(bookings.startMin)),
    db.select().from(savedCards).where(eq(savedCards.userId, userId)),
    db.select().from(reviews).where(eq(reviews.customerId, userId)),
    db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(asc(notifications.createdAt)),
  ]);
  const pays = bks.length ? await db.select().from(payments).where(inArray(payments.bookingId, bks.map((b) => b.id))).orderBy(asc(payments.createdAt)) : [];
  return {
    exportedAt: now().toISOString(),
    profile: {
      name: u.name,
      email: u.email,
      phone: u.phone,
      defaultAddress: u.defaultAddress,
      emailNotifications: u.notifyEmail,
      textNotifications: u.notifySms,
      createdAt: u.createdAt.toISOString(),
    },
    vehicles: cars.map((v) => ({ make: v.make, model: v.model, year: v.year, color: v.color, size: v.size, plate: v.plate, hasPhoto: !!v.photoMediaId, removedFromGarage: !!v.hiddenAt })),
    bookings: bks.map((b) => ({
      reference: b.ref,
      date: b.date,
      start: `${String(Math.floor(b.startMin / 60)).padStart(2, "0")}:${String(b.startMin % 60).padStart(2, "0")}`,
      status: STATUS_LABEL[b.status],
      service: b.serviceName,
      vehicle: b.vehicleLabel,
      location: b.location === "mobile" ? `Mobile: ${b.address ?? ""}` : "Shop drop-off",
      notes: b.notes,
      lines: b.price.lines.map((l) => ({ item: l.label, amount: l.cents / 100 })),
      tax: b.price.taxCents / 100,
      total: b.totalCents / 100,
      payments: pays
        .filter((p) => p.bookingId === b.id)
        .map((p) => ({ type: p.kind, amount: p.amountCents / 100, method: p.method, card: p.cardLast4 ? `${p.cardBrand ?? "card"} ending ${p.cardLast4}` : null, date: p.createdAt.toISOString() })),
    })),
    savedCards: cards.map((c) => ({ card: `${c.brand} ending ${c.last4}`, savedAt: c.createdAt.toISOString() })),
    reviews: revs.map((r) => ({ booking: bks.find((b) => b.id === r.bookingId)?.ref ?? null, rating: r.rating, text: r.text, status: r.status, reply: r.reply, createdAt: r.createdAt.toISOString() })),
    notifications: notes.map((n) => ({ kind: n.kind, subject: n.subject, emailed: n.status === "sent", date: n.createdAt.toISOString() })),
  };
}

/** Statuses that mean the work is still ahead; the account can't be deleted while one exists (A-80). */
const OPEN = ["booked", "confirmed", "in_progress", "ready"] as const;

/**
 * FR-C16b / D-15: the account is anonymised, not erased, so the business keeps its bookings and
 * payments. Sign-in stops at once (all sessions and links end; the email is replaced, so the
 * address is free to register again). Personal details, vehicles' plates and photos, saved cards,
 * notifications, admin notes about the customer and copies of emails sent to them are removed;
 * reviews stay, shown as "A customer".
 */
export async function deleteAccount(db: DB, userId: string, input: { password: string; confirm: boolean }): Promise<{ ok: true } | { ok: false; errors: Record<string, string> }> {
  const [u] = await db.select().from(users).where(and(eq(users.id, userId), eq(users.role, "customer"), isNull(users.deletedAt)));
  if (!u) return { ok: false, errors: { form: "This account no longer exists." } };
  const errors: Record<string, string> = {};
  if (!input.confirm) errors.confirm = "Tick the box to confirm.";
  if (!(await verifyPassword(u.passwordHash, input.password))) errors.password = "That password isn't right.";
  if (Object.keys(errors).length) return { ok: false, errors };
  const openRefs = (d: DB) =>
    d
      .select({ ref: bookings.ref })
      .from(bookings)
      .where(and(eq(bookings.customerId, userId), inArray(bookings.status, [...OPEN])))
      .then((rows) => rows.map((b) => b.ref));
  const refused = (refs: string[]) => ({
    ok: false as const,
    errors: { form: `You still have ${refs.length === 1 ? "a booking" : `${refs.length} bookings`} that isn't finished (${refs.join(", ")}). Cancel ${refs.length === 1 ? "it" : "them"} first, or call us, and then delete your account.` },
  });
  const open = await openRefs(db);
  if (open.length) return refused(open);

  const photos = await db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const [locked] = await t.select({ id: users.id }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).for("update");
    if (!locked) return null;
    // Review F-6: checked again under the lock, so a booking made a moment ago isn't left on an anonymous account.
    const late = await openRefs(t);
    if (late.length) return { open: late };
    const cars = await t.select({ id: vehicles.id, photo: vehicles.photoMediaId }).from(vehicles).where(eq(vehicles.ownerId, userId));
    await t
      .update(users)
      .set({ email: `deleted-${userId}@deleted.invalid`, name: null, phone: null, defaultAddress: null, passwordHash: null, notifyEmail: false, notifySms: false, emailVerifiedAt: null, permissions: [], deletedAt: now() })
      .where(eq(users.id, userId));
    await t.update(vehicles).set({ plate: "", photoMediaId: null, hiddenAt: now(), updatedAt: now() }).where(eq(vehicles.ownerId, userId));
    await t.delete(sessions).where(eq(sessions.userId, userId));
    await t.delete(authTokens).where(eq(authTokens.userId, userId));
    await t.delete(holds).where(eq(holds.userId, userId));
    await t.delete(savedCards).where(eq(savedCards.userId, userId));
    await t.delete(notifications).where(eq(notifications.userId, userId));
    await t.delete(customerNotes).where(eq(customerNotes.customerId, userId));
    await t.delete(outbox).where(and(eq(outbox.userId, userId), eq(outbox.status, "pending")));
    await t.update(outbox).set({ toAddress: `deleted-${userId}@deleted.invalid`, subject: "[removed: account deleted]", body: "[removed: account deleted]" }).where(eq(outbox.userId, userId));
    await t.update(reviews).set({ authorName: "A customer" }).where(eq(reviews.customerId, userId));
    await audit(t, { actorId: userId, action: "account.deleted", entity: "user", entityId: userId, summary: "Customer deleted their account (anonymised; bookings and payments kept)" });
    return cars.map((c) => c.photo).filter(Boolean) as string[];
  });
  if (photos === null) return { ok: false, errors: { form: "This account no longer exists." } };
  if ("open" in photos) return refused(photos.open);
  for (const id of photos) await discardMedia(db, id);
  return { ok: true };
}
