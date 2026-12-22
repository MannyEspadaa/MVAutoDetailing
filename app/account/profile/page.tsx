import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { getProfile } from "@/server/profile";
import { DeleteAccountForm, EmailChangeForm, ProfileForm } from "./forms";

export const metadata: Metadata = { title: "Profile" };

// FR-C2 Manage profile (TC-035).
export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ email?: string }> }) {
  const user = await requirePage("customerDashboard", "/account/profile");
  const p = await getProfile(await getDb(), user.id);
  const { email } = await searchParams;
  return (
    <>
      <h1>Profile</h1>
      {email === "changed" && (
        <div className="form-ok" role="status">
          Your email address has been changed.
        </div>
      )}
      <ProfileForm v={{ name: p?.name ?? "", phone: p?.phone ?? "", defaultAddress: p?.defaultAddress ?? "", notifyEmail: p?.notifyEmail ?? true, notifySms: p?.notifySms ?? false }} />
      <section className="admin-section" aria-labelledby="email-h">
        <h2 id="email-h">Email address</h2>
        <p>
          You sign in with <strong data-testid="current-email">{p?.email}</strong>.
        </p>
        <EmailChangeForm />
      </section>
      <section className="admin-section" aria-labelledby="data-h">
        <h2 id="data-h">Your data</h2>
        <p>Download everything we hold about you: your profile, vehicles, bookings and payments, reviews and notifications.</p>
        <a className="btn btn-ghost" href="/account/data" download>
          Download my data
        </a>
      </section>
      <section className="admin-section danger-zone" aria-labelledby="del-h">
        <h2 id="del-h">Delete your account</h2>
        <p>
          You&apos;ll be signed out and won&apos;t be able to sign in again. We remove your name, contact details, vehicles&apos; plates and photos, saved cards and
          notifications. We keep a record of past bookings and payments, without your details, for our accounts. Finish or cancel any upcoming booking first.
        </p>
        <DeleteAccountForm />
      </section>
    </>
  );
}
