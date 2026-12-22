import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { verifyEmail } from "@/server/accounts";

export const metadata: Metadata = { title: "Verify email" };
export const dynamic = "force-dynamic";

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const result = await verifyEmail(await getDb(), token ?? "");
  const ok = result !== "invalid";
  return (
    <div className="auth-wrap">
      <div className="panel">
        <h1>{ok ? "Email verified" : "Link not valid"}</h1>
        {ok ? (
          <p role="status">{result === "already" ? "Your email was already verified. You can sign in." : "Your account is verified. You can now sign in."}</p>
        ) : (
          <p role="alert">This verification link is invalid, already used, or expired. Sign in to get a new one.</p>
        )}
        <Link href="/sign-in" className="btn btn-primary">
          Sign in
        </Link>
      </div>
    </div>
  );
}
