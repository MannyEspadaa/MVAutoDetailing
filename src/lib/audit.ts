import { desc } from "drizzle-orm";
import type { DB } from "@/db";
import { auditLog } from "@/db/schema";
import { now } from "@/lib/clock";

/**
 * FR-A15: who changed what, and when. Booking and price changes are written from Phase 5;
 * payments from Phase 6. `summary` is the human-readable line shown in the log.
 */
export async function audit(
  db: DB,
  e: { actorId: string | null; action: string; entity: "booking" | "service" | "add_on" | "payment" | "customer" | "template" | "review" | "user" | "promotion" | "enquiry"; entityId: string; summary: string; details?: Record<string, unknown> },
): Promise<void> {
  await db.insert(auditLog).values({
    actorUserId: e.actorId,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId,
    details: { summary: e.summary, ...(e.details ?? {}) },
    at: now(),
  });
}

export async function listAudit(db: DB, limit = 200) {
  return db.select().from(auditLog).orderBy(desc(auditLog.at)).limit(limit);
}
