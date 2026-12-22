import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, ne, or } from "drizzle-orm";
import type { DB } from "@/db";
import { bookingDays, bookings, fakeProviderSessions, holds, payments, savedCards, users, vehicles, type PriceSnapshot } from "@/db/schema";
import { now, MINUTE, HOUR } from "@/lib/clock";
import { randomToken } from "@/lib/crypto";
import { getSettings } from "@/lib/settings";
import { formatDate, isIsoDate, localParts, localToInstant, minutesToTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { scheduleJob, cancelJob } from "@/lib/jobs";
import { appUrl, sendEmail } from "@/lib/notify/outbox";
import { emailSchema } from "@/server/accounts";
import { PHONE } from "@/server/profile";
import { listPublicServices, SIZE_LABEL, VEHICLE_SIZES, type VehicleSize } from "@/server/catalog";
import { isOffered, SLOT_STEP_MIN } from "./availability";
import { quote } from "./pricing";
import { sendTemplate } from "./notices";
import { paymentProvider, providerByName } from "@/server/payments";
import { LIMITS, lockIfExhausted, reserve } from "@/lib/auth/rate-limit";

export const HOLD_MS = 10 * MINUTE; // UC-07 step 6
export type Errors = Record<string, string>;
export type Owner = { key: string; userId: string | null };

export const STATUS_LABEL: Record<string, string> = {
  booked: "Booked",
  confirmed: "Confirmed",
  in_progress: "In progress",
  ready: "Ready for pickup",
  completed: "Completed",
  cancelled: "Cancelled",
};

export type HoldInput = {
  serviceId: string;
  addOnIds: string[];
  vehicleId: string | null;
  make: string;
  model: string;
  year: string;
  size: string;
  location: string;
  address: string;
  zip: string;
  date: string;
  startMin: number;
  notes: string;
};

/** UC-07 steps 2–6: checks the choices and holds the slot for 10 minutes. */
export async function createHold(db: DB, owner: Owner, input: HoldInput, ip: string | null = null): Promise<{ ok: true; id: string } | { ok: false; errors: Errors }> {
  // NFR-5c / D-10: at most 10 hold attempts per IP per hour, counted only when the client IP is
  // trustworthy (D-26).
  if (ip) {
    const key = `hold:ip:${ip}`;
    const r = await reserve(db, key, LIMITS.bookingHoldIp);
    if (!r.allowed) {
      await lockIfExhausted(db, key, LIMITS.bookingHoldIp);
      return { ok: false, errors: { time: "Too many booking attempts. Please try again in an hour, or call us." } };
    }
  }
  const errors: Errors = {};
  const s = await getSettings(db, ["taxRateBps", "depositCents", "mobileOffered", "serviceAreaZips", "timeZone"]);

  // Step 2: a saved vehicle (signed in) or make, model and size.
  let size: VehicleSize | null = null;
  let vehicleLabel = "";
  let vehicleId: string | null = null;
  if (input.vehicleId) {
    const [v] = owner.userId
      ? await db.select().from(vehicles).where(and(eq(vehicles.id, input.vehicleId), eq(vehicles.ownerId, owner.userId), isNull(vehicles.hiddenAt)))
      : [];
    if (!v) errors.vehicle = "Choose one of your vehicles, or enter the vehicle's details.";
    else {
      size = v.size;
      vehicleId = v.id;
      vehicleLabel = `${v.year} ${v.make} ${v.model}`;
    }
  } else {
    const make = input.make.trim();
    const model = input.model.trim();
    const year = input.year.trim();
    if (!make || make.length > 40) errors.make = "Enter the vehicle's make.";
    if (!model || model.length > 40) errors.model = "Enter the vehicle's model.";
    if (year && !/^\d{4}$/.test(year)) errors.year = "Enter a 4-digit year, or leave it blank.";
    size = (VEHICLE_SIZES as readonly string[]).includes(input.size) ? (input.size as VehicleSize) : null;
    if (!size) errors.size = "Choose the vehicle size.";
    vehicleLabel = [year, make, model].filter(Boolean).join(" ");
  }

  // Step 3: service and add-ons, priced for the size.
  const service = (await listPublicServices(db)).find((x) => x.id === input.serviceId);
  if (!service) errors.service = "Choose a service.";
  let q: ReturnType<typeof quote> | null = null;
  if (service && size) {
    q = quote(service, size, input.addOnIds, s);
    if (!q.ok) errors.addOns = q.error;
  }

  // Step 4: shop drop-off, or mobile with an address (FR-C4b) inside the service area (D-11).
  const location = input.location === "mobile" ? "mobile" : input.location === "shop" ? "shop" : null;
  let address: string | null = null;
  if (!location) errors.location = "Choose shop drop-off or mobile service.";
  if (location === "mobile") {
    if (!s.mobileOffered) errors.location = "Mobile service isn't offered.";
    address = input.address.trim();
    if (address.length < 5) errors.address = "Enter the address where we should come.";
    else if (address.length > 200) errors.address = "Keep the address under 200 characters.";
    if (s.serviceAreaZips.length) {
      const zip = input.zip.trim().toUpperCase();
      if (!zip) errors.zip = "Enter the ZIP or postcode.";
      else if (!s.serviceAreaZips.includes(zip)) errors.zip = "Sorry, that address is outside our mobile service area. Choose shop drop-off, or call us.";
      else address = `${address} ${zip}`;
    }
  }
  const notes = input.notes.trim();
  if (notes.length > 1000) errors.notes = "Keep notes under 1,000 characters.";
  if (!isIsoDate(input.date) || !Number.isInteger(input.startMin) || input.startMin % SLOT_STEP_MIN !== 0) errors.time = "Choose a date and time.";
  if (Object.keys(errors).length || !q?.ok || !service || !size || !location) return { ok: false, errors };

  const { snapshot, durationMin, addOnIds } = q.quote;
  const t = now();
  // NFR-8: decisions for one date are serialised on that date's row, so two customers can't both
  // take the last place in a slot (TC-022).
  const result = await db.transaction(async (tx) => {
    await tx.insert(bookingDays).values({ date: input.date }).onConflictDoNothing();
    await tx.select().from(bookingDays).where(eq(bookingDays.date, input.date)).for("update");
    // Picking a new time releases this customer's earlier hold.
    await tx.delete(holds).where(eq(holds.ownerKey, owner.key));
    if (!(await isOffered(tx as unknown as DB, input.date, input.startMin, durationMin, owner.key))) return null;
    const [row] = await tx
      .insert(holds)
      .values({
        ownerKey: owner.key,
        userId: owner.userId,
        serviceId: service.id,
        serviceName: service.name,
        addOnIds,
        size,
        vehicleId,
        vehicleLabel,
        date: input.date,
        startMin: input.startMin,
        durationMin,
        startsAt: localToInstant(input.date, input.startMin, s.timeZone),
        location,
        address,
        notes,
        price: snapshot,
        expiresAt: new Date(t.getTime() + HOLD_MS),
        createdAt: t,
      })
      .returning({ id: holds.id });
    return row.id;
  });
  if (!result) return { ok: false, errors: { time: "Sorry, that time is no longer available. Pick another time." } };
  return { ok: true, id: result };
}

export async function getHold(db: DB, owner: Owner, id: string) {
  const [h] = await db.select().from(holds).where(and(eq(holds.id, id), eq(holds.ownerKey, owner.key)));
  return h ?? null;
}

export function holdActive(h: { expiresAt: Date }): boolean {
  return h.expiresAt > now();
}

export type GuestDetails = { name: string; email: string; phone: string };

/**
 * UC-07 step 7: starts the deposit payment for a hold. Guests give name, email and phone first
 * (alternate 7b). Returns the provider page to send the customer to, or the booking when no
 * deposit is due.
 */
export async function startCheckout(
  db: DB,
  owner: Owner,
  holdId: string,
  input: { guest: GuestDetails | null; saveCard: boolean },
): Promise<{ ok: true; redirect: string } | { ok: false; errors: Errors; expired?: boolean }> {
  const h = await getHold(db, owner, holdId);
  if (!h || !holdActive(h)) return { ok: false, expired: true, errors: { form: "Your hold on this time has run out. Pick a time again." } };
  let email: string | null = null;
  if (!owner.userId) {
    const errors: Errors = {};
    const g = input.guest ?? { name: "", email: "", phone: "" };
    if (!g.name.trim() || g.name.trim().length > 80) errors.guestName = "Enter your name.";
    const e = emailSchema.safeParse(g.email);
    if (!e.success) errors.guestEmail = "Enter a valid email address.";
    if (!PHONE.test(g.phone.trim())) errors.guestPhone = "Enter a phone number, for example +1 555 0101.";
    if (Object.keys(errors).length) return { ok: false, errors };
    email = e.data!;
    await db.update(holds).set({ guestName: g.name.trim(), guestEmail: email, guestPhone: g.phone.trim() }).where(eq(holds.id, h.id));
  } else {
    const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, owner.userId));
    email = u?.email ?? null;
  }
  if (h.price.depositCents === 0) {
    const b = await finalize(db, h.id, null);
    return b.ok ? { ok: true, redirect: `/book/confirmed/${b.bookingId}` } : { ok: false, expired: true, errors: { form: b.error } };
  }
  const provider = paymentProvider();
  if (!provider) return { ok: false, errors: { form: "Online payment isn't set up yet. Please call us to book." } };
  // Review L-1: only one live payment page per hold. An earlier one (Back, then Pay again) is
  // cancelled so it can't leave an authorisation that is never captured or released.
  if (h.providerSession) await providerByName(h.provider)?.cancel(db, h.providerSession);
  const { sessionId, url } = await provider.createCheckout(db, {
    amountCents: h.price.depositCents,
    description: `Deposit: ${h.serviceName}, ${formatDate(h.date)} ${minutesToTime(h.startMin)}`,
    returnUrl: appUrl(`/book/return?hold=${h.id}`),
    expiresAt: h.expiresAt,
    allowSaveCard: !!owner.userId && input.saveCard,
    customerEmail: email,
  });
  await db.update(holds).set({ provider: provider.name, providerSession: sessionId, saveCard: !!owner.userId && input.saveCard }).where(eq(holds.id, h.id));
  return { ok: true, redirect: url };
}

