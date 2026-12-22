"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { moderateReview, submitReview } from "@/server/reviews";
import { resetTemplate, saveTemplate, TEMPLATE_LABEL, type TemplateKey } from "@/server/messages";
import { str, uuid, type FormState } from "@/lib/form";

// UC-11 (customer review), UC-20 (moderation), FR-A14 (templates).

export const submitReviewAction = protectedAction("customerDashboard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return { error: "This booking no longer exists.", at: Date.now() };
  const r = await submitReview(await getDb(), user.id, id, { rating: str(fd, "rating"), text: str(fd, "text") });
  if (!r.ok) return { error: r.error, errors: r.errors, at: Date.now() };
  revalidatePath(`/account/appointments/${id}`);
  revalidatePath("/admin", "layout");
  return { ok: true, message: "Thank you for your review. It will appear on our site once we've checked it.", at: Date.now() };
});

export const moderateReviewAction = protectedAction("moderateReviews", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return { error: "This review no longer exists.", at: Date.now() };
  const action = str(fd, "do");
  if (action !== "approve" && action !== "hide" && action !== "reply") return { error: "Choose what to do.", at: Date.now() };
  const r = await moderateReview(await getDb(), user.id, id, action, str(fd, "reply"));
  if (!r.ok) return { error: r.error, errors: r.errors, at: Date.now() };
  revalidatePath("/admin/reviews");
  revalidatePath("/", "layout");
  return { ok: true, message: action === "approve" ? "Approved. It's on the homepage." : action === "hide" ? "Hidden from the homepage." : "Reply saved.", at: Date.now() };
});

export const saveTemplateAction = protectedAction("messageTemplates", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const key = str(fd, "key");
  const r = await saveTemplate(await getDb(), user.id, key, { subject: str(fd, "subject"), body: str(fd, "body") });
  if (!r.ok) return { error: "Fix the highlighted fields.", errors: r.errors, at: Date.now() };
  revalidatePath("/admin/templates");
  return { ok: true, message: `${TEMPLATE_LABEL[key as TemplateKey]} saved. The next message uses it.`, at: Date.now() };
});

export const resetTemplateAction = protectedAction("messageTemplates", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await resetTemplate(await getDb(), user.id, str(fd, "key"));
  if (!r.ok) return { error: r.error, at: Date.now() };
  revalidatePath("/admin/templates");
  return { ok: true, message: "Back to the default wording.", at: Date.now() };
});
