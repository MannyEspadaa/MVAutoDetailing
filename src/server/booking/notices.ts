import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { bookings, payments, users } from "@/db/schema";
import { appUrl, sendEmail } from "@/lib/notify/outbox";
import { getSettings } from "@/lib/settings";
import { formatDate, minutesToTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { SIZE_LABEL } from "@/server/catalog";
import { getTemplate, messageCustomer, render, renderSubject, type NotificationKind, type TemplateKey } from "@/server/messages";
import { balanceDue } from "./service";

/** Tells the assigned staff member about a change to their job (UC-08 step 4, PT-04). */
export async function tellStaff(db: DB, staffId: string | null, subject: string, body: string) {
  if (!staffId) return;
  const [u] = await db.select({ email: users.email, deletedAt: users.deletedAt }).from(users).where(eq(users.id, staffId));
  if (!u || u.deletedAt) return;
  await sendEmail(db, { to: u.email, userId: staffId, template: "job_changed", subject, body: `${body}\n\nYour jobs: ${appUrl("/admin/jobs")}` });
}

type BookingRow = typeof bookings.$inferSelect;

/** Values for the template placeholders (FR-A14), from a booking. */
export async function bookingValues(db: DB, b: BookingRow, linkPath = `/account/appointments/${b.id}`): Promise<Record<string, string>> {
  const s = await getSettings(db, ["businessName", "address", "phone"]);
  let first = "";
  if (b.customerId) {
    const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, b.customerId));
    first = (u?.name ?? "").trim().split(/\s+/)[0] ?? "";
  } else first = (b.guestName ?? "").trim().split(/\s+/)[0] ?? "";
  const when = `${formatDate(b.date)} at ${minutesToTime(b.startMin)}`;
  const where = b.location === "mobile" ? `Mobile service at ${b.address}` : `Shop drop-off${s.address ? ` at ${s.address}` : ""}`;
  const paid = await db.select({ kind: payments.kind, amountCents: payments.amountCents }).from(payments).where(eq(payments.bookingId, b.id));
  const due = balanceDue(b, paid);
  const details = [
    `Service: ${b.serviceName}`,
    `Vehicle: ${b.vehicleLabel} (${SIZE_LABEL[b.size]})`,
    `When: ${when}`,
    `Where: ${where}`,
    `Total: ${formatMoney(b.totalCents)}`,
    `Deposit paid: ${formatMoney(b.depositCents)}`,
    `Balance due at the visit: ${formatMoney(b.totalCents - b.depositCents)}`,
    `Booking reference: ${b.ref}`,
  ].join("\n");
  const link = b.customerId
    ? `${linkPath.includes("#review") ? "Leave a review" : "Manage your booking"}: ${appUrl(linkPath)}`
    : `To change or cancel this booking, create an account with this email address or contact us${s.phone ? ` on ${s.phone}` : ""}.`;
  return {
    name: first || "there",
    business: s.businessName,
    service: b.serviceName,
    vehicle: b.vehicleLabel,
    when,
    date: formatDate(b.date),
    ref: b.ref,
    details,
    balance: due > 0 ? `${formatMoney(due)} is left to pay when you collect it.` : "Everything is paid.",
    link,
  };
}

const KIND: Record<TemplateKey, NotificationKind> = { confirmation: "confirmation", reminder: "reminder", ready: "update", review_request: "update" };
const OUTBOX: Record<TemplateKey, string> = { confirmation: "booking_confirmation", reminder: "booking_reminder", ready: "job_ready", review_request: "review_request" };

/** Sends one of the four template messages about a booking (FR-A14). Returns whether it was emailed. */
export async function sendTemplate(db: DB, b: BookingRow, key: TemplateKey, linkPath?: string): Promise<boolean> {
  const tpl = await getTemplate(db, key);
  const v = await bookingValues(db, b, linkPath);
  return messageCustomer(db, b, { template: OUTBOX[key], kind: KIND[key], subject: renderSubject(tpl.subject, v), body: render(tpl.body, v) });
}