export type ReturnResult =
  | { kind: "booked"; bookingId: string }
  | { kind: "expired" }
  | { kind: "unpaid"; holdId: string }
  | { kind: "missing" };

/**
 * The customer is back from the provider. If the deposit was authorised and the hold is still
 * valid, the payment is captured and the booking created as Booked (UC-07 step 8). If the hold has
 * run out, the authorisation is voided, so no charge is made, and the slot is released (6a).
 */
export async function completeCheckout(db: DB, owner: Owner, holdId: string): Promise<ReturnResult> {
  const [existing] = await db.select({ id: bookings.id, customerId: bookings.customerId, guestOwnerKey: bookings.guestOwnerKey }).from(bookings).where(eq(bookings.id, holdId));
  if (existing) {
    const mine = existing.customerId ? owner.userId === existing.customerId : existing.guestOwnerKey === owner.key;
    return mine ? { kind: "booked", bookingId: existing.id } : { kind: "missing" };
  }
  const h = await getHold(db, owner, holdId);
  if (!h || !h.providerSession) return { kind: "missing" };
  const provider = providerByName(h.provider);
  if (!provider) return { kind: "missing" };
  const auth = await provider.getAuthorization(db, h.providerSession);
  if (auth.status === "open") return holdActive(h) ? { kind: "unpaid", holdId: h.id } : release(db, h.id);
  if (auth.status !== "authorized" || auth.amountCents !== h.price.depositCents) {
    return holdActive(h) ? { kind: "unpaid", holdId: h.id } : release(db, h.id);
  }
  if (!holdActive(h)) {
    await provider.void(db, h.providerSession);
    return release(db, h.id);
  }
  const r = await finalize(db, h.id, { provider: provider.name, sessionId: h.providerSession, auth });
  if (!r.ok) {
    // Review L-2: a simultaneous return may have just booked this hold; show that booking.
    const [done] = await db.select({ id: bookings.id }).from(bookings).where(eq(bookings.id, holdId));
    if (done) return { kind: "booked", bookingId: done.id };
    await provider.void(db, h.providerSession);
    return { kind: "expired" };
  }
  return { kind: "booked", bookingId: r.bookingId };
}

