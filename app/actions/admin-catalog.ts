"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import {
  VEHICLE_SIZES,
  addServicePhoto,
  createAddOn,
  createService,
  removeServicePhoto,
  setServiceActive,
  updateAddOn,
  updateService,
  validateService,
  type ServiceInput,
} from "@/server/catalog";
import { saveImage, UploadError } from "@/lib/media";
import { checked, file, str, uuid, type FormState } from "@/lib/form";

const GONE: FormState = { error: "That item no longer exists. Reload the page." };

function serviceInput(fd: FormData): ServiceInput {
  return {
    name: str(fd, "name"),
    description: str(fd, "description"),
    inclusions: str(fd, "inclusions"),
    durationMin: str(fd, "durationMin"),
    prices: Object.fromEntries(VEHICLE_SIZES.map((s) => [s, str(fd, `price_${s}`)])) as ServiceInput["prices"],
    active: checked(fd, "active"),
    addOnIds: fd.getAll("addOnIds").filter((v): v is string => typeof v === "string"),
  };
}

/** Optional photo sent with the service form: needs a description for screen readers. */
async function photoFrom(fd: FormData, userId: string): Promise<{ mediaId: string; alt: string } | { error: Record<string, string> } | null> {
  const f = file(fd, "photo");
  if (!f) return null;
  const alt = str(fd, "photoAlt").trim();
  if (!alt) return { error: { photoAlt: "Describe the photo for people who can't see it." } };
  try {
    return { mediaId: await saveImage(await getDb(), f, userId), alt };
  } catch (e) {
    if (e instanceof UploadError) return { error: { photo: e.message } };
    throw e;
  }
}

// UC-13 main flow: add a service with per-size prices (TC-060 step 1).
export const createServiceAction = protectedAction("manageCatalog", async (user, _prev: FormState, fd: FormData): Promise<FormState> => {
  const db = await getDb();
  const input = serviceInput(fd);
  // Validate first so a rejected form leaves no stored upload (review F-7).
  const check = validateService(input);
  if (!check.ok) return { errors: check.errors, error: "Fix the highlighted fields." };
  const photo = await photoFrom(fd, user.id);
  if (photo && "error" in photo) return { errors: photo.error, error: "Fix the highlighted fields." };
  const res = await createService(db, input);
  if (!res.ok) return { errors: res.errors, error: "Fix the highlighted fields." };
  if (photo) await addServicePhoto(db, res.id, photo.mediaId, photo.alt);
  revalidatePath("/");
  redirect(`/admin/services?saved=${encodeURIComponent(input.name.trim())}`);
});

export const updateServiceAction = protectedAction("manageCatalog", async (user, _prev: FormState, fd: FormData): Promise<FormState> => {
  const db = await getDb();
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const input = serviceInput(fd);
  const check = validateService(input);
  if (!check.ok) return { errors: check.errors, error: "Fix the highlighted fields." };
  const photo = await photoFrom(fd, user.id);
  if (photo && "error" in photo) return { errors: photo.error, error: "Fix the highlighted fields." };
  const res = await updateService(db, id, input, user.id);
  if (!res.ok) return { errors: res.errors, error: res.errors.form ?? "Fix the highlighted fields." };
  if (photo) await addServicePhoto(db, id, photo.mediaId, photo.alt);
  revalidatePath("/");
  redirect(`/admin/services?saved=${encodeURIComponent(input.name.trim())}`);
});

// UC-13 step 3: hide or show a service (TC-061).
export const setServiceActiveAction = protectedAction("manageCatalog", async (_user, fd: FormData): Promise<void> => {
  const id = uuid(fd, "id");
  if (!id) return;
  await setServiceActive(await getDb(), id, str(fd, "active") === "true");
  revalidatePath("/");
  revalidatePath("/admin/services");
});

export const removeServicePhotoAction = protectedAction("manageCatalog", async (_user, fd: FormData): Promise<void> => {
  const photoId = uuid(fd, "photoId");
  if (!photoId) return;
  await removeServicePhoto(await getDb(), photoId);
  revalidatePath("/");
  revalidatePath(`/admin/services/${uuid(fd, "serviceId") ?? ""}`);
});

// FR-A5d add-ons (PT-06).
export const createAddOnAction = protectedAction("manageCatalog", async (_user, _prev: FormState, fd: FormData): Promise<FormState> => {
  const res = await createAddOn(await getDb(), {
    name: str(fd, "name"),
    price: str(fd, "price"),
    extraMin: str(fd, "extraMin"),
    active: checked(fd, "active"),
  });
  if (!res.ok) return { errors: res.errors, error: "Fix the highlighted fields." };
  revalidatePath("/");
  revalidatePath("/admin/add-ons");
  return { ok: true, message: `Add-on "${str(fd, "name").trim()}" created.`, at: Date.now() };
});

export const updateAddOnAction = protectedAction("manageCatalog", async (user, _prev: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const res = await updateAddOn(
    await getDb(),
    id,
    { name: str(fd, "name"), price: str(fd, "price"), extraMin: str(fd, "extraMin"), active: checked(fd, "active") },
    user.id,
  );
  if (!res.ok) return { errors: res.errors, error: res.errors.form ?? "Fix the highlighted fields." };
  revalidatePath("/");
  redirect("/admin/add-ons?saved=1");
});
