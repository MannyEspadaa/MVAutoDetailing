import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { getSettings } from "@/lib/settings";
import { mediaUrl } from "@/lib/media";
import { SettingsForm } from "./SettingsForm";
import { paymentProvider } from "@/server/payments";

function providerStatus(): string {
  const p = paymentProvider();
  if (!p) return "No payment provider is set up, so online bookings are paused.";
  if (p.name === "stripe") return `Stripe, with a ${process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_") ? "live" : "test"} secret key set.`;
  return "The local test stand-in (development and testing only).";
}

export const metadata: Metadata = { title: "Business settings" };

// FR-A16 business settings. Admin only: staff never see settings (TC-073).
export default async function SettingsPage() {
  await requirePage("businessSettings", "/admin/settings");
  const s = await getSettings(await getDb(), ["businessName", "logoMediaId", "phone", "businessEmail", "address", "mapLat", "mapLng", "mobileOffered", "socialLinks", "depositCents", "taxRateBps", "serviceAreaZips", "cancelCutoffHours", "cancelFeeCents"]);
  return (
    <>
      <h1>Business settings</h1>
      <SettingsForm
        v={{
          businessName: s.businessName,
          phone: s.phone,
          businessEmail: s.businessEmail,
          address: s.address,
          mapLat: s.mapLat === null ? "" : String(s.mapLat),
          mapLng: s.mapLng === null ? "" : String(s.mapLng),
          mobileOffered: s.mobileOffered,
          socialLinks: s.socialLinks.map((l) => `${l.label} | ${l.url}`).join("\n"),
          logoUrl: mediaUrl(s.logoMediaId),
          deposit: (s.depositCents / 100).toFixed(2).replace(/\.00$/, ""),
          taxRate: String(s.taxRateBps / 100),
          cutoffHours: String(s.cancelCutoffHours),
          cancelFee: (s.cancelFeeCents / 100).toFixed(2).replace(/\.00$/, ""),
          serviceAreaZips: s.serviceAreaZips.join(", "),
        }}
      />
      <section aria-labelledby="provider-h" className="settings-provider">
        <h2 id="provider-h">Payment provider</h2>
        {/* FR-A16c (A-55): keys are server secrets set in the environment, never stored in the
            database or shown here; this only says which provider is in use and whether a key is set. */}
        <p data-testid="provider-status">{providerStatus()}</p>
        <p className="muted">The provider and its secret key are set on the server (PAYMENT_PROVIDER, STRIPE_SECRET_KEY). Keys are never shown here.</p>
      </section>
    </>
  );
}
