import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { addOns, bookings, extraWork, jobChecklist, jobPhotos, jobUpdates, payments, reviews, services, users, type PriceSnapshot } from "@/db/schema";
import { now, HOUR } from "@/lib/clock";
import { audit } from "@/lib/audit";
import { formatDate, minutesToTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { scheduleJob } from "@/lib/jobs";
import { appUrl } from "@/lib/notify/outbox";
import { messageCustomer } from "@/server/messages";
import { hasGrant, type Role } from "@/lib/auth/policy";
import { balanceDue, STATUS_LABEL, type BookingRow } from "./service";
import { sendTemplate, tellStaff } from "./notices";

// Phase 7: the staff job board (FR-A7, UC-17), live progress for the customer (FR-C8), service
// history (FR-C9) and the review request (UC-17 step 6).

export type Actor = { id: string; role: Role; permissions?: readonly string[] };
export type Fail = { ok: false; error: string; errors?: Record<string, string>; forbidden?: boolean };
type Ok<T = object> = { ok: true } & T;

/** FR-A7c / TC-050: the only moves a job can make, all forward along the lifecycle. */
export const NEXT_STATUS: Record<string, "in_progress" | "ready" | "completed" | undefined> = {
  confirmed: "in_progress",
  in_progress: "ready",
  ready: "completed",
};
export const NEXT_LABEL: Record<string, string> = { in_progress: "Mark In progress", ready: "Mark Ready for pickup", completed: "Mark Completed" };
/** UC-17 step 6: "a few hours later". A-64. */
export const REVIEW_REQUEST_DELAY = 4 * HOUR;
const WORKING = ["confirmed", "in_progress", "ready"] as const;
const MAX_PHOTOS = 30;
const MAX_NOTE = 2000;

/** Admins work on any job; staff only on one assigned to them (ACCESS-3, TC-051). */
export function canWorkOn(actor: Actor, b: { assignedStaffId: string | null }): boolean {
  return actor.role === "admin" || b.assignedStaffId === actor.id;
}

/**
 * The job, if this person may see it ("view") or work on it ("work", the default).
 * Another staff member's job is refused, not shown. The D-09 "View all jobs" grant opens
 * other jobs for viewing only (A-72, review F-1): every change still needs the assigned
 * staff member or an admin.
 */
export async function loadJob(db: DB, actor: Actor, id: string, mode: "view" | "work" = "work"): Promise<BookingRow | Fail> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "This job no longer exists." };
  const [b] = await db.select().from(bookings).where(eq(bookings.id, id));
  if (!b) return { ok: false, error: "This job no longer exists." };
  const allowed = canWorkOn(actor, b) || (mode === "view" && hasGrant(actor, "allJobs"));
  if (!allowed) return { ok: false, error: "This job isn't assigned to you.", forbidden: true };
  return b;
}

/** FR-A7: the checklist for a service is the list of what it includes (A-63). */
export async function checklistItems(db: DB, serviceId: string | null): Promise<string[]> {
  if (!serviceId) return [];
  const [s] = await db.select({ inclusions: services.inclusions }).from(services).where(eq(services.id, serviceId));
  return [...new Set((s?.inclusions ?? []).map((i) => i.trim()).filter(Boolean))];
}

export async function checklistFor(db: DB, b: { id: string; serviceId: string | null }) {
  const items = await checklistItems(db, b.serviceId);
  const done = await db.select().from(jobChecklist).where(eq(jobChecklist.bookingId, b.id));
  return items.map((item) => ({ item, done: done.some((d) => d.item === item) }));
}

export async function photosFor(db: DB, bookingId: string) {
  return db.select().from(jobPhotos).where(eq(jobPhotos.bookingId, bookingId)).orderBy(asc(jobPhotos.createdAt));
}

