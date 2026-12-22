import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listVehicles, MAX_VEHICLES } from "@/server/garage";
import { SIZE_LABEL } from "@/server/catalog";
import { addVehicleAction } from "@app/actions/account";
import { VehicleForm } from "./VehicleForm";

export const metadata: Metadata = { title: "My garage" };

const SAVED: Record<string, string> = { added: "Vehicle added.", updated: "Vehicle updated.", removed: "Vehicle removed." };

// FR-C3 / UC-06 garage (TC-036).
export default async function GaragePage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const user = await requirePage("customerDashboard", "/account/garage");
  const list = await listVehicles(await getDb(), user.id);
  const { saved } = await searchParams;
  return (
    <>
      <h1>My garage</h1>
      {saved && SAVED[saved] && (
        <div className="form-ok" role="status">
          {SAVED[saved]}
        </div>
      )}
      {list.length === 0 ? (
        <p className="muted">No vehicles yet. Add one below to book faster.</p>
      ) : (
        <ul className="garage" aria-label="Vehicles">
          {list.map((v) => (
            <li key={v.id} className="vehicle" data-testid={`vehicle-${v.plate}`}>
              {v.photoMediaId ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/account/garage/${v.id}/photo`} alt={`${v.year} ${v.make} ${v.model}`} className="thumb" />
              ) : (
                <div className="thumb" aria-hidden="true" />
              )}
              <div>
                <h2 className="vehicle-name">
                  {v.year} {v.make} {v.model}
                </h2>
                <dl className="vehicle-facts">
                  <div>
                    <dt>Color</dt>
                    <dd data-testid="color">{v.color}</dd>
                  </div>
                  <div>
                    <dt>Size</dt>
                    <dd data-testid="size">{SIZE_LABEL[v.size]}</dd>
                  </div>
                  <div>
                    <dt>Plate</dt>
                    <dd data-testid="plate">{v.plate}</dd>
                  </div>
                </dl>
              </div>
              <div className="row-actions">
                <Link href={`/account/garage/${v.id}#history`} className="btn btn-ghost btn-small" aria-label={`Service history for the ${v.year} ${v.make} ${v.model}`}>
                  History
                </Link>
                <Link href={`/account/garage/${v.id}`} className="btn btn-ghost btn-small" aria-label={`Edit ${v.year} ${v.make} ${v.model}`}>
                  Edit
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.length < MAX_VEHICLES && (
        <section className="admin-section" aria-labelledby="add-h">
          <h2 id="add-h">Add a vehicle</h2>
          <VehicleForm action={addVehicleAction} submitLabel="Add vehicle" v={{ make: "", model: "", year: "", color: "", size: "", plate: "", hasPhoto: false }} />
        </section>
      )}
    </>
  );
}
