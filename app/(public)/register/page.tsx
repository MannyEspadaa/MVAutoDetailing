import type { Metadata } from "next";
import { RegisterForm } from "./RegisterForm";

export const metadata: Metadata = { title: "Create an account" };

export default function RegisterPage() {
  return (
    <div className="auth-wrap">
      <div className="panel">
        <h1>Create an account</h1>
        <RegisterForm />
      </div>
    </div>
  );
}
