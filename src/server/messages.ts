import { desc, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { messageTemplates, notifications, users } from "@/db/schema";
import { now } from "@/lib/clock";
import { sendEmail } from "@/lib/notify/outbox";
import { audit } from "@/lib/audit";

// ---------------------------------------------------------------------------------------------
// FR-A14: the four editable message templates.

export const TEMPLATE_KEYS = ["confirmation", "reminder", "ready", "review_request"] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export const TEMPLATE_LABEL: Record<TemplateKey, string> = {
  confirmation: "Booking confirmation",
  reminder: "Reminder (24 hours before)",
  ready: "Ready for pickup",
  review_request: "Review request",
};

/** Placeholders each template can use, with what they're replaced by. */
export const PLACEHOLDERS: Record<string, string> = {
  name: "the customer's first name, or \"there\"",
  business: "the business name",
  service: "the service booked",
  vehicle: "the vehicle",
  when: "date and time, for example Wed, 27 Jan 2027 at 10:00",
  date: "the date",
  ref: "the booking reference",
  details: "the booking details (service, vehicle, time, place, prices)",
  balance: "what is still to pay, or that it's paid",
  link: "the link to the booking (or how a guest can manage it)",
};

// The defaults reproduce the fixed wording used since Phase 4, so nothing changes until an admin
// edits a template.
export const DEFAULT_TEMPLATES: Record<TemplateKey, { subject: string; body: string }> = {
  confirmation: {
    subject: "Booking confirmed: {service}, {when}",
    body: "Thanks, your booking with {business} is confirmed.\n\n{details}\n\n{link}",
  },
  reminder: {
    subject: "Reminder: {service} tomorrow, {when}",
    body: "This is a reminder of your booking with {business}.\n\n{details}\n\n{link}",
  },
  ready: {
    subject: "Your {vehicle} is ready for pickup",
    body: "Hi {name},\n\nThe {service} on your {vehicle} is finished and it's ready to collect.\n\n{balance}\n\n{link}",
  },
  review_request: {
    subject: "How did we do? Review your {service}",
    body: "Hi {name},\n\nThanks for choosing {business}. If you have a minute, tell us how the {service} on {date} went. Your review helps other customers.\n\n{link}",
  },
};

export async function getTemplate(db: DB, key: TemplateKey): Promise<{ subject: string; body: string; edited: boolean }> {
  const [row] = await db.select().from(messageTemplates).where(eq(messageTemplates.key, key));
  return row ? { subject: row.subject, body: row.body, edited: true } : { ...DEFAULT_TEMPLATES[key], edited: false };
}

export async function listTemplates(db: DB) {
  const rows = await db.select().from(messageTemplates);
  return TEMPLATE_KEYS.map((key) => {
    const r = rows.find((x) => x.key === key);
    return { key, label: TEMPLATE_LABEL[key], subject: r?.subject ?? DEFAULT_TEMPLATES[key].subject, body: r?.body ?? DEFAULT_TEMPLATES[key].body, edited: !!r, updatedAt: r?.updatedAt ?? null };
  });
}

/** Replaces {placeholders}; an unknown one is left as written (saving refuses those anyway). */
export function render(text: string, values: Record<string, string>): string {
  return text.replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in values ? values[k] : m));
}

/** A subject is one line, whatever a placeholder holds (review F-4: no header injection). */
export function renderSubject(text: string, values: Record<string, string>): string {
  return render(text, values).replace(/\s*[\r\n]+\s*/g, " ").trim();
}

function unknownPlaceholders(text: string): string[] {
  return [...text.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]).filter((k) => !(k in PLACEHOLDERS));
}

export async function saveTemplate(
  db: DB,
  actorId: string,
  key: string,
  input: { subject: string; body: string },
): Promise<{ ok: true } | { ok: false; errors: Record<string, string> }> {
  if (!(TEMPLATE_KEYS as readonly string[]).includes(key)) return { ok: false, errors: { subject: "Unknown template." } };
  const subject = input.subject.trim();
  const body = input.body.replace(/\r\n/g, "\n").trim();
  const errors: Record<string, string> = {};
  if (!subject) errors.subject = "Enter a subject.";
  else if (subject.length > 200) errors.subject = "Keep the subject under 200 characters.";
  else if (subject.includes("\n")) errors.subject = "The subject must be one line.";
  if (!body) errors.body = "Enter the message.";
  else if (body.length > 5000) errors.body = "Keep the message under 5,000 characters.";
  if (!errors.subject && /\{(details)\}/.test(subject)) errors.subject = "{details} runs over several lines, so it can only go in the message.";
  for (const [field, text] of [["subject", subject], ["body", body]] as const) {
    const bad = unknownPlaceholders(text);
    if (bad.length && !errors[field]) errors[field] = `Unknown placeholder ${bad.map((b) => `{${b}}`).join(", ")}. Use only the ones listed.`;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const t = now();
  await db
    .insert(messageTemplates)
    .values({ key, subject, body, updatedAt: t, updatedBy: actorId })
    .onConflictDoUpdate({ target: messageTemplates.key, set: { subject, body, updatedAt: t, updatedBy: actorId } });
  await audit(db, { actorId, action: "template.save", entity: "template", entityId: key, summary: `Message template "${TEMPLATE_LABEL[key as TemplateKey]}" changed` });
  return { ok: true };
}

export async function resetTemplate(db: DB, actorId: string, key: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(TEMPLATE_KEYS as readonly string[]).includes(key)) return { ok: false, error: "Unknown template." };
  await db.delete(messageTemplates).where(eq(messageTemplates.key, key));
  await audit(db, { actorId, action: "template.reset", entity: "template", entityId: key, summary: `Message template "${TEMPLATE_LABEL[key as TemplateKey]}" set back to the default` });
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------
// Messages to customers (FR-C15, PT-03).

export type NotificationKind = "confirmation" | "reminder" | "promotion" | "update";

/**
 * Sends a message about a booking to its customer. An account holder always gets it in the
 * notification centre (FR-C15, PT-03b), and by email unless they turned email off (PT-03a). A guest
 * has no notification centre, so a guest gets the email only. Returns whether an email was sent.
 */
export async function messageCustomer(
  db: DB,
  b: { id: string; customerId: string | null; guestEmail: string | null },
  msg: { template: string; kind: NotificationKind; subject: string; body: string },
): Promise<boolean> {
  if (!b.customerId) {
    if (!b.guestEmail) return false;
    return sendEmail(db, { to: b.guestEmail, userId: null, template: msg.template, subject: msg.subject, body: msg.body });
  }
  const [u] = await db.select({ email: users.email, notifyEmail: users.notifyEmail, deletedAt: users.deletedAt }).from(users).where(eq(users.id, b.customerId));
  if (!u || u.deletedAt) return false;
  const email = u.notifyEmail;
  // Review P10 F-4: the notification records whether the email actually went.
  const sent = email ? await sendEmail(db, { to: u.email, userId: b.customerId, template: msg.template, subject: msg.subject, body: msg.body }) : false;
  await db.insert(notifications).values({
    userId: b.customerId,
    channel: "email",
    template: msg.template,
    kind: msg.kind,
    subject: msg.subject,
    body: msg.body,
    status: email ? (sent ? "sent" : "email_failed") : "not_emailed",
    bookingId: b.id,
    createdAt: now(),
  });
  return sent;
}

export async function listNotifications(db: DB, userId: string) {
  return db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(200);
}

export const KIND_LABEL: Record<string, string> = {
  confirmation: "Confirmation",
  reminder: "Reminder",
  promotion: "Promotion",
  update: "Booking update",
};
