import { getDb } from "@/db";
import { readMedia } from "@/lib/media";
import { currentUser } from "@/server/web";
import { photoForViewer } from "@/server/booking/jobwork";

// Job photos are private: the booking's customer, its assigned staff member and admins only
// (FR-C8, FR-C9, ACCESS-3). Anyone else gets the same answer as a photo that doesn't exist.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Sign-in required", { status: 401 });
  const { id } = await params;
  const db = await getDb();
  const mediaId = await photoForViewer(db, user, id);
  if (!mediaId) return new Response("Not found", { status: 404 });
  const m = await readMedia(db, mediaId, { includePrivate: true });
  if (!m) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(m.body), {
    headers: {
      "Content-Type": m.mime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
