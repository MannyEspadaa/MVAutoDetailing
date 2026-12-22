import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { DB } from "@/db";
import { staffDaysOff, staffHours, users } from "@/db/schema";
import { now } from "@/lib/clock";
import { issueToken, tokenTtlMs, voidTokens } from "@/lib/auth/tokens";
import { destroyAllSessions } from "@/lib/auth/session";
import { appUrl, sendEmail } from "@/lib/notify/outbox";
import { getSetting, WEEKDAYS, WEEKDAY_LABEL, type Weekday } from "@/lib/settings";
import { isIsoDate, todayIn } from "@/lib/dates";
import { emailSchema } from "@/server/accounts";
import { audit } from "@/lib/audit";
import { GRANTS, isGrant, type Grant } from "@/lib/auth/policy";

export type Errors = Record<string, string>;
type Result<T = object> = ({ ok: true } & T) | { ok: false; errors: Errors };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export type TeamRole = "staff" | "admin";

/**
 * UC-16 / FR-A6: the admin creates a staff (or admin) account. The new member chooses their own
 * password from an emailed link valid for 3 days, so the admin never knows it (A-19).
 */
export async function createTeamMember(db: DB, input: { name: string; email: string; role: string }): Promise<Result<{ id: string }>> {
  const errors: Errors = {};
  const name = input.name.trim();
  if (!name) errors.name = "Enter the person's name.";
  else if (name.length > 80) errors.name = "Keep the name under 80 characters.";
  const email = emailSchema.safeParse(input.email);
  if (!email.success) errors.email = "Enter a valid email address.";
  const role = input.role === "staff" || input.role === "admin" ? (input.role as TeamRole) : null;
  if (!role) errors.role = "Choose a role.";
  if (Object.keys(errors).length) return { ok: false, errors };
  const [existing] = await db.select({ id: users.id, role: users.role, deletedAt: users.deletedAt }).from(users).where(eq(users.email, email.data!));
  if (existing && existing.deletedAt && existing.role !== "customer") {
    // A removed team member coming back: same account (their history stays linked), new invitation,
    // old password cleared so only the new link gives access.
    await db.update(users).set({ name, role: role!, passwordHash: null, deletedAt: null }).where(eq(users.id, existing.id));
    await sendInvite(db, existing.id, email.data!, name);
    return { ok: true, id: existing.id };
  }
  if (existing) return { ok: false, errors: { email: "An account with this email already exists." } };
  const [row] = await db
    .insert(users)
    .values({ email: email.data!, name, role: role!, passwordHash: null, createdAt: now() })
    .returning({ id: users.id });
  await sendInvite(db, row.id, email.data!, name);
  return { ok: true, id: row.id };
}

async function sendInvite(db: DB, userId: string, email: string, name: string) {
  const token = await issueToken(db, userId, "set_password");
  const business = await getSetting(db, "businessName");
  const days = Math.round(tokenTtlMs("set_password") / 86_400_000);
  await sendEmail(db, {
    to: email,
    userId,
    template: "staff_invite",
    subject: `Your ${business} staff account`,
    body: `Hi ${name},\n\nAn account has been created for you at ${business}. Choose your password here:\n${appUrl(`/set-password?token=${token}`)}\n\nThe link works for ${days} days.`,
  });
}

/** Sends a fresh invitation link to a member who hasn't set a password yet. */
export async function resendInvite(db: DB, id: string): Promise<boolean> {
  const [u] = await db.select().from(users).where(and(eq(users.id, id), isNull(users.deletedAt)));
  if (!u || u.role === "customer" || u.passwordHash) return false;
  await sendInvite(db, u.id, u.email, u.name ?? "");
  return true;
}

export async function listTeam(db: DB) {
  const team = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role, passwordSet: users.passwordHash })
    .from(users)
    .where(and(inArray(users.role, ["staff", "admin"]), isNull(users.deletedAt)))
    .orderBy(asc(users.name), asc(users.email));
  const hours = team.length ? await db.select().from(staffHours).where(inArray(staffHours.staffId, team.map((t) => t.id))) : [];
  return team.map((t) => ({ ...t, passwordSet: !!t.passwordSet, hours: hours.filter((h) => h.staffId === t.id) }));
}

export async function getTeamMember(db: DB, id: string) {
  const [u] = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role, passwordSet: users.passwordHash, permissions: users.permissions })
    .from(users)
    .where(and(eq(users.id, id), inArray(users.role, ["staff", "admin"]), isNull(users.deletedAt)));
  if (!u) return null;
  const [hours, daysOff] = await Promise.all([
    db.select().from(staffHours).where(eq(staffHours.staffId, id)),
    db.select().from(staffDaysOff).where(eq(staffDaysOff.staffId, id)).orderBy(asc(staffDaysOff.date)),
  ]);
  return { ...u, passwordSet: !!u.passwordSet, hours, daysOff };
}

