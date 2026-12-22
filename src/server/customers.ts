import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, or } from "drizzle-orm";
import type { DB } from "@/db";
import { bookings, customerNotes, users, vehicles } from "@/db/schema";
import { now } from "@/lib/clock";
import { audit } from "@/lib/audit";
import { paidByBooking } from "@/server/booking/admin";

/** FR-A8: customer list with a search on name, email or phone. */
export async function listCustomers(db: DB, q: string) {
  const term = q.trim().slice(0, 80);
  // Review L-2: unfinished guest-account offers (no password yet) aren't customer accounts.
  const conds = [eq(users.role, "customer"), isNull(users.deletedAt), isNotNull(users.passwordHash)];
  if (term) {
    const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(users.name, like), ilike(users.email, like), ilike(users.phone, like))!);
  }
  return db.select({ id: users.id, name: users.name, email: users.email, phone: users.phone, createdAt: users.createdAt }).from(users).where(and(...conds)).orderBy(asc(users.email)).limit(200);
}

/**
 * FR-A8 / TC-064: contact details, vehicles (removed ones marked), bookings, total spend and
 * notes. Total spend is money actually received across the customer's bookings (deposits and
 * balances, less refunds).
 */
export async function customerRecord(db: DB, id: string) {
  const [u] = await db.select().from(users).where(and(eq(users.id, id), eq(users.role, "customer")));
  if (!u) return null;
  const [cars, rows, notes] = await Promise.all([
    db.select().from(vehicles).where(eq(vehicles.ownerId, id)).orderBy(asc(vehicles.createdAt)),
    db.select().from(bookings).where(eq(bookings.customerId, id)).orderBy(desc(bookings.startsAt)),
    db.select().from(customerNotes).where(eq(customerNotes.customerId, id)).orderBy(desc(customerNotes.createdAt)),
  ]);
  const paid = await paidByBooking(db, rows.map((r) => r.id));
  const authors = notes.length ? await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, notes.map((n) => n.authorId).filter(Boolean) as string[])) : [];
  return {
    user: u,
    vehicles: cars,
    bookings: rows.map((r) => ({ ...r, paidCents: paid.get(r.id) ?? 0 })),
    totalSpendCents: [...paid.values()].reduce((a, b) => a + b, 0),
    notes: notes.map((n) => {
      const a = authors.find((x) => x.id === n.authorId);
      return { ...n, author: a ? a.name || a.email : "" };
    }),
  };
}

export async function addCustomerNote(db: DB, actorId: string, customerId: string, body: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const text = body.trim();
  if (!text) return { ok: false, error: "Write the note first." };
  if (text.length > 2000) return { ok: false, error: "Keep the note under 2,000 characters." };
  const [u] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, customerId), eq(users.role, "customer")));
  if (!u) return { ok: false, error: "This customer no longer exists." };
  await db.insert(customerNotes).values({ customerId, body: text, authorId: actorId, createdAt: now() });
  await audit(db, { actorId, action: "customer.note_add", entity: "customer", entityId: customerId, summary: `Customer note added: "${text.slice(0, 80)}"` });
  return { ok: true };
}

export async function removeCustomerNote(db: DB, actorId: string, noteId: string): Promise<void> {
  const [n] = await db.delete(customerNotes).where(eq(customerNotes.id, noteId)).returning();
  if (n) await audit(db, { actorId, action: "customer.note_remove", entity: "customer", entityId: n.customerId, summary: `Customer note removed: "${n.body.slice(0, 80)}"` });
}
