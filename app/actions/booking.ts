"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { bookingOwner, clientIp } from "@/server/web";
import { createHold, offerGuestAccount, startCheckout } from "@/server/booking/service";
import { weekSlots, type WeekSlots } from "@/server/booking/availability";
import { quote } from "@/server/booking/pricing";
import { listPublicServices, VEHICLE_SIZES, type VehicleSize } from "@/server/catalog";
import { getSettings } from "@/lib/settings";
import { isIsoDate } from "@/lib/dates";
import { checked, str, uuid, type FormState } from "@/lib/form";

// UC-07 step 5: open times for a week. Public: guests book too (FR-H13a).
export async function weekSlotsAction(input: { serviceId: string; size: string; addOnIds: string[]; weekStart: string }): Promise<WeekSlots | { error: string }> {
  const db = await getDb();
  const service = (await listPublicServices(db)).find((s) => s.id === input.serviceId);
  if (!service || !(VEHICLE_SIZES as readonly string[]).includes(input.size) || !isIsoDate(input.weekStart)) return { error: "Choose a vehicle and service first." };
  const s = await getSettings(db, ["taxRateBps", "depositCents"]);
  const q = quote(service, input.size as VehicleSize, Array.isArray(input.addOnIds) ? input.addOnIds.slice(0, 20).map(String) : [], s);
  if (!q.ok) return { error: q.error };
  const owner = await bookingOwner(false);
  return weekSlots(db, input.weekStart, q.quote.durationMin, owner?.key);
}

// UC-07 step 6: hold the chosen time.
export async function holdAction(_p: FormState, fd: FormData): Promise<FormState> {
  const db = await getDb();
  const owner = (await bookingOwner(true))!;
  const r = await createHold(db, owner, {
    serviceId: str(fd, "serviceId"),
    addOnIds: fd.getAll("addOnIds").map(String),
    vehicleId: uuid(fd, "vehicleId"),
    make: str(fd, "make"),
    model: str(fd, "model"),
    year: str(fd, "year"),
    size: str(fd, "size"),
    location: str(fd, "location"),
    address: str(fd, "address"),
    zip: str(fd, "zip"),
    date: str(fd, "date"),
    startMin: Number(str(fd, "startMin")),
    notes: str(fd, "notes"),
  }, await clientIp());
  if (!r.ok) return { errors: r.errors, error: r.errors.time ?? "Check the highlighted choices.", at: Date.now() };
  redirect(`/book/review/${r.id}`);
}

// UC-07 step 7 (and 7b for guests): go to the payment provider.
export async function checkoutAction(_p: FormState, fd: FormData): Promise<FormState> {
  const db = await getDb();
  const owner = await bookingOwner(false);
  const holdId = uuid(fd, "holdId");
  if (!owner || !holdId) return { error: "Your hold on this time has run out. Pick a time again." };
  const r = await startCheckout(db, owner, holdId, {
    guest: owner.userId ? null : { name: str(fd, "guestName"), email: str(fd, "guestEmail"), phone: str(fd, "guestPhone") },
    saveCard: checked(fd, "saveCard"),
  });
  if (!r.ok) {
    if (r.expired) redirect("/book?expired=1");
    return { errors: r.errors, error: r.errors.form ?? "Fill in the highlighted fields.", at: Date.now() };
  }
  redirect(r.redirect);
}

// FR-H13b: the guest accepts the account offer.
export async function offerAccountAction(_p: FormState, fd: FormData): Promise<FormState> {
  const owner = await bookingOwner(false);
  const id = uuid(fd, "bookingId");
  if (!owner || !id) return { error: "This booking wasn't found." };
  const r = await offerGuestAccount(await getDb(), owner, id);
  if (r === "invalid") return { error: "This booking wasn't found." };
  if (r === "exists") return { ok: true, message: "An account already uses this email. Sign in to see your bookings.", at: Date.now() };
  return { ok: true, message: "We've emailed you a link. Open it to choose your password and finish creating your account.", at: Date.now() };
}
