import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import type { DB } from "@/db";
import { media } from "@/db/schema";
import { now } from "@/lib/clock";

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Map([
  ["jpeg", { mime: "image/jpeg", ext: "jpg" }],
  ["png", { mime: "image/png", ext: "png" }],
  ["webp", { mime: "image/webp", ext: "webp" }],
  ["avif", { mime: "image/avif", ext: "avif" }],
]);

/**
 * Decides how a decoded image is stored. sharp reports AVIF as "heif"; only AV1-compressed HEIF
 * is AVIF. iPhone HEIC photos (HEVC) don't display in Chrome, Firefox or Edge, so they're refused
 * (review F-1).
 */
export function storedKind(meta: { format?: string; compression?: string }): { mime: string; ext: string } | null {
  if (meta.format === "heif") return meta.compression === "av1" ? { mime: "image/avif", ext: "avif" } : null;
  return ALLOWED.get(meta.format ?? "") ?? null;
}

export function mediaDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.MEDIA_DIR ?? ".data/media");
}

export class UploadError extends Error {}

/**
 * Stores an uploaded image. The type is decided by decoding the bytes (not by the file name
 * or the browser's claim), so only real JPEG, PNG, WebP or AVIF images are kept.
 * Resized WebP/AVIF copies per screen width are made on first request (`readVariant`, NFR-2).
 */
export async function saveImage(db: DB, file: File, uploadedBy: string | null, opts: { isPublic?: boolean } = {}): Promise<string> {
  if (file.size === 0) throw new UploadError("Choose an image file.");
  if (file.size > MAX_UPLOAD_BYTES) throw new UploadError("Images must be 8 MB or smaller.");
  const buf = Buffer.from(await file.arrayBuffer());
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(buf).metadata();
  } catch {
    throw new UploadError("That file isn't an image we can use. Upload a JPEG, PNG, WebP or AVIF.");
  }
  const kind = storedKind(meta);
  if (!kind)
    throw new UploadError(
      meta.format === "heif"
        ? "iPhone HEIC photos can't be shown in most browsers. Export the photo as JPEG and upload that."
        : "Upload a JPEG, PNG, WebP or AVIF image.",
    );
  // Store the upright size: EXIF orientations 5–8 turn the photo on its side, and the resized
  // copies (rotated upright) and their srcset labels follow the upright width.
  const sideways = (meta.orientation ?? 1) >= 5;
  const [row] = await db
    .insert(media)
    .values({
      fileName: "pending",
      mime: kind.mime,
      bytes: buf.length,
      width: (sideways ? meta.height : meta.width) ?? null,
      height: (sideways ? meta.width : meta.height) ?? null,
      originalName: file.name?.slice(0, 200) || null,
      uploadedBy,
      isPublic: opts.isPublic ?? true,
      createdAt: now(),
    })
    .returning({ id: media.id });
  const fileName = `${row.id}.${kind.ext}`;
  await fs.mkdir(/*turbopackIgnore: true*/ mediaDir(), { recursive: true });
  await fs.writeFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ mediaDir(), fileName), buf);
  await db.update(media).set({ fileName }).where(eq(media.id, row.id));
  // NFR-2: make the resized copies now, in the background, so the first visitor doesn't wait.
  if (opts.isPublic ?? true) void warmVariants(db, row.id);
  return row.id;
}

/** Removes an upload that a rejected form left behind (review F-7). */
export async function discardMedia(db: DB, id: string | null | undefined): Promise<void> {
  if (!id) return;
  const [row] = await db.delete(media).where(eq(media.id, id)).returning();
  if (row && row.fileName !== "pending") await fs.rm(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ mediaDir(), row.fileName), { force: true });
  if (row) await removeVariants(id);
}

export function mediaUrl(id: string | null | undefined): string | null {
  return id ? `/media/${id}` : null;
}

/**
 * Reads a stored file. By default only public files are returned: private ones (vehicle photos)
 * are served by routes that check who is asking first, which pass { includePrivate: true }.
 */
export async function readMedia(db: DB, id: string, opts: { includePrivate?: boolean } = {}): Promise<{ mime: string; body: Buffer } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db.select().from(media).where(eq(media.id, id));
  if (!row || row.fileName === "pending") return null;
  if (!row.isPublic && !opts.includePrivate) return null;
  try {
    return { mime: row.mime, body: await fs.readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ mediaDir(), row.fileName)) };
  } catch {
    return null;
  }
}

// --- NFR-2 / TC-077: resized modern-format copies ---------------------------------------------

import { VARIANT_WIDTHS, type VariantFormat } from "@/lib/media-urls";
export { VARIANT_WIDTHS, variantSrcSet, type VariantFormat } from "@/lib/media-urls";
const VARIANT_MIME: Record<VariantFormat, string> = { avif: "image/avif", webp: "image/webp" };

function variantDir() {
  return path.join(/*turbopackIgnore: true*/ mediaDir(), "variants");
}

async function removeVariants(id: string) {
  const dir = variantDir();
  const names = await fs.readdir(/*turbopackIgnore: true*/ dir).catch(() => [] as string[]);
  await Promise.all(names.filter((n) => n.startsWith(`${id}-`)).map((n) => fs.rm(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, n), { force: true })));
}

/** Makes every width in both formats, one at a time; failures are left for the first request. */
async function warmVariants(db: DB, id: string): Promise<void> {
  for (const w of VARIANT_WIDTHS)
    for (const f of ["webp", "avif"] as const)
      await readVariant(db, id, w, f).catch(() => null);
}

/**
 * A public image resized to `width` (never enlarged) in AVIF or WebP. Made once with sharp on
 * the first request and kept next to the original, so later requests read a file.
 */
export async function readVariant(db: DB, id: string, width: number, format: VariantFormat): Promise<{ mime: string; body: Buffer } | null> {
  if (!(VARIANT_WIDTHS as readonly number[]).includes(width) || !Object.hasOwn(VARIANT_MIME, format)) return null;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const file = path.join(/*turbopackIgnore: true*/ variantDir(), `${id}-${width}.${format}`);
  try {
    return { mime: VARIANT_MIME[format], body: await fs.readFile(/*turbopackIgnore: true*/ file) };
  } catch {
    /* not made yet */
  }
  const original = await readMedia(db, id);
  if (!original) return null;
  const img = sharp(original.body).rotate().resize({ width, withoutEnlargement: true });
  const body = await (format === "avif" ? img.avif({ quality: 50, effort: 4 }) : img.webp({ quality: 72 })).toBuffer();
  await fs.mkdir(/*turbopackIgnore: true*/ variantDir(), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(/*turbopackIgnore: true*/ tmp, body);
  await fs.rename(/*turbopackIgnore: true*/ tmp, file);
  return { mime: VARIANT_MIME[format], body };
}
