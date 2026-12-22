/** See clientIp() in src/server/web.ts. */
export function ipFromForwarded(header: string | null, hopsSetting: string | undefined): string | null {
  const hops = Number.parseInt(hopsSetting ?? "", 10);
  if (!Number.isInteger(hops) || hops < 1 || !header) return null;
  const entries = header.split(",").map((e) => e.trim()).filter(Boolean);
  if (entries.length < hops) return null;
  return entries[entries.length - hops] || null;
}
