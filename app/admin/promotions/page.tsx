import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { describeDiscount, listPromotions } from "@/server/promotions";
import { getSetting } from "@/lib/settings";
import { formatDate, todayIn } from "@/lib/dates";
import { PromotionForm } from "./PromotionForm";

export const metadata: Metadata = { title: "Discount codes" };

// FR-A13a / TC-069 (D-17: codes are managed here; checkout doesn't take them yet).
export default async function PromotionsPage({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  await requirePage("managePromotions", "/admin/promotions");
  const db = await getDb();
  const [list, tz] = await Promise.all([listPromotions(db), getSetting(db, "timeZone")]);
  const today = todayIn(tz);
  const { deleted } = await searchParams;
  return (
    <>
      <h1>Discount codes</h1>
      <p className="muted">Customers can't enter codes at checkout yet, so &ldquo;times used&rdquo; stays at 0 for now.</p>
      {deleted && (
        <div className="form-ok" role="status">
          Code deleted.
        </div>
      )}
      {list.length === 0 ? (
        <p className="muted">No codes yet.</p>
      ) : (
        <table className="data" data-testid="promotions">
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Discount</th>
              <th scope="col">Expires after</th>
              <th scope="col">Usage limit</th>
              <th scope="col">Times used</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} data-code={p.code}>
                <td>
                  <Link className="link" href={`/admin/promotions/${p.id}`}>
                    {p.code}
                  </Link>
                </td>
                <td>{describeDiscount(p)}</td>
                <td>{p.expiresOn ? `${formatDate(p.expiresOn)}${p.expiresOn < today ? " (expired)" : ""}` : "No expiry"}</td>
                <td>{p.usageLimit ?? "No limit"}</td>
                <td>{p.timesUsed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <section className="admin-section" aria-labelledby="new-h">
        <h2 id="new-h">New code</h2>
        <PromotionForm today={today} v={{ code: "", kind: "percent", value: "", expiresOn: "", usageLimit: "" }} />
      </section>
    </>
  );
}
