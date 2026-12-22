"use server";
import { getDb } from "@/db";
import { submitEnquiry } from "@/server/enquiries";
import { clientIp } from "@/server/web";
import { str, type FormState } from "@/lib/form";

// UC-03 / FR-H9b (TC-008): public by design, like sign-in. It only adds an enquiry; limits per
// IP (when the proxy is trusted) and per email address, plus a hidden field for bots.
export async function sendEnquiryAction(_p: FormState, fd: FormData): Promise<FormState> {
  const r = await submitEnquiry(await getDb(), {
    name: str(fd, "name"),
    email: str(fd, "email"),
    phone: str(fd, "phone"),
    message: str(fd, "message"),
    website: str(fd, "website"),
    ip: await clientIp(),
  });
  if (!r.ok) return { errors: r.errors, error: r.errors.form ?? "Check the highlighted fields." };
  return { ok: true, message: `Thanks, ${r.name}. Your message has been sent, and we'll reply to ${r.email}.`, at: Date.now() };
}