export async function updatesFor(db: DB, bookingId: string) {
  const rows = await db
    .select({ id: jobUpdates.id, status: jobUpdates.status, note: jobUpdates.note, createdAt: jobUpdates.createdAt, staffName: users.name, staffEmail: users.email })
    .from(jobUpdates)
    .leftJoin(users, eq(users.id, jobUpdates.staffId))
    .where(eq(jobUpdates.bookingId, bookingId))
    .orderBy(asc(jobUpdates.createdAt));
  return rows.map((r) => ({ ...r, by: r.staffName || r.staffEmail || "" }));
}

export async function extraWorkFor(db: DB, bookingId: string) {
  return db.select().from(extraWork).where(eq(extraWork.bookingId, bookingId)).orderBy(asc(extraWork.createdAt));
}

/** Everything the job page shows. */
export async function jobDetail(db: DB, actor: Actor, id: string) {
  const b = await loadJob(db, actor, id, "view");
  if ("ok" in b) return b;
  const [checklist, photos, updates, extras, paid] = await Promise.all([
    checklistFor(db, b),
    photosFor(db, b.id),
    updatesFor(db, b.id),
    extraWorkFor(db, b.id),
    db.select({ kind: payments.kind, amountCents: payments.amountCents }).from(payments).where(eq(payments.bookingId, b.id)),
  ]);
  const people = await db
    .select({ id: users.id, name: users.name, email: users.email, phone: users.phone })
    .from(users)
    .where(inArray(users.id, [b.customerId, b.assignedStaffId].filter(Boolean) as string[]));
  const c = people.find((p) => p.id === b.customerId);
  const s = people.find((p) => p.id === b.assignedStaffId);
  const offered = await db.select({ id: addOns.id, name: addOns.name, priceCents: addOns.priceCents }).from(addOns).where(eq(addOns.active, true)).orderBy(asc(addOns.name));
  const asked = new Set(extras.filter((e) => e.status !== "declined" && e.status !== "withdrawn").map((e) => e.addOnId));
  return {
    ok: true as const,
    b,
    canWork: canWorkOn(actor, b),
    checklist,
    photos,
    updates,
    extras,
    dueCents: balanceDue(b, paid),
    customerName: c?.name || c?.email || b.guestName || "",
    customerPhone: c?.phone || b.guestPhone || "",
    staffName: s ? s.name || s.email : null,
    addOnChoices: offered
      .filter((a) => !b.addOnIds.includes(a.id) && !asked.has(a.id))
      .map((a) => ({ ...a, newTotalCents: totalWithExtra(b.price, a.name, a.priceCents) })),
  };
}

// ---------------------------------------------------------------------------------------------
// Checklist, notes and photos (UC-17 steps 2–4).

export async function saveChecklist(db: DB, actor: Actor, id: string, ticked: string[]): Promise<Ok | Fail> {
  const b = await loadJob(db, actor, id);
  if ("ok" in b) return b;
  if (b.status !== "in_progress" && b.status !== "ready") return { ok: false, error: "The checklist can be filled in once the job is In progress." };
  const items = await checklistItems(db, b.serviceId);
  if (!items.length) return { ok: false, error: "This service has no checklist." };
  const want = new Set(ticked.filter((t) => items.includes(t)));
  await db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const have = await t.select({ item: jobChecklist.item }).from(jobChecklist).where(eq(jobChecklist.bookingId, b.id));
    const off = have.map((h) => h.item).filter((i) => !want.has(i));
    if (off.length) await t.delete(jobChecklist).where(and(eq(jobChecklist.bookingId, b.id), inArray(jobChecklist.item, off)));
    const on = [...want].filter((i) => !have.some((h) => h.item === i));
    if (on.length) await t.insert(jobChecklist).values(on.map((item) => ({ bookingId: b.id, item, doneBy: actor.id, doneAt: now() })));
  });
  return { ok: true };
}

