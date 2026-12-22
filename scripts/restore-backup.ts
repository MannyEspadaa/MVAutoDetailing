// Usage: npm run restore-backup -- <backup-file> <new-folder>
// TC-085 step 2: restores an embedded-database backup into a separate, new folder and prints what
// it holds, without touching the live database. To use the copy, stop the app and point PGLITE_DIR
// at the new folder. PostgreSQL backups (.dump) are restored with pg_restore instead:
//   pg_restore --dbname=<new database URL> --no-owner backup-YYYY-MM-DD.dump
import { restoreEmbeddedBackup } from "../src/server/backup";

const [file, target] = process.argv.slice(2);
if (!file || !target || !file.endsWith(".tar.gz")) {
  console.error("Usage: npm run restore-backup -- <backup-YYYY-MM-DD.tar.gz> <new-folder>");
  process.exit(1);
}
const client = await restoreEmbeddedBackup(file, target);
for (const table of ["users", "bookings", "payments", "reviews"]) {
  const r = await client.query<{ n: number }>(`select count(*)::int as n from ${table}`);
  console.log(`${table}: ${r.rows[0].n}`);
}
await client.close();
console.log(`Restored into ${target}`);
process.exit(0);
