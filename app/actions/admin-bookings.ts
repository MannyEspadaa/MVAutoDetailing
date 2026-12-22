"use server";
import { revalidatePath } from "next/cache";
import { canAccess } from "@/lib/auth/policy";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { assignStaff, cancelByAdmin, confirmBooking, createWalkIn, moveBooking, setInternalNote } from "@/server/booking/admin";
import { addCustomerNote, removeCustomerNote } from "@/server/customers";
import { recordPayment, refundByAdmin } from "@/server/booking/money";
import { formatMoney } from "@/lib/money";
import { isIsoDate, timeToMinutes } from "@/lib/dates";
import { checked, str, uuid, type FormState } from "@/lib/form";

const GONE: FormState = { error: "This booking no longer exists.", at: Date.now() };

function refresh(id?: string) {
  revalidatePath("/admin", "layout");
  revalidatePath("/account", "layout");
  if (id) revalidatePath(`/admin/bookings/${id}`);
}

function startOf(fd: FormData): { date: string; startMin: number } | null {
  const date = str(fd, "date");
  const time = str(fd, "time");
  if (!isIsoDate(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  return { date, startMin: timeToMinutes(time) };
}

// UC-14 step 3.
export const confirmBookingAction = protectedAction("manageBookings", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await confirmBooking(await getDb(), user.id, id);
  if (!r.ok) return { error: r.error, at: Date.now() };
  refresh(id);
  return { ok: true, message: "Booking confirmed.", at: Date.now() };
});

// UC-16 / FR-A6c.
export const assignStaffAction = protectedAction("manageBookings", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const raw = str(fd, "staffId");
  const staffId = raw === "" ? null : uuid(fd, "staffId");
  if (raw !== "" && !staffId) return { errors: { staffId: "Choose a staff member." }, error: "Choose a staff member.", at: Date.now() };
  const r = await assignStaff(await getDb(), user.id, id, staffId);
  if (!r.ok) return { error: r.error, errors: { staffId: r.error }, at: Date.now() };
  refresh(id);
  return { ok: true, message: staffId ? "Staff member assigned." : "Assignment removed.", at: Date.now() };
});

// UC-14 step 4 (form on the booking page, and the calendar's drag-and-drop).
export const moveBookingAction = protectedAction("manageBookings", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const at = startOf(fd);
  if (!at) return { error: "Choose a date and a time.", errors: { time: "Choose a date and a time." }, at: Date.now() };
  const r = await moveBooking(await getDb(), user.id, id, at.date, at.startMin, checked(fd, "notify"));
  if (!r.ok) return { error: r.error, at: Date.now() };
  refresh(id);
  return { ok: true, message: checked(fd, "notify") ? "Booking moved. The customer has been told." : "Booking moved. The customer was not told.", at: Date.now() };
});

// FR-A3d.
export const cancelBookingAction = protectedAction("manageBookings", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const fee = str(fd, "expectFeeCents");
  const back = str(fd, "expectRefundCents");
  const expect = /^\d{1,9}$/.test(fee) && /^\d{1,9}$/.test(back) ? { feeCents: Number(fee), refundCents: Number(back) } : undefined;
  // A-74 / review F-2: waiving the fee refunds more money, so it stays with admins even
  // when a staff member holds the "Manage bookings" grant (D-09).
  if (checked(fd, "waiveFee") && !canAccess(user, "refunds")) return { error: "Only an admin can waive the cancellation fee.", at: Date.now() };
  const r = await cancelByAdmin(await getDb(), user.id, id, str(fd, "reason"), checked(fd, "notify"), checked(fd, "waiveFee"), expect);
  if (!r.ok) return { error: r.error, errors: r.error === "Choose a reason." ? { reason: r.error } : undefined, at: Date.now() };
  refresh(id);
  const money = [r.feeCents ? `${formatMoney(r.feeCents)} kept` : "", r.refundedCents ? `${formatMoney(r.refundedCents)} refunded` : ""].filter(Boolean).join(", ");
  return { ok: true, message: `Booking cancelled. The time is free again.${money ? ` ${money}.` : ""}`, at: Date.now() };
});

// TC-059 s1.
export const saveNoteAction = protectedAction("manageBookings", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await setInternalNote(await getDb(), user.id, id, str(fd, "note"));
  if (!r.ok) return { error: r.error, errors: r.errors, at: Date.now() };
  refresh(id);
  return { ok: true, message: "Note saved.", at: Date.now() };
});

// UC-14 step 5 / FR-A3b.
export const walkInAction = protectedAction("manageBookings", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const at = startOf(fd);
  if (!at) return { error: "Choose a date and a time.", errors: { time: "Choose a date and a time." }, at: Date.now() };
  const r = await createWalkIn(await getDb(), user.id, {
    customerEmail: str(fd, "customerEmail"),
    name: str(fd, "name"),
    phone: str(fd, "phone"),
    make: str(fd, "make"),
    model: str(fd, "model"),
    size: str(fd, "size"),
    serviceId: str(fd, "serviceId"),
    addOnIds: fd.getAll("addOnIds").filter((v): v is string => typeof v === "string"),
    location: str(fd, "location"),
    address: str(fd, "address"),
    date: at.date,
    startMin: at.startMin,
    staffId: uuid(fd, "staffId"),
    notes: str(fd, "notes"),
  });
  if (!r.ok) return { error: r.error, errors: r.errors, at: Date.now() };
  refresh(r.id);
  return { ok: true, message: "Booking added.", redirectTo: `/admin/bookings/${r.id}?created=1`, at: Date.now() };
});

// UC-18 / FR-A9: a balance taken in person. Staff: own jobs only (D-02, checked in recordPayment).
export const recordPaymentAction = protectedAction("recordPayment", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await recordPayment(await getDb(), { id: user.id, role: user.role }, id, { amount: str(fd, "amount"), method: str(fd, "method") });
  if (!r.ok) return { error: r.error, errors: { amount: r.error }, at: Date.now() };
  refresh(id);
  return { ok: true, message: "Payment recorded.", at: Date.now() };
});

// UC-18 / TC-065: refunds are admin only, even for staff granted bookings (A-74).
export const refundAction = protectedAction("refunds", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await refundByAdmin(await getDb(), user.id, id, { amount: str(fd, "amount"), to: str(fd, "to"), note: str(fd, "note") });
  if (!r.ok) return { error: r.error, errors: { refund: r.error }, at: Date.now() };
  refresh(id);
  return { ok: true, message: "Refund recorded.", at: Date.now() };
});

// FR-A8.
export const addCustomerNoteAction = protectedAction("customerRecords", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "customerId");
  if (!id) return { error: "This customer no longer exists.", at: Date.now() };
  const r = await addCustomerNote(await getDb(), user.id, id, str(fd, "body"));
  if (!r.ok) return { error: r.error, errors: { body: r.error }, at: Date.now() };
  revalidatePath(`/admin/customers/${id}`);
  return { ok: true, message: "Note added.", at: Date.now() };
});

export const removeCustomerNoteAction = protectedAction("customerRecords", async (user, fd: FormData): Promise<void> => {
  const id = uuid(fd, "noteId");
  const customerId = uuid(fd, "customerId");
  if (!id) return;
  await removeCustomerNote(await getDb(), user.id, id);
  if (customerId) revalidatePath(`/admin/customers/${customerId}`);
});
