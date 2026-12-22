"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { addDayOff, createTeamMember, deactivateTeamMember, removeDayOff, resendInvite, saveWorkingHours, setTeamPermissions, setTeamRole } from "@/server/staff";
import { GRANT_KEYS } from "@/lib/auth/policy";
import { WEEKDAYS } from "@/lib/settings";
import { checked, str, uuid, type FormState } from "@/lib/form";

const FIX = "Fix the highlighted fields.";
const GONE: FormState = { error: "That team member no longer exists. Reload the page." };

// UC-16 / FR-A6 (TC-063).
export const createTeamMemberAction = protectedAction("manageStaff", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await createTeamMember(await getDb(), { name: str(fd, "name"), email: str(fd, "email"), role: str(fd, "role") });
  if (!r.ok) return { errors: r.errors, error: FIX };
  revalidatePath("/admin/staff");
  redirect(`/admin/staff/${r.id}?created=1`);
});

export const saveWorkingHoursAction = protectedAction("manageStaff", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const input = Object.fromEntries(WEEKDAYS.map((d) => [d, { working: checked(fd, `${d}_working`), start: str(fd, `${d}_start`), end: str(fd, `${d}_end`) }]));
  const r = await saveWorkingHours(await getDb(), id, input);
  if (!r.ok) return { errors: r.errors, error: r.errors.form ?? Object.values(r.errors).join(" ") };
  revalidatePath(`/admin/staff/${id}`);
  revalidatePath("/admin/staff");
  return { ok: true, message: "Working hours saved.", at: Date.now() };
});

export const addDayOffAction = protectedAction("manageStaff", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await addDayOff(await getDb(), id, str(fd, "date"), str(fd, "note"));
  if (!r.ok) return { errors: r.errors, error: r.errors.form ?? FIX };
  revalidatePath(`/admin/staff/${id}`);
  return { ok: true, message: "Day off added.", at: Date.now() };
});

export const removeDayOffAction = protectedAction("manageStaff", async (_u, fd: FormData): Promise<void> => {
  const id = uuid(fd, "id");
  if (!id) return;
  await removeDayOff(await getDb(), id, str(fd, "date").slice(0, 10));
  revalidatePath(`/admin/staff/${id}`);
});

export const resendInviteAction = protectedAction("manageStaff", async (_u, fd: FormData): Promise<void> => {
  const id = uuid(fd, "id");
  if (!id) return;
  await resendInvite(await getDb(), id);
  redirect(`/admin/staff/${id}?resent=1`);
});

export const deactivateTeamMemberAction = protectedAction("manageStaff", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await deactivateTeamMember(await getDb(), user.id, id);
  if (!r.ok) return { error: r.errors.form };
  revalidatePath("/admin/staff");
  redirect("/admin/staff?removed=1");
});

// D-29: change a team member's role.
export const setTeamRoleAction = protectedAction("manageStaff", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const r = await setTeamRole(await getDb(), user.id, id, str(fd, "role"));
  if (!r.ok) return { errors: r.errors, error: r.errors.form ?? r.errors.role };
  revalidatePath(`/admin/staff/${id}`);
  revalidatePath("/admin/staff");
  return { ok: true, message: "Role saved. It applies from their next page.", at: Date.now() };
});

// D-09 / ACCESS-4 (TC-075): grant or remove staff permissions.
export const setTeamPermissionsAction = protectedAction("manageStaff", async (user, _p: FormState, fd: FormData): Promise<FormState> => {
  const id = uuid(fd, "id");
  if (!id) return GONE;
  const grants = GRANT_KEYS.filter((g) => checked(fd, `grant_${g}`));
  const r = await setTeamPermissions(await getDb(), user.id, id, grants);
  if (!r.ok) return { errors: r.errors, error: r.errors.form };
  revalidatePath(`/admin/staff/${id}`);
  return { ok: true, message: "Permissions saved. They apply from their next page.", at: Date.now() };
});
