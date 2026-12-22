import { and, eq, asc } from "drizzle-orm";
import type { DB } from "@/db";
import { outbox } from "@/db/schema";

export async function mailTo(db: DB, to: string, template?: string) {
  const rows = await db
    .select()
    .from(outbox)
    .where(template ? and(eq(outbox.toAddress, to), eq(outbox.template, template)) : eq(outbox.toAddress, to))
    .orderBy(asc(outbox.createdAt));
  return rows;
}

export function linkToken(body: string, path: string): string {
  const m = body.match(new RegExp(`${path.replace("/", "\\/")}\\?token=([A-Za-z0-9_-]+)`));
  if (!m) throw new Error(`No ${path} link in: ${body}`);
  return m[1];
}
