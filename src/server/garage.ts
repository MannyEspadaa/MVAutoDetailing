import { and, asc, eq, isNull } from "drizzle-orm";
import type { DB } from "@/db";
import { bookings, users, vehicles } from "@/db/schema";
import { now } from "@/lib/clock";
import { discardMedia } from "@/lib/media";
import { VEHICLE_SIZES, type VehicleSize } from "@/server/catalog";

export type Errors = Record<string, string>;
export const MAX_VEHICLES = 20;

export type VehicleInput = { make: string; model: string; year: string; color: string; size: string; plate: string };
type Clean = { make: string; model: string; year: number; color: string; size: VehicleSize; plate: string };

/** UC-06 / FR-C3 fields: make, model, year, color, size class, plate (photo handled by the caller). */
export function validateVehicle(input: VehicleInput): { ok: true; value: Clean } | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const text = (v: string, key: string, label: string, max: number) => {
    const t = (v ?? "").trim();
    if (!t) errors[key] = `Enter the ${label}.`;
    else if (t.length > max) errors[key] = `Keep the ${label} under ${max} characters.`;
    return t;
  };
  const make = text(input.make, "make", "make", 40);
  const model = text(input.model, "model", "model", 40);
  const color = text(input.color, "color", "color", 30);
  const maxYear = now().getUTCFullYear() + 1;
  const year = Number(input.year);
  if (!/^\d{4}$/.test((input.year ?? "").trim()) || year < 1950 || year > maxYear) errors.year = `Enter a year from 1950 to ${maxYear}.`;
  const size = (VEHICLE_SIZES as readonly string[]).includes(input.size) ? (input.size as VehicleSize) : null;
  if (!size) errors.size = "Choose the vehicle size.";
  const plate = (input.plate ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!plate) errors.plate = "Enter the license plate.";
  else if (!/^[A-Z0-9][A-Z0-9 -]{0,11}$/.test(plate)) errors.plate = "Use letters, numbers, spaces and dashes, up to 12 characters.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { make, model, year, color, size: size!, plate } };
}

export async function listVehicles(db: DB, ownerId: string) {
  return db.select().from(vehicles).where(and(eq(vehicles.ownerId, ownerId), isNull(vehicles.hiddenAt))).orderBy(asc(vehicles.createdAt));
}

export async function getOwnVehicle(db: DB, ownerId: string, id: string) {
  const [v] = await db.select().from(vehicles).where(and(eq(vehicles.id, id), eq(vehicles.ownerId, ownerId), isNull(vehicles.hiddenAt)));
  return v ?? null;
}

export async function addVehicle(db: DB, ownerId: string, value: Clean, photoMediaId: string | null): Promise<{ ok: true; id: string } | { ok: false; errors: Errors }> {
  // Review P3 F-3: lock the owner's row so two simultaneous adds can't pass the limit together.
  return db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, ownerId)).for("update");
    const count = await tx.select({ id: vehicles.id }).from(vehicles).where(eq(vehicles.ownerId, ownerId));
    if (count.length >= MAX_VEHICLES) return { ok: false as const, errors: { form: `A garage holds up to ${MAX_VEHICLES} vehicles.` } };
    const t = now();
    const [row] = await tx.insert(vehicles).values({ ownerId, ...value, photoMediaId, createdAt: t, updatedAt: t }).returning({ id: vehicles.id });
    return { ok: true as const, id: row.id };
  });
}

/** Only the owner's own vehicle is changed; anything else reports "not found". */
export async function updateVehicle(
  db: DB,
  ownerId: string,
  id: string,
  value: Clean,
  photo: { newMediaId: string | null; remove: boolean },
): Promise<{ ok: true } | { ok: false; errors: Errors }> {
  const current = await getOwnVehicle(db, ownerId, id);
  if (!current) return { ok: false, errors: { form: "That vehicle isn't in your garage." } };
  const photoMediaId = photo.newMediaId ?? (photo.remove ? null : current.photoMediaId);
  await db.update(vehicles).set({ ...value, photoMediaId, updatedAt: now() }).where(eq(vehicles.id, id));
  if (current.photoMediaId && current.photoMediaId !== photoMediaId) await discardMedia(db, current.photoMediaId);
  return { ok: true };
}

/**
 * Removes a vehicle and its photo. Bookings don't exist until Phase 4; from then a vehicle with
 * booking history is hidden instead and kept for the history (D-15).
 */
export async function removeVehicle(db: DB, ownerId: string, id: string): Promise<boolean> {
  const current = await getOwnVehicle(db, ownerId, id);
  if (!current) return false;
  // D-15: a vehicle with booking history is hidden from the garage and wizard but kept for the
  // history; one without history is deleted with its photo.
  const [used] = await db.select({ id: bookings.id }).from(bookings).where(eq(bookings.vehicleId, id)).limit(1);
  if (used) {
    await db.update(vehicles).set({ hiddenAt: now(), updatedAt: now() }).where(eq(vehicles.id, id));
    return true;
  }
  await db.delete(vehicles).where(eq(vehicles.id, id));
  await discardMedia(db, current.photoMediaId);
  return true;
}
