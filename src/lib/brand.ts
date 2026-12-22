/**
 * The owner's logo (supplied 15 Dec 2026), cut from their image into two parts in public/brand:
 * the lion shield and the red "MV MOBILE DETAILING" lettering. An image uploaded in Business
 * settings replaces both. The lettering spells the name, so it only shows while the business
 * name still matches it; after a rename the name shows as text beside the shield.
 */
export const BRAND = {
  shield: { png: "/brand/mv-shield.png", webp: "/brand/mv-shield.webp", width: 334, height: 389 },
  wordmark: { png: "/brand/mv-wordmark.png", webp: "/brand/mv-wordmark.webp", width: 500, height: 29 },
  wordmarkName: "MV Mobile Detailing",
};

export const wordmarkFits = (businessName: string) => businessName.trim().toLowerCase() === BRAND.wordmarkName.toLowerCase();
