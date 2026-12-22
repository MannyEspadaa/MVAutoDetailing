import { getDb } from "@/db";
import { readMedia, readVariant, type VariantFormat } from "@/lib/media";

// Public image delivery for uploaded photos (homepage, service cards, gallery, logo).
// Ids are random UUIDs and files never change, so they can be cached for a year.
// ?w=<width>&f=avif|webp serves a resized modern-format copy (NFR-2, TC-077); the bare URL the original.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const q = new URL(req.url).searchParams;
  const db = await getDb();
  const m = q.has("w") || q.has("f") ? await readVariant(db, id, Number(q.get("w")), q.get("f") as VariantFormat) : await readMedia(db, id);
  if (!m) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(m.body), {
    headers: {
      "Content-Type": m.mime,
      "Content-Length": String(m.body.length),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
