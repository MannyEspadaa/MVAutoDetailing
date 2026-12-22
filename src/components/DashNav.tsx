"use client";
import { useEffect } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";

export type NavItem = { href: string; label: string };

/**
 * TC-084 s2: while a menu link's page is loading, mark the document so the dashboard shows its
 * skeleton in place of the old page. Done on the client rather than with a route `loading.tsx`,
 * which would stream every dashboard response as 200 and hide the 403/404 answers access needs.
 */
function PendingFlag() {
  const { pending } = useLinkStatus();
  useEffect(() => {
    const html = document.documentElement;
    if (pending) html.dataset.navPending = "1";
    else delete html.dataset.navPending;
  }, [pending]);
  return null;
}

export function DashNav({ title, items }: { title: string; items: NavItem[] }) {
  const path = usePathname();
  useEffect(() => {
    delete document.documentElement.dataset.navPending; // the new page has arrived
    // On a phone the menu is one sideways row: bring the current page's link into view.
    const nav = document.querySelector<HTMLElement>(".dash-nav");
    const cur = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && cur && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = cur.offsetLeft - nav.clientWidth / 2 + cur.offsetWidth / 2;
  }, [path]);
  return (
    <nav className="dash-nav" aria-label={title}>
      <strong style={{ fontFamily: "var(--font-display)", textTransform: "uppercase", marginBottom: 8 }}>{title}</strong>
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={path === i.href ? "page" : undefined}>
          {i.label}
          <PendingFlag />
        </Link>
      ))}
    </nav>
  );
}
