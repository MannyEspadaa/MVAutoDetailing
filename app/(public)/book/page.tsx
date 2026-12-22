import type { Metadata } from "next";
import { getDb } from "@/db";
import { currentUser } from "@/server/web";
import { listPublicServices } from "@/server/catalog";
import { listVehicles } from "@/server/garage";
import { getProfile } from "@/server/profile";
import { getCustomerBooking, getHold, holdActive } from "@/server/booking/service";
import { bookingOwner } from "@/server/web";
import { paymentProvider } from "@/server/payments";
import { getSettings } from "@/lib/settings";
import { localParts } from "@/lib/dates";
import { phoneHref } from "@/lib/hours";
import { BookingWizard, type WizardProps } from "./BookingWizard";

export const metadata: Metadata = { title: "Book", robots: { index: false } };
export const dynamic = "force-dynamic";

// UC-07 / FR-C4: the booking wizard. Guests book without an account (FR-H13a).
export default async function BookPage({ searchParams }: { searchParams: Promise<{ rebook?: string; expired?: string; service?: string; hold?: string }> }) {
  const db = await getDb();
  const s = await getSettings(db, ["businessName", "phone", "mobileOffered", "serviceAreaZips", "taxRateBps", "depositCents", "timeZone"]);
  const { rebook, expired, service, hold } = await searchParams;
  if (!paymentProvider() && s.depositCents > 0) {
    return (
      <div className="wrap narrow prose">
        <h1>Book a detail</h1>
        <p>Online booking isn&apos;t open yet.</p>
        {s.phone && (
          <p>
            To book, call{" "}
            <a className="link" href={`tel:${phoneHref(s.phone)}`}>
              {s.phone}
            </a>
            .
          </p>
        )}
      </div>
    );
  }
  const user = await currentUser();
  const customer = user?.role === "customer" ? user : null;
  const [services, vehicles, profile] = await Promise.all([
    listPublicServices(db),
    customer ? listVehicles(db, customer.id) : [],
    customer ? getProfile(db, customer.id) : null,
  ]);
  const initial: WizardProps["initial"] = { vehicleId: null, make: "", model: "", year: "", size: "", serviceId: "", addOnIds: [], location: "", address: "", notes: "", pick: null };
  // Review F23: "Change something" on the payment page comes back here with every choice kept,
  // including the held time (the customer's own hold never hides it, and a new hold replaces it).
  if (hold && /^[0-9a-f-]{36}$/i.test(hold)) {
    const owner = await bookingOwner(false);
    const h = owner ? await getHold(db, owner, hold) : null;
    if (h && holdActive(h) && services.some((x) => x.id === h.serviceId)) {
      const vehicle = h.vehicleId ? vehicles.find((v) => v.id === h.vehicleId) : undefined;
      const parts = h.vehicleLabel.split(" ");
      const hasYear = /^\d{4}$/.test(parts[0] ?? "");
      Object.assign(initial, {
        vehicleId: vehicle ? vehicle.id : vehicles.length ? "new" : null,
        year: vehicle ? "" : hasYear ? parts[0] : "",
        make: vehicle ? "" : ((hasYear ? parts[1] : parts[0]) ?? ""),
        model: vehicle ? "" : parts.slice(hasYear ? 2 : 1).join(" "),
        size: vehicle ? "" : h.size,
        serviceId: h.serviceId,
        addOnIds: h.addOnIds,
        location: h.location === "mobile" && !s.mobileOffered ? "" : h.location,
        address: h.location === "mobile" ? (h.address ?? "") : "",
        notes: h.notes,
        pick: { date: h.date, start: h.startMin },
      });
    }
  }
  // A film chapter card links here with its service already picked (ignored unless it is bookable).
  if (service && services.some((x) => x.id === service)) initial.serviceId = service;
  // FR-C14: rebook prefills vehicle, service, add-ons and location.
  if (customer && rebook && /^[0-9a-f-]{36}$/i.test(rebook)) {
    const b = await getCustomerBooking(db, customer.id, rebook);
    if (b) {
      const vehicle = vehicles.find((v) => v.id === b.vehicleId);
      Object.assign(initial, {
        vehicleId: vehicle ? vehicle.id : "new",
        serviceId: services.some((x) => x.id === b.serviceId) ? b.serviceId : "",
        addOnIds: b.addOnIds,
        location: b.location === "mobile" && !s.mobileOffered ? "" : b.location,
        address: b.location === "mobile" ? (b.address ?? "") : "",
        size: vehicle ? "" : b.size,
        make: vehicle ? "" : b.vehicleLabel,
        model: vehicle ? "" : "",
      });
      if (!vehicle) {
        const parts = b.vehicleLabel.split(" ");
        const hasYear = /^\d{4}$/.test(parts[0] ?? "");
        initial.year = hasYear ? parts[0] : "";
        initial.make = (hasYear ? parts[1] : parts[0]) ?? "";
        initial.model = parts.slice(hasYear ? 2 : 1).join(" ");
        initial.vehicleId = null;
      }
    }
  }
  return (
    <div className="wrap">
      <h1>Book a detail</h1>
      <BookingWizard
        services={services}
        vehicles={vehicles.map((v) => ({ id: v.id, label: `${v.year} ${v.make} ${v.model}`, size: v.size }))}
        signedIn={!!customer}
        mobileOffered={s.mobileOffered}
        needsZip={s.serviceAreaZips.length > 0}
        defaultAddress={profile?.defaultAddress ?? ""}
        taxRateBps={s.taxRateBps}
        depositCents={s.depositCents}
        today={localParts(s.timeZone).date}
        initial={initial}
        notice={expired ? "Your hold on that time ran out, so it was released and no payment was taken. Pick a time again." : null}
      />
    </div>
  );
}
