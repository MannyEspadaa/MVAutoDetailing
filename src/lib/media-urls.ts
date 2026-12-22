// NFR-2: URLs of resized copies; no server code, so client components can build srcsets too.

/** The widths `<picture>` offers; a request for any other width is refused (no cache flooding). */
export const VARIANT_WIDTHS = [320, 480, 640, 960, 1280, 1600, 1920, 2400] as const;
export type VariantFormat = "avif" | "webp";

/**
 * srcset for one format. Every offered width smaller than the original, then the original's own
 * width (requested as the next offered size, which is never enlarged), so each "w" descriptor
 * matches the file the browser gets. With no known width, every offered size is listed.
 */
export function variantSrcSet(id: string, format: VariantFormat, maxWidth?: number | null): string {
  const url = (w: number) => `/media/${id}?w=${w}&f=${format}`;
  if (!maxWidth) return VARIANT_WIDTHS.map((w) => `${url(w)} ${w}w`).join(", ");
  const below = VARIANT_WIDTHS.filter((w) => w < maxWidth);
  const top = VARIANT_WIDTHS.find((w) => w >= maxWidth) ?? VARIANT_WIDTHS[VARIANT_WIDTHS.length - 1];
  return [...below.map((w) => `${url(w)} ${w}w`), `${url(top)} ${Math.min(maxWidth, top)}w`].join(", ");
}
