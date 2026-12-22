// Injectable clock. Every time-based rule (sessions, tokens, lockouts, jobs) reads
// now() so tests can move time forward (test environment assumption: clock control).
const g = globalThis as unknown as { __adsClockOffsetMs?: number };

export function now(): Date {
  return new Date(Date.now() + (g.__adsClockOffsetMs ?? 0));
}

export function getClockOffsetMs(): number {
  return g.__adsClockOffsetMs ?? 0;
}

export function setClockOffsetMs(ms: number): void {
  g.__adsClockOffsetMs = ms;
}

export function advanceClock(ms: number): void {
  g.__adsClockOffsetMs = getClockOffsetMs() + ms;
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
