import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { confirmEmailChange } from "@/server/profile";

export const metadata: Metadata = { title: "Confirm email", robots: { index: false } };
export const dynamic = "force-dynamic";

// FR-C2 email change confirmation (A-20).
export default async function ConfirmEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const result = await confirmEmailChange(await getDb(), token ?? "");
  return (
    <div className="auth-wrap">
      <div className="panel">
        <h1>Confirm email</h1>
        {result === "changed" && <p role="status">Your email address has been changed. Use it next time you sign in.</p>}
        {result === "taken" && <p role="alert">That address is now used by another account, so your email wasn't changed.</p>}
        {result === "invalid" && <p role="alert">This link is invalid or has expired. Request a new one from your profile.</p>}
        <Link href="/account/profile" className="btn btn-primary">
          Go to my profile
        </Link>
      </div>
    </div>
  );
}
