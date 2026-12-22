import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, media } from "@/db/schema";
import { discardMedia, mediaDir, readVariant, saveImage, variantSrcSet, VARIANT_WIDTHS } from "@/lib/media";
import { loadHomepage } from "@/server/homepage";
import { seedBooking, seedBookingSetup } from "@/server/booking/seed";

process.env.MEDIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "media-p9-"));

const jpeg = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#506070" } }).jpeg().toBuffer();
const upload = async (w: number, h: number, isPublic = true) => saveImage(await getDb(), new File([new Uint8Array(await jpeg(w, h))], "p9.jpg"), null, { isPublic });
const variantFiles = (id: string) => (fs.existsSync(path.join(mediaDir(), "variants")) ? fs.readdirSync(path.join(mediaDir(), "variants")).filter((n) => n.startsWith(`${id}-`) && !n.endsWith(".tmp")) : []);

describe("NFR-2 / TC-077: resized WebP and AVIF copies", () => {
  it("srcset lists each offered width below the original, then the original's own width, so descriptors match the files", () => {
    const id = "00000000-0000-4000-8000-000000000000";
    expect(variantSrcSet(id, "webp", 1200)).toBe(
      [320, 480, 640, 960].map((w) => `/media/${id}?w=${w}&f=webp ${w}w`).join(", ") + `, /media/${id}?w=1280&f=webp 1200w`,
    );
    expect(variantSrcSet(id, "avif", 320)).toBe(`/media/${id}?w=320&f=avif 320w`);
    expect(variantSrcSet(id, "avif", 5000).split(", ").at(-1)).toBe(`/media/${id}?w=2400&f=avif 2400w`);
    expect(variantSrcSet(id, "webp").split(", ")).toHaveLength(VARIANT_WIDTHS.length);
  });

  it("makes a copy at the asked width in the asked format, never larger than the original, and keeps it", async () => {
    const db = await getDb();
    const id = await upload(1500, 1000);
    for (const [w, f, mime, want] of [
      [480, "webp", "image/webp", 480],
      [960, "avif", "image/avif", 960],
      [1920, "webp", "image/webp", 1500], // not enlarged
    ] as const) {
      const v = await readVariant(db, id, w, f);
      expect(v?.mime).toBe(mime);
      const meta = await sharp(v!.body).metadata();
      expect([meta.format, meta.width]).toEqual([f === "avif" ? "heif" : "webp", want]);
      expect(fs.existsSync(path.join(mediaDir(), "variants", `${id}-${w}.${f}`))).toBe(true);
    }
    // Smaller screens get fewer bytes.
    const small = (await readVariant(db, id, 320, "webp"))!.body.length;
    const big = (await readVariant(db, id, 1280, "webp"))!.body.length;
    expect(small).toBeLessThan(big);
    // A second request reads the stored copy (same bytes, even if the original disappeared).
    const first = (await readVariant(db, id, 480, "webp"))!.body;
    const [row] = await db.select().from(media).where(eq(media.id, id));
    fs.rmSync(path.join(mediaDir(), row.fileName));
    expect(Buffer.compare((await readVariant(db, id, 480, "webp"))!.body, first)).toBe(0);
  });

  it("a phone photo stored sideways (EXIF orientation 6) is recorded and resized at its upright width", async () => {
    const db = await getDb();
    const raw = await sharp({ create: { width: 1200, height: 800, channels: 3, background: "#808080" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const id = await saveImage(db, new File([new Uint8Array(raw)], "phone.jpg"), null);
    const [row] = await db.select().from(media).where(eq(media.id, id));
    expect([row.width, row.height]).toEqual([800, 1200]);
    const v = await readVariant(db, id, 960, "webp");
    const meta = await sharp(v!.body).metadata();
    expect([meta.width, meta.height]).toEqual([800, 1200]);
    expect(variantSrcSet(id, "webp", row.width).split(", ").at(-1)).toBe(`/media/${id}?w=960&f=webp 800w`);
  });

  it("refuses widths and formats it doesn't offer, unknown ids and private photos", async () => {
    const db = await getDb();
    const id = await upload(800, 600);
    expect(await readVariant(db, id, 500, "webp")).toBeNull();
    expect(await readVariant(db, id, 480, "png" as "webp")).toBeNull();
    // Names every object inherits are not formats either (review F-1).
    for (const f of ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"]) expect(await readVariant(db, id, 480, f as "webp"), f).toBeNull();
    expect(await readVariant(db, "../../etc/passwd", 480, "webp")).toBeNull();
    expect(await readVariant(db, "00000000-0000-4000-8000-000000000001", 480, "webp")).toBeNull();
    const priv = await upload(800, 600, false);
    expect(await readVariant(db, priv, 480, "webp")).toBeNull();
    expect(variantFiles(priv)).toEqual([]);
  });

  it("removing a photo removes its copies too", async () => {
    const db = await getDb();
    const id = await upload(700, 500);
    await readVariant(db, id, 320, "avif");
    await readVariant(db, id, 640, "webp");
    await expect.poll(() => variantFiles(id).length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    // Let the background warm-up finish so it can't write after the delete.
    await expect.poll(() => variantFiles(id).length, { timeout: 60_000, interval: 500 }).toBe(VARIANT_WIDTHS.length * 2);
    await discardMedia(db, id);
    expect(variantFiles(id)).toEqual([]);
  }, 90_000);
});

describe("UI-M6 (A-84): homepage stats come from the system's own records", () => {
  it("counts completed jobs only, and the services and rating already shown", async () => {
    const db = await getDb();
    const { serviceId } = await seedBookingSetup(db);
    const before = (await loadHomepage(db)).stats;
    for (const status of ["completed", "completed", "booked", "cancelled", "in_progress"] as const)
      await seedBooking(db, { customerId: null, serviceId, date: "2027-05-10", startMin: 600, status });
    const after = await loadHomepage(db);
    expect(after.stats.completedJobs - before.completedJobs).toBe(2);
    expect(after.stats.servicesOffered).toBe(after.services.length);
    expect([after.stats.averageRating, after.stats.reviewCount]).toEqual([after.rating.average, after.rating.count]);
    await db.delete(bookings).where(eq(bookings.date, "2027-05-10"));
  });
});
