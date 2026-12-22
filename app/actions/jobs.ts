"use server";
import { revalidatePath } from "next/cache";
import { forbidden } from "next/navigation";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { addNote, addPhoto, advanceJob, decideExtraWork, requestExtraWork, saveChecklist, withdrawExtraWork, type Fail } from "@/server/booking/jobwork";
import { STATUS_LABEL } from "@/server/booking/service";
import { discardMedia, saveImage, UploadError } from "@/lib/media";
import { file, str, uuid, type FormState } from "@/lib/form";
import { formatMoney } from "@/lib/money";

// Phase 7: the staff job board (UC-17) and the customer's answer to extra work (UC-17 3a).
// Staff act only on jobs assigned to them; a request for another's job is refused with 403
// (ACCESS-3, TC-051), the same as the page.

const GONE: FormState = { error: "This job no longer exists.", at: Date.now() };

function refresh(id: string) {
  revalidatePath("/admin", "layout");
  revalidatePath("/account", "layout");
  revalidatePath(`/admin/jobs/${id}`);
  revalidatePath(`/account/appointments/${id}`);
}

function fail(r: Fail): FormState {
  if (r.forbidden) forbidden();
  return { error: r.error, errors: r.errors, at: Date.now() };
}

export const advanceJobAction = protectedAction("staffJobBoard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const to = str(fd, "to");
  const r = await advanceJob(await getDb(), user, id, to);
  if (!r.ok) return fail(r);
  refresh(id);
  return { ok: true, message: `Status: ${STATUS_LABEL[to]}.${to === "completed" ? " The invoice has been sent." : " The customer has been told."}`, at: Date.now() };
});

export const saveChecklistAction = protectedAction("staffJobBoard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await saveChecklist(await getDb(), user, id, fd.getAll("item").filter((v): v is string => typeof v === "string"));
  if (!r.ok) return fail(r);
  refresh(id);
  return { ok: true, message: "Checklist saved.", at: Date.now() };
});

export const addNoteAction = protectedAction("staffJobBoard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await addNote(await getDb(), user, id, str(fd, "note"));
  if (!r.ok) return fail(r);
  refresh(id);
  return { ok: true, message: "Note added.", at: Date.now() };
});

export const addPhotoAction = protectedAction("staffJobBoard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const f = file(fd, "photo");
  if (!f) return { error: "Choose a photo.", errors: { photo: "Choose a photo." }, at: Date.now() };
  const db = await getDb();
  let mediaId: string;
  try {
    mediaId = await saveImage(db, f, user.id, { isPublic: false }); // job photos are private
  } catch (e) {
    if (e instanceof UploadError) return { error: e.message, errors: { photo: e.message }, at: Date.now() };
    throw e;
  }
  const r = await addPhoto(db, user, id, str(fd, "kind"), mediaId);
  if (!r.ok) {
    await discardMedia(db, mediaId);
    return fail(r);
  }
  refresh(id);
  return { ok: true, message: `${str(fd, "kind") === "after" ? "After" : "Before"} photo added.`, at: Date.now() };
});

export const requestExtraWorkAction = protectedAction("staffJobBoard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await requestExtraWork(await getDb(), user, id, str(fd, "addOnId"));
  if (!r.ok) return fail(r);
  refresh(id);
  return { ok: true, message: "Sent to the customer to approve. The total changes only if they approve.", at: Date.now() };
});

export const withdrawExtraWorkAction = protectedAction("staffJobBoard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  const extraId = uuid(fd, "extraId");
  if (!id || !extraId) return GONE;
  const r = await withdrawExtraWork(await getDb(), user, id, extraId);
  if (!r.ok) return fail(r);
  refresh(id);
  return { ok: true, message: "Request withdrawn.", at: Date.now() };
});

/** The customer's answer (TC-048 s2, TC-049 / D-08). Only on their own booking. */
export const decideExtraWorkAction = protectedAction("customerDashboard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  const extraId = uuid(fd, "extraId");
  if (!id || !extraId) return { error: "This booking no longer exists.", at: Date.now() };
  const approve = str(fd, "answer") === "approve";
  const r = await decideExtraWork(await getDb(), user.id, id, extraId, approve);
  if (!r.ok) return { error: r.error, at: Date.now() };
  refresh(id);
  return { ok: true, message: approve ? `Approved. Your new total is ${formatMoney(r.totalCents)}.` : `Declined. Your total stays ${formatMoney(r.totalCents)}, and we'll carry on with the work you booked.`, at: Date.now() };
});
