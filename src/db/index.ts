import path from "node:path";
import fs from "node:fs";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS = path.join(process.cwd(), "drizzle");

type Holder = { db?: Promise<DB>; close?: () => Promise<void>; pglite?: import("@electric-sql/pglite").PGlite };
const g = globalThis as unknown as { __adsDb?: Holder };
const holder: Holder = (g.__adsDb ??= {});

async function openPglite(dataDir?: string): Promise<Holder> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return { db: Promise.resolve(db as unknown as DB), close: () => client.close(), pglite: client };
}

async function openPostgres(url: string): Promise<Holder> {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return { db: Promise.resolve(db as unknown as DB), close: () => pool.end() };
}

/** True when the app runs on the embedded database (dev and tests only). */
export function usingEmbeddedDb(): boolean {
  return !process.env.DATABASE_URL;
}

export function getDb(): Promise<DB> {
  if (!holder.db) {
    const url = process.env.DATABASE_URL;
    const opening = url
      ? openPostgres(url)
      : openPglite(process.env.PGLITE_DIR === "memory" ? undefined : (process.env.PGLITE_DIR ?? ".data/pglite"));
    holder.db = opening.then((h) => {
      holder.close = h.close;
      holder.pglite = h.pglite;
      return h.db!;
    });
  }
  return holder.db;
}

/** The embedded database's own client (backups, NFR-9); null on PostgreSQL. */
export async function getPgliteClient() {
  await getDb();
  return holder.pglite ?? null;
}

/** Unit tests: replace the database with a fresh in-memory one. */
export async function resetDbForTests(): Promise<DB> {
  if (holder.close) await holder.close();
  holder.db = undefined;
  holder.close = undefined;
  holder.pglite = undefined;
  process.env.PGLITE_DIR = "memory";
  delete process.env.DATABASE_URL;
  return getDb();
}

export { schema };
