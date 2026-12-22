import { describe, it, expect } from "vitest";
import sharp from "sharp";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { DEFAULT_SETTINGS, getSetting, setSetting } from "@/lib/settings";
import { hoursLines, phoneHref } from "@/lib/hours";
import { addFaq, removeFaq, saveBusiness, saveHero, saveHours, savePolicies } from "@/server/site";
import { discardMedia, mediaDir, readMedia, saveImage, storedKind, UploadError } from "@/lib/media";
import { uuid } from "@/lib/form";
import { loadHomepage, sectionLinks } from "@/server/homepage";

process.env.MEDIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "media-"));

const open = (o: string, c: string) => ({ open: o, close: c });
const week = (over: Record<string, { closed: boolean; open: string; close: string }> = {}) => ({
  mon: { closed: false, open: "08:00", close: "18:00" },
  tue: { closed: false, open: "08:00", close: "18:00" },
  wed: { closed: false, open: "08:00", close: "18:00" },
  thu: { closed: false, open: "08:00", close: "18:00" },
  fri: { closed: false, open: "08:00", close: "18:00" },
  sat: { closed: false, open: "08:00", close: "18:00" },
  sun: { closed: true, open: "", close: "" },
  ...over,
});

describe("settings storage", () => {
  it("falls back to the default when a stored value is invalid", async () => {
    const db = await getDb();
    await db.insert(settings).values({ key: "phone", value: 42 as unknown as object, updatedAt: new Date() });
    expect(await getSetting(db, "phone")).toBe(DEFAULT_SETTINGS.phone);
  });
  it("refuses to store an invalid value", async () => {
    await expect(setSetting(await getDb(), "businessName", "")).rejects.toThrow();
  });
});

describe("TC-006 / TC-068 hours", () => {
  it("groups days for display: Mon–Sat 8:00–18:00, Sun Closed", async () => {
    const db = await getDb();
    expect((await saveHours(db, week())).ok).toBe(true);
    expect(hoursLines(await getSetting(db, "hours"))).toEqual([
      { days: "Mon–Sat", time: "8:00–18:00" },
      { days: "Sun", time: "Closed" },
    ]);
  });
  it("TC-068 row 6: Saturday 9:00–14:00", async () => {
    const db = await getDb();
    await saveHours(db, week({ sat: { closed: false, open: "09:00", close: "14:00" } }));
    expect(hoursLines(await getSetting(db, "hours"))).toEqual([
      { days: "Mon–Fri", time: "8:00–18:00" },
      { days: "Sat", time: "9:00–14:00" },
      { days: "Sun", time: "Closed" },
    ]);
    expect((await getSetting(db, "hours")).sat).toEqual(open("09:00", "14:00"));
  });
  it("refuses closing before opening and malformed times, saving nothing", async () => {
    const db = await getDb();
    const r = await saveHours(db, week({ mon: { closed: false, open: "18:00", close: "08:00" }, tue: { closed: false, open: "25:00", close: "26:00" } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["mon", "tue"]);
    expect((await getSetting(db, "hours")).mon).toBeNull();
  });
});

describe("FR-A12 content", () => {
  it("FAQ add and remove", async () => {
    const db = await getDb();
    expect((await addFaq(db, "Test question?", "Test answer.")).ok).toBe(true);
    expect((await addFaq(db, "", "x")).ok).toBe(false);
    const [f] = await getSetting(db, "faq");
    expect(f.q).toBe("Test question?");
    await removeFaq(db, f.id);
    expect(await getSetting(db, "faq")).toEqual([]);
  });
  it("policies are stored per key and capped", async () => {
    const db = await getDb();
    expect((await savePolicies(db, { cancellation: "Test policy", privacy: "P", terms: "T" })).ok).toBe(true);
    expect((await getSetting(db, "policies")).cancellation).toBe("Test policy");
    expect((await savePolicies(db, { cancellation: "x".repeat(20001), privacy: "", terms: "" })).ok).toBe(false);
  });
  it("the homepage headline is required; saving it clears the retired hero photo", async () => {
    const db = await getDb();
    expect((await saveHero(db, { headline: "", promise: "" })).ok).toBe(false);
    expect((await saveHero(db, { headline: "x".repeat(121), promise: "" })).ok).toBe(false);
    expect((await saveHero(db, { headline: "Test headline 01", promise: "x".repeat(161) })).ok).toBe(false);
    await setSetting(db, "heroImageMediaId", "11111111-1111-4111-8111-111111111111");
    expect((await saveHero(db, { headline: "Test headline 01", promise: "p" })).ok).toBe(true);
    expect(await getSetting(db, "heroHeadline")).toBe("Test headline 01");
    expect(await getSetting(db, "heroPromise")).toBe("p");
    expect(await getSetting(db, "heroImageMediaId")).toBeNull();
  });
});

describe("FR-A16 business settings", () => {
  const good = { businessName: "Test Detail Co", phone: "+1 555 0100", address: "100 Test St", mapLat: "", mapLng: "", mobileOffered: true, socialLinks: "Instagram | https://instagram.com/x", newLogoId: null, removeLogo: false };
  it("saves name, phone, address, mobile flag and social links", async () => {
    const db = await getDb();
    expect((await saveBusiness(db, good)).ok).toBe(true);
    expect(await getSetting(db, "businessName")).toBe("Test Detail Co");
    expect(await getSetting(db, "socialLinks")).toEqual([{ label: "Instagram", url: "https://instagram.com/x" }]);
  });
  it.each([
    [{ phone: "call me" }, "phone"],
    [{ socialLinks: "Bad | javascript:alert(1)" }, "socialLinks"],
    [{ socialLinks: "no url here" }, "socialLinks"],
    [{ mapLat: "91", mapLng: "0" }, "mapLat"],
    [{ mapLat: "40" }, "mapLat"],
    [{ businessName: " " }, "businessName"],
  ])("refuses %j", async (over, key) => {
    const r = await saveBusiness(await getDb(), { ...good, ...over });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors)).toContain(key);
  });
  it("tel/sms target keeps the leading + and digits only (TC-007)", () => {
    expect(phoneHref("+1 555 0100")).toBe("+15550100");
    expect(phoneHref("(555) 010-0100")).toBe("5550100100");
  });
});

