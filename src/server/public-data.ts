import "server-only";
import { cache } from "react";
import { getDb } from "@/db";
import { inArray } from "drizzle-orm";
import { media } from "@/db/schema";
import { loadHomepage, sectionLinks } from "./homepage";

/** One load per request, shared by the public layout (header, footer) and the homepage. */
export const getPublicData = cache(async () => {
  const db = await getDb();
  const data = await loadHomepage(db);
  // NFR-2: each image's own width, so srcsets never offer a size larger than the file (a larger
  // "w" descriptor would make the browser draw the image smaller than it is).
  const ids = [data.site.heroImageMediaId, ...data.gallery.flatMap((g) => [g.beforeMediaId, g.afterMediaId]), ...data.services.flatMap((s) => s.photos.map((p) => p.mediaId))].filter(
    (x): x is string => !!x,
  );
  const rows = ids.length ? await db.select({ id: media.id, width: media.width }).from(media).where(inArray(media.id, ids)) : [];
  const widths: Record<string, number | null> = Object.fromEntries(rows.map((r) => [r.id, r.width]));
  return { ...data, widths, sections: sectionLinks(data.site, { services: data.services.length, gallery: data.gallery.length, reviews: data.reviews.length }) };
});
