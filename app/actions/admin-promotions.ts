"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { createPromotion, deletePromotion, updatePromotion } from "@/server/promotions";
import { str, uuid, type FormState } from "@/lib/form";

const FIX = "Fix the highlighted fields.";
const input = (fd: FormData) => ({ code: str(fd, "code"), kind: str(fd, "kind"), value: str(fd, "value"), expiresOn: str(fd, "expiresOn"), usageLimit: str(fd, "usageLimit") });

// FR-A13a / TC-069.
export const createPromotionAction = protectedAction("managePromotions", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await createPromotion(await getDb(), user.id, input(fd));
  if (!r.ok) return { errors: r.errors, error: r.errors.form ?? FIX };
  revalidatePath("/admin/promotions");
  redirect(`/admin/promotions/${r.id}?created=1`);
});

export const updatePromotionAction = protectedAction("managePromotions", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return { error: "That code no longer exists." };
  const r = await updatePromotion(await getDb(), user.id, id, input(fd));
  if (!r.ok) return { errors: r.errors, error: r.errors.form ?? FIX };
  revalidatePath("/admin/promotions");
  revalidatePath(`/admin/promotions/${id}`);
  return { ok: true, message: "Code saved.", at: Date.now() };
});

export const deletePromotionAction = protectedAction("managePromotions", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (id) await deletePromotion(await getDb(), user.id, id);
  revalidatePath("/admin/promotions");
  redirect("/admin/promotions?deleted=1");
});
