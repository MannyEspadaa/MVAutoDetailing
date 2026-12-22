import { describe, it, expect } from "vitest";
import { getDb } from "@/db";
import { registerJob, scheduleJob, runDueJobs, cancelJob } from "@/lib/jobs";
import { now, advanceClock, HOUR } from "@/lib/clock";

describe("job worker follows the injectable clock (foundation for TC-021, TC-025, TC-047)", () => {
  it("runs a job only once its time has come, and only once", async () => {
    const db = await getDb();
    const seen: unknown[] = [];
    registerJob("test.echo", async (_db, p) => void seen.push(p.n));
    await scheduleJob(db, "test.echo", new Date(now().getTime() + HOUR), { n: 1 });
    const cancelled = await scheduleJob(db, "test.echo", new Date(now().getTime() + HOUR), { n: 2 });
    await cancelJob(db, cancelled);
    expect(await runDueJobs(db)).toBe(0);
    advanceClock(HOUR);
    expect(await runDueJobs(db)).toBe(1);
    expect(await runDueJobs(db)).toBe(0);
    expect(seen).toEqual([1]);
  });
});
