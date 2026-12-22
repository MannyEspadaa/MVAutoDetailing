"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { customerCancel, customerReschedule, rescheduleTimes } from "@/server/booking/changes";
import { payBalance } from "@/server/booking/money";
import { isIsoDate, timeToMinutes } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { str, uuid, type FormState } from "@/lib/form";

// UC-08 and UC-10, the customer's side. Only the signed-in customer's own bookings (checked in
// the service by owner); guests have no account and so no access (D-25).
const ownerOf = (u: { id: string }) => ({ key: `user:${u.id}`, userId: u.id });
const GONE: FormState = { error: "This booking no longer exists.", at: Date.now() };

/** The fee the customer saw and accepted, if any (UC-08 3a). */
function acceptedFee(fd: FormData): number | null {
  const v = str(fd, "acceptFeeCents");
  return /^\d{1,9}$/.test(v) ? Number(v) : null;
}

function refresh(id: string) {
  revalidatePath("/account", "layout");
  revalidatePath("/admin", "layout");
  revalidatePath(`/account/appointments/${id}`);
}

export type ChangeState = FormState & { needsConfirm?: boolean; feeCents?: number };

export const cancelMyBookingAction = protectedAction("customerDashboard", async (user, _p: ChangeState, fd: FormData): Promise<ChangeState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await customerCancel(await getDb(), ownerOf(user), id, acceptedFee(fd));
  if (!r.ok) return "needsConfirm" in r ? { needsConfirm: true, feeCents: r.feeCents, error: r.error, at: Date.now() } : { error: r.error, at: Date.now() };
  refresh(id);
  const parts = ["Your booking is cancelled."];
  if (r.feeCents) parts.push(`${formatMoney(r.feeCents)} was kept from your deposit.`);
  if (r.refundedCents) parts.push(`${formatMoney(r.refundedCents)} is being refunded to your card.`);
  return { ok: true, message: parts.join(" "), at: Date.now() };
});

export const rescheduleTimesAction = protectedAction("customerDashboard", async (user, id: string, weekStart: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !isIsoDate(weekStart)) return { ok: false as const, error: "Something went wrong. Reload the page." };
  return rescheduleTimes(await getDb(), ownerOf(user), id, weekStart);
});

export const rescheduleMyBookingAction = protectedAction("customerDashboard", async (user, _p: ChangeState, fd: FormData): Promise<ChangeState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const date = str(fd, "date");
  const time = str(fd, "time");
  if (!isIsoDate(date) || !/^\d{2}:\d{2}$/.test(time)) return { error: "Choose a new time.", at: Date.now() };
  const r = await customerReschedule(await getDb(), ownerOf(user), id, date, timeToMinutes(time), acceptedFee(fd));
  if (!r.ok) return "needsConfirm" in r ? { needsConfirm: true, feeCents: r.feeCents, error: r.error, at: Date.now() } : { error: r.error, at: Date.now() };
  refresh(id);
  return { ok: true, message: r.feeCents ? `Booking moved. ${formatMoney(r.feeCents)} was kept from your deposit.` : "Booking moved.", at: Date.now() };
});

export const payBalanceAction = protectedAction("customerDashboard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  const card = uuid(fd, "cardId");
  if (!id) return GONE;
  if (!card) return { error: "Choose one of your saved cards.", at: Date.now() };
  const r = await payBalance(await getDb(), user.id, id, card);
  if (!r.ok) return { error: r.error, at: Date.now() };
  refresh(id);
  return { ok: true, message: `Payment confirmed: ${formatMoney(r.cents)}. Thank you.`, at: Date.now() };
});
