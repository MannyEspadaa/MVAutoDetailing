import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { getPublicData } from "@/server/public-data";
import { mediaUrl } from "@/lib/media";

export const dynamic = "force-dynamic";

export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const { site, sections } = await getPublicData();
  return (
    // "glass": the glassy black-and-red look (owner's request, 14 Dec 2026). Remove the class to
    // return to the flat look; every glass rule in globals.css is scoped to it.
    <div className="theme-public glass">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <PublicHeader businessName={site.businessName} logoUrl={mediaUrl(site.logoMediaId)} sections={sections} />
      <main id="main">{children}</main>
      <PublicFooter site={site} />
    </div>
  );
}
