import { describe, it, expect, afterEach } from "vitest";
import sharp from "sharp";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { media, staffHours, users } from "@/db/schema";
import { createVerifiedUser } from "@/server/users-admin";
import { signIn, resetPassword, requestPasswordReset } from "@/server/accounts";
import { confirmEmailChange, getProfile, requestEmailChange, saveProfile } from "@/server/profile";
import { addVehicle, listVehicles, removeVehicle, updateVehicle, validateVehicle, getOwnVehicle } from "@/server/garage";
import { addDayOff, createTeamMember, deactivateTeamMember, getTeamMember, listTeam, saveWorkingHours } from "@/server/staff";
import { addClosedDate, removeClosedDate, saveAvailability } from "@/server/site";
import { getSetting } from "@/lib/settings";
import { readMedia, saveImage } from "@/lib/media";
import { isIsoDate, todayIn } from "@/lib/dates";
import { advanceClock, setClockOffsetMs, DAY } from "@/lib/clock";
import { readSession, createSession } from "@/lib/auth/session";
import { linkToken, mailTo } from "./helpers";

process.env.MEDIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "media-"));
const PW = "correct-horse-9";
afterEach(() => setClockOffsetMs(0));

async function customer(email: string) {
  return createVerifiedUser(await getDb(), { email, password: PW, role: "customer" });
}
async function jpeg(name = "truck.jpg") {
  const buf = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#222" } }).jpeg().toBuffer();
  return new File([new Uint8Array(buf)], name, { type: "image/jpeg" });
}
const F150 = { make: "Ford", model: "F-150", year: "2019", color: "black", size: "truck", plate: "TEST123" };

describe("TC-035 profile (FR-C2)", () => {
  it("saves every field and reads them back", async () => {
    const db = await getDb();
    const id = await customer("cust03@example.test");
    const r = await saveProfile(db, id, { name: "Casey Test", phone: "+1 555 0103", defaultAddress: "300 Demo Rd", notifyEmail: true, notifySms: false });
    expect(r.ok).toBe(true);
    expect(await getProfile(db, id)).toMatchObject({ name: "Casey Test", phone: "+1 555 0103", defaultAddress: "300 Demo Rd", notifyEmail: true, notifySms: false });
  });
  it("refuses a bad phone and an over-long name and address, and changes nothing", async () => {
    const db = await getDb();
    const id = await customer("cust-p2@example.test");
    const r = await saveProfile(db, id, { name: "x".repeat(81), phone: "call me", defaultAddress: "y".repeat(201), notifyEmail: false, notifySms: true });
    expect(r).toEqual({ ok: false, errors: { name: expect.any(String), phone: expect.any(String), defaultAddress: expect.any(String) } });
    expect(await getProfile(db, id)).toMatchObject({ name: null, phone: null, notifyEmail: true, notifySms: false });
  });
  it("blank optional fields are cleared", async () => {
    const db = await getDb();
    const id = await customer("cust-p3@example.test");
    await saveProfile(db, id, { name: "A", phone: "555 0100", defaultAddress: "1 Road", notifyEmail: true, notifySms: false });
    await saveProfile(db, id, { name: " ", phone: "", defaultAddress: "", notifyEmail: false, notifySms: false });
    expect(await getProfile(db, id)).toMatchObject({ name: null, phone: null, defaultAddress: null, notifyEmail: false });
  });
});

