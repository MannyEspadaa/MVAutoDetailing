import type { PriceSnapshot } from "@/db/schema";
import { SIZE_LABEL, type PublicService, type VehicleSize } from "@/server/catalog";

export type Quote = { snapshot: PriceSnapshot; durationMin: number; addOnIds: string[] };

/**
 * FR-C5 / UC-07 step 3: the price for a service, vehicle size and add-ons.
 * PT-08: tax is the subtotal × rate, rounded to the cent. D-22: the deposit is a fixed amount,
 * never more than the total. Add-on extra minutes lengthen the booking (PT-06).
 */
export function quote(
  service: PublicService,
  size: VehicleSize,
  addOnIds: string[],
  rules: { taxRateBps: number; depositCents: number },
): { ok: true; quote: Quote } | { ok: false; error: string } {
  const base = service.prices[size];
  if (typeof base !== "number") return { ok: false, error: "That service isn't available for this vehicle size." };
  const unique = [...new Set(addOnIds)];
  const chosen = unique.map((id) => service.addOns.find((a) => a.id === id));
  if (chosen.some((a) => !a)) return { ok: false, error: "One of the add-ons isn't available for this service." };
  const addOns = chosen as PublicService["addOns"];
  const lines = [{ label: `${service.name} (${SIZE_LABEL[size]})`, cents: base }, ...addOns.map((a) => ({ label: a.name, cents: a.priceCents }))];
  const subtotalCents = lines.reduce((t, l) => t + l.cents, 0);
  const taxCents = Math.round((subtotalCents * rules.taxRateBps) / 10_000);
  const totalCents = subtotalCents + taxCents;
  const depositCents = Math.min(rules.depositCents, totalCents);
  return {
    ok: true,
    quote: {
      snapshot: { lines, subtotalCents, taxRateBps: rules.taxRateBps, taxCents, totalCents, depositCents, balanceCents: totalCents - depositCents },
      durationMin: service.durationMin + addOns.reduce((t, a) => t + a.extraMin, 0),
      addOnIds: addOns.map((a) => a.id),
    },
  };
}
