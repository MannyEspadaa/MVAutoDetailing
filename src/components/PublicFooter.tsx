import Link from "next/link";
import { POLICY_KEYS, POLICY_TITLE } from "@/lib/settings";
import { hoursLines, hasAnyHours, phoneHref } from "@/lib/hours";
import type { Site } from "@/server/homepage";
import { BRAND } from "@/lib/brand";

/** FR-H14 footer: social links, the three policies, hours. */
export function PublicFooter({ site }: { site: Site }) {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={BRAND.shield.webp} alt="" width={BRAND.shield.width} height={BRAND.shield.height} className="footer-shield" loading="lazy" />
          <p className="footer-name">{site.businessName}</p>
          {site.address && <p className="muted">{site.address}</p>}
          {site.phone && (
            <p>
              <a className="link" href={`tel:${phoneHref(site.phone)}`}>
                {site.phone}
              </a>
            </p>
          )}
        </div>
        {hasAnyHours(site.hours) && (
          <div>
            <h2 className="footer-h">Hours</h2>
            <dl className="hours" data-testid="footer-hours">
              {hoursLines(site.hours).map((l) => (
                <div key={l.days}>
                  <dt>{l.days}</dt>
                  <dd>{l.time}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        <div>
          <h2 className="footer-h">Policies</h2>
          <ul className="footer-list">
            {POLICY_KEYS.map((k) => (
              <li key={k}>
                <Link className="link" href={`/policies/${k}`}>
                  {POLICY_TITLE[k]}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        {site.socialLinks.length > 0 && (
          <div>
            <h2 className="footer-h">Follow</h2>
            <ul className="footer-list">
              {site.socialLinks.map((l) => (
                <li key={l.url}>
                  <a className="link" href={l.url} rel="noopener noreferrer" target="_blank">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </footer>
  );
}
