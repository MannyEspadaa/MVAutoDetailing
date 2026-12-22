import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { addOns, bookings, fakeProviderEvents, fakeProviderSessions, payments, savedCards, serviceAddOns, servicePrices, services, staffHours, users, vehicles, type PriceSnapshot } from "@/db/schema";
import { randomToken } from "@/lib/crypto";
import { now } from "@/lib/clock";
import { setSetting, type Hours } from "@/lib/settings";
import { localToInstant } from "@/lib/dates";
import { createVerifiedUser } from "@/server/users-admin";
import { hashPassword } from "@/lib/auth/password";

/**
 * The "common setup" of the booking test group in the test specification: tax 0 %, deposit $50,
 * 1 slot per hour, 30-minute buffer, 30-day horizon, hours Mon–Sat 8:00–18:00, service Exterior
 * 90 min (sedan $80, SUV $100, truck $110, van $120 from TC-016), add-on Engine bay $30, and one
 * staff member, staff01, working Mon–Sat. Test use only (unit tests and the browser test hook).
 */
export const STAFF_PW = "Staff-Passw0rd!1";
export async function seedBookingSetup(db: DB, opts: { engineBayExtraMin?: number } = {}) {
  // Settings and staff hours are applied on every call, so earlier tests can't leave other values.
  const open = { open: "08:00", close: "18:00" };
  const hours: Hours = { mon: open, tue: open, wed: open, thu: open, fri: open, sat: open, sun: null };
  await setSetting(db, "hours", hours);
  await setSetting(db, "taxRateBps", 0);
  await setSetting(db, "depositCents", 5000);
  await setSetting(db, "slotsPerHour", 1);
  await setSetting(db, "bufferMin", 30);
  await setSetting(db, "horizonDays", 30);
  await setSetting(db, "mobileOffered", true);
  await setSetting(db, "closedDates", []);
  await setSetting(db, "serviceAreaZips", []);
  await setSetting(db, "cancelCutoffHours", 24);
  await setSetting(db, "cancelFeeCents", 2500);
  const t = now();
  const staffId = await onlyStaff01(db);
  // Safe to call again (the browser suite shares one database): reuses the seeded service.
  const [prior] = await db.select({ id: services.id }).from(services).where(eq(services.name, "Exterior"));
  if (prior) {
    const [link] = await db.select({ addOnId: serviceAddOns.addOnId }).from(serviceAddOns).where(eq(serviceAddOns.serviceId, prior.id));
    return { serviceId: prior.id, engineBayId: link.addOnId, staffId };
  }
  const [svc] = await db
    .insert(services)
    .values({ name: "Exterior", description: "Hand wash and dry", durationMin: 90, inclusions: ["Hand wash"], createdAt: t, updatedAt: t })
    .returning({ id: services.id });
  await db.insert(servicePrices).values([
    { serviceId: svc.id, size: "sedan", priceCents: 8000 },
    { serviceId: svc.id, size: "suv", priceCents: 10000 },
    { serviceId: svc.id, size: "truck", priceCents: 11000 },
    { serviceId: svc.id, size: "van", priceCents: 12000 },
  ]);
  const [eb] = await db
    .insert(addOns)
    .values({ name: "Engine bay", priceCents: 3000, extraMin: opts.engineBayExtraMin ?? 0, createdAt: t, updatedAt: t })
    .returning({ id: addOns.id });
  await db.insert(serviceAddOns).values({ serviceId: svc.id, addOnId: eb.id });
  return { serviceId: svc.id, engineBayId: eb.id, staffId };
}

/**
 * staff01 works Mon–Sat 8–18 and is the only team member with working hours. If an earlier
 * browser spec already created staff01 (accounts.spec.ts does, with another password and no
 * name), the account is brought to this setup's name and password so later tests can sign in.
 */
async function onlyStaff01(db: DB): Promise<string> {
  const [existing] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.email, "staff01@example.test"));
  const staffId = existing?.id ?? (await createVerifiedUser(db, { email: "staff01@example.test", password: STAFF_PW, role: "staff", name: "Staff One" }));
  if (existing) await db.update(users).set({ name: "Staff One", role: "staff", permissions: [], passwordHash: await hashPassword(STAFF_PW) }).where(eq(users.id, staffId));
  await db.update(users).set({ deletedAt: null }).where(eq(users.id, staffId));
  await db.delete(staffHours);
  await db.insert(staffHours).values(["mon", "tue", "wed", "thu", "fri", "sat"].map((weekday) => ({ staffId, weekday, start: "08:00", end: "18:00" })));
  return staffId;
}

