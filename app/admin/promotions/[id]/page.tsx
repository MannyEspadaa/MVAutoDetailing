import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { describeDiscount, getPromotion } from "@/server/promotions";
import { getSetting } from "@/lib/settings";
import { todayIn } from "@/lib/dates";
import { DeletePromotionForm, PromotionForm } from "../PromotionForm";

export const metadata: Metadata = { title: "Discount code" };

export default async function PromotionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  const { id } = await params;
  await requirePage("managePromotions", `/admin/promotions/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getDb();
  const p = await getPromotion(db, id);
  if (!p) notFound();
  const today = todayIn(await getSetting(db, "timeZone"));
  const { created } = await searchParams;
  return (
    <>
      <p>
        <Link className="link" href="/admin/promotions">
          ← Discount codes
        </Link>
      </p>
      <h1>{p.code}</h1>
      {created && (
        <div className="form-ok" role="status">
          Code created.
        </div>
      )}
      <p data-testid="promotion-summary">
        {describeDiscount(p)} · {p.usageLimit ? `limit ${p.usageLimit}` : "no usage limit"} · used <span data-testid="times-used">{p.timesUsed}</span> times
      </p>
      <PromotionForm
        today={today}
        v={{ id: p.id, code: p.code, kind: p.kind === "amount" ? "amount" : "percent", value: p.kind === "amount" ? (p.value / 100).toFixed(2) : String(p.value), expiresOn: p.expiresOn ?? "", usageLimit: p.usageLimit ? String(p.usageLimit) : "" }}
      />
      <section className="admin-section" aria-labelledby="del-h">
        <h2 id="del-h">Delete</h2>
        <DeletePromotionForm id={p.id} code={p.code} />
      </section>
    </>
  );
}