export async function addNote(db: DB, actor: Actor, id: string, note: string): Promise<Ok | Fail> {
  const text = note.replace(/\r\n/g, "\n").trim();
  if (!text) return { ok: false, error: "Write the note first.", errors: { note: "Write the note first." } };
  if (text.length > MAX_NOTE) return { ok: false, error: "Keep the note under 2,000 characters.", errors: { note: "Keep the note under 2,000 characters." } };
  const b = await loadJob(db, actor, id);
  if ("ok" in b) return b;
  if (!(WORKING as readonly string[]).includes(b.status)) return { ok: false, error: `This job is ${STATUS_LABEL[b.status].toLowerCase()}; notes can't be added.` };
  await db.insert(jobUpdates).values({ bookingId: b.id, staffId: actor.id, status: null, note: text, createdAt: now() });
  return { ok: true };
}

/** Records an uploaded photo (already saved privately by the caller) against the job. */
export async function addPhoto(db: DB, actor: Actor, id: string, kind: string, mediaId: string): Promise<Ok | Fail> {
  if (kind !== "before" && kind !== "after") return { ok: false, error: "Choose before or after.", errors: { kind: "Choose before or after." } };
  const b = await loadJob(db, actor, id);
  if ("ok" in b) return b;
  if (!(WORKING as readonly string[]).includes(b.status)) return { ok: false, error: `This job is ${STATUS_LABEL[b.status].toLowerCase()}; photos can't be added.` };
  const have = await db.select({ id: jobPhotos.id }).from(jobPhotos).where(eq(jobPhotos.bookingId, b.id));
  if (have.length >= MAX_PHOTOS) return { ok: false, error: `A job can have up to ${MAX_PHOTOS} photos.` };
  await db.insert(jobPhotos).values({ bookingId: b.id, mediaId, kind, uploadedBy: actor.id, createdAt: now() });
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------
// Status (FR-A7c, TC-050; D-18) and what each move sends (UC-17 steps 2, 4, 6).

export async function advanceJob(db: DB, actor: Actor, id: string, to: string): Promise<Ok | Fail> {
  const b = await loadJob(db, actor, id);
  if ("ok" in b) return b;
  const next = NEXT_STATUS[b.status];
  if (!next || next !== to)
    return {
      ok: false,
      error: next
        ? `A ${STATUS_LABEL[b.status]} job can only move to ${STATUS_LABEL[next]}.`
        : b.status === "booked"
          ? "This booking isn't confirmed yet, so work can't start."
          : `This job is ${STATUS_LABEL[b.status]}; its status can't change.`,
    };
  const res = await db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const [locked] = await t.select().from(bookings).where(eq(bookings.id, b.id)).for("update");
    if (!locked || locked.status !== b.status) return { ok: false, error: "This job changed while you were looking at it. Reload and try again." } as Fail;
    if (next === "ready" && (await extraWorkFor(t, b.id)).some((e) => e.status === "pending"))
      return { ok: false, error: "The customer hasn't answered the extra-work request yet. Wait for their answer, or withdraw it." } as Fail;
    if (next === "completed") {
      // D-18: Completed means the balance is paid.
      const paid = await t.select({ kind: payments.kind, amountCents: payments.amountCents }).from(payments).where(eq(payments.bookingId, b.id));
      const due = balanceDue(locked, paid);
      if (due > 0) return { ok: false, error: `Record the ${formatMoney(due)} balance before marking the job Completed.` } as Fail;
    }
    await t.update(bookings).set({ status: next, updatedAt: now() }).where(eq(bookings.id, b.id));
    await t.insert(jobUpdates).values({ bookingId: b.id, staffId: actor.id, status: next, note: "", createdAt: now() });
    await audit(t, { actorId: actor.id, action: "booking.status", entity: "booking", entityId: b.id, summary: `Booking ${b.ref}: ${STATUS_LABEL[b.status]} → ${STATUS_LABEL[next]}` });
    if (next === "completed" && b.customerId) await scheduleJob(t, "review_request", new Date(now().getTime() + REVIEW_REQUEST_DELAY), { bookingId: b.id });
    return { ok: true } as const;
  });
  if (!res.ok) return res;
  const fresh = (await db.select().from(bookings).where(eq(bookings.id, b.id)))[0];
  if (next === "in_progress")
    await messageCustomer(db, fresh, {
      template: "job_in_progress",
      kind: "update",
      subject: `We've started on your ${fresh.vehicleLabel}`,
      body: `Work on your ${fresh.serviceName} has started.${fresh.customerId ? `\n\nFollow the progress and see the photos: ${appUrl(`/account/appointments/${fresh.id}`)}` : ""}\n\nBooking reference: ${fresh.ref}`,
    });
  if (next === "ready") await sendTemplate(db, fresh, "ready");
  if (next === "completed") await sendInvoice(db, fresh);
  return { ok: true };
}

