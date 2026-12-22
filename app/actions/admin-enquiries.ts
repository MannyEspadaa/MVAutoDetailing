"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { deleteEnquiry, markEnquiry } from "@/server/enquiries";
import { str, uuid, type FormState } from "@/lib/form";

// D-14: the admin's Enquiries list.
export const markEnquiryAction = protectedAction("enquiries", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id || !(await markEnquiry(await getDb(), user.id, id, str(fd, "handled") === "1"))) return { error: "That enquiry no longer exists." };
  revalidatePath("/admin/enquiries");
  return { ok: true, message: str(fd, "handled") === "1" ? "Marked as handled." : "Marked as new.", at: Date.now() };
});

export const deleteEnquiryAction = protectedAction("enquiries", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id || !(await deleteEnquiry(await getDb(), user.id, id))) return { error: "That enquiry no longer exists." };
  revalidatePath("/admin/enquiries");
  return { ok: true, message: "Enquiry deleted.", at: Date.now() };
});
