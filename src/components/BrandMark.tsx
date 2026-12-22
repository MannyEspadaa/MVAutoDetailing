import { BRAND, wordmarkFits } from "@/lib/brand";

/** The lion shield, with the red lettering beside it when the name still matches it. */
export function BrandMark({ businessName, withName = true }: { businessName: string; withName?: boolean }) {
  return (
    <span className="brand-lockup" data-testid="brand-lockup">
      <picture>
        <source type="image/webp" srcSet={BRAND.shield.webp} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={BRAND.shield.png} alt="" width={BRAND.shield.width} height={BRAND.shield.height} className="brand-shield" />
      </picture>
      {withName &&
        (wordmarkFits(businessName) ? (
          <picture>
            <source type="image/webp" srcSet={BRAND.wordmark.webp} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={BRAND.wordmark.png} alt="" width={BRAND.wordmark.width} height={BRAND.wordmark.height} className="brand-word" />
          </picture>
        ) : (
          <span className="brand-name">{businessName}</span>
        ))}
    </span>
  );
}