async function release(db: DB, holdId: string): Promise<ReturnResult> {
  await db.delete(holds).where(eq(holds.id, holdId));
  return { kind: "expired" };
}

type Paid = {
  provider: "fake" | "stripe";
  sessionId: string;
  auth: Extract<Awaited<ReturnType<NonNullable<ReturnType<typeof providerByName>>["getAuthorization"]>>, { status: "authorized" | "captured" }>;
};

/** Turns a valid hold into a booking, under the date lock. */
async function finalize(db: DB, holdId: string, paid: Paid | null): Promise<{ ok: true; bookingId: string } | { ok: false; error: string }> {
  const created = await db.transaction(async (tx) => {
    const [h0] = await tx.select().from(holds).where(eq(holds.id, holdId));
    if (!h0) return null;
    await tx.select().from(bookingDays).where(eq(bookingDays.date, h0.date)).for("update");
    const [h] = await tx.select().from(holds).where(eq(holds.id, holdId));
    if (!h || h.expiresAt <= now()) return null;
    let providerRef: string | null = null;
    if (paid) providerRef = await providerByName(paid.provider)!.capture(tx as unknown as DB, paid.sessionId);
    const t = now();
    const [b] = await tx
      .insert(bookings)
      .values({
        id: h.id,
        ref: randomToken(6).replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase().padEnd(6, "X"),
        customerId: h.userId,
        guestName: h.guestName,
        guestEmail: h.guestEmail,
        guestPhone: h.guestPhone,
        guestOwnerKey: h.userId ? null : h.ownerKey,
        serviceId: h.serviceId,
        serviceName: h.serviceName,
        addOnIds: h.addOnIds,
        size: h.size,
        vehicleId: h.vehicleId,
        vehicleLabel: h.vehicleLabel,
        date: h.date,
        startMin: h.startMin,
        durationMin: h.durationMin,
        startsAt: h.startsAt,
        location: h.location,
        address: h.address,
        notes: h.notes,
        status: "booked",
        price: h.price,
        totalCents: h.price.totalCents,
        depositCents: h.price.depositCents,
        providerSession: paid?.sessionId ?? null,
        createdAt: t,
        updatedAt: t,
      })
      .returning();
    if (paid && providerRef) {
      await tx.insert(payments).values({
        bookingId: b.id,
        kind: "deposit",
        amountCents: h.price.depositCents,
        provider: paid.provider,
        providerRef,
        cardBrand: paid.auth.cardBrand,
        cardLast4: paid.auth.cardLast4,
        createdAt: t,
      });
      if (h.userId && paid.auth.saveCard && paid.auth.customerRef && paid.auth.paymentMethodRef) {
        await tx.insert(savedCards).values({
          userId: h.userId,
          provider: paid.provider,
          customerRef: paid.auth.customerRef,
          paymentMethodRef: paid.auth.paymentMethodRef,
          brand: paid.auth.cardBrand ?? "card",
          last4: paid.auth.cardLast4 ?? "",
          createdAt: t,
        });
      }
    }
    // Postcondition: a reminder 24 hours before.
    const runAt = new Date(h.startsAt.getTime() - 24 * HOUR);
    if (runAt > t) {
      const jobId = await scheduleJob(tx as unknown as DB, "booking_reminder", runAt, { bookingId: b.id });
      await tx.update(bookings).set({ reminderJobId: jobId }).where(eq(bookings.id, b.id));
    }
    await tx.delete(holds).where(eq(holds.id, h.id));
    return b;
  });
  if (!created) return { ok: false, error: "Your hold on this time has run out. Pick a time again." };
  await sendBookingEmail(db, created.id, "booking_confirmation");
  return { ok: true, bookingId: created.id };
}

