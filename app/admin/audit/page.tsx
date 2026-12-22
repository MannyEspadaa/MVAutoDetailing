import type { Metadata } from "next";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { requirePage } from "@/server/web";
import { listAudit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";

export const metadata: Metadata = { title: "Audit log" };

// FR-A15 / TC-071: who changed a booking, price or payment, what, and when.
export default async function AuditPage() {
  await requirePage("auditLog", "/admin/audit");
  const db = await getDb();
  const rows = await listAudit(db);
  const { timeZone } = await getSettings(db, ["timeZone"]);
  const ids = [...new Set(rows.map((r) => r.actorUserId).filter(Boolean))] as string[];
  const people = ids.length ? await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ids)) : [];
  const fmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone });
  return (
    <>
      <h1>Audit log</h1>
      <p className="muted">The latest 200 changes to bookings, prices and payments. Times are in the business time zone ({timeZone}).</p>
      {rows.length === 0 ? (
        <p className="muted">Nothing recorded yet.</p>
      ) : (
        <div className="table-scroll">
          <table className="data" data-testid="audit">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">What changed</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const p = people.find((x) => x.id === r.actorUserId);
                return (
                  <tr key={r.id} data-action={r.action}>
                    <td>
                      <time dateTime={r.at.toISOString()}>{fmt.format(r.at)}</time>
                    </td>
                    <td>{p ? `${p.name ? `${p.name} ` : ""}(${p.email})` : r.actorUserId ? "Removed user" : "System"}</td>
                    <td>{(r.details as { summary?: string } | null)?.summary ?? r.action}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