/** UC-17 step 6: the invoice, sent when the job is Completed. */
async function sendInvoice(db: DB, b: BookingRow) {
  const paid = await db.select().from(payments).where(eq(payments.bookingId, b.id)).orderBy(asc(payments.createdAt));
  const LABEL: Record<string, string> = { deposit: "Deposit", balance: "Balance", refund: "Refund", fee: "Cancellation fee kept" };
  const lines = [
    ...b.price.lines.map((l) => `${l.label}: ${formatMoney(l.cents)}`),
    ...(b.price.taxCents ? [`Tax: ${formatMoney(b.price.taxCents)}`] : []),
    `Total: ${formatMoney(b.totalCents)}`,
    "",
    ...paid.map((p) => `${LABEL[p.kind] ?? p.kind} (${p.method === "cash" ? "cash" : p.cardLast4 ? `card ending ${p.cardLast4}` : "card"}): ${p.kind === "refund" ? "−" : ""}${formatMoney(p.amountCents)}`),
    `Balance due: ${formatMoney(balanceDue(b, paid))}`,
    `Status: ${balanceDue(b, paid) === 0 ? "Paid" : "Outstanding"}`,
  ];
  await messageCustomer(db, b, {
    template: "invoice",
    kind: "update",
    subject: `Invoice for booking ${b.ref}: ${b.serviceName}, ${formatDate(b.date)}`,
    body: `Thank you. Your ${b.serviceName} on ${formatDate(b.date)} at ${minutesToTime(b.startMin)} is complete.\n\n${lines.join("\n")}${b.customerId ? `\n\nDownload the invoice (PDF): ${appUrl(`/account/appointments/${b.id}/invoice`)}` : ""}\n\nBooking reference: ${b.ref}`,
  });
}

/** The review request job (UC-17 step 6). Sent once, only if the job is still Completed and unreviewed. */
export async function runReviewRequest(db: DB, payload: Record<string, unknown>): Promise<void> {
  const id = String(payload.bookingId ?? "");
  const [b] = await db.select().from(bookings).where(eq(bookings.id, id));
  if (!b || b.status !== "completed" || !b.customerId) return;
  const [r] = await db.select({ id: reviews.id }).from(reviews).where(eq(reviews.bookingId, id));
  if (r) return;
  await sendTemplate(db, b, "review_request", `/account/appointments/${b.id}#review`);
}

// ---------------------------------------------------------------------------------------------
// UC-17 alternate flow 3a: extra work (TC-048), declined (TC-049, D-08).