/**
 * Booking confirmation and reminder (UC-07 step 8, TC-025), from the editable templates (FR-A14).
 * Account holders also get them in the notification centre, even with email off (PT-03).
 * Returns whether an email was sent.
 */
export async function sendBookingEmail(db: DB, bookingId: string, template: "booking_confirmation" | "booking_reminder"): Promise<boolean> {
  const [b] = await db.select().from(bookings).where(eq(bookings.id, bookingId));
  if (!b) return false;
  return sendTemplate(db, b, template === "booking_confirmation" ? "confirmation" : "reminder");
}

/** Reminder job (UC-07 postcondition, TC-025). Skips cancelled or finished bookings. */
export async function runReminder(db: DB, payload: Record<string, unknown>): Promise<void> {
  const id = String(payload.bookingId ?? "");
  const [b] = await db.select({ status: bookings.status }).from(bookings).where(eq(bookings.id, id));
  if (!b || (b.status !== "booked" && b.status !== "confirmed")) return;
  await sendBookingEmail(db, id, "booking_reminder");
}

export async function cancelReminder(db: DB, bookingId: string): Promise<void> {
  const [b] = await db.select({ j: bookings.reminderJobId }).from(bookings).where(eq(bookings.id, bookingId));
  if (b?.j) await cancelJob(db, b.j);
}

