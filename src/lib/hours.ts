import { WEEKDAYS, type Hours, type Weekday } from "@/lib/settings";

const SHORT: Record<Weekday, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

/** "08:00" → "8:00" */
export function formatTime(t: string): string {
  return t.replace(/^0(\d)/, "$1");
}

/** Groups consecutive days with the same hours: ["Mon–Sat 8:00–18:00", "Sun Closed"]. */
export function hoursLines(h: Hours): { days: string; time: string }[] {
  const out: { from: Weekday; to: Weekday; time: string }[] = [];
  for (const d of WEEKDAYS) {
    const v = h[d];
    const time = v ? `${formatTime(v.open)}–${formatTime(v.close)}` : "Closed";
    const last = out[out.length - 1];
    if (last && last.time === time) last.to = d;
    else out.push({ from: d, to: d, time });
  }
  return out.map((g) => ({ days: g.from === g.to ? SHORT[g.from] : `${SHORT[g.from]}–${SHORT[g.to]}`, time: g.time }));
}

export function hasAnyHours(h: Hours): boolean {
  return WEEKDAYS.some((d) => h[d] !== null);
}

/** schema.org openingHoursSpecification for the LocalBusiness JSON-LD (NFR-12). */
export function openingHoursSpec(h: Hours) {
  const DAY: Record<Weekday, string> = {
    mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
  };
  return WEEKDAYS.filter((d) => h[d]).map((d) => ({
    "@type": "OpeningHoursSpecification",
    dayOfWeek: DAY[d],
    opens: h[d]!.open,
    closes: h[d]!.close,
  }));
}

/** tel:/sms: target from a stored phone number: digits with an optional leading +. */
export function phoneHref(phone: string): string {
  const t = phone.trim();
  return (t.startsWith("+") ? "+" : "") + t.replace(/\D/g, "");
}
