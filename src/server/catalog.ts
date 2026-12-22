import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db";
import { audit } from "@/lib/audit";
import { addOns, galleryPairs, serviceAddOns, servicePhotos, servicePrices, services } from "@/db/schema";
import { now } from "@/lib/clock";
import { parseMoney } from "@/lib/money";

export const VEHICLE_SIZES = ["sedan", "suv", "truck", "van"] as const;
export type VehicleSize = (typeof VEHICLE_SIZES)[number];
export const SIZE_LABEL: Record<VehicleSize, string> = { sedan: "Sedan", suv: "SUV", truck: "Truck", van: "Van" };

export type Errors = Record<string, string>;
export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; errors: Errors };

const nameSchema = z.string().trim().min(1, "Enter a name.").max(80, "Keep the name under 80 characters.");

export type ServiceInput = {
  name: string;
  description: string;
  inclusions: string; // one per line
  durationMin: string;
  prices: Record<VehicleSize, string>;
  active: boolean;
  addOnIds: string[];
};

type CleanService = {
  name: string;
  description: string;
  inclusions: string[];
  durationMin: number;
  prices: Record<VehicleSize, number>;
  active: boolean;
  addOnIds: string[];
};

/** UC-13 step 2: name, description, inclusions, duration and a price for each vehicle size. */
export function validateService(input: ServiceInput): Outcome<{ value: CleanService }> {
  const errors: Errors = {};
  const name = nameSchema.safeParse(input.name);
  if (!name.success) errors.name = name.error.issues[0].message;
  const description = (input.description ?? "").trim();
  if (description.length > 2000) errors.description = "Keep the description under 2,000 characters.";
  const inclusions = (input.inclusions ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (inclusions.length > 30) errors.inclusions = "List at most 30 inclusions.";
  if (inclusions.some((l) => l.length > 120)) errors.inclusions = "Keep each inclusion under 120 characters.";
  const duration = Number(input.durationMin);
  if (!Number.isInteger(duration) || duration < 15 || duration > 1440 || duration % 5 !== 0)
    errors.durationMin = "Duration must be a whole number of minutes from 15 to 1440, in steps of 5.";
  const prices = {} as Record<VehicleSize, number>;
  for (const size of VEHICLE_SIZES) {
    const cents = parseMoney(input.prices?.[size] ?? "");
    if (cents === null || cents <= 0) errors[`price_${size}`] = `Enter a price for ${SIZE_LABEL[size]}, for example 80 or 80.50.`;
    else prices[size] = cents;
  }
  const addOnIds = [...new Set((input.addOnIds ?? []).filter((id) => z.string().uuid().safeParse(id).success))];
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name: name.data!, description, inclusions, durationMin: duration, prices, active: !!input.active, addOnIds } };
}

async function writeServiceChildren(db: DB, serviceId: string, v: CleanService) {
  await db.delete(servicePrices).where(eq(servicePrices.serviceId, serviceId));
  await db.insert(servicePrices).values(VEHICLE_SIZES.map((size) => ({ serviceId, size, priceCents: v.prices[size] })));
  await db.delete(serviceAddOns).where(eq(serviceAddOns.serviceId, serviceId));
  if (v.addOnIds.length) {
    const existing = await db.select({ id: addOns.id }).from(addOns).where(inArray(addOns.id, v.addOnIds));
    if (existing.length) await db.insert(serviceAddOns).values(existing.map((a) => ({ serviceId, addOnId: a.id })));
  }
}

export async function createService(db: DB, input: ServiceInput): Promise<Outcome<{ id: string }>> {
  const r = validateService(input);
  if (!r.ok) return r;
  const v = r.value;
  const t = now();
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(services)
      .values({ name: v.name, description: v.description, inclusions: v.inclusions, durationMin: v.durationMin, active: v.active, createdAt: t, updatedAt: t })
      .returning({ id: services.id });
    await writeServiceChildren(tx as unknown as DB, row.id, v);
    return row.id;
  });
  return { ok: true, id };
}

/**
 * UC-13: saves changes. Existing bookings keep their own price snapshot (UC-13 alt 4a);
 * that snapshot is written by the booking flow in Phase 4.
 */
