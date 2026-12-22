import { and, desc, eq, isNull } from "drizzle-orm";
import type { DB } from "@/db";
import { enquiries, users } from "@/db/schema";
import { now, MINUTE } from "@/lib/clock";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { appUrl, sendEmail } from "@/lib/notify/outbox";
import { reserve } from "@/lib/auth/rate-limit";
import { emailSchema } from "@/server/accounts";
import { PHONE } from "@/server/profile";
import { sha256 } from "@/lib/crypto";

// UC-03 / FR-H9b-c, D-14: a visitor's enquiry is stored for the admin's Enquiries list and
// emailed to the business address (settings), or to every admin when none is set (A-79).

export const ENQUIRY_LIMITS = {
  perIp: { max: 5, windowMs: 60 * MINUTE, lockMs: 60 * MINUTE },
  perEmail: { max: 3, windowMs: 60 * MINUTE, lockMs: 60 * MINUTE },
  // Review F-4: the per-IP limit needs a known client address (TRUSTED_PROXY_HOPS, D-26), so a
  // business-wide cap bounds the emails whatever the sender's address. Enquiries past it are
  // still stored and listed; only the email is skipped.
  emailsPerHour: { max: 30, windowMs: 60 * MINUTE, lockMs: 0 },
};
export const ENQUIRY_EMAIL_KEY = "enquiry:emails";

export type EnquiryInput = { name: string; email: string; phone: string; message: string; website: string; ip: string | null };
type Errors = Record<string, string>;

export async function submitEnquiry(db: DB, input: EnquiryInput): Promise<{ ok: true; name: string; email: string } | { ok: false; errors: Errors }> {
  const errors: Errors = {};
  const name = input.name.trim();
  if (!name) errors.name = "Enter your name.";
  else if (name.length > 80) errors.name = "Keep your name under 80 characters.";
  const email = emailSchema.safeParse(input.email);
  if (!email.success) errors.email = "Enter a valid email address so we can reply.";
  const phone = input.phone.trim();
  if (phone && !PHONE.test(phone)) errors.phone = "Enter a phone number using digits, spaces and an optional leading +.";
  const message = input.message.replace(/\r\n/g, "\n").trim();
  if (message.length < 2) errors.message = "Write your message.";
  else if (message.length > 2000) errors.message = "Keep your message under 2,000 characters.";
  if (Object.keys(errors).length) return { ok: false, errors };
  // A filled-in hidden field is a bot. Answer as if it worked and store nothing.
  if (input.website.trim()) return { ok: true, name, email: email.data! };
  const tooMany = { ok: false as const, errors: { form: "You've sent several messages in the last hour. Please call us, or try again later." } };
  if (input.ip && !(await reserve(db, `enquiry:ip:${sha256(input.ip)}`, ENQUIRY_LIMITS.perIp)).allowed) return tooMany;
  if (!(await reserve(db, `enquiry:email:${sha256(email.data!)}`, ENQUIRY_LIMITS.perEmail)).allowed) return tooMany;

  const [row] = await db.insert(enquiries).values({ name, email: email.data!, phone, message, status: "new", createdAt: now() }).returning({ id: enquiries.id });
  const { businessEmail, businessName } = await getSettings(db, ["businessEmail", "businessName"]);
  if (!(await reserve(db, ENQUIRY_EMAIL_KEY, ENQUIRY_LIMITS.emailsPerHour)).allowed) return { ok: true, name, email: email.data! };
  const to = businessEmail ? [businessEmail] : (await db.select({ email: users.email }).from(users).where(and(eq(users.role, "admin"), isNull(users.deletedAt)))).map((u) => u.email);
  for (const address of to)
    await sendEmail(db, {
      to: address,
      template: "enquiry",
      subject: `New enquiry from ${name.replace(/[\r\n]+/g, " ")}`,
      body: `${name} sent a message through the ${businessName} website.\n\nEmail: ${email.data}${phone ? `\nPhone: ${phone}` : ""}\n\n${message}\n\nReply to them directly. All enquiries: ${appUrl(`/admin/enquiries#e-${row.id}`)}`,
    });
  return { ok: true, name, email: email.data! };
}

export async function listEnquiries(db: DB) {
  return db.select().from(enquiries).orderBy(desc(enquiries.createdAt)).limit(500);
}

export async function markEnquiry(db: DB, actorId: string, id: string, handled: boolean): Promise<boolean> {
  const done = await db
    .update(enquiries)
    .set(handled ? { status: "handled", handledAt: now(), handledBy: actorId } : { status: "new", handledAt: null, handledBy: null })
    .where(eq(enquiries.id, id))
    .returning({ id: enquiries.id });
  return done.length > 0;
}

export async function deleteEnquiry(db: DB, actorId: string, id: string): Promise<boolean> {
  const gone = await db.delete(enquiries).where(eq(enquiries.id, id)).returning({ name: enquiries.name });
  if (!gone.length) return false;
  await audit(db, { actorId, action: "enquiry.delete", entity: "enquiry", entityId: id, summary: `Enquiry from ${gone[0].name} deleted` });
  return true;
}