export async function requestExtraWork(db: DB, actor: Actor, id: string, addOnId: string): Promise<Ok | Fail> {
  const b = await loadJob(db, actor, id);
  if ("ok" in b) return b;
  if (b.status !== "in_progress") return { ok: false, error: "Extra work can be added while the job is In progress." };
  if (!b.customerId) return { ok: false, error: "This customer booked as a guest, so they can't approve it online. Ask them in person or by phone." };
  const [a] = await db.select().from(addOns).where(and(eq(addOns.id, addOnId), eq(addOns.active, true)));
  if (!a) return { ok: false, error: "Choose an add-on.", errors: { addOnId: "Choose an add-on." } };
  if (b.addOnIds.includes(a.id)) return { ok: false, error: `${a.name} is already part of this job.` };
  // Under the booking's row lock, so it can't cross a Ready for pickup (review F-5).
  const made = await db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const [locked] = await t.select().from(bookings).where(eq(bookings.id, b.id)).for("update");
    if (!locked || locked.status !== "in_progress") return { ok: false, error: "Extra work can be added while the job is In progress." } as Fail;
    const open = (await extraWorkFor(t, b.id)).filter((e) => e.status === "pending" || e.status === "approved");
    if (open.some((e) => e.addOnId === a.id)) return { ok: false, error: `${a.name} has already been sent to the customer.` } as Fail;
    const [inserted] = await t
      .insert(extraWork)
      .values({ bookingId: b.id, addOnId: a.id, name: a.name, priceCents: a.priceCents, status: "pending", requestedBy: actor.id, createdAt: now() })
      .returning({ id: extraWork.id });
    return { ok: true, id: inserted.id } as const;
  });
  if (!made.ok) return made;
  const row = { id: made.id };
  const newTotal = totalWithExtra(b.price, a.name, a.priceCents);
  await audit(db, { actorId: actor.id, action: "booking.extra_work", entity: "booking", entityId: b.id, summary: `Booking ${b.ref}: ${a.name} (${formatMoney(a.priceCents)}) sent to the customer to approve` });
  await messageCustomer(db, b, {
    template: "extra_work",
    kind: "update",
    subject: `Please approve extra work on your ${b.vehicleLabel}`,
    body: `While working on your ${b.vehicleLabel}, we found it would benefit from ${a.name} (${formatMoney(a.priceCents)}).\n\nNew total if you approve: ${formatMoney(newTotal)} (now ${formatMoney(b.totalCents)}).\n\nApprove or decline: ${appUrl(`/account/appointments/${b.id}#extra-${row.id}`)}\n\nBooking reference: ${b.ref}`,
  });
  return { ok: true };
}

export async function withdrawExtraWork(db: DB, actor: Actor, id: string, extraId: string): Promise<Ok | Fail> {
  const b = await loadJob(db, actor, id);
  if ("ok" in b) return b;
  const done = await db
    .update(extraWork)
    .set({ status: "withdrawn", decidedAt: now() })
    .where(and(eq(extraWork.id, extraId), eq(extraWork.bookingId, b.id), eq(extraWork.status, "pending")))
    .returning({ name: extraWork.name });
  if (!done.length) return { ok: false, error: "That request has already been answered." };
  await audit(db, { actorId: actor.id, action: "booking.extra_work", entity: "booking", entityId: b.id, summary: `Booking ${b.ref}: request for ${done[0].name} withdrawn` });
  return { ok: true };
}

/** The booking total if an extra line is approved: the same figure `decideExtraWork` stores (review F-1). */
export function totalWithExtra(p: PriceSnapshot, label: string, cents: number): number {
  return withLine(p, label, cents).totalCents;
}

/** A price snapshot with one more line; tax at the booking's own rate (PT-08). */
function withLine(p: PriceSnapshot, label: string, cents: number): PriceSnapshot {
  const lines = [...p.lines, { label, cents }];
  const subtotalCents = lines.reduce((t, l) => t + l.cents, 0);
  const taxCents = Math.round((subtotalCents * p.taxRateBps) / 10_000);
  const totalCents = subtotalCents + taxCents;
  return { ...p, lines, subtotalCents, taxCents, totalCents, balanceCents: totalCents - p.depositCents };
}