export async function updateService(db: DB, id: string, input: ServiceInput, actorId: string | null = null): Promise<Outcome> {
  const r = validateService(input);
  if (!r.ok) return r;
  const v = r.value;
  const found = await db.transaction(async (tx) => {
    // FR-A15: price changes go to the audit log (TC-071).
    const before = await tx.select().from(servicePrices).where(eq(servicePrices.serviceId, id));
    const changed = VEHICLE_SIZES.filter((size) => before.find((p) => p.size === size)?.priceCents !== v.prices[size]);
    if (before.length && changed.length) {
      const fmt = (c: number | undefined) => (c === undefined ? "none" : `$${(c / 100).toFixed(2).replace(/\.00$/, "")}`);
      await audit(tx as unknown as DB, {
        actorId,
        action: "service.price",
        entity: "service",
        entityId: id,
        summary: `${v.name} price: ${changed.map((size) => `${SIZE_LABEL[size]} ${fmt(before.find((p) => p.size === size)?.priceCents)} → ${fmt(v.prices[size])}`).join(", ")}`,
        details: { changes: changed.map((size) => ({ size, from: before.find((p) => p.size === size)?.priceCents ?? null, to: v.prices[size] })) },
      });
    }
    const rows = await tx
      .update(services)
      .set({ name: v.name, description: v.description, inclusions: v.inclusions, durationMin: v.durationMin, active: v.active, updatedAt: now() })
      .where(eq(services.id, id))
      .returning({ id: services.id });
    if (!rows.length) return false;
    await writeServiceChildren(tx as unknown as DB, id, v);
    return true;
  });
  return found ? { ok: true } : { ok: false, errors: { form: "That service no longer exists." } };
}

export async function setServiceActive(db: DB, id: string, active: boolean): Promise<void> {
  await db.update(services).set({ active, updatedAt: now() }).where(eq(services.id, id));
}

export async function addServicePhoto(db: DB, serviceId: string, mediaId: string, alt: string): Promise<Outcome> {
  const a = alt.trim();
  if (!a) return { ok: false, errors: { alt: "Describe the photo for people who can't see it." } };
  if (a.length > 200) return { ok: false, errors: { alt: "Keep the description under 200 characters." } };
  await db.insert(servicePhotos).values({ serviceId, mediaId, alt: a });
  return { ok: true };
}

export async function removeServicePhoto(db: DB, photoId: string): Promise<void> {
  await db.delete(servicePhotos).where(eq(servicePhotos.id, photoId));
}

export type AddOnInput = { name: string; price: string; extraMin: string; active: boolean };

export function validateAddOn(input: AddOnInput): Outcome<{ value: { name: string; priceCents: number; extraMin: number; active: boolean } }> {
  const errors: Errors = {};
  const name = nameSchema.safeParse(input.name);
  if (!name.success) errors.name = name.error.issues[0].message;
  const price = parseMoney(input.price ?? "");
  if (price === null || price <= 0) errors.price = "Enter a price, for example 30 or 29.99.";
  const extra = Number(input.extraMin || "0");
  if (!Number.isInteger(extra) || extra < 0 || extra > 480 || extra % 5 !== 0)
    errors.extraMin = "Extra time must be a whole number of minutes from 0 to 480, in steps of 5.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name: name.data!, priceCents: price!, extraMin: extra, active: !!input.active } };
}

export async function createAddOn(db: DB, input: AddOnInput): Promise<Outcome<{ id: string }>> {
  const r = validateAddOn(input);
  if (!r.ok) return r;
  const t = now();
  const [row] = await db.insert(addOns).values({ ...r.value, createdAt: t, updatedAt: t }).returning({ id: addOns.id });
  return { ok: true, id: row.id };
}

export async function updateAddOn(db: DB, id: string, input: AddOnInput, actorId: string | null = null): Promise<Outcome> {
  const r = validateAddOn(input);
  if (!r.ok) return r;
  const [before] = await db.select().from(addOns).where(eq(addOns.id, id));
  if (before && before.priceCents !== r.value.priceCents)
    await audit(db, {
      actorId,
      action: "add_on.price",
      entity: "add_on",
      entityId: id,
      summary: `${r.value.name} price: $${(before.priceCents / 100).toFixed(2)} → $${(r.value.priceCents / 100).toFixed(2)}`,
      details: { from: before.priceCents, to: r.value.priceCents },
    });
  const rows = await db.update(addOns).set({ ...r.value, updatedAt: now() }).where(eq(addOns.id, id)).returning({ id: addOns.id });
  return rows.length ? { ok: true } : { ok: false, errors: { form: "That add-on no longer exists." } };
}

export async function listAddOns(db: DB) {
  return db.select().from(addOns).orderBy(asc(addOns.name));
}

