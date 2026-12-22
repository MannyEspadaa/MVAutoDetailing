import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { getServiceForEdit, listAddOns } from "@/server/catalog";
import { mediaUrl } from "@/lib/media";
import { removeServicePhotoAction, updateServiceAction } from "@app/actions/admin-catalog";
import { ServiceForm } from "../ServiceForm";

export const metadata: Metadata = { title: "Edit service" };

const centsToInput = (c: number | undefined) => (c === undefined ? "" : (c / 100).toFixed(c % 100 ? 2 : 0));

export default async function EditServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requirePage("manageCatalog", `/admin/services/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getDb();
  const [service, addOns] = await Promise.all([getServiceForEdit(db, id), listAddOns(db)]);
  if (!service) notFound();
  return (
    <>
      <h1>Edit {service.name}</h1>
      <p className="muted">Bookings already made keep the price they were booked at.</p>
      <ServiceForm
        action={updateServiceAction}
        addOns={addOns.map((a) => ({ id: a.id, name: a.name, active: a.active }))}
        submitLabel="Save changes"
        values={{
          id: service.id,
          name: service.name,
          description: service.description,
          inclusions: service.inclusions.join("\n"),
          durationMin: String(service.durationMin),
          prices: {
            sedan: centsToInput(service.prices.sedan),
            suv: centsToInput(service.prices.suv),
            truck: centsToInput(service.prices.truck),
            van: centsToInput(service.prices.van),
          },
          active: service.active,
          addOnIds: service.addOnIds,
        }}
      />
      <section className="admin-section" aria-labelledby="photos-h">
        <h2 id="photos-h">Photos</h2>
        {service.photos.length === 0 && <p className="muted">No photos yet. Add one with the form above.</p>}
        <ul className="row-actions" style={{ listStyle: "none", padding: 0 }}>
          {service.photos.map((p) => (
            <li key={p.id} style={{ display: "grid", gap: 6 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={mediaUrl(p.mediaId)!} alt={p.alt} className="thumb" />
              <form action={removeServicePhotoAction}>
                <input type="hidden" name="photoId" value={p.id} />
                <input type="hidden" name="serviceId" value={service.id} />
                <button type="submit" className="btn btn-ghost btn-small" aria-label={`Remove photo: ${p.alt}`}>
                  Remove
                </button>
              </form>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
