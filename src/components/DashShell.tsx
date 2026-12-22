import { signOutAction } from "@app/actions/auth";
import { DashNav, type NavItem } from "./DashNav";
import { DashSkeleton } from "./DashSkeleton";
import { BrandMark } from "./BrandMark";

/**
 * Shared dashboard frame: white working surface, black side navigation ("Light surfaces" in the theme).
 * With `brand`, the admin look (owner's request, 16 Dec 2026): flat dark panels after the owner's
 * reference, with the company name in a bar across the top. Only colours change; every page's contents stay the same.
 */
export function DashShell({
  title,
  items,
  userLabel,
  brand,
  children,
}: {
  title: string;
  items: NavItem[];
  userLabel: string;
  brand?: { businessName: string; fontClass?: string };
  children: React.ReactNode;
}) {
  return (
    <div className={brand ? `theme-dash dash-panels ${brand.fontClass ?? ""}` : "theme-dash"}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      {brand && (
        <header className="dash-brand" data-testid="dash-brand">
          <a href="/" className="dash-brand-link" aria-label={`${brand.businessName}, view the website`}>
            <BrandMark businessName={brand.businessName} />
          </a>
        </header>
      )}
      <div className="dash">
        <DashNav title={title} items={items} />
        <main id="main" className="dash-main">
          <div className="dash-top">
            <span className="muted">Signed in as {userLabel}</span>
            <form action={signOutAction}>
              <button type="submit" className="btn btn-ghost">
                Sign out
              </button>
            </form>
          </div>
          <div className="dash-pending">
            <DashSkeleton />
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