export async function listServicesAdmin(db: DB) {
  const rows = await db.select().from(services).orderBy(asc(services.sort), asc(services.name));
  const prices = await db.select().from(servicePrices);
  return rows.map((s) => ({
    ...s,
    prices: Object.fromEntries(prices.filter((p) => p.serviceId === s.id).map((p) => [p.size, p.priceCents])) as Partial<Record<VehicleSize, number>>,
  }));
}

export async function getServiceForEdit(db: DB, id: string) {
  const [s] = await db.select().from(services).where(eq(services.id, id));
  if (!s) return null;
  const [prices, links, photos] = await Promise.all([
    db.select().from(servicePrices).where(eq(servicePrices.serviceId, id)),
    db.select().from(serviceAddOns).where(eq(serviceAddOns.serviceId, id)),
    db.select().from(servicePhotos).where(eq(servicePhotos.serviceId, id)).orderBy(asc(servicePhotos.sort)),
  ]);
  return {
    ...s,
    prices: Object.fromEntries(prices.map((p) => [p.size, p.priceCents])) as Record<VehicleSize, number>,
    addOnIds: links.map((l) => l.addOnId),
    photos,
  };
}

export type PublicService = {
  id: string;
  name: string;
  description: string;
  inclusions: string[];
  durationMin: number;
  prices: Record<VehicleSize, number>;
  addOns: { id: string; name: string; priceCents: number; extraMin: number }[];
  photos: { mediaId: string; alt: string }[];
};

/** Active services with all four prices, their active add-ons and photos (homepage, and the wizard in P4). */
export async function listPublicServices(db: DB): Promise<PublicService[]> {
  const rows = await db.select().from(services).where(eq(services.active, true)).orderBy(asc(services.sort), asc(services.name));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [prices, links, photos] = await Promise.all([
    db.select().from(servicePrices).where(inArray(servicePrices.serviceId, ids)),
    db
      .select({ serviceId: serviceAddOns.serviceId, a: addOns })
      .from(serviceAddOns)
      .innerJoin(addOns, eq(addOns.id, serviceAddOns.addOnId))
      .where(and(inArray(serviceAddOns.serviceId, ids), eq(addOns.active, true)))
      .orderBy(asc(addOns.name)),
    db.select().from(servicePhotos).where(inArray(servicePhotos.serviceId, ids)).orderBy(asc(servicePhotos.sort)),
  ]);
  return rows
    .map((s) => {
      const p = Object.fromEntries(prices.filter((x) => x.serviceId === s.id).map((x) => [x.size, x.priceCents])) as Record<VehicleSize, number>;
      return {
        id: s.id,
        name: s.name,
        description: s.description,
        inclusions: s.inclusions,
        durationMin: s.durationMin,
        prices: p,
        addOns: links.filter((l) => l.serviceId === s.id).map((l) => ({ id: l.a.id, name: l.a.name, priceCents: l.a.priceCents, extraMin: l.a.extraMin })),
        photos: photos.filter((ph) => ph.serviceId === s.id).map((ph) => ({ mediaId: ph.mediaId, alt: ph.alt })),
      };
    })
    .filter((s) => VEHICLE_SIZES.every((size) => typeof s.prices[size] === "number"));
}

export async function addGalleryPair(
  db: DB,
  input: { beforeMediaId: string; afterMediaId: string; beforeAlt: string; afterAlt: string; caption: string },
): Promise<Outcome> {
  const errors: Errors = {};
  if (!input.beforeAlt.trim()) errors.beforeAlt = "Describe the before photo.";
  if (!input.afterAlt.trim()) errors.afterAlt = "Describe the after photo.";
  if (input.caption.length > 120) errors.caption = "Keep the caption under 120 characters.";
  if (Object.keys(errors).length) return { ok: false, errors };
  await db.insert(galleryPairs).values({
    beforeMediaId: input.beforeMediaId,
    afterMediaId: input.afterMediaId,
    beforeAlt: input.beforeAlt.trim().slice(0, 200),
    afterAlt: input.afterAlt.trim().slice(0, 200),
    caption: input.caption.trim(),
    createdAt: now(),
  });
  return { ok: true };
}

export async function deleteGalleryPair(db: DB, id: string): Promise<void> {
  await db.delete(galleryPairs).where(eq(galleryPairs.id, id));
}

export async function listGallery(db: DB) {
  return db.select().from(galleryPairs).orderBy(asc(galleryPairs.sort), asc(galleryPairs.createdAt));
}
