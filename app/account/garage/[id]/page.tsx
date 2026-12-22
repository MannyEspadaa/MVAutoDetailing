import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { getOwnVehicle } from "@/server/garage";
import { removeVehicleAction, updateVehicleAction } from "@app/actions/account";
import { VehicleForm } from "../VehicleForm";
import { vehicleHistory } from "@/server/booking/jobwork";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";

export const metadata: Metadata = { title: "Edit vehicle" };

export default async function EditVehiclePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePage("customerDashboard", `/account/garage/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // Another customer's vehicle is "not found", the same as one that doesn't exist.
  const db = await getDb();
  const v = await getOwnVehicle(db, user.id, id);
  if (!v) notFound();
  const history = await vehicleHistory(db, user.id, v.id);
  const label = `${v.year} ${v.make} ${v.model}`;
  return (
    <>
      <h1>Edit {label}</h1>
      <VehicleForm
        action={updateVehicleAction}
        submitLabel="Save changes"
        v={{ id: v.id, make: v.make, model: v.model, year: String(v.year), color: v.color, size: v.size, plate: v.plate, hasPhoto: !!v.photoMediaId }}
      />
      {/* FR-C9 / TC-039: completed work on this vehicle. */}
      <section className="admin-section" aria-labelledby="history-h" id="history">
        <h2 id="history-h">Service history</h2>
        {history.length === 0 ? (
          <p className="muted" data-testid="history-empty">
            No completed work on this vehicle yet.
          </p>
        ) : (
          <ol className="history" data-testid="service-history">
            {history.map((h) => (
              <li key={h.id} data-ref={h.ref}>
                <h3>
                  <a className="link" href={`/account/appointments/${h.id}`}>
                    {formatDate(h.date)}
                  </a>
                </h3>
                <p>
                  {h.services.join(", ")} · {formatMoney(h.totalCents)} ·{" "}
                  <a className="link" href={`/account/appointments/${h.id}/invoice`}>
                    Invoice (PDF)
                  </a>
                </p>
                {(["before", "after"] as const).map((kind) =>
                  h.photos.some((p) => p.kind === kind) ? (
                    <div key={kind} className="history-photos">
                      <h4>{kind === "before" ? "Before" : "After"}</h4>
                      <ul className="job-photos">
                        {h.photos
                          .filter((p) => p.kind === kind)
                          .map((p) => (
                            <li key={p.id}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={`/job-photos/${p.id}`} alt={`${kind === "before" ? "Before" : "After"}: ${label}, ${formatDate(h.date)}`} loading="lazy" />
                            </li>
                          ))}
                      </ul>
                    </div>
                  ) : null,
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
      <section className="admin-section" aria-labelledby="remove-h">
        <h2 id="remove-h">Remove from garage</h2>
        <form action={removeVehicleAction}>
          <input type="hidden" name="id" value={v.id} />
          <button type="submit" className="btn btn-ghost">
            Remove {label}
          </button>
        </form>
      </section>
    </>
  );
}
