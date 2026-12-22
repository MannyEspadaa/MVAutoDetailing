import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/server/web";
import { homeFor } from "@/lib/auth/policy";
import { SignInForm } from "./SignInForm";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string; deleted?: string }> }) {
  const user = await currentUser();
  if (user) redirect(homeFor(user.role));
  const { next, deleted } = await searchParams;
  return (
    <div className="auth-wrap">
      <div className="panel">
        <h1>Sign in</h1>
        {deleted && (
          <div className="form-ok" role="status">
            Your account has been deleted.
          </div>
        )}
        <SignInForm next={next ?? ""} />
      </div>
    </div>
  );
}
