import Link from "next/link";

export default function Forbidden() {
  return (
    <div className="theme-public">
      <main id="main" className="auth-wrap">
        <div className="panel">
          <h1>Access refused</h1>
          <p>Your account doesn't have access to this page.</p>
          <Link href="/" className="btn btn-primary">
            Go to the homepage
          </Link>
        </div>
      </main>
    </div>
  );
}
