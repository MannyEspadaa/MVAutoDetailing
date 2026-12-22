"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { SectionLink } from "@/server/homepage";
import { BrandMark } from "./BrandMark";

/**
 * FR-H11 sticky header: logo, section links, Sign in, Book now. Below 900 px the section links
 * collapse into a menu button (TC-001 steps 5–6).
 */
export function PublicHeader({ businessName, logoUrl, sections }: { businessName: string; logoUrl: string | null; sections: SectionLink[] }) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // UI-M8: after the first scroll the header turns solid black and shrinks (CSS, transform only).
  useEffect(() => {
    const check = () => setScrolled(window.scrollY > 8);
    check();
    window.addEventListener("scroll", check, { passive: true });
    return () => window.removeEventListener("scroll", check);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <header className={scrolled ? "site-header is-scrolled" : "site-header"} data-scrolled={scrolled ? "1" : "0"}>
      <Link href="/" className="logo" aria-label={`${businessName}, home`}>
        {logoUrl ? (
          // NFR-2: the logo shows at most 40 px tall, so the 320 px AVIF/WebP copy is ample.
          <picture>
            <source type="image/avif" srcSet={`${logoUrl}?w=320&f=avif`} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`${logoUrl}?w=320&f=webp`} alt="" className="logo-img" data-testid="logo-img" />
          </picture>
        ) : (
          <BrandMark businessName={businessName} />
        )}
      </Link>
      <nav aria-label="Sections" className="section-nav">
        {sections.map((s) => (
          <a key={s.id} href={`/#${s.id}`}>
            {s.label}
          </a>
        ))}
      </nav>
      <div className="header-actions">
        <Link href="/sign-in" className="header-signin">
          Sign in
        </Link>
        <Link href="/book" className="btn btn-primary">
          Book now
        </Link>
        <button
          type="button"
          className="menu-button"
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>
      <div id="mobile-menu" ref={menuRef} className="mobile-menu" hidden={!open}>
        <nav aria-label="Sections (menu)">
          {sections.map((s) => (
            <a key={s.id} href={`/#${s.id}`} onClick={() => setOpen(false)}>
              {s.label}
            </a>
          ))}
          <Link href="/sign-in" onClick={() => setOpen(false)}>
            Sign in
          </Link>
        </nav>
      </div>
    </header>
  );
}
