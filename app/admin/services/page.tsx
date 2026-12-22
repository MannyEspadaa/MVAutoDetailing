import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listServicesAdmin, VEHICLE_SIZES, SIZE_LABEL } from "@/server/catalog";
import { formatDuration, formatMoney } from "@/lib/money";
import { setServiceActiveAction } from "@app/actions/admin-catalog";

export const metadata: Metadata = { title: "Services" };

// UC-13 Manage services and pricing (FR-A5). Admin only (ACCESS-2).
export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  await requirePage("manageCatalog", "/admin/services");
  const services = await listServicesAdmin(await getDb());
  const { saved } = await searchParams;
  return (
    <>
      <div className="page-head">
        <h1>Services</h1>
        <Link href="/admin/services/new" className="btn btn-primary">
          Add service
        </Link>
      </div>
      {saved && (
        <div className="form-ok" role="status">
          Saved “{saved}”.
        </div>
      )}
      {services.length === 0 ? (
        <p className="muted">No services yet.</p>
      ) : (
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col">Duration</th>
              {VEHICLE_SIZES.map((s) => (
                <th scope="col" key={s}>
                  {SIZE_LABEL[s]}
                </th>
              ))}
              <th scope="col">Status</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.id} data-testid={`service-row-${s.name}`}>
                <th scope="row">{s.name}</th>
                <td>{formatDuration(s.durationMin)}</td>
                {VEHICLE_SIZES.map((size) => (
                  <td key={size}>{s.prices[size] !== undefined ? formatMoney(s.prices[size]!) : "—"}</td>
                ))}
                <td>
                  <span className={`status ${s.active ? "status-active" : "status-hidden"}`}>{s.active ? "Active" : "Hidden"}</span>
                </td>
                <td>
                  <div className="row-actions">
                    <Link href={`/admin/services/${s.id}`} className="btn btn-ghost btn-small" aria-label={`Edit ${s.name}`}>
                      Edit
                    </Link>
                    <form action={setServiceActiveAction}>
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="active" value={s.active ? "false" : "true"} />
                      <button type="submit" className="btn btn-ghost btn-small" aria-label={`${s.active ? "Hide" : "Show"} ${s.name}`}>
                        {s.active ? "Hide" : "Show"}
                      </button>
                    </form>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
