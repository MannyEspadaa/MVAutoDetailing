import { variantSrcSet } from "@/lib/media-urls";

/**
 * NFR-2 / TC-077: an uploaded image as AVIF or WebP at the width the screen needs.
 * `sizes` says how wide the image is drawn; the browser picks the file. Below the first screen,
 * images load lazily; the hero is fetched first.
 */
export function Picture({
  id,
  alt,
  sizes,
  width,
  height,
  className,
  priority = false,
  testId,
  draggable,
}: {
  id: string;
  alt: string;
  sizes: string;
  width?: number | null;
  height?: number | null;
  className?: string;
  priority?: boolean;
  testId?: string;
  draggable?: boolean;
}) {
  return (
    <picture>
      <source type="image/avif" srcSet={variantSrcSet(id, "avif", width)} sizes={sizes} />
      <source type="image/webp" srcSet={variantSrcSet(id, "webp", width)} sizes={sizes} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/media/${id}?w=960&f=webp`}
        alt={alt}
        sizes={sizes}
        width={width ?? undefined}
        height={height ?? undefined}
        className={className}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : undefined}
        decoding="async"
        data-testid={testId}
        draggable={draggable}
      />
    </picture>
  );
}