// ---------------------------------------------------------------------------
// Reading bookings.

export type BookingRow = typeof bookings.$inferSelect;

export async function listCustomerBookings(db: DB, userId: string): Promise<BookingRow[]> {
  return db.select().from(bookings).where(eq(bookings.customerId, userId)).orderBy(asc(bookings.startsAt));
}

/** CUST-HOME: the next appointment that is still going ahead. */
export async function nextAppointment(db: DB, userId: string): Promise<BookingRow | null> {
  const [b] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.customerId, userId), gt(bookings.startsAt, new Date(now().getTime() - 4 * HOUR)), inArray(bookings.status, ["booked", "confirmed", "in_progress", "ready"])))
    .orderBy(asc(bookings.startsAt))
    .limit(1);
  return b ?? null;
}

export async function getCustomerBooking(db: DB, userId: string, id: string): Promise<BookingRow | null> {
  const [b] = await db.select().from(bookings).where(and(eq(bookings.id, id), eq(bookings.customerId, userId)));
  return b ?? null;
}

export async function getBooking(db: DB, id: string): Promise<BookingRow | null> {
  const [b] = await db.select().from(bookings).where(eq(bookings.id, id));
  return b ?? null;
}

/** A booking the requester may see on the confirmation page: their own, or their guest booking. */
export async function getOwnBooking(db: DB, owner: Owner, id: string): Promise<BookingRow | null> {
  const [b] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, id), owner.userId ? or(eq(bookings.customerId, owner.userId), eq(bookings.guestOwnerKey, owner.key)) : eq(bookings.guestOwnerKey, owner.key)));
  return b ?? null;
}

export async function listBookingsForDay(db: DB, date: string) {
  const rows = await db.select().from(bookings).where(eq(bookings.date, date)).orderBy(asc(bookings.startMin));
  return withCustomers(db, rows);
}

export async function listUpcomingBookings(db: DB, fromDate: string, limit = 100) {
  const rows = await db
    .select()
    .from(bookings)
    .where(and(gte(bookings.date, fromDate), ne(bookings.status, "cancelled")))
    .orderBy(asc(bookings.startsAt))
    .limit(limit);
  return withCustomers(db, rows);
}

async function withCustomers(db: DB, rows: BookingRow[]) {
  const ids = [...new Set(rows.map((r) => r.customerId).filter(Boolean))] as string[];
  const people = ids.length ? await db.select({ id: users.id, name: users.name, email: users.email, phone: users.phone }).from(users).where(inArray(users.id, ids)) : [];
  return rows.map((r) => {
    const p = people.find((x) => x.id === r.customerId);
    return { ...r, customerName: p?.name ?? r.guestName ?? "", customerEmail: p?.email ?? r.guestEmail ?? "", customerPhone: p?.phone ?? r.guestPhone ?? "", guest: !r.customerId };
  });
}

export async function paymentsFor(db: DB, bookingId: string) {
  return db.select().from(payments).where(eq(payments.bookingId, bookingId)).orderBy(desc(payments.createdAt));
}

