import type { Metadata } from "next";
import { ForgotForm } from "./ForgotForm";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPage() {
  return (
    <div className="auth-wrap">
      <div className="panel">
        <h1>Reset your password</h1>
        <ForgotForm />
      </div>
    </div>
  );
}
