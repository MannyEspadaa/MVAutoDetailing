import { getDb } from "@/db";
import { requireRoute } from "@/server/web";
import { exportPersonalData } from "@/server/privacy";

// FR-C16a / TC-046 s1: the signed-in customer's own data, as a JSON file.
export async function GET(): Promise<Response> {
  const user = await requireRoute("customerDashboard");
  if (user instanceof Response) return user;
  const data = await exportPersonalData(await getDb(), user.id);
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="my-data-${data.exportedAt.slice(0, 10)}.json"`,
      "cache-control": "no-store",
    },
  });
}
