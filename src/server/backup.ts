import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { getDb, getPgliteClient } from "@/db";
import { now } from "@/lib/clock";
import { addDays, todayIn } from "@/lib/dates";
import { getSettings } from "@/lib/settings";

/**
 * NFR-9 / TC-085: one database backup per shop day, kept for at least 30 days.
 *
 * The app's background worker calls ensureDailyBackup() on every tick; it makes today's backup if
 * it doesn't exist yet, so a day the server was down at night is caught up on the next tick.
 * - Embedded database (PGlite): only the running app can open it, so the app dumps its own data
 *   folder (a gzipped tar that PGlite can load again: restoreEmbeddedBackup).
 * - PostgreSQL: `pg_dump --format=custom`, which needs the PostgreSQL client tools on the host.
 * Backups older than BACKUP_RETAIN_DAYS shop days (default 35, never under 30) are deleted.
 */
export const MIN_RETAIN_DAYS = 30;
const NAME = /^backup-(\d{4}-\d{2}-\d{2})\.(tar\.gz|dump)$/;

export function backupDir(): string {
  return process.env.BACKUP_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), ".data", "backups");
}

export function retainDays(): number {
  const n = Number.parseInt(process.env.BACKUP_RETAIN_DAYS ?? "", 10);
  return Number.isInteger(n) ? Math.max(MIN_RETAIN_DAYS, n) : 35;
}

export type BackupFile = { date: string; file: string; bytes: number };

export function listBackups(dir = backupDir()): BackupFile[] {
  if (!fs.existsSync(/*turbopackIgnore: true*/ dir)) return [];
  return fs
    .readdirSync(dir)
    .map((name) => ({ name, m: NAME.exec(name) }))
    .filter((e) => e.m)
    .map((e) => {
      const file = path.join(/*turbopackIgnore: true*/ dir, e.name);
      return { date: e.m![1], file, bytes: fs.statSync(/*turbopackIgnore: true*/ file).size };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Writes the backup for `date` (atomically: a temporary name, then a rename). */
export async function makeBackup(date: string, dir = backupDir()): Promise<BackupFile> {
  fs.mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
  const pglite = await getPgliteClient();
  const file = path.join(/*turbopackIgnore: true*/ dir, `backup-${date}.${pglite ? "tar.gz" : "dump"}`);
  const tmp = `${file}.partial`;
  if (pglite) {
    const blob = await pglite.dumpDataDir("gzip");
    fs.writeFileSync(/*turbopackIgnore: true*/ tmp, Buffer.from(await blob.arrayBuffer()));
  } else {
    const cmd = pgDumpCommand(process.env.DATABASE_URL!, tmp);
    await run("pg_dump", cmd.args, cmd.env);
  }
  fs.renameSync(/*turbopackIgnore: true*/ tmp, file);
  return { date, file, bytes: fs.statSync(/*turbopackIgnore: true*/ file).size };
}

/** Deletes backups dated before the retention window that ends on `today`. Returns what it removed. */
export function pruneBackups(today: string, dir = backupDir(), keep = retainDays()): string[] {
  const oldest = addDays(today, -(Math.max(MIN_RETAIN_DAYS, keep) - 1));
  const removed: string[] = [];
  for (const b of listBackups(dir)) {
    if (b.date < oldest) {
      fs.rmSync(/*turbopackIgnore: true*/ b.file);
      removed.push(b.date);
    }
  }
  return removed;
}

/** Makes today's backup (shop time zone) if it doesn't exist yet, then prunes. */
export async function ensureDailyBackup(dir = backupDir()): Promise<BackupFile | null> {
  const db = await getDb();
  const { timeZone } = await getSettings(db, ["timeZone"]);
  const today = todayIn(timeZone, now());
  if (listBackups(dir).some((b) => b.date === today)) return null;
  const made = await makeBackup(today, dir);
  pruneBackups(today, dir);
  return made;
}

/** Restores an embedded-database backup into a separate, new folder (TC-085 step 2). */
export async function restoreEmbeddedBackup(file: string, targetDir: string) {
  if (fs.existsSync(/*turbopackIgnore: true*/ targetDir) && fs.readdirSync(/*turbopackIgnore: true*/ targetDir).length) throw new Error(`${targetDir} is not empty`);
  const { PGlite } = await import("@electric-sql/pglite");
  const client = new PGlite(targetDir, { loadDataDir: new Blob([fs.readFileSync(/*turbopackIgnore: true*/ file)]) });
  await client.waitReady;
  return client;
}

/**
 * pg_dump's arguments. The password travels in PGPASSWORD, not on the command line, where other
 * users of the machine could read it in the process list (review P10 F-5).
 */
export function pgDumpCommand(databaseUrl: string, file: string): { args: string[]; env: NodeJS.ProcessEnv } {
  const url = new URL(databaseUrl);
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (url.password) {
    env.PGPASSWORD = decodeURIComponent(url.password);
    url.password = "";
  }
  return { args: ["--format=custom", `--file=${file}`, `--dbname=${url.toString()}`], env };
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"], env });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}: ${err.trim()}`))));
  });
}
