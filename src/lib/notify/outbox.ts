import type { DB } from "@/db";
import { outbox } from "@/db/schema";
import { now } from "@/lib/clock";

export type EmailMessage = {
  to: string;
  template: string;
  subject: string;
  body: string;
  userId?: string | null;
};

/**
 * Sends an email through the configured transport and records it in the outbox.
 * Development and tests use the "outbox" transport: the outbox table is the mailbox
 * (test environment assumption: "a mailbox the tester can read").
 * Production (P10, A-100): MAIL_TRANSPORT=postmark or resend sends through that provider's HTTP
 * API with MAIL_API_KEY, from MAIL_FROM. SMTP would need a mail package (not installed). A send that
 * fails is stored as "failed" with the provider's error; it never breaks the action that sent it.
 */
export function mailTransport(): string {
  return process.env.MAIL_TRANSPORT ?? "outbox";
}

/** The dev mailbox page exists only while the outbox is the transport (review F-7). */
export function devMailboxEnabled(): boolean {
  return mailTransport() === "outbox";
}

/** Link tokens are kept out of stored copies once a real transport delivers the mail (review F-7). */
export function redactTokens(body: string): string {
  return body.replace(/([?&]token=)[A-Za-z0-9_-]+/g, "$1[redacted]");
}

type Provider = { url: string; headers: (key: string) => Record<string, string>; body: (from: string, m: EmailMessage) => unknown };
const PROVIDERS: Record<string, Provider> = {
  postmark: {
    url: "https://api.postmarkapp.com/email",
    headers: (key) => ({ "X-Postmark-Server-Token": key }),
    body: (from, m) => ({ From: from, To: m.to, Subject: m.subject, TextBody: m.body, MessageStream: "outbound" }),
  },
  resend: {
    url: "https://api.resend.com/emails",
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
    body: (from, m) => ({ from, to: [m.to], subject: m.subject, text: m.body }),
  },
};

/** Sends through the configured provider. Returns null when sent, or the error to store. */
async function deliver(transport: string, msg: EmailMessage): Promise<string | null> {
  const p = Object.hasOwn(PROVIDERS, transport) ? PROVIDERS[transport] : null;
  const key = process.env.MAIL_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!p) return `Unknown MAIL_TRANSPORT "${transport}"`;
  if (!key || !from) return "MAIL_API_KEY and MAIL_FROM must be set";
  try {
    const res = await fetch(p.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...p.headers(key) },
      body: JSON.stringify(p.body(from, msg)),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return null;
    return `${transport} answered ${res.status}: ${(await res.text()).slice(0, 300)}`;
  } catch (err) {
    return `${transport} unreachable: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** Returns true when the message was sent (or kept in the local outbox), false when it failed. */
export async function sendEmail(db: DB, msg: EmailMessage): Promise<boolean> {
  const transport = mailTransport();
  const local = transport === "outbox";
  const error = local ? null : await deliver(transport, msg);
  if (error) console.error(`email "${msg.template}" to ${msg.to}: ${error}`);
  const t = now();
  await db.insert(outbox).values({
    userId: msg.userId ?? null,
    channel: "email",
    toAddress: msg.to.toLowerCase(),
    template: msg.template,
    subject: msg.subject,
    // Once a real provider has the message, the stored copy keeps no sign-in or reset tokens.
    body: local ? msg.body : redactTokens(msg.body),
    status: error ? "failed" : "sent",
    createdAt: t,
    sentAt: error ? null : t,
    error,
  });
  return !error;
}

export function appUrl(path: string): string {
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}${path}`;
}