/** Inserts a booking directly (test preconditions such as TC-019's 10:00 booking, TC-037's six statuses). */
export async function seedBooking(
  db: DB,
  input: {
    customerId: string | null;
    serviceId: string;
    date: string;
    startMin: number;
    durationMin?: number;
    status?: (typeof bookings.$inferInsert)["status"];
    vehicleId?: string | null;
    vehicleLabel?: string;
    addOnIds?: string[];
    totalCents?: number;
    location?: "shop" | "mobile";
    timeZone?: string;
    assignedStaffId?: string | null;
    serviceName?: string;
    guestName?: string | null;
    guestEmail?: string | null;
  },
): Promise<string> {
  const total = input.totalCents ?? 8000;
  const price: PriceSnapshot = {
    lines: [{ label: "Exterior (Sedan)", cents: total }],
    subtotalCents: total,
    taxRateBps: 0,
    taxCents: 0,
    totalCents: total,
    depositCents: 5000,
    balanceCents: total - 5000,
  };
  const t = now();
  const [b] = await db
    .insert(bookings)
    .values({
      ref: Math.random().toString(36).slice(2, 8).toUpperCase(),
      customerId: input.customerId,
      serviceId: input.serviceId,
      serviceName: input.serviceName ?? "Exterior",
      assignedStaffId: input.assignedStaffId ?? null,
      guestName: input.guestName ?? null,
      guestEmail: input.guestEmail ?? null,
      addOnIds: input.addOnIds ?? [],
      size: "sedan",
      vehicleId: input.vehicleId ?? null,
      vehicleLabel: input.vehicleLabel ?? "2020 Honda Civic",
      date: input.date,
      startMin: input.startMin,
      durationMin: input.durationMin ?? 90,
      startsAt: localToInstant(input.date, input.startMin, input.timeZone ?? "America/New_York"),
      location: input.location ?? "shop",
      address: null,
      notes: "",
      status: input.status ?? "booked",
      price,
      totalCents: total,
      depositCents: 5000,
      createdAt: t,
      updatedAt: t,
    })
    .returning({ id: bookings.id });
  return b.id;
}

/** A further staff member with working hours (P5 tests: staff02, staff03). */
export async function seedStaff(db: DB, email: string, name: string, days: string[] = ["mon", "tue", "wed", "thu", "fri", "sat"], start = "08:00", end = "18:00"): Promise<string> {
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  const id = existing?.id ?? (await createVerifiedUser(db, { email, password: STAFF_PW, role: "staff", name }));
  await db.update(users).set({ deletedAt: null }).where(eq(users.id, id));
  await db.delete(staffHours).where(eq(staffHours.staffId, id));
  if (days.length) await db.insert(staffHours).values(days.map((weekday) => ({ staffId: id, weekday, start, end })));
  return id;
}

/** A second service (TC-053's "Full detail"), reused if it exists. */
export async function seedService(db: DB, name: string, durationMin: number, cents: number): Promise<string> {
  const [prior] = await db.select({ id: services.id }).from(services).where(eq(services.name, name));
  if (prior) return prior.id;
  const t = now();
  const [svc] = await db.insert(services).values({ name, description: name, durationMin, inclusions: [], createdAt: t, updatedAt: t }).returning({ id: services.id });
  await db.insert(servicePrices).values((["sedan", "suv", "truck", "van"] as const).map((size) => ({ serviceId: svc.id, size, priceCents: cents })));
  return svc.id;
}

export async function seedVehicle(db: DB, ownerId: string, v: { make: string; model: string; year: number; size: "sedan" | "suv" | "truck" | "van" }) {
  const t = now();
  const [row] = await db
    .insert(vehicles)
    .values({ ownerId, make: v.make, model: v.model, year: v.year, size: v.size, color: "", plate: "", createdAt: t, updatedAt: t })
    .returning({ id: vehicles.id });
  return row.id;
}

/** P6: a card payment that the stand-in provider also knows as a charge, so it can be refunded. */
export async function seedCardPayment(db: DB, bookingId: string, kind: string, cents: number, last4 = "4242", providerRecord = true): Promise<void> {
  const ref = `pi_test_seed_${randomToken().slice(0, 16)}`;
  await db.insert(payments).values({ bookingId, kind, amountCents: cents, provider: "fake", providerRef: ref, cardBrand: "Visa", cardLast4: last4, method: "card", createdAt: now() });
  // providerRecord false: the stand-in has no charge for it, so it refuses to refund it (review F-1 tests).
  if (providerRecord) await db.insert(fakeProviderEvents).values({ kind: "charge", amountCents: cents, ref, cardBrand: "Visa", cardLast4: last4, description: "seed", createdAt: now() });
}

/** P6 (D-24): a card the customer saved with the stand-in provider. Returns the saved-card id. */
export async function seedSavedCard(db: DB, userId: string, last4 = "4242"): Promise<string> {
  const token = `tok_test_seed_${randomToken().slice(0, 16)}`;
  await db.insert(fakeProviderSessions).values({ id: `cs_test_seed_${randomToken().slice(0, 16)}`, amountCents: 0, description: "Saved card (seed)", status: "captured", returnUrl: "/", allowSaveCard: true, saveCard: true, cardToken: token, cardBrand: "Visa", cardLast4: last4, expiresAt: now(), createdAt: now(), capturedAt: now() });
  const [c] = await db.insert(savedCards).values({ userId, provider: "fake", customerRef: `cus_test_${userId}`, paymentMethodRef: token, brand: "Visa", last4, createdAt: now() }).returning({ id: savedCards.id });
  return c.id;
}

/** P7: an active add-on (TC-048's "Pet hair removal" $40), reused if it exists. */
export async function seedAddOn(db: DB, name: string, cents: number): Promise<string> {
  const [prior] = await db.select({ id: addOns.id }).from(addOns).where(eq(addOns.name, name));
  if (prior) {
    await db.update(addOns).set({ priceCents: cents, active: true }).where(eq(addOns.id, prior.id));
    return prior.id;
  }
  const [a] = await db.insert(addOns).values({ name, priceCents: cents, extraMin: 0, createdAt: now(), updatedAt: now() }).returning({ id: addOns.id });
  return a.id;
}