describe("email change (FR-C2, A-20)", () => {
  it("keeps the old address until the link sent to the new one is used", async () => {
    const db = await getDb();
    const id = await customer("old-addr@example.test");
    expect((await requestEmailChange(db, id, "New-Addr@Example.test")).ok).toBe(true);
    expect((await getProfile(db, id))!.email).toBe("old-addr@example.test");
    const [mail] = await mailTo(db, "new-addr@example.test", "change_email");
    const token = linkToken(mail.body, "/confirm-email");
    expect(await confirmEmailChange(db, token)).toBe("changed");
    expect((await getProfile(db, id))!.email).toBe("new-addr@example.test");
    expect(await confirmEmailChange(db, token)).toBe("invalid"); // single use
    expect((await signIn(db, { email: "new-addr@example.test", password: PW, ip: null })).ok).toBe(true);
  });
  it("voids reset links sent to the old address once the change is confirmed (review P3 F-2)", async () => {
    const db = await getDb();
    const id = await customer("void-old@example.test");
    await requestPasswordReset(db, "void-old@example.test");
    const reset = linkToken((await mailTo(db, "void-old@example.test", "reset_password"))[0].body, "/reset-password");
    await requestEmailChange(db, id, "void-new@example.test");
    await confirmEmailChange(db, linkToken((await mailTo(db, "void-new@example.test", "change_email"))[0].body, "/confirm-email"));
    expect((await resetPassword(db, reset, "another-pass-1")).ok).toBe(false);
  });
  it("says nothing and sends nothing when the address belongs to another account", async () => {
    const db = await getDb();
    const id = await customer("cx-a@example.test");
    await customer("cx-b@example.test");
    expect(await requestEmailChange(db, id, "cx-b@example.test")).toEqual({ ok: true });
    expect(await mailTo(db, "cx-b@example.test", "change_email")).toHaveLength(0);
  });
  it("does not change the address if it was taken after the link was sent", async () => {
    const db = await getDb();
    const id = await customer("race-a@example.test");
    await requestEmailChange(db, id, "race-new@example.test");
    const token = linkToken((await mailTo(db, "race-new@example.test", "change_email"))[0].body, "/confirm-email");
    await customer("race-new@example.test");
    expect(await confirmEmailChange(db, token)).toBe("taken");
    expect((await getProfile(db, id))!.email).toBe("race-a@example.test");
  });
  it("refuses an invalid or unchanged address", async () => {
    const db = await getDb();
    const id = await customer("same@example.test");
    expect((await requestEmailChange(db, id, "nope")).ok).toBe(false);
    expect((await requestEmailChange(db, id, "SAME@example.test")).ok).toBe(false);
  });
});

