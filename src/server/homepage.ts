import { eq, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { bookings } from "@/db/schema";
import { approvedReviews, ratingSummary } from "./reviews";
import { getSettings } from "@/lib/settings";
import { hasAnyHours } from "@/lib/hours";
import { listGallery, listPublicServices } from "@/server/catalog";

export const SITE_KEYS = [
  "businessName",
  "logoMediaId",
  "phone",
  "address",
  "mapLat",
  "mapLng",
  "mobileOffered",
  "socialLinks",
  "heroHeadline",
  "heroPromise",
  "heroImageMediaId",
  "heroImageAlt",
  "faq",
  "filmChapters",
  "policies",
  "hours",
] as const;

export async function loadSite(db: DB) {
  return getSettings(db, SITE_KEYS);
}
export type Site = Awaited<ReturnType<typeof loadSite>>;

export async function loadHomepage(db: DB) {
  const [site, services, gallery, reviews, rating, done] = await Promise.all([
    loadSite(db),
    listPublicServices(db),
    listGallery(db),
    approvedReviews(db),
    ratingSummary(db),
    db.select({ n: sql<number>`count(*)::int` }).from(bookings).where(eq(bookings.status, "completed")),
  ]);
  // UI-M6 (A-84): figures from the business's own records only, never typed in. The stats
  // band appears once at least one job has been completed through the system.
  const stats = { completedJobs: Number(done[0]?.n ?? 0), servicesOffered: services.length, averageRating: rating.average, reviewCount: rating.count };
  return { site, services, gallery, reviews, rating, stats };
}

export type SectionLink = { id: string; label: string };

/**
 * Header section links (FR-H11). A section with nothing in it is left off the page and out of
 * the menu rather than shown with filler; "How it works" is fixed text, so it's always there.
 */
export function sectionLinks(site: Site, counts: { services: number; gallery: number; reviews?: number }): SectionLink[] {
  const links: SectionLink[] = [];
  if (counts.services) links.push({ id: "services", label: "Services" });
  if (counts.gallery) links.push({ id: "gallery", label: "Before & after" });
  // FR-H5 / D-28: the reviews section appears once a review has been approved.
  if (counts.reviews) links.push({ id: "reviews", label: "Reviews" });
  links.push({ id: "how-it-works", label: "How it works" });
  if (site.address || hasAnyHours(site.hours)) links.push({ id: "location", label: "Location & hours" });
  if (site.faq.length) links.push({ id: "faq", label: "FAQ" });
  return links;
}
