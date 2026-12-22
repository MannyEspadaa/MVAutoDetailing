import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listGallery } from "@/server/catalog";
import { mediaUrl } from "@/lib/media";
import { deleteGalleryPairAction } from "@app/actions/admin-site";
import { GalleryForm } from "./GalleryForm";

export const metadata: Metadata = { title: "Gallery" };

// FR-A12 / FR-H4: before/after pairs for the homepage slider.
export default async function GalleryPage() {
  await requirePage("manageContent", "/admin/gallery");
  const pairs = await listGallery(await getDb());
  return (
    <>
      <h1>Gallery</h1>
      <p className="muted">Each pair shows the same car before and after. Use photos taken from the same angle.</p>
      {pairs.length === 0 ? (
        <p className="muted">No pairs yet.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 16 }}>
          {pairs.map((p) => (
            <li key={p.id} className="row-actions">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={mediaUrl(p.beforeMediaId)!} alt={p.beforeAlt} className="thumb" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={mediaUrl(p.afterMediaId)!} alt={p.afterAlt} className="thumb" />
              <span>{p.caption || <span className="muted">No caption</span>}</span>
              <form action={deleteGalleryPairAction}>
                <input type="hidden" name="id" value={p.id} />
                <button type="submit" className="btn btn-ghost btn-small" aria-label={`Delete pair: ${p.caption || p.beforeAlt}`}>
                  Delete
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <section className="admin-section" aria-labelledby="add-pair-h">
        <h2 id="add-pair-h">Add a pair</h2>
        <GalleryForm />
      </section>
    </>
  );
}
