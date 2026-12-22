import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listPublicServices, SIZE_LABEL, VEHICLE_SIZES } from "@/server/catalog";
import { listTeam } from "@/server/staff";
import { isIsoDate, localParts } from "@/lib/dates";
import { getSettings } from "@/lib/settings";
import { WalkInForm } from "./WalkInForm";

export const metadata: Metadata = { title: "New booking" };

// UC-14 step 5 / FR-A3b: phone or walk-in booking.
export default async function NewBookingPage({ searchParams }: { searchParams: Promise<{ date?: string; time?: string }> }) {
  await requirePage("manageBookings", "/admin/bookings/new");
  const db = await getDb();
  const q = await searchParams;
  const { timeZone, mobileOffered } = await getSettings(db, ["timeZone", "mobileOffered"]);
  const [services, team] = await Promise.all([listPublicServices(db), listTeam(db)]);
  return (
    <>
      <p>
        <Link className="link" href="/admin/calendar">
          ← Calendar
        </Link>
      </p>
      <h1>New phone or walk-in booking</h1>
      <p className="muted">No deposit is taken; the full price is due at the visit. The time stops being offered online as soon as you save.</p>
      {services.length === 0 ? (
        <p>Add a service with all four prices first.</p>
      ) : (
        <WalkInForm
          date={q.date && isIsoDate(q.date) ? q.date : localParts(timeZone).date}
          time={q.time && /^\d{2}:\d{2}$/.test(q.time) ? q.time : "10:00"}
          services={services.map((s) => ({ id: s.id, name: s.name, addOns: s.addOns.map((a) => ({ id: a.id, name: a.name })) }))}
          sizes={VEHICLE_SIZES.map((v) => ({ value: v, label: SIZE_LABEL[v] }))}
          staff={team.map((t) => ({ id: t.id, label: t.name || t.email }))}
          mobile={mobileOffered}
        />
      )}
    </>
  );
}
