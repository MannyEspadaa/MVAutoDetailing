import { asc, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { promotions } from "@/db/schema";
import { now } from "@/lib/clock";
import { audit } from "@/lib/audit";
import { isIsoDate, todayIn, formatDate } from "@/lib/dates";
import { getSetting } from "@/lib/settings";
import { formatMoney } from "@/lib/money";

// FR-A13a / TC-069: discount codes with amount or percent, expiry and usage limit. Codes are
// managed here; taking them at checkout is not built (D-17), so "times used" stays 0.

export type PromotionInput = { code: string; kind: string; value: string; expiresOn: string; usageLimit: string };
type Errors = Record<string, string>;
type Result<T = object> = ({ ok: true } & T) | { ok: false; errors: Errors };

export const CODE = /^[A-Z0-9][A-Z0-9-]{2,19}$/;
export const MAX_AMOUNT_CENTS = 1_000_000; // $10,000
export const MAX_USES = 100_000;

export function describeDiscount(p: { kind: string; value: number }): string {
  return p.kind === "percent" ? `${p.value}% off` : `${formatMoney(p.value)} off`;
}

async function validate(db: DB, input: PromotionInput, keepExpiry: string | null): Promise<Result<{ values: { code: string; kind: "percent" | "amount"; value: number; expiresOn: string | null; usageLimit: number | null } }>> {
  const errors: Errors = {};
  const code = input.code.trim().toUpperCase();
  if (!code) errors.code = "Enter a code.";
  else if (!CODE.test(code)) errors.code = "Use 3 to 20 letters, numbers or hyphens, starting with a letter or number.";
  const kind = input.kind === "percent" || input.kind === "amount" ? input.kind : null;
  if (!kind) errors.kind = "Choose percent or amount.";
  let value = 0;
  const raw = input.value.trim();
  if (kind === "percent") {
    if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > 100) errors.value = "Enter a whole percent from 1 to 100.";
    else value = Number(raw);
  } else if (kind === "amount") {
    const m = raw.replace(/^\$/, "").match(/^(\d{1,5})(?:\.(\d{1,2}))?$/);
    const cents = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : NaN;
    if (!m || cents < 1 || cents > MAX_AMOUNT_CENTS) errors.value = "Enter an amount from $0.01 to $10,000.";
    else value = cents;
  }
  let expiresOn: string | null = null;
  const ex = input.expiresOn.trim();
  if (ex) {
    const today = todayIn(await getSetting(db, "timeZone"));
    if (!isIsoDate(ex)) errors.expiresOn = "Enter a real date.";
    else if (ex < today && ex !== keepExpiry) errors.expiresOn = `The expiry can't be before today (${formatDate(today)}).`;
    else expiresOn = ex;
  }
  let usageLimit: number | null = null;
  const lim = input.usageLimit.trim();
  if (lim) {
    if (!/^\d{1,6}$/.test(lim) || Number(lim) < 1 || Number(lim) > MAX_USES) errors.usageLimit = "Enter a whole number from 1 to 100,000, or leave it blank for no limit.";
    else usageLimit = Number(lim);
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, values: { code, kind: kind!, value, expiresOn, usageLimit } };
}

export async function listPromotions(db: DB) {
  return db.select().from(promotions).orderBy(asc(promotions.code));
}

export async function getPromotion(db: DB, id: string) {
  return (await db.select().from(promotions).where(eq(promotions.id, id)))[0] ?? null;
}

export async function createPromotion(db: DB, actorId: string, input: PromotionInput): Promise<Result<{ id: string }>> {
  const v = await validate(db, input, null);
  if (!v.ok) return v;
  const [row] = await db
    .insert(promotions)
    .values({ ...v.values, timesUsed: 0, createdAt: now(), createdBy: actorId })
    .onConflictDoNothing({ target: promotions.code })
    .returning({ id: promotions.id });
  if (!row) return { ok: false, errors: { code: `${v.values.code} already exists.` } };
  await audit(db, { actorId, action: "promotion.create", entity: "promotion", entityId: row.id, summary: `Discount code ${v.values.code}: ${describeDiscount(v.values)}` });
  return { ok: true, id: row.id };
}

export async function updatePromotion(db: DB, actorId: string, id: string, input: PromotionInput): Promise<Result> {
  const p = await getPromotion(db, id);
  if (!p) return { ok: false, errors: { form: "That code no longer exists." } };
  const v = await validate(db, input, p.expiresOn);
  if (!v.ok) return v;
  if (v.values.usageLimit !== null && v.values.usageLimit < p.timesUsed) return { ok: false, errors: { usageLimit: `It has already been used ${p.timesUsed} times.` } };
  const clash = v.values.code !== p.code && (await db.select({ id: promotions.id }).from(promotions).where(eq(promotions.code, v.values.code))).length;
  if (clash) return { ok: false, errors: { code: `${v.values.code} already exists.` } };
  await db.update(promotions).set(v.values).where(eq(promotions.id, id));
  await audit(db, { actorId, action: "promotion.update", entity: "promotion", entityId: id, summary: `Discount code ${v.values.code}: ${describeDiscount(v.values)}` });
  return { ok: true };
}

export async function deletePromotion(db: DB, actorId: string, id: string): Promise<boolean> {
  const gone = await db.delete(promotions).where(eq(promotions.id, id)).returning({ code: promotions.code });
  if (!gone.length) return false;
  await audit(db, { actorId, action: "promotion.delete", entity: "promotion", entityId: id, summary: `Discount code ${gone[0].code} deleted` });
  return true;
}
