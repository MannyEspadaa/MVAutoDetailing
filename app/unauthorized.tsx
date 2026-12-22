import Link from "next/link";

export default function Unauthorized() {
  return (
    <div className="theme-public">
      <main id="main" className="auth-wrap">
        <div className="panel">
          <h1>Sign in required</h1>
          <p>Your session has ended. Sign in to continue.</p>
          <Link href="/sign-in" className="btn btn-primary">
            Sign in
          </Link>
        </div>
      </main>
    </div>
  );
}
