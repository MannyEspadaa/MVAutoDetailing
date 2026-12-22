// Usage: npm run backup
// Makes today's backup now (NFR-9) and prunes old ones. The running app does this by itself every
// day; use this script for PostgreSQL from cron, or for the embedded database while the app is
// stopped (only one process can open the embedded database).
import { ensureDailyBackup, listBackups, backupDir } from "../src/server/backup";

const made = await ensureDailyBackup();
console.log(made ? `Backup written: ${made.file} (${made.bytes} bytes)` : "Today's backup already exists.");
console.log(`${listBackups().length} backups in ${backupDir()}`);
process.exit(0);
