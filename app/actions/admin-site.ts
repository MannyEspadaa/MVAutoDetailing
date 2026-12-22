"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { addFaq, removeFaq, saveBusiness, saveFilmChapters, saveHero, savePolicies } from "@/server/site";
import { FILM_CHAPTERS } from "@/lib/film";
import { services } from "@/db/schema";
import { addGalleryPair, deleteGalleryPair } from "@/server/catalog";
import { discardMedia, saveImage, UploadError } from "@/lib/media";
import { checked, file, str, uuid, type FormState } from "@/lib/form";

const FIX = "Fix the highlighted fields.";

async function upload(fd: FormData, field: string, userId: string): Promise<{ id: string | null } | { error: string }> {
  const f = file(fd, field);
  if (!f) return { id: null };
  try {
    return { id: await saveImage(await getDb(), f, userId) };
  } catch (e) {
    if (e instanceof UploadError) return { error: e.message };
    throw e;
  }
}

function done(message: string): FormState {
  revalidatePath("/", "layout");
  return { ok: true, message, at: Date.now() };
}

// UC-20 / FR-A12 site content (TC-068).
export const saveHeroAction = protectedAction("manageContent", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await saveHero(await getDb(), { headline: str(fd, "headline"), promise: str(fd, "promise") });
  return r.ok ? done("Headline saved.") : { errors: r.errors, error: FIX };
});

export const addFaqAction = protectedAction("manageContent", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await addFaq(await getDb(), str(fd, "q"), str(fd, "a"));
  return r.ok ? done("Question added.") : { errors: r.errors, error: FIX };
});

export const removeFaqAction = protectedAction("manageContent", async (_u, fd: FormData): Promise<void> => {
  await removeFaq(await getDb(), str(fd, "id").slice(0, 64));
  revalidatePath("/", "layout");
});

export const savePoliciesAction = protectedAction("manageContent", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await savePolicies(await getDb(), { cancellation: str(fd, "cancellation"), privacy: str(fd, "privacy"), terms: str(fd, "terms") });
  return r.ok ? done("Policies saved.") : { errors: r.errors, error: FIX };
});

// Film chapter cards on the homepage.
export const saveFilmChaptersAction = protectedAction("manageContent", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const db = await getDb();
  const ids = (await db.select({ id: services.id }).from(services)).map((s) => s.id);
  const input = FILM_CHAPTERS.map((_, i) => ({ title: str(fd, `title${i}`), text: str(fd, `text${i}`), serviceId: str(fd, `service${i}`) }));
  const r = await saveFilmChapters(db, input, ids);
  return r.ok ? done("Film chapters saved.") : { errors: r.errors, error: FIX };
});

// FR-H4 / FR-A12 gallery pairs.
export const addGalleryPairAction = protectedAction("manageContent", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const errors: Record<string, string> = {};
  if (!file(fd, "before")) errors.before = "Choose the before photo.";
  if (!file(fd, "after")) errors.after = "Choose the after photo.";
  if (!str(fd, "beforeAlt").trim()) errors.beforeAlt = "Describe the before photo.";
  if (!str(fd, "afterAlt").trim()) errors.afterAlt = "Describe the after photo.";
  if (Object.keys(errors).length) return { errors, error: FIX };
  const before = await upload(fd, "before", user.id);
  if ("error" in before) return { errors: { before: before.error }, error: FIX };
  const after = await upload(fd, "after", user.id);
  if ("error" in after) {
    await discardMedia(await getDb(), before.id);
    return { errors: { after: after.error }, error: FIX };
  }
  const r = await addGalleryPair(await getDb(), {
    beforeMediaId: before.id!,
    afterMediaId: after.id!,
    beforeAlt: str(fd, "beforeAlt"),
    afterAlt: str(fd, "afterAlt"),
    caption: str(fd, "caption"),
  });
  if (!r.ok) {
    await discardMedia(await getDb(), before.id);
    await discardMedia(await getDb(), after.id);
  }
  return r.ok ? done("Pair added to the gallery.") : { errors: r.errors, error: FIX };
});

export const deleteGalleryPairAction = protectedAction("manageContent", async (_u, fd: FormData): Promise<void> => {
  const id = uuid(fd, "id");
  if (!id) return;
  await deleteGalleryPair(await getDb(), id);
  revalidatePath("/", "layout");
});

// FR-A16 business settings (name, logo, contact). Deposit, cutoff and fee are added in P4 and P6.
export const saveBusinessAction = protectedAction("businessSettings", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const logo = await upload(fd, "logo", user.id);
  if ("error" in logo) return { errors: { logo: logo.error }, error: FIX };
  const r = await saveBusiness(await getDb(), {
    businessName: str(fd, "businessName"),
    phone: str(fd, "phone"),
    businessEmail: fd.has("businessEmail") ? str(fd, "businessEmail") : undefined,
    address: str(fd, "address"),
    mapLat: str(fd, "mapLat"),
    mapLng: str(fd, "mapLng"),
    mobileOffered: checked(fd, "mobileOffered"),
    socialLinks: str(fd, "socialLinks"),
    newLogoId: logo.id,
    removeLogo: checked(fd, "removeLogo"),
    deposit: str(fd, "deposit"),
    taxRate: str(fd, "taxRate"),
    cutoffHours: str(fd, "cutoffHours"),
    cancelFee: str(fd, "cancelFee"),
    serviceAreaZips: str(fd, "serviceAreaZips"),
  });
  if (!r.ok) await discardMedia(await getDb(), logo.id); // review F-7
  return r.ok ? done("Settings saved.") : { errors: r.errors, error: FIX };
});
