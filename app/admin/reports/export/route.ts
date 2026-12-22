import { getDb } from "@/db";
import { requireRoute } from "@/server/web";
import { buildReport, CSV_REPORTS, parseRange, toCsv, type CsvReport } from "@/server/reports";

// UC-19 step 3: each report as CSV, with the same figures as the page. Guarded like the page
// (ACCESS-1, TC-073: a captured export request replayed by staff is refused).
export async function GET(req: Request): Promise<Response> {
  const user = await requireRoute("reports");
  if (user instanceof Response) return user;
  const url = new URL(req.url);
  const kind = url.searchParams.get("report") ?? "";
  if (!Object.hasOwn(CSV_REPORTS, kind)) return new Response("Unknown report", { status: 404 });
  const db = await getDb();
  const parsed = await parseRange(db, url.searchParams.get("from") ?? undefined, url.searchParams.get("to") ?? undefined);
  if (!parsed.ok) return new Response(parsed.error, { status: 400 });
  const body = toCsv(await buildReport(db, parsed.range), kind as CsvReport);
  return new Response("﻿" + body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${kind}-${parsed.range.from}-to-${parsed.range.to}.csv"`,
      "cache-control": "no-store",
    },
  });
}
