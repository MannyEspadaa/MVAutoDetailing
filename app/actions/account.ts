"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { requestEmailChange, saveProfile } from "@/server/profile";
import { addVehicle, getOwnVehicle, removeVehicle, updateVehicle, validateVehicle, type VehicleInput } from "@/server/garage";
import { discardMedia, saveImage, UploadError } from "@/lib/media";
import { checked, file, str, uuid, type FormState } from "@/lib/form";
import { deleteAccount } from "@/server/privacy";
import { clearSessionCookie } from "@/server/web";

const FIX = "Fix the highlighted fields.";

// FR-C2 profile (TC-035).
export const saveProfileAction = protectedAction("customerDashboard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await saveProfile(await getDb(), user.id, {
    name: str(fd, "name"),
    phone: str(fd, "phone"),
    defaultAddress: str(fd, "defaultAddress"),
    notifyEmail: checked(fd, "notifyEmail"),
    notifySms: checked(fd, "notifySms"),
  });
  if (!r.ok) return { errors: r.errors, error: FIX };
  revalidatePath("/account", "layout");
  return { ok: true, message: "Profile saved.", at: Date.now() };
});

export const requestEmailChangeAction = protectedAction("customerDashboard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await requestEmailChange(await getDb(), user.id, str(fd, "newEmail"));
  if (!r.ok) return { errors: r.errors, error: FIX };
  return { ok: true, message: "Check the new address for a confirmation link. Your current address stays in use until you confirm.", at: Date.now() };
});

// FR-C3 / UC-06 garage (TC-036).
function vehicleInput(fd: FormData): VehicleInput {
  return { make: str(fd, "make"), model: str(fd, "model"), year: str(fd, "year"), color: str(fd, "color"), size: str(fd, "size"), plate: str(fd, "plate") };
}

/** Vehicle photos are private to the owner (A-22): stored with isPublic false. */
async function privatePhoto(fd: FormData, userId: string): Promise<{ id: string | null } | { error: string }> {
  const f = file(fd, "photo");
  if (!f) return { id: null };
  try {
    return { id: await saveImage(await getDb(), f, userId, { isPublic: false }) };
  } catch (e) {
    if (e instanceof UploadError) return { error: e.message };
    throw e;
  }
}

export const addVehicleAction = protectedAction("customerDashboard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const v = validateVehicle(vehicleInput(fd));
  if (!v.ok) return { errors: v.errors, error: FIX };
  const photo = await privatePhoto(fd, user.id);
  if ("error" in photo) return { errors: { photo: photo.error }, error: FIX };
  const db = await getDb();
  const r = await addVehicle(db, user.id, v.value, photo.id);
  if (!r.ok) {
    await discardMedia(db, photo.id);
    return { errors: r.errors, error: r.errors.form ?? FIX };
  }
  revalidatePath("/account/garage");
  redirect("/account/garage?saved=added");
});

export const updateVehicleAction = protectedAction("customerDashboard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  const db = await getDb();
  if (!id || !(await getOwnVehicle(db, user.id, id))) return { error: "That vehicle isn't in your garage." };
  const v = validateVehicle(vehicleInput(fd));
  if (!v.ok) return { errors: v.errors, error: FIX };
  const photo = await privatePhoto(fd, user.id);
  if ("error" in photo) return { errors: { photo: photo.error }, error: FIX };
  const r = await updateVehicle(db, user.id, id, v.value, { newMediaId: photo.id, remove: checked(fd, "removePhoto") });
  if (!r.ok) {
    await discardMedia(db, photo.id);
    return { errors: r.errors, error: r.errors.form ?? FIX };
  }
  revalidatePath("/account/garage");
  redirect("/account/garage?saved=updated");
});

export const removeVehicleAction = protectedAction("customerDashboard", async (user, fd: FormData): Promise<void> => {
  const id = uuid(fd, "id");
  if (id) await removeVehicle(await getDb(), user.id, id);
  revalidatePath("/account/garage");
  redirect("/account/garage?saved=removed");
});

// FR-C16b / TC-046 s2 (D-15): delete the account. The session ends and the customer leaves.
export const deleteAccountAction = protectedAction("customerDashboard", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await deleteAccount(await getDb(), user.id, { password: str(fd, "password"), confirm: checked(fd, "confirm") });
  if (!r.ok) return { errors: r.errors, error: r.errors.form ?? FIX };
  await clearSessionCookie();
  redirect("/sign-in?deleted=1");
});
