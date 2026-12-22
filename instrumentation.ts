// Starts the background job worker in the Node.js server runtime.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.JOB_WORKER === "0") return;
  const { getDb } = await import("@/db");
  const { runDueJobs } = await import("@/lib/jobs");
  await import("@/server/job-handlers");
  const { purgeOldHolds } = await import("@/server/booking/service");
  const { ensureDailyBackup } = await import("@/server/backup");
  const g = globalThis as unknown as { __adsWorker?: NodeJS.Timeout };
  if (g.__adsWorker) return;
  let busy = false;
  g.__adsWorker = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const db = await getDb();
      await runDueJobs(db);
      await purgeOldHolds(db); // review L-4
      if (process.env.BACKUPS !== "0") await ensureDailyBackup(); // NFR-9
    } catch (err) {
      console.error("job worker:", err);
    } finally {
      busy = false;
    }
  }, 30_000);
}
