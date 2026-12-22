"use client";
import { useState } from "react";
import type { PublicService, VehicleSize } from "@/server/catalog";
import { formatDuration, formatMoney } from "@/lib/money";
import { variantSrcSet } from "@/lib/media-urls";

const PHOTO_SIZES = "(max-width: 700px) 100vw, 320px";

const SIZES: [VehicleSize, string][] = [
  ["sedan", "Sedan"],
  ["suv", "SUV"],
  ["truck", "Truck"],
  ["van", "Van"],
];

/**
 * FR-H2, FR-H3, FR-H7: service cards with price for the chosen vehicle type. All four prices
 * are in the server-rendered HTML; switching type only changes which one is shown (no reload).
 */
export function ServiceList({ services, widths = {} }: { services: PublicService[]; widths?: Record<string, number | null> }) {
  const [size, setSize] = useState<VehicleSize>("sedan");
  const sizeLabel = SIZES.find(([s]) => s === size)![1];
  return (
    <>
      <fieldset className="size-switch">
        <legend>Prices for</legend>
        {SIZES.map(([s, label]) => (
          <label key={s} className={s === size ? "is-on" : undefined}>
            <input type="radio" name="vehicle-size" value={s} checked={s === size} onChange={() => setSize(s)} />
            {label}
          </label>
        ))}
      </fieldset>
      <ul className="service-list" aria-live="polite" data-stagger>
        {services.map((sv) => (
          <li key={sv.id} className="service" data-testid={`service-${sv.name}`}>
            {sv.photos[0] && (
              <picture>
                <source type="image/avif" srcSet={variantSrcSet(sv.photos[0].mediaId, "avif", widths[sv.photos[0].mediaId])} sizes={PHOTO_SIZES} />
                <source type="image/webp" srcSet={variantSrcSet(sv.photos[0].mediaId, "webp", widths[sv.photos[0].mediaId])} sizes={PHOTO_SIZES} />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/media/${sv.photos[0].mediaId}?w=640&f=webp`} sizes={PHOTO_SIZES} alt={sv.photos[0].alt} className="service-photo" loading="lazy" decoding="async" />
              </picture>
            )}
            <div className="service-body">
              <div className="service-top">
                <h3>{sv.name}</h3>
                <p className="service-price">
                  <span data-testid="price">{formatMoney(sv.prices[size])}</span>
                  <span className="muted"> {sizeLabel.toLowerCase() === "suv" ? "SUV" : sizeLabel.toLowerCase()}</span>
                </p>
              </div>
              <p className="service-meta" data-testid="duration">
                {formatDuration(sv.durationMin)}
              </p>
              {sv.description && <p className="service-desc">{sv.description}</p>}
              {sv.inclusions.length > 0 && (
                <ul className="inclusions" aria-label={`Included in ${sv.name}`}>
                  {sv.inclusions.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              )}
              {sv.addOns.length > 0 && (
                <div className="addons">
                  <p className="addons-h">Add-ons</p>
                  <ul aria-label={`Add-ons for ${sv.name}`}>
                    {sv.addOns.map((a) => (
                      <li key={a.id}>
                        {a.name} <span className="muted">+{formatMoney(a.priceCents)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
