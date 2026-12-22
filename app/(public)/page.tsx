import { BRAND } from "@/lib/brand";
import type { Metadata } from "next";
import { ContactForm } from "@/components/ContactForm";
import Link from "next/link";
import { getPublicData } from "@/server/public-data";
import { ServiceList } from "@/components/ServiceList";
import { BeforeAfter } from "@/components/BeforeAfter";
import { MapEmbed } from "@/components/MapEmbed";
import { DetailFilm } from "@/components/DetailFilm";
import { resolveFilmCards } from "@/lib/film";
import { Stars } from "@/components/Stars";
import { HomeMotion, MOTION_SCRIPT } from "@/components/HomeMotion";
import { hasAnyHours, hoursLines, openingHoursSpec, phoneHref } from "@/lib/hours";
import { appUrl } from "@/lib/notify/outbox";

export const dynamic = "force-dynamic";

/** The stats band appears from this many completed jobs (review F5; the owner may change it). */
const STATS_MIN_JOBS = 25;

export async function generateMetadata(): Promise<Metadata> {
  const { site } = await getPublicData();
  return {
    title: { absolute: `${site.businessName}: ${site.heroHeadline}` },
    description: site.heroPromise || `${site.businessName}: car detailing you can book online.`,
    alternates: { canonical: "/" },
  };
}

// FR-H6 stages, in the wording of the requirements (TC-006 step 1).
const STAGES = [
  ["Choose a service", "Pick a package and any add-ons. The price for your vehicle is shown before you book."],
  ["Pick a time", "Choose one of the open slots."],
  ["Drop off or mobile visit", "Bring the car in, or book a mobile visit where it's offered."],
  ["Drive away clean", "Collect the car when the work is done."],
] as const;

