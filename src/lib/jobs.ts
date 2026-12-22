import { and, eq, lte, asc } from "drizzle-orm";
import type { DB } from "@/db";
import { jobs } from "@/db/schema";
import { now } from "@/lib/clock";

export type JobHandler = (db: DB, payload: Record<string, unknown>) => Promise<void>;

const g = globalThis as unknown as { __adsJobHandlers?: Map<string, JobHandler> };
const handlers: Map<string, JobHandler> = (g.__adsJobHandlers ??= new Map());

export function registerJob(kind: string, handler: JobHandler): void {
  handlers.set(kind, handler);
}

export async function scheduleJob(db: DB, kind: string, runAt: Date, payload: Record<string, unknown>): Promise<string> {
  const [row] = await db
    .insert(jobs)
    .values({ kind, runAt, payload, createdAt: now() })
    .returning({ id: jobs.id });
  return row.id;
}

export async function cancelJob(db: DB, id: string): Promise<void> {
  await db.update(jobs).set({ cancelled: true, status: "done" }).where(eq(jobs.id, id));
}

/** Runs every pending job whose time has come by the injectable clock. Returns how many ran. */
export async function runDueJobs(db: DB): Promise<number> {
  const due = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, "pending"), lte(jobs.runAt, now())))
    .orderBy(asc(jobs.runAt));
  let ran = 0;
  for (const job of due) {
    const claimed = await db
      .update(jobs)
      .set({ status: "running", attempts: job.attempts + 1 })
      .where(and(eq(jobs.id, job.id), eq(jobs.status, "pending")))
      .returning({ id: jobs.id });
    if (!claimed.length) continue;
    const handler = handlers.get(job.kind);
    try {
      if (!handler) throw new Error(`No handler for job kind "${job.kind}"`);
      await handler(db, job.payload as Record<string, unknown>);
      await db.update(jobs).set({ status: "done", lastError: null }).where(eq(jobs.id, job.id));
      ran++;
    } catch (err) {
      await db
        .update(jobs)
        .set({ status: "failed", lastError: err instanceof Error ? err.message : String(err) })
        .where(eq(jobs.id, job.id));
    }
  }
  return ran;
}
