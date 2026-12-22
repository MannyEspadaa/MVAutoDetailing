import { getDb } from "@/db";
import { readMedia } from "@/lib/media";
import { getOwnVehicle } from "@/server/garage";
import { requireRoute } from "@/server/web";

// Vehicle photos are private (A-22): only the vehicle's owner gets the file. Staff and admin
// access to customer vehicles comes with customer records in Phase 5.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireRoute("customerDashboard");
  if (user instanceof Response) return user;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const v = await getOwnVehicle(db, user.id, id);
  if (!v?.photoMediaId) return new Response("Not found", { status: 404 });
  const m = await readMedia(db, v.photoMediaId, { includePrivate: true });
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
