import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listAddOns } from "@/server/catalog";
import { formatDuration, formatMoney } from "@/lib/money";
import { createAddOnAction } from "@app/actions/admin-catalog";
import { AddOnForm } from "./AddOnForm";

export const metadata: Metadata = { title: "Add-ons" };

// FR-A5d: add-ons with a price and extra duration (PT-06). Admin only.
export default async function AddOnsPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  await requirePage("manageCatalog", "/admin/add-ons");
  const addOns = await listAddOns(await getDb());
  const { saved } = await searchParams;
  return (
    <>
      <h1>Add-ons</h1>
      {saved && (
        <div className="form-ok" role="status">
          Add-on saved.
        </div>
      )}
      {addOns.length === 0 ? (
        <p className="muted">No add-ons yet.</p>
      ) : (
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Add-on</th>
              <th scope="col">Price</th>
              <th scope="col">Extra time</th>
              <th scope="col">Status</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {addOns.map((a) => (
              <tr key={a.id}>
                <th scope="row">{a.name}</th>
                <td>{formatMoney(a.priceCents)}</td>
                <td>{a.extraMin ? formatDuration(a.extraMin) : "None"}</td>
                <td>
                  <span className={`status ${a.active ? "status-active" : "status-hidden"}`}>{a.active ? "Active" : "Hidden"}</span>
                </td>
                <td>
                  <Link href={`/admin/add-ons/${a.id}`} className="btn btn-ghost btn-small" aria-label={`Edit ${a.name}`}>
                    Edit
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <section className="admin-section" aria-labelledby="new-addon-h">
        <h2 id="new-addon-h">New add-on</h2>
        <AddOnForm action={createAddOnAction} submitLabel="Create add-on" values={{ name: "", price: "", extraMin: "0", active: true }} />
      </section>
    </>
  );
}
