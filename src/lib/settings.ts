import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_FILM_CHAPTERS, filmChaptersSchema } from "./film";
import type { DB } from "@/db";
import { settings } from "@/db/schema";
import { now } from "@/lib/clock";

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const WEEKDAY_LABEL: Record<Weekday, string> = {
  mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time, for example 08:00.");
export const dayHours = z
  .object({ open: time, close: time })
  .refine((d) => d.open < d.close, "Closing time must be after opening time.")
  .nullable();
export const hoursSchema = z.object(Object.fromEntries(WEEKDAYS.map((d) => [d, dayHours])) as Record<Weekday, typeof dayHours>);
export type Hours = z.infer<typeof hoursSchema>;

/** http(s) only, so a stored link can never be a javascript: URL. */
export const httpUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "https:" || u.protocol === "http:";
    } catch {
      return false;
    }
  }, "Enter a full web address starting with https://");

export const faqItem = z.object({ id: z.string().min(1), q: z.string().trim().min(1).max(300), a: z.string().trim().min(1).max(3000) });
export const socialLink = z.object({ label: z.string().trim().min(1).max(40), url: httpUrl });

export const POLICY_KEYS = ["cancellation", "privacy", "terms"] as const;
export type PolicyKey = (typeof POLICY_KEYS)[number];
export const POLICY_TITLE: Record<PolicyKey, string> = {
  cancellation: "Cancellation policy",
  privacy: "Privacy policy",
  terms: "Terms of service",
};

// FR-A16 business settings and FR-A12 site content. One schema per key: every read and
// write is validated, so a bad stored value can't reach a page.
export const SETTING_SCHEMAS = {
  businessName: z.string().trim().min(1).max(80),
  logoMediaId: z.string().uuid().nullable(),
  phone: z.string().trim().max(30),
  // D-14: where contact-form enquiries are emailed. Empty: every admin.
  businessEmail: z.union([z.literal(""), z.string().trim().toLowerCase().email().max(254)]),
  address: z.string().trim().max(200),
  mapLat: z.number().min(-90).max(90).nullable(),
  mapLng: z.number().min(-180).max(180).nullable(),
  mobileOffered: z.boolean(),
  socialLinks: z.array(socialLink).max(10),
  heroHeadline: z.string().trim().min(1).max(120),
  heroPromise: z.string().trim().max(160),
  heroImageMediaId: z.string().uuid().nullable(),
  heroImageAlt: z.string().trim().max(200),
  faq: z.array(faqItem).max(50),
  // The card shown at each film chapter: title, short description and the service it books.
  filmChapters: filmChaptersSchema,
  policies: z.object({ cancellation: z.string().max(20000), privacy: z.string().max(20000), terms: z.string().max(20000) }),
  hours: hoursSchema,
  // FR-A4 availability rules (UC-15). Applied to offered times in Phase 4.
  slotsPerHour: z.number().int().min(1).max(20),
  bufferMin: z.number().int().min(0).max(240).multipleOf(5),
  horizonDays: z.number().int().min(1).max(365),
  // IANA time zone for the business's local dates and times (assumption A-21).
  timeZone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone"),
  // FR-A16 (P4): deposit (D-22 fixed amount), tax rate in basis points (PT-08), and the mobile
  // service area as ZIP/postcodes (D-11; empty = no limit).
  depositCents: z.number().int().min(0).max(100_000_00),
  taxRateBps: z.number().int().min(0).max(3000),
  serviceAreaZips: z.array(z.string().regex(/^[A-Z0-9 -]{3,10}$/)).max(500),
  closedDates: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().max(80) })).max(366),
  // FR-A16a (P6): cancellation cutoff in hours before the start, and the fee kept from the
  // deposit when a customer cancels or reschedules inside it (UC-08 3a, D-04, D-05).
  cancelCutoffHours: z.number().int().min(0).max(336),
  cancelFeeCents: z.number().int().min(0).max(100_000_00),
} as const;

export type Settings = { [K in keyof typeof SETTING_SCHEMAS]: z.infer<(typeof SETTING_SCHEMAS)[K]> };
export type SettingKey = keyof Settings;

const closedWeek = Object.fromEntries(WEEKDAYS.map((d) => [d, null])) as Hours;

// Neutral placeholders until the owner fills them in (assumption A-5 in the Phase 1 report).
export const DEFAULT_SETTINGS: Settings = {
  // The owner's business name, from their logo (15 Dec 2026). Changeable in Business settings.
  businessName: "MV Mobile Detailing",
  logoMediaId: null,
  phone: "",
  businessEmail: "",
  address: "",
  mapLat: null,
  mapLng: null,
  mobileOffered: false,
  socialLinks: [],
  heroHeadline: "Professional car detailing",
  heroPromise: "Book online in minutes.",
  heroImageMediaId: null,
  heroImageAlt: "",
  faq: [],
  filmChapters: DEFAULT_FILM_CHAPTERS,
  policies: { cancellation: "", privacy: "", terms: "" },
  hours: closedWeek,
  // Defaults match TC-019's set-up: one booking per slot, 30-minute buffer, day 30 bookable (D-20).
  slotsPerHour: 1,
  bufferMin: 30,
  horizonDays: 30,
  closedDates: [],
  // Defaults follow the booking tests' common set-up: deposit $50, tax 0%.
  depositCents: 5000,
  taxRateBps: 0,
  serviceAreaZips: [],
  timeZone: "America/New_York",
  // The booking tests' common set-up: 24-hour cutoff, $25 fee (TC-031).
  cancelCutoffHours: 24,
  cancelFeeCents: 2500,
};

function parse<K extends SettingKey>(key: K, raw: unknown): Settings[K] {
  const r = SETTING_SCHEMAS[key].safeParse(raw);
  return (r.success ? r.data : DEFAULT_SETTINGS[key]) as Settings[K];
}

export async function getSetting<K extends SettingKey>(db: DB, key: K): Promise<Settings[K]> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return row ? parse(key, row.value) : DEFAULT_SETTINGS[key];
}

export async function getSettings<K extends SettingKey>(db: DB, keys: readonly K[]): Promise<Pick<Settings, K>> {
  const rows = await db.select().from(settings).where(inArray(settings.key, keys as unknown as string[]));
  const found = new Map(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(keys.map((k) => [k, found.has(k) ? parse(k, found.get(k)) : DEFAULT_SETTINGS[k]])) as Pick<Settings, K>;
}

export async function setSetting<K extends SettingKey>(db: DB, key: K, value: Settings[K]): Promise<void> {
  const v = SETTING_SCHEMAS[key].parse(value);
  // A cleared value (null) is stored as "no row", which reads back as the null default.
  if (v === null) {
    await db.delete(settings).where(eq(settings.key, key));
    return;
  }
  await db
    .insert(settings)
    .values({ key, value: v as unknown as object, updatedAt: now() })
    .onConflictDoUpdate({ target: settings.key, set: { value: v as unknown as object, updatedAt: now() } });
}

export function hasPolicy(p: Settings["policies"], key: PolicyKey): boolean {
  return p[key].trim().length > 0;
}
