import type { DB } from "@/db";
import { FILM_CHAPTERS, type FilmChapterContent } from "@/lib/film";
import { randomToken } from "@/lib/crypto";
import { isIsoDate, todayIn } from "@/lib/dates";
import {
  POLICY_KEYS,
  SETTING_SCHEMAS,
  WEEKDAYS,
  WEEKDAY_LABEL,
  getSetting,
  httpUrl,
  setSetting,
  type Hours,
  type Settings,
} from "@/lib/settings";

export type Errors = Record<string, string>;
type Result = { ok: true } | { ok: false; errors: Errors };

const first = (r: { success: boolean; error?: { issues: { message: string }[] } }) => (r.success ? null : r.error!.issues[0].message);

/**
 * FR-A12 homepage headline and promise. They sit over the film's opening screen, which replaced
 * the hero photo (owner's choice after the design review), so saving also clears any old photo.
 */
export async function saveHero(db: DB, input: { headline: string; promise: string }): Promise<Result> {
  const errors: Errors = {};
  const h = SETTING_SCHEMAS.heroHeadline.safeParse(input.headline);
  if (!h.success) errors.headline = input.headline.trim() ? "Keep the headline under 120 characters." : "Enter a headline.";
  const p = SETTING_SCHEMAS.heroPromise.safeParse(input.promise);
  if (!p.success) errors.promise = "Keep the promise under 160 characters.";
  if (Object.keys(errors).length) return { ok: false, errors };
  await setSetting(db, "heroHeadline", h.data!);
  await setSetting(db, "heroPromise", p.data!);
  await setSetting(db, "heroImageMediaId", null);
  await setSetting(db, "heroImageAlt", "");
  return { ok: true };
}

export async function addFaq(db: DB, q: string, a: string): Promise<Result> {
  const errors: Errors = {};
  if (!q.trim()) errors.q = "Enter the question.";
  else if (q.trim().length > 300) errors.q = "Keep the question under 300 characters.";
  if (!a.trim()) errors.a = "Enter the answer.";
  else if (a.trim().length > 3000) errors.a = "Keep the answer under 3,000 characters.";
  const list = await getSetting(db, "faq");
  if (list.length >= 50) errors.q = "The FAQ holds at most 50 questions.";
  if (Object.keys(errors).length) return { ok: false, errors };
  await setSetting(db, "faq", [...list, { id: randomToken(8), q: q.trim(), a: a.trim() }]);
  return { ok: true };
}

export async function removeFaq(db: DB, id: string): Promise<void> {
  const list = await getSetting(db, "faq");
  await setSetting(db, "faq", list.filter((f) => f.id !== id));
}

export async function savePolicies(db: DB, input: Record<(typeof POLICY_KEYS)[number], string>): Promise<Result> {
  const errors: Errors = {};
  for (const k of POLICY_KEYS) if ((input[k] ?? "").length > 20000) errors[k] = "Keep the policy under 20,000 characters.";
  if (Object.keys(errors).length) return { ok: false, errors };
  await setSetting(db, "policies", { cancellation: input.cancellation.trim(), privacy: input.privacy.trim(), terms: input.terms.trim() });
  return { ok: true };
}

/**
 * Film chapter cards (FR-A12): a title and short description for each chapter, and the service
 * its button books: "" for the service named like the card, "none" for the plain booking form,
 * or a service id, which must be a service that exists.
 */