describe("media uploads", () => {
  it("stores a real image and reads it back", async () => {
    const db = await getDb();
    const png = await sharp({ create: { width: 20, height: 10, channels: 3, background: "#d7141a" } }).png().toBuffer();
    const id = await saveImage(db, new File([new Uint8Array(png)], "logo-test.png"), null);
    const m = await readMedia(db, id);
    expect(m?.mime).toBe("image/png");
    expect(m?.body.equals(png)).toBe(true);
  });
  it("refuses a non-image renamed to .jpg, an empty file and an oversized one", async () => {
    const db = await getDb();
    await expect(saveImage(db, new File(["<script>alert(1)</script>"], "x.jpg", { type: "image/jpeg" }), null)).rejects.toBeInstanceOf(UploadError);
    await expect(saveImage(db, new File([], "x.jpg"), null)).rejects.toBeInstanceOf(UploadError);
    await expect(saveImage(db, new File([new Uint8Array(8 * 1024 * 1024 + 1)], "x.jpg"), null)).rejects.toBeInstanceOf(UploadError);
  });
  it("refuses an SVG (could carry script)", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>';
    await expect(saveImage(await getDb(), new File([svg], "x.svg"), null)).rejects.toBeInstanceOf(UploadError);
  });
  it("review F-1: an iPhone HEIC (HEVC) photo is refused; AV1 HEIF is stored as AVIF", async () => {
    const heic = fs.readFileSync(path.resolve(import.meta.dirname, "../fixtures/hevc-photo.heic"));
    await expect(saveImage(await getDb(), new File([new Uint8Array(heic)], "IMG_0001.HEIC"), null)).rejects.toThrow(/HEIC/);
    expect(storedKind({ format: "heif", compression: "hevc" })).toBeNull();
    expect(storedKind({ format: "heif", compression: "av1" })).toEqual({ mime: "image/avif", ext: "avif" });
    expect(storedKind({ format: "svg" })).toBeNull();
    const avif = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#123456" } }).avif().toBuffer();
    const id = await saveImage(await getDb(), new File([new Uint8Array(avif)], "a.avif"), null);
    expect((await readMedia(await getDb(), id))?.mime).toBe("image/avif");
  });
  it("review F-7: discardMedia removes the row and the file", async () => {
    const db = await getDb();
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } }).png().toBuffer();
    const id = await saveImage(db, new File([new Uint8Array(png)], "x.png"), null);
    expect(fs.readdirSync(mediaDir()).some((f) => f.startsWith(id))).toBe(true);
    await discardMedia(db, id);
    expect(await readMedia(db, id)).toBeNull();
    expect(fs.readdirSync(mediaDir()).some((f) => f.startsWith(id))).toBe(false);
  });
  it("review F-6: form ids must be UUIDs", () => {
    const fd = new FormData();
    fd.set("a", "11111111-1111-4111-8111-111111111111");
    fd.set("b", "1; drop table services");
    expect(uuid(fd, "a")).toBe("11111111-1111-4111-8111-111111111111");
    expect(uuid(fd, "b")).toBeNull();
    expect(uuid(fd, "missing")).toBeNull();
  });
  it("readMedia ignores ids that aren't UUIDs", async () => {
    expect(await readMedia(await getDb(), "../../etc/passwd")).toBeNull();
  });
});

describe("homepage sections", () => {
  it("leaves empty sections out of the header links", async () => {
    const db = await getDb();
    const { site } = await loadHomepage(db);
    expect(sectionLinks(site, { services: 0, gallery: 0 }).map((l) => l.id)).toEqual(["how-it-works"]);
    await addFaq(db, "Q?", "A.");
    await saveHours(db, week());
    const again = await loadHomepage(db);
    expect(sectionLinks(again.site, { services: 1, gallery: 1 }).map((l) => l.id)).toEqual(["services", "gallery", "how-it-works", "location", "faq"]);
  });
});
