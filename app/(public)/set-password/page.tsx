import type { Metadata } from "next";
import { ResetForm } from "../reset-password/ResetForm";

export const metadata: Metadata = { title: "Choose your password", robots: { index: false } };

// Staff invitation link (FR-A6, A-19). Same form and checks as a password reset.
export default async function SetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <div className="auth-wrap">
      <div className="panel">
        <h1>Choose your password</h1>
        <ResetForm token={token ?? ""} />
      </div>
    </div>
  );
}