describe("TC-036 garage (FR-C3, UC-06)", () => {
  it("adds the F-150 with every field and a private photo, edits the colour, removes it", async () => {
    const db = await getDb();
    const owner = await customer("garage1@example.test");
    const v = validateVehicle(F150);
    expect(v.ok).toBe(true);
    const photo = await saveImage(db, await jpeg(), owner, { isPublic: false });
    const added = await addVehicle(db, owner, (v as { ok: true; value: never }).value, photo);
    expect(added.ok).toBe(true);
    const id = (added as { id: string }).id;
    const [row] = await listVehicles(db, owner);
    expect(row).toMatchObject({ make: "Ford", model: "F-150", year: 2019, color: "black", size: "truck", plate: "TEST123", photoMediaId: photo });
    // The photo is private: not readable through the public media route's reader.
    expect(await readMedia(db, photo)).toBeNull();
    expect(await readMedia(db, photo, { includePrivate: true })).not.toBeNull();

    const white = validateVehicle({ ...F150, color: "white" });
    expect((await updateVehicle(db, owner, id, (white as { ok: true; value: never }).value, { newMediaId: null, remove: false })).ok).toBe(true);
    expect((await getOwnVehicle(db, owner, id))!).toMatchObject({ color: "white", photoMediaId: photo });

    expect(await removeVehicle(db, owner, id)).toBe(true);
    expect(await listVehicles(db, owner)).toHaveLength(0);
    expect(await db.select().from(media).where(eq(media.id, photo))).toHaveLength(0);
  });
  it("another customer can't read, change or remove the vehicle", async () => {
    const db = await getDb();
    const owner = await customer("garage2@example.test");
    const other = await customer("garage3@example.test");
    const value = (validateVehicle(F150) as { ok: true; value: never }).value;
    const { id } = (await addVehicle(db, owner, value, null)) as { id: string };
    expect(await getOwnVehicle(db, other, id)).toBeNull();
    expect((await updateVehicle(db, other, id, value, { newMediaId: null, remove: true })).ok).toBe(false);
    expect(await removeVehicle(db, other, id)).toBe(false);
    expect(await listVehicles(db, owner)).toHaveLength(1);
  });
  it("replacing or removing the photo discards the old file", async () => {
    const db = await getDb();
    const owner = await customer("garage4@example.test");
    const p1 = await saveImage(db, await jpeg(), owner, { isPublic: false });
    const value = (validateVehicle(F150) as { ok: true; value: never }).value;
    const { id } = (await addVehicle(db, owner, value, p1)) as { id: string };
    const p2 = await saveImage(db, await jpeg(), owner, { isPublic: false });
    await updateVehicle(db, owner, id, value, { newMediaId: p2, remove: false });
    expect(await db.select().from(media).where(eq(media.id, p1))).toHaveLength(0);
    await updateVehicle(db, owner, id, value, { newMediaId: null, remove: true });
    expect((await getOwnVehicle(db, owner, id))!.photoMediaId).toBeNull();
    expect(await db.select().from(media).where(eq(media.id, p2))).toHaveLength(0);
  });
  it("validates each field at its boundaries", () => {
    const next = new Date().getUTCFullYear() + 1;
    expect(validateVehicle({ ...F150, year: "1950" }).ok).toBe(true);
    expect(validateVehicle({ ...F150, year: String(next) }).ok).toBe(true);
    for (const year of ["1949", String(next + 1), "19", "abcd", ""]) expect(validateVehicle({ ...F150, year }).ok, year).toBe(false);
    expect(validateVehicle({ ...F150, size: "bus" }).ok).toBe(false);
    expect(validateVehicle({ ...F150, make: "" }).ok).toBe(false);
    expect(validateVehicle({ ...F150, model: "m".repeat(41) }).ok).toBe(false);
    expect(validateVehicle({ ...F150, plate: "ab 12-3" })).toMatchObject({ ok: true, value: { plate: "AB 12-3" } });
    expect(validateVehicle({ ...F150, plate: "TOO-LONG-PLATE" }).ok).toBe(false);
    expect(validateVehicle({ ...F150, plate: "ÄB1" }).ok).toBe(false);
  });
});

