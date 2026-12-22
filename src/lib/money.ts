/** Parses a price typed by the admin ("80", "80.5", "$1,080.00") into cents. Null if invalid. */
export function parseMoney(raw: unknown, { max = 100_000_00 } = {}): number | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return cents <= max ? cents : null;
}

export function formatMoney(cents: number): string {
  return cents % 100 === 0 ? `$${(cents / 100).toLocaleString("en-US")}` : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Durations are shown in minutes, as the test specs and the owner's price list state them ("90 min"). */
export function formatDuration(min: number): string {
  return `${min} min`;
}