/** The customer answers (TC-048 s2 approve; TC-049 decline, D-08). Only on their own booking. */
export async function decideExtraWork(db: DB, userId: string, bookingId: string, extraId: string, approve: boolean): Promise<Ok<{ totalCents: number }> | Fail> {
  const res = await db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const [b] = await t.select().from(bookings).where(and(eq(bookings.id, bookingId), eq(bookings.customerId, userId))).for("update");
    if (!b) return { ok: false, error: "This booking no longer exists." } as Fail;
    const [e] = await t.select().from(extraWork).where(and(eq(extraWork.id, extraId), eq(extraWork.bookingId, b.id)));
    if (!e || e.status !== "pending") return { ok: false, error: "This request has already been answered or withdrawn." } as Fail;
    if (b.status !== "in_progress") return { ok: false, error: "This job has moved on, so the request can't be answered online. Please call us." } as Fail;
    await t.update(extraWork).set({ status: approve ? "approved" : "declined", decidedAt: now() }).where(eq(extraWork.id, e.id));
    let total = b.totalCents;
    if (approve) {
      const price = withLine(b.price, e.name, e.priceCents);
      total = price.totalCents;
      await t
        .update(bookings)
        .set({ price, totalCents: price.totalCents, addOnIds: e.addOnId ? [...b.addOnIds, e.addOnId] : b.addOnIds, updatedAt: now() })
        .where(eq(bookings.id, b.id));
    }
    await audit(t, {
      actorId: userId,
      action: "booking.extra_work",
      entity: "booking",
      entityId: b.id,
      summary: approve ? `Booking ${b.ref}: customer approved ${e.name}; total ${formatMoney(b.totalCents)} → ${formatMoney(total)}` : `Booking ${b.ref}: customer declined ${e.name}; total unchanged`,
    });
    return { ok: true, b, e, total } as const;
  });
  if (!res.ok) return res;
  await tellStaff(
    db,
    res.b.assignedStaffId,
    approve ? `Extra work approved: ${res.e.name}` : `Extra work declined: ${res.e.name}`,
    approve
      ? `The customer approved ${res.e.name} (${formatMoney(res.e.priceCents)}) for booking ${res.b.ref}. New total: ${formatMoney(res.total)}.`
      : `The customer declined ${res.e.name} for booking ${res.b.ref}. Carry on with the job as booked; the total stays ${formatMoney(res.total)}.`,
  );
  return { ok: true, totalCents: res.total };
}

// ---------------------------------------------------------------------------------------------
// What the customer sees (FR-C8, FR-C9).

/** Status changes and photos for the customer's booking page. Staff notes stay with the team (A-66). */
export async function customerProgress(db: DB, bookingId: string) {
  const [updates, photos, extras] = await Promise.all([updatesFor(db, bookingId), photosFor(db, bookingId), extraWorkFor(db, bookingId)]);
  return {
    timeline: updates.filter((u) => u.status).map((u) => ({ status: u.status as string, at: u.createdAt })),
    photos,
    extras: extras.filter((e) => e.status !== "withdrawn"),
  };
}

/** FR-C9 / TC-039: Completed bookings for one of the customer's vehicles, newest first. */
export async function vehicleHistory(db: DB, userId: string, vehicleId: string) {
  const rows = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.customerId, userId), eq(bookings.vehicleId, vehicleId), eq(bookings.status, "completed")))
    .orderBy(desc(bookings.date), desc(bookings.startMin));
  const ids = rows.map((r) => r.id);
  const photos = ids.length ? await db.select().from(jobPhotos).where(inArray(jobPhotos.bookingId, ids)).orderBy(asc(jobPhotos.createdAt)) : [];
  return rows.map((b) => ({
    id: b.id,
    date: b.date,
    startMin: b.startMin,
    ref: b.ref,
    services: b.price.lines.map((l) => l.label),
    totalCents: b.totalCents,
    photos: photos.filter((p) => p.bookingId === b.id),
  }));
}

/** Who may see a job photo: the booking's customer, its assigned staff member, admins. */
export async function photoForViewer(db: DB, viewer: Actor, photoId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(photoId)) return null;
  const [p] = await db
    .select({ mediaId: jobPhotos.mediaId, customerId: bookings.customerId, staffId: bookings.assignedStaffId })
    .from(jobPhotos)
    .innerJoin(bookings, eq(bookings.id, jobPhotos.bookingId))
    .where(eq(jobPhotos.id, photoId));
  if (!p) return null;
  const ok = hasGrant(viewer, "allJobs") || (viewer.role === "staff" && p.staffId === viewer.id) || (viewer.role === "customer" && p.customerId === viewer.id);
  return ok ? p.mediaId : null;
}