describe("TC-063 staff accounts (FR-A6, UC-16)", () => {
  it("creates staff03 with role Staff, who sets a password from the emailed link and signs in", async () => {
    const db = await getDb();
    const r = await createTeamMember(db, { name: "Staff Three", email: "staff03@example.test", role: "staff" });
    expect(r.ok).toBe(true);
    const id = (r as { id: string }).id;
    expect((await listTeam(db)).find((m) => m.id === id)).toMatchObject({ email: "staff03@example.test", role: "staff", passwordSet: false });
    // No password yet, so no sign-in.
    expect((await signIn(db, { email: "staff03@example.test", password: PW, ip: null })).ok).toBe(false);
    const [mail] = await mailTo(db, "staff03@example.test", "staff_invite");
    expect(mail.body).toContain("3 days");
    expect((await resetPassword(db, linkToken(mail.body, "/set-password"), PW)).ok).toBe(true);
    const s = await signIn(db, { email: "staff03@example.test", password: PW, ip: null });
    expect(s).toMatchObject({ ok: true, role: "staff" });
    const [u] = await db.select().from(users).where(eq(users.id, id));
    expect(u.emailVerifiedAt).not.toBeNull();
  });
  it("a removed member's invitation link no longer works (review P3 F-1)", async () => {
    const db = await getDb();
    const admin = await createVerifiedUser(db, { email: "f1-admin@example.test", password: PW, role: "admin" });
    const { id } = (await createTeamMember(db, { name: "Gone", email: "gone@example.test", role: "staff" })) as { id: string };
    const token = linkToken((await mailTo(db, "gone@example.test", "staff_invite"))[0].body, "/set-password");
    expect((await deactivateTeamMember(db, admin, id)).ok).toBe(true);
    expect((await resetPassword(db, token, PW)).ok).toBe(false);
    const [u] = await db.select().from(users).where(eq(users.id, id));
    expect(u.passwordHash).toBeNull();
  });
  it("two admins removing each other at once leave one admin (review P3 F-3)", async () => {
    const db = await getDb();
    // Start from exactly two active admins.
    const others = await db.select({ id: users.id }).from(users).where(eq(users.role, "admin"));
    for (const o of others) await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, o.id));
    const a = await createVerifiedUser(db, { email: "race-admin-a@example.test", password: PW, role: "admin" });
    const b = await createVerifiedUser(db, { email: "race-admin-b@example.test", password: PW, role: "admin" });
    const results = await Promise.all([deactivateTeamMember(db, a, b), deactivateTeamMember(db, b, a)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const active = await db.select().from(users).where(eq(users.role, "admin"));
    expect(active.filter((u) => !u.deletedAt)).toHaveLength(1);
  });
  it("the invitation link expires after 3 days", async () => {
    const db = await getDb();
    await createTeamMember(db, { name: "Late", email: "late@example.test", role: "staff" });
    const token = linkToken((await mailTo(db, "late@example.test", "staff_invite"))[0].body, "/set-password");
    advanceClock(3 * DAY + 1000);
    expect((await resetPassword(db, token, PW)).ok).toBe(false);
  });
  it("refuses a duplicate email, a missing name and an unknown role", async () => {
    const db = await getDb();
    await customer("taken-staff@example.test");
    expect(await createTeamMember(db, { name: "X", email: "taken-staff@example.test", role: "staff" })).toMatchObject({ ok: false, errors: { email: expect.any(String) } });
    expect(await createTeamMember(db, { name: "", email: "n@example.test", role: "customer" })).toMatchObject({ ok: false, errors: { name: expect.any(String), role: expect.any(String) } });
  });
  it("saves Mon–Fri 9:00–17:00 and a day off, and refuses bad hours and past days", async () => {
    const db = await getDb();
    const { id } = (await createTeamMember(db, { name: "Sched", email: "sched@example.test", role: "staff" })) as { id: string };
    const wk = (d: string) => ["mon", "tue", "wed", "thu", "fri"].includes(d);
    const input = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, { working: wk(d), start: "09:00", end: "17:00" }]));
    expect((await saveWorkingHours(db, id, input)).ok).toBe(true);
    const rows = await db.select().from(staffHours).where(eq(staffHours.staffId, id));
    expect(rows.map((r) => r.weekday).sort()).toEqual(["fri", "mon", "thu", "tue", "wed"]);
    expect(rows.every((r) => r.start === "09:00" && r.end === "17:00")).toBe(true);
    // Saving again replaces the week.
    expect((await saveWorkingHours(db, id, { ...input, fri: { working: false, start: "", end: "" } })).ok).toBe(true);
    expect(await db.select().from(staffHours).where(eq(staffHours.staffId, id))).toHaveLength(4);
    expect((await saveWorkingHours(db, id, { ...input, mon: { working: true, start: "17:00", end: "09:00" } })).ok).toBe(false);
    expect((await saveWorkingHours(db, id, { ...input, mon: { working: true, start: "9am", end: "17:00" } })).ok).toBe(false);
    expect(await db.select().from(staffHours).where(eq(staffHours.staffId, id))).toHaveLength(4);

    const tz = await getSetting(db, "timeZone");
    const today = todayIn(tz);
    expect((await addDayOff(db, id, today, "Dentist")).ok).toBe(true);
    expect((await addDayOff(db, id, "2020-01-01", "")).ok).toBe(false);
    expect((await addDayOff(db, id, "2026-02-30", "")).ok).toBe(false);
    expect((await getTeamMember(db, id))!.daysOff).toEqual([{ staffId: id, date: today, note: "Dentist" }]);
  });
  it("removing a member ends their sessions and blocks sign-in; the last admin and self are protected", async () => {
    const db = await getDb();
    const admin = await createVerifiedUser(db, { email: "boss@example.test", password: PW, role: "admin" });
    const staff = await createVerifiedUser(db, { email: "leaver@example.test", password: PW, role: "staff" });
    await db.insert(staffHours).values({ staffId: staff, weekday: "mon", start: "09:00", end: "17:00" });
    const token = await createSession(db, staff);
    expect((await deactivateTeamMember(db, admin, staff)).ok).toBe(true);
    expect(await readSession(db, token)).toBeNull();
    expect((await signIn(db, { email: "leaver@example.test", password: PW, ip: null })).ok).toBe(false);
    expect((await deactivateTeamMember(db, admin, admin)).ok).toBe(false);
    // Schedule rows are kept for history.
    expect(await db.select().from(staffHours).where(eq(staffHours.staffId, staff))).toHaveLength(1);
    expect((await listTeam(db)).some((m) => m.id === staff)).toBe(false);
    // Adding the same person again reuses the account with a fresh invitation; the old password no longer works.
    const back = await createTeamMember(db, { name: "Back Again", email: "leaver@example.test", role: "staff" });
    expect(back).toEqual({ ok: true, id: staff });
    expect((await signIn(db, { email: "leaver@example.test", password: PW, ip: null })).ok).toBe(false);
    expect((await mailTo(db, "leaver@example.test", "staff_invite"))).toHaveLength(1);
  });
});