/** FR-A6 working hours: per weekday either off or start–end (24-hour). Replaces the week. */
export async function saveWorkingHours(db: DB, staffId: string, input: Record<string, { working: boolean; start: string; end: string }>): Promise<Result> {
  const errors: Errors = {};
  const rows: { staffId: string; weekday: Weekday; start: string; end: string }[] = [];
  for (const d of WEEKDAYS) {
    const v = input[d];
    if (!v?.working) continue;
    if (!TIME.test(v.start) || !TIME.test(v.end)) errors[d] = `${WEEKDAY_LABEL[d]}: use 24-hour times, for example 09:00.`;
    else if (v.start >= v.end) errors[d] = `${WEEKDAY_LABEL[d]}: the end must be after the start.`;
    else rows.push({ staffId, weekday: d, start: v.start, end: v.end });
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  if (!(await getTeamMember(db, staffId))) return { ok: false, errors: { form: "That team member no longer exists." } };
  await db.transaction(async (tx) => {
    await tx.delete(staffHours).where(eq(staffHours.staffId, staffId));
    if (rows.length) await tx.insert(staffHours).values(rows);
  });
  return { ok: true };
}

/** FR-A6 days off: a date (business local) that is today or later. */
export async function addDayOff(db: DB, staffId: string, date: string, note: string): Promise<Result> {
  if (!isIsoDate(date)) return { ok: false, errors: { date: "Choose a date." } };
  const today = todayIn(await getSetting(db, "timeZone"));
  if (date < today) return { ok: false, errors: { date: "Choose today or a later date." } };
  if (note.trim().length > 80) return { ok: false, errors: { note: "Keep the note under 80 characters." } };
  if (!(await getTeamMember(db, staffId))) return { ok: false, errors: { form: "That team member no longer exists." } };
  await db.insert(staffDaysOff).values({ staffId, date, note: note.trim() }).onConflictDoUpdate({ target: [staffDaysOff.staffId, staffDaysOff.date], set: { note: note.trim() } });
  return { ok: true };
}

export async function removeDayOff(db: DB, staffId: string, date: string): Promise<void> {
  await db.delete(staffDaysOff).where(and(eq(staffDaysOff.staffId, staffId), eq(staffDaysOff.date, date)));
}

/**
 * Removes a team member's access (TC-063 clean-up): the account is marked deleted and every session
 * ends. Their schedule is kept for history. An admin can't remove themself, and the last admin stays.
 */
export async function deactivateTeamMember(db: DB, actorId: string, id: string): Promise<Result> {
  if (actorId === id) return { ok: false, errors: { form: "You can't remove your own account." } };
  const target = await getTeamMember(db, id);
  if (!target) return { ok: false, errors: { form: "That team member no longer exists." } };
  // Review P3 F-3: the "last admin" check and the removal happen in one transaction that locks the
  // active admin rows, so two admins removing each other at once can't leave none.
  const refused = await db.transaction(async (tx) => {
    const admins = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "admin"), isNull(users.deletedAt)))
      .for("update");
    if (target.role === "admin" && admins.length <= 1) return "The last admin can't be removed.";
    await tx.update(users).set({ deletedAt: now() }).where(and(eq(users.id, id), isNull(users.deletedAt)));
    return null;
  });
  if (refused) return { ok: false, errors: { form: refused } };
  await destroyAllSessions(db, id);
  await voidTokens(db, id, ["verify_email", "reset_password", "set_password", "change_email"]);
  return { ok: true };
}

/**
 * D-29: the admin changes a team member between Staff and Admin. Not their own role, and the last
 * admin stays (checked under a lock on the admin rows, like removal). Grants are cleared when a
 * staff member becomes an admin (admins hold everything) and start empty for a new staff member.
 */
export async function setTeamRole(db: DB, actorId: string, id: string, role: string): Promise<Result> {
  if (role !== "staff" && role !== "admin") return { ok: false, errors: { role: "Choose a role." } };
  if (actorId === id) return { ok: false, errors: { form: "You can't change your own role." } };
  const target = await getTeamMember(db, id);
  if (!target) return { ok: false, errors: { form: "That team member no longer exists." } };
  if (target.role === role) return { ok: true };
  const refused = await db.transaction(async (tx) => {
    const admins = await tx.select({ id: users.id }).from(users).where(and(eq(users.role, "admin"), isNull(users.deletedAt))).for("update");
    if (target.role === "admin" && admins.length <= 1) return "The last admin can't be made staff.";
    await tx.update(users).set({ role, permissions: [] }).where(and(eq(users.id, id), isNull(users.deletedAt)));
    await audit(tx as unknown as DB, { actorId, action: "user.role", entity: "user", entityId: id, summary: `${target.name || target.email}: ${target.role === "admin" ? "Admin" : "Staff"} → ${role === "admin" ? "Admin" : "Staff"}` });
    return null;
  });
  if (refused) return { ok: false, errors: { form: refused } };
  return { ok: true };
}

/** D-09 / ACCESS-4 (TC-075): the grants a staff member holds. Replaces the set; applies at their next request. */
export async function setTeamPermissions(db: DB, actorId: string, id: string, input: string[]): Promise<Result> {
  const target = await getTeamMember(db, id);
  if (!target) return { ok: false, errors: { form: "That team member no longer exists." } };
  if (target.role !== "staff") return { ok: false, errors: { form: "Admins already have every permission." } };
  if (input.some((g) => !isGrant(g))) return { ok: false, errors: { form: "Unknown permission." } };
  const next = [...new Set(input)].sort() as Grant[];
  const before = [...target.permissions].sort();
  await db.update(users).set({ permissions: next }).where(and(eq(users.id, id), eq(users.role, "staff"), isNull(users.deletedAt)));
  const label = (gs: string[]) => (gs.length ? gs.map((g) => (isGrant(g) ? GRANTS[g].label : g)).join(", ") : "none");
  if (before.join() !== next.join())
    await audit(db, { actorId, action: "user.permissions", entity: "user", entityId: id, summary: `${target.name || target.email}: permissions ${label(before)} → ${label(next)}` });
  return { ok: true };
}