/**
 * What is still owed (FR-A9): the total less the credit from money received. Refunds and any
 * cancellation fee kept from the deposit (UC-08 3a) reduce the credit. Never below 0.
 */
export function balanceDue(b: { totalCents: number }, paid: { kind: string; amountCents: number }[]): number {
  const credit = paid.reduce((t, p) => t + (p.kind === "refund" || p.kind === "fee" ? -p.amountCents : p.amountCents), 0);
  return Math.max(0, b.totalCents - credit);
}

export function whenLabel(b: { date: string; startMin: number }): string {
  return `${formatDate(b.date)}, ${minutesToTime(b.startMin)}`;
}

export function priceLines(p: PriceSnapshot) {
  return p;
}

// ---------------------------------------------------------------------------
// Guests (FR-H13b): after confirmation the guest may create an account.

/** True if an account (other than an unfinished guest offer) already uses this email (review L-3). */
export async function accountExists(db: DB, email: string): Promise<boolean> {
  const [u] = await db.select({ hash: users.passwordHash, role: users.role, deletedAt: users.deletedAt }).from(users).where(eq(users.email, email));
  if (!u) return false;
  return !(u.role === "customer" && !u.hash && !u.deletedAt);
}

/** Bookings made as a guest with this (now proven) email move into the account. */
export async function linkGuestBookings(db: DB, userId: string, email: string): Promise<void> {
  await db
    .update(bookings)
    .set({ customerId: userId, guestOwnerKey: null, updatedAt: now() })
    .where(and(isNull(bookings.customerId), eq(bookings.guestEmail, email)));
}

/**
 * Housekeeping (review L-4): removes holds that ran out more than an hour ago (they carry guest
 * names, emails and phones) and stand-in payment pages that ended without a payment. Run by the
 * worker on every tick.
 */
export async function purgeOldHolds(db: DB): Promise<void> {
  const cutoff = new Date(now().getTime() - HOUR);
  await db.delete(holds).where(lt(holds.expiresAt, cutoff));
  await db
    .delete(fakeProviderSessions)
    .where(and(lt(fakeProviderSessions.expiresAt, cutoff), inArray(fakeProviderSessions.status, ["open", "voided"])));
}

export { localParts };

/**
 * FR-H13b / UC-07 7b: after a guest booking, offer an account. The guest chooses a password from a
 * link sent to the booking's email (A-27), which proves the address; the guest's bookings then move
 * into the account. If an account already uses the email, the guest is asked to sign in instead.
 */
export async function offerGuestAccount(db: DB, owner: Owner, bookingId: string): Promise<"sent" | "exists" | "invalid"> {
  const b = await getOwnBooking(db, owner, bookingId);
  if (!b || b.customerId || !b.guestEmail) return "invalid";
  const [existing] = await db
    .select({ id: users.id, hash: users.passwordHash, deletedAt: users.deletedAt, role: users.role })
    .from(users)
    .where(eq(users.email, b.guestEmail));
  if (existing && (existing.hash || existing.deletedAt || existing.role !== "customer")) return "exists";
  let userId = existing?.id;
  if (!userId) {
    const [u] = await db
      .insert(users)
      .values({ email: b.guestEmail, name: b.guestName, phone: b.guestPhone, role: "customer", passwordHash: null, createdAt: now() })
      .returning({ id: users.id });
    userId = u.id;
  }
  const { issueToken } = await import("@/lib/auth/tokens");
  const { reserve, LIMITS } = await import("@/lib/auth/rate-limit");
  if (!(await reserve(db, `mail:guest_account:${b.guestEmail}`, LIMITS.accountEmail)).allowed) return "sent";
  const token = await issueToken(db, userId, "set_password");
  const s = await getSettings(db, ["businessName"]);
  await sendEmail(db, {
    to: b.guestEmail,
    userId,
    template: "guest_account",
    subject: `Finish creating your ${s.businessName} account`,
    body: `Choose a password to create your account. Your booking ${b.ref} will appear under Upcoming appointments:\n${appUrl(`/set-password?token=${token}`)}\n\nThe link works for 3 days.`,
  });
  return "sent";
}