describe("UC-15 availability rules (FR-A4)", () => {
  it("defaults match TC-019's set-up and saved values round-trip", async () => {
    const db = await getDb();
    expect(await getSetting(db, "slotsPerHour")).toBe(1);
    expect(await getSetting(db, "bufferMin")).toBe(30);
    expect(await getSetting(db, "horizonDays")).toBe(30);
    expect((await saveAvailability(db, { slotsPerHour: "2", bufferMin: "15", horizonDays: "60", timeZone: "Europe/London" })).ok).toBe(true);
    expect([await getSetting(db, "slotsPerHour"), await getSetting(db, "bufferMin"), await getSetting(db, "horizonDays"), await getSetting(db, "timeZone")]).toEqual([2, 15, 60, "Europe/London"]);
  });
  it("checks each rule at its boundaries", async () => {
    const db = await getDb();
    const base = { slotsPerHour: "1", bufferMin: "0", horizonDays: "1", timeZone: "UTC" };
    expect((await saveAvailability(db, base)).ok).toBe(true);
    expect((await saveAvailability(db, { ...base, slotsPerHour: "20", bufferMin: "240", horizonDays: "365" })).ok).toBe(true);
    for (const bad of [{ slotsPerHour: "0" }, { slotsPerHour: "21" }, { slotsPerHour: "1.5" }, { bufferMin: "7" }, { bufferMin: "245" }, { horizonDays: "0" }, { horizonDays: "366" }, { timeZone: "Mars/Base" }, { timeZone: "" }])
      expect((await saveAvailability(db, { ...base, ...bad })).ok, JSON.stringify(bad)).toBe(false);
  });
  it("adds, lists in order and removes closed dates; past dates are refused", async () => {
    const db = await getDb();
    const today = todayIn(await getSetting(db, "timeZone"));
    const y = Number(today.slice(0, 4)) + 1;
    expect((await addClosedDate(db, `${y}-12-25`, "Christmas")).ok).toBe(true);
    expect((await addClosedDate(db, `${y}-01-01`, "")).ok).toBe(true);
    expect((await addClosedDate(db, "2020-01-01", "")).ok).toBe(false);
    expect((await getSetting(db, "closedDates")).map((d) => d.date)).toEqual([`${y}-01-01`, `${y}-12-25`]);
    await removeClosedDate(db, `${y}-01-01`);
    expect(await getSetting(db, "closedDates")).toEqual([{ date: `${y}-12-25`, note: "Christmas" }]);
  });
  it("isIsoDate accepts real dates only", () => {
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2027-2-1")).toBe(false);
  });
});