export default async function HomePage() {
  const { site, services, gallery, reviews, rating, stats, widths } = await getPublicData();
  const tel = site.phone ? phoneHref(site.phone) : null;
  const hasLocation = !!site.address || hasAnyHours(site.hours);

  // NFR-12 local-business structured data, built only from what the owner entered.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "AutomotiveBusiness",
    name: site.businessName,
    url: appUrl("/"),
    logo: site.logoMediaId ? appUrl(`/media/${site.logoMediaId}`) : appUrl(BRAND.shield.png),
    ...(site.heroPromise && { description: site.heroPromise }),
    ...(site.phone && { telephone: site.phone }),
    ...(site.address && { address: site.address }),
    ...(site.mapLat !== null && site.mapLng !== null && { geo: { "@type": "GeoCoordinates", latitude: site.mapLat, longitude: site.mapLng } }),
    ...(hasAnyHours(site.hours) && { openingHoursSpecification: openingHoursSpec(site.hours) }),
  };

  return (
    <>
      {/* UI-M10: decide full or reduced motion before the hero paints. */}
      <script dangerouslySetInnerHTML={{ __html: MOTION_SCRIPT }} />
      <HomeMotion />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />

      {/* FR-H1: the film is the first screen (owner's choice after the design review), with the
          headline and Book now over its opening frame. Scrolling through it plays the film. */}
      <DetailFilm cards={resolveFilmCards(site.filmChapters, services)} intro={{ headline: site.heroHeadline, promise: site.heroPromise, phone: site.phone, tel }} />

      {services.length > 0 && (
        <section id="services" className="band" aria-labelledby="services-h">
          <div className="wrap">
            <div data-reveal>
              <h2 id="services-h">Services and prices</h2>
              <p className="lede muted">Prices depend on the size of the vehicle.</p>
            </div>
            <ServiceList services={services} widths={widths} />
          </div>
        </section>
      )}

      {gallery.length > 0 && (
        <section id="gallery" className="band band-dark" aria-labelledby="gallery-h">
          <div className="wrap" data-reveal>
            <h2 id="gallery-h">Before &amp; after</h2>
            <p className="lede muted">Drag across each photo to compare.</p>
            <div className="ba-grid">
              {gallery.map((g, i) => (
                <BeforeAfter
                  key={g.id}
                  index={i}
                  beforeId={g.beforeMediaId}
                  afterId={g.afterMediaId}
                  beforeWidth={widths[g.beforeMediaId]}
                  afterWidth={widths[g.afterMediaId]}
                  beforeAlt={g.beforeAlt}
                  afterAlt={g.afterAlt}
                  caption={g.caption}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* FR-H5 / D-28: approved reviews only; the section appears once there is one. */}
      {reviews.length > 0 && (
        <section id="reviews" className="band" aria-labelledby="reviews-h">
          <div className="wrap" data-reveal>
            <h2 id="reviews-h">What customers say</h2>
            {rating.average !== null && (
              <p className="lede muted" data-testid="rating-summary">
                {rating.average.toFixed(1)} out of 5 from {rating.count} {rating.count === 1 ? "review" : "reviews"}
              </p>
            )}
            <ul className="reviews" data-testid="home-reviews">
              {reviews.map((r) => (
                <li key={r.id} className="review">
                  <Stars rating={r.rating} />
                  {r.text && <blockquote className="review-text">{r.text}</blockquote>}
                  <p className="review-author">{r.authorName}</p>
                  {r.reply && (
                    <p className="review-reply">
                      <span className="review-reply-by">Reply from {site.businessName}:</span> {r.reply}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* UI-M6 (A-84): only figures the system itself holds. Review F5: shown once there are
          enough completed jobs to be worth saying (a count of one reads as a weakness). */}
      {stats.completedJobs >= STATS_MIN_JOBS && (
        <section className="band band-dark stats-band" aria-labelledby="stats-h">
          <div className="wrap" data-reveal>
            <h2 id="stats-h">Our record so far</h2>
            <ul className="stats" data-testid="stats">
              <li>
                <span className="stat-num" data-count={stats.completedJobs} data-testid="stat-jobs">
                  {stats.completedJobs}
                </span>
                <span className="stat-label">{stats.completedJobs === 1 ? "car detailed and handed back" : "cars detailed and handed back"}</span>
              </li>
              {stats.averageRating !== null && (
                <li>
                  <span className="stat-num" data-count={stats.averageRating.toFixed(1)} data-decimals="1" data-testid="stat-rating">
                    {stats.averageRating.toFixed(1)}
                  </span>
                  <span className="stat-label">
                    average rating from {stats.reviewCount} {stats.reviewCount === 1 ? "review" : "reviews"}
                  </span>
                </li>
              )}
            </ul>
          </div>
        </section>
      )}

      <section id="how-it-works" className="band" aria-labelledby="how-h">
        <div className="wrap">
          <h2 id="how-h" data-reveal>
            How it works
          </h2>
          {/* UI-M5: the red line draws in step with the scroll. */}
          <div className="stages-line" aria-hidden="true">
            <span data-draw data-testid="stages-line" />
          </div>
          <ol className="stages" data-stagger>
            {STAGES.map(([title, text]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p className="muted">{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {hasLocation && (
        <section id="location" className="band band-dark" aria-labelledby="loc-h">
          <div className="wrap loc" data-reveal>
            <div>
              <h2 id="loc-h">Location &amp; hours</h2>
              {site.address && <p className="loc-address">{site.address}</p>}
              <p data-testid="mobile-service">
                {site.mobileOffered ? "Mobile detailing available." : "Shop service only."}
              </p>
              {hasAnyHours(site.hours) && (
                <dl className="hours" data-testid="location-hours">
                  {hoursLines(site.hours).map((l) => (
                    <div key={l.days}>
                      <dt>{l.days}</dt>
                      <dd>{l.time}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {tel && (
                <div className="contact-actions">
                  <a href={`tel:${tel}`} className="btn btn-primary">
                    Call {site.phone}
                  </a>
                  <a href={`sms:${tel}`} className="btn btn-ghost">
                    Text us
                  </a>
                </div>
              )}
            </div>
            {site.mapLat !== null && site.mapLng !== null ? (
              <MapEmbed lat={site.mapLat} lng={site.mapLng} label={site.address || site.businessName} />
            ) : site.address ? (
              <a
                className="map map-link"
                href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(site.address)}`}
                rel="noopener noreferrer"
                target="_blank"
              >
                Open {site.address} on a map
              </a>
            ) : null}
          </div>
        </section>
      )}

      <section id="contact" className="band" aria-labelledby="contact-h">
        <div className="wrap contact-wrap" data-reveal>
          <h2 id="contact-h">Send us a message</h2>
          <p className="muted">Questions about a job, a quote for something unusual, or anything else. We reply by email.</p>
          <ContactForm />
        </div>
      </section>

      {site.faq.length > 0 && (
        <section id="faq" className="band" aria-labelledby="faq-h">
          <div className="wrap faq-wrap" data-reveal>
            <h2 id="faq-h">Questions people ask us</h2>
            {site.faq.map((f) => (
              <details key={f.id} className="faq">
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