export async function saveFilmChapters(db: DB, input: FilmChapterContent[], serviceIds: string[]): Promise<Result> {
  const errors: Errors = {};
  const out: FilmChapterContent[] = [];
  FILM_CHAPTERS.forEach((ch, i) => {
    const v = input[i] ?? { title: "", text: "", serviceId: "" };
    const title = v.title.trim();
    const text = v.text.trim();
    if (!title) errors[`title${i}`] = `${ch.name}: enter a title.`;
    else if (title.length > 40) errors[`title${i}`] = `${ch.name}: keep the title under 40 characters.`;
    if (text.length > 200) errors[`text${i}`] = `${ch.name}: keep the description under 200 characters.`;
    const known = v.serviceId === "" || v.serviceId === "none" || serviceIds.includes(v.serviceId);
    if (!known) errors[`service${i}`] = `${ch.name}: choose a service from the list.`;
    out.push({ title, text, serviceId: v.serviceId });
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  await setSetting(db, "filmChapters", out);
  return { ok: true };
}

/** Opening hours: per day either closed or open–close in 24-hour time. */
export async function saveHours(db: DB, input: Record<string, { closed: boolean; open: string; close: string }>): Promise<Result> {
  const errors: Errors = {};
  const hours = {} as Hours;
  for (const d of WEEKDAYS) {
    const v = input[d] ?? { closed: true, open: "", close: "" };
    if (v.closed) {
      hours[d] = null;
      continue;
    }
    const r = SETTING_SCHEMAS.hours.shape[d].safeParse({ open: v.open, close: v.close });
    if (!r.success) errors[d] = `${WEEKDAY_LABEL[d]}: ${first(r) ?? "check the times"}`;
    else hours[d] = r.data;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  await setSetting(db, "hours", hours);
  return { ok: true };
}

export type BusinessInput = {
  businessName: string;
  phone: string;
  address: string;
  mapLat: string;
  mapLng: string;
  mobileOffered: boolean;
  socialLinks: string; // "Label | https://…" per line
  newLogoId: string | null;
  removeLogo: boolean;
  // Phase 4: FR-A16a deposit, FR-A16b tax, D-11 mobile service area. Undefined keeps the value.
  deposit?: string; // dollars, e.g. "50" or "49.50"
  taxRate?: string; // percent, e.g. "8.25"
  // Phase 6: FR-A16a cancellation cutoff (hours) and fee (dollars).
  cutoffHours?: string;
  cancelFee?: string;
  serviceAreaZips?: string; // separated by commas, spaces or new lines
  businessEmail?: string; // Phase 8, D-14: where enquiries are emailed
};

/** "$50", "50" or "49.5" → cents; null when not a valid amount from 0 to 10,000. */
export function parseDollars(raw: string): number | null {
  const m = raw.trim().replace(/^\$/, "").match(/^(\d{1,5})(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return cents <= 1_000_000 ? cents : null;
}

/** "8.25" or "8.25%" → 825 basis points; null outside 0–30 % or past two decimals. */
export function parsePercentBps(raw: string): number | null {
  const m = raw.trim().replace(/%$/, "").trim().match(/^(\d{1,2})(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return bps <= 3000 ? bps : null;
}

const PHONE = /^\+?[0-9 ()\-.]{7,25}$/;

/** FR-A16 business settings that apply in Phase 2: name, logo, contact details. */
export async function saveBusiness(db: DB, input: BusinessInput): Promise<Result> {
  const errors: Errors = {};
  const name = SETTING_SCHEMAS.businessName.safeParse(input.businessName);
  if (!name.success) errors.businessName = input.businessName.trim() ? "Keep the name under 80 characters." : "Enter the business name.";
  const phone = input.phone.trim();
  if (phone && !PHONE.test(phone)) errors.phone = "Enter a phone number using digits, spaces and an optional leading +, for example +1 555 0100.";
  const address = input.address.trim();
  if (address.length > 200) errors.address = "Keep the address under 200 characters.";
  const coord = (raw: string, key: "mapLat" | "mapLng", lim: number) => {
    if (!raw.trim()) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || Math.abs(n) > lim) {
      errors[key] = key === "mapLat" ? "Latitude must be between -90 and 90." : "Longitude must be between -180 and 180.";
      return null;
    }
    return n;
  };
  const lat = coord(input.mapLat, "mapLat", 90);
  const lng = coord(input.mapLng, "mapLng", 180);
  if ((lat === null) !== (lng === null) && !errors.mapLat && !errors.mapLng) errors.mapLat = "Enter both latitude and longitude, or neither.";
  const social: Settings["socialLinks"] = [];
  for (const line of input.socialLinks.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const [label, ...rest] = line.split("|");
    const url = httpUrl.safeParse(rest.join("|").trim());
    if (!label?.trim() || !url.success || label.trim().length > 40) {
      errors.socialLinks = `Check "${line.slice(0, 60)}": write each link as Label | https://…`;
      break;
    }
    social.push({ label: label.trim(), url: url.data });
  }
  if (social.length > 10) errors.socialLinks = "Add at most 10 links.";
  let deposit: number | null = null;
  if (input.deposit !== undefined) {
    deposit = parseDollars(input.deposit);
    if (deposit === null) errors.deposit = "Enter the deposit in dollars, from 0 to 10,000, for example 50.";
  }
  let tax: number | null = null;
  let cutoff: number | null = null;
  if (input.cutoffHours !== undefined) {
    const t = input.cutoffHours.trim();
    cutoff = /^\d{1,3}$/.test(t) && Number(t) <= 336 ? Number(t) : null;
    if (cutoff === null) errors.cutoffHours = "Enter whole hours from 0 to 336, for example 24.";
  }
  let fee: number | null = null;
  if (input.cancelFee !== undefined) {
    fee = parseDollars(input.cancelFee || "0");
    if (fee === null) errors.cancelFee = "Enter the fee in dollars, from 0 to 10,000, for example 25.";
  }
  if (input.taxRate !== undefined) {
    tax = parsePercentBps(input.taxRate || "0");
    if (tax === null) errors.taxRate = "Enter the tax rate as a percentage from 0 to 30, for example 8.25.";
  }
  let zips: string[] | null = null;
  if (input.serviceAreaZips !== undefined) {
    zips = [...new Set(input.serviceAreaZips.toUpperCase().split(/[,;\r\n]+/).map((z) => z.trim().replace(/\s+/g, " ")).filter(Boolean))];
    const bad = zips.find((z) => !SETTING_SCHEMAS.serviceAreaZips.element.safeParse(z).success);
    if (bad) errors.serviceAreaZips = `"${bad.slice(0, 20)}" isn't a ZIP or postcode. Separate codes with commas.`;
    else if (zips.length > 500) errors.serviceAreaZips = "List at most 500 codes.";
  }
  let bizEmail: string | null = null;
  if (input.businessEmail !== undefined) {
    const be = SETTING_SCHEMAS.businessEmail.safeParse(input.businessEmail.trim());
    if (!be.success) errors.businessEmail = "Enter a valid email address, or leave it blank to send enquiries to every admin.";
    else bizEmail = be.data;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  if (bizEmail !== null) await setSetting(db, "businessEmail", bizEmail);
  if (deposit !== null) await setSetting(db, "depositCents", deposit);
  if (cutoff !== null) await setSetting(db, "cancelCutoffHours", cutoff);
  if (fee !== null) await setSetting(db, "cancelFeeCents", fee);
  if (tax !== null) await setSetting(db, "taxRateBps", tax);
  if (zips !== null) await setSetting(db, "serviceAreaZips", zips);
  await setSetting(db, "businessName", name.data!);
  await setSetting(db, "phone", phone);
  await setSetting(db, "address", address);
  await setSetting(db, "mapLat", lat);
  await setSetting(db, "mapLng", lng);
  await setSetting(db, "mobileOffered", input.mobileOffered);
  await setSetting(db, "socialLinks", social);
  if (input.removeLogo) await setSetting(db, "logoMediaId", null);
  else if (input.newLogoId) await setSetting(db, "logoMediaId", input.newLogoId);
  return { ok: true };
}

/** FR-A4 / UC-15 availability rules (applied to offered times in Phase 4). */
export async function saveAvailability(
  db: DB,
  input: { slotsPerHour: string; bufferMin: string; horizonDays: string; timeZone: string },
): Promise<Result> {
  const errors: Errors = {};
  const int = (raw: string) => (/^\d+$/.test(raw.trim()) ? Number(raw) : NaN);
  const slots = SETTING_SCHEMAS.slotsPerHour.safeParse(int(input.slotsPerHour));
  if (!slots.success) errors.slotsPerHour = "Slots per hour must be a whole number from 1 to 20.";
  const buffer = SETTING_SCHEMAS.bufferMin.safeParse(int(input.bufferMin));
  if (!buffer.success) errors.bufferMin = "Buffer must be 0 to 240 minutes, in steps of 5.";
  const horizon = SETTING_SCHEMAS.horizonDays.safeParse(int(input.horizonDays));
  if (!horizon.success) errors.horizonDays = "Booking window must be 1 to 365 days.";
  const tz = SETTING_SCHEMAS.timeZone.safeParse(input.timeZone.trim());
  if (!tz.success || !input.timeZone.trim()) errors.timeZone = "Enter a time zone such as America/New_York.";
  if (Object.keys(errors).length) return { ok: false, errors };
  await setSetting(db, "slotsPerHour", slots.data!);
  await setSetting(db, "bufferMin", buffer.data!);
  await setSetting(db, "horizonDays", horizon.data!);
  await setSetting(db, "timeZone", tz.data!);
  return { ok: true };
}

/** FR-A4 closed days: specific dates (holidays) on top of the weekly closed days. */
export async function addClosedDate(db: DB, date: string, note: string): Promise<Result> {
  if (!isIsoDate(date)) return { ok: false, errors: { date: "Choose a date." } };
  if (date < todayIn(await getSetting(db, "timeZone"))) return { ok: false, errors: { date: "Choose today or a later date." } };
  if (note.trim().length > 80) return { ok: false, errors: { note: "Keep the note under 80 characters." } };
  const list = (await getSetting(db, "closedDates")).filter((d) => d.date !== date);
  if (list.length >= 366) return { ok: false, errors: { date: "Remove some past closed dates first." } };
  list.push({ date, note: note.trim() });
  list.sort((a, b) => a.date.localeCompare(b.date));
  await setSetting(db, "closedDates", list);
  return { ok: true };
}

export async function removeClosedDate(db: DB, date: string): Promise<void> {
  await setSetting(db, "closedDates", (await getSetting(db, "closedDates")).filter((d) => d.date !== date));
}
