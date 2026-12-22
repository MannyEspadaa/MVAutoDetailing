import { describe, it, expect, afterEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { auditLog, bookings, jobs, payments, staffDaysOff, users, vehicles } from "@/db/schema";
import { createVerifiedUser } from "@/server/users-admin";
import { listCustomerBookings, getOwnBooking } from "@/server/booking/service";
import { isOffered, weekSlots } from "@/server/booking/availability";
import {
  assignStaff,
  calendarItems,
  calendarRange,
  cancelByAdmin,
  checkSlot,
  confirmBooking,
  createWalkIn,
  eligibleStaff,
  listJobs,
  moveBooking,
  overview,
  setInternalNote,
  type WalkInInput,
} from "@/server/booking/admin";
import { addCustomerNote, customerRecord, removeCustomerNote } from "@/server/customers";
import { listServicesAdmin, updateAddOn, updateService } from "@/server/catalog";
import { seedBooking, seedBookingSetup, seedService, seedStaff, seedVehicle } from "@/server/booking/seed";
import { listAudit } from "@/lib/audit";
import { AREAS, canAccess } from "@/lib/auth/policy";
import { setClockOffsetMs, now, DAY } from "@/lib/clock";
import { mailTo } from "./helpers";

const PW = "correct-horse-9";
const D = "2027-01-06"; // Wednesday
const E = "2027-01-07"; // Thursday
const F = "2027-01-09"; // Saturday
const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
function pinClock(iso = "2027-01-04T12:00:00Z") {
  setClockOffsetMs(Date.parse(iso) - Date.now()); // Monday 4 January 2027, 07:00 in New York
}
afterEach(() => setClockOffsetMs(0));

async function setup() {
  pinClock();
  const db = await getDb();
  const s = await seedBookingSetup(db);
  const adminId = await createVerifiedUser(db, { email: "admin01@example.test", password: PW, role: "admin", name: "Admin One" });
  return { db, ...s, staff01: s.staffId, adminId };
}
async function customer(db: DB, email: string, name = "Cust") {
  return createVerifiedUser(db, { email, password: PW, role: "customer", name });
}
const statusOf = async (db: DB, id: string) => (await db.select().from(bookings).where(eq(bookings.id, id)))[0];

describe("FR-A2a/b calendar (TC-053)", () => {
  it("B1 and B2 appear in the day, week and month views; filters by staff and by service", async () => {
    const { db, serviceId, staff01 } = await setup();
    const staff02 = await seedStaff(db, "staff02@example.test", "Staff Two");
    const full = await seedService(db, "Full detail", 180, 22000);
    const c = await customer(db, "c53@example.test");
    const b1 = await seedBooking(db, { customerId: c, serviceId, date: D, startMin: min("10:00"), assignedStaffId: staff01 });
    const b2 = await seedBooking(db, { customerId: c, serviceId: full, serviceName: "Full detail", date: D, startMin: min("11:00"), durationMin: 180, assignedStaffId: staff02 });
    for (const view of ["day", "week", "month"] as const) {
      const ids = (await calendarItems(db, calendarRange(view, D), {})).map((i) => i.id);
      expect(ids, view).toEqual(expect.arrayContaining([b1, b2]));
    }
    expect(calendarRange("week", D)).toEqual({ from: "2027-01-04", to: "2027-01-10" });
    expect(calendarRange("month", D)).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect((await calendarItems(db, calendarRange("week", D), { staffId: staff01 })).map((i) => i.id)).toEqual([b1]);
    expect((await calendarItems(db, calendarRange("week", D), { serviceId: full })).map((i) => i.id)).toEqual([b2]);
  });

  it("cancelled bookings are left off the calendar", async () => {
    const { db, serviceId, adminId } = await setup();
    const b = await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("10:00") });
    await cancelByAdmin(db, adminId, b, "business", false);
    expect(await calendarItems(db, calendarRange("day", D), {})).toEqual([]);
  });
});

describe("FR-A3a / FR-A6c confirm and assign (TC-054, TC-037 s3)", () => {
  it("B3 Booked → Confirmed and assigned to staff01; the customer sees Confirmed; staff01's board lists it", async () => {
    const { db, serviceId, staff01, adminId } = await setup();
    const staff02 = await seedStaff(db, "staff02@example.test", "Staff Two");
    const c = await customer(db, "c54@example.test");
    const b3 = await seedBooking(db, { customerId: c, serviceId, date: D, startMin: min("10:00") });
    expect(await confirmBooking(db, adminId, b3)).toEqual({ ok: true });
    expect(await assignStaff(db, adminId, b3, staff01)).toEqual({ ok: true });
    const row = await statusOf(db, b3);
    expect([row.status, row.assignedStaffId]).toEqual(["confirmed", staff01]);
    expect((await getOwnBooking(db, { key: `user:${c}`, userId: c }, b3))?.status).toBe("confirmed");
    expect((await listJobs(db, { id: staff01, role: "staff" }, "2027-01-04")).map((j) => j.id)).toEqual([b3]);
    expect(await listJobs(db, { id: staff02, role: "staff" }, "2027-01-04")).toEqual([]);
    // Confirming twice is refused; so is assigning a customer.
    expect((await confirmBooking(db, adminId, b3)).ok).toBe(false);
    expect(await assignStaff(db, adminId, b3, c)).toEqual({ ok: false, error: "Choose a current staff member." });
    const log = await listAudit(db);
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(["booking.confirm", "booking.assign"]));
    expect(log.every((l) => l.actorUserId === adminId)).toBe(true);
  });

  it("TC-063 s3: staff03 (Mon–Fri 9–17, off on day F) is not offered for, and can't be assigned, a booking on F", async () => {
    const { db, serviceId, adminId } = await setup();
    const staff03 = await seedStaff(db, "staff03@example.test", "Staff Three", ["mon", "tue", "wed", "thu", "fri"], "09:00", "17:00");
    const fri = "2027-01-08";
    await db.insert(staffDaysOff).values({ staffId: staff03, date: fri });
    const onF = await seedBooking(db, { customerId: null, serviceId, date: fri, startMin: min("10:00") });
    const onSat = await seedBooking(db, { customerId: null, serviceId, date: F, startMin: min("10:00") });
    const onWed = await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("10:00") });
    const labels = async (id: string) => (await eligibleStaff(db, await statusOf(db, id))).map((o) => o.label);
    expect(await labels(onF)).not.toContain("Staff Three");
    expect(await labels(onSat)).not.toContain("Staff Three"); // doesn't work Saturdays
    expect(await labels(onWed)).toContain("Staff Three");
    const r = await assignStaff(db, adminId, onF, staff03);
    expect(r).toEqual({ ok: false, error: "Staff Three is off on Fri, 8 Jan 2027." });
    expect((await statusOf(db, onF)).assignedStaffId).toBeNull();
    // A job running past their 17:00 finish is refused too.
    const late = await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("16:00") });
    expect((await assignStaff(db, adminId, late, staff03)).ok).toBe(false);
  });
});

describe("UC-14 step 4 move (TC-055) and alternate 4a (TC-056)", () => {
  async function scene() {
    const s = await setup();
    const c = await customer(s.db, "c55@example.test");
    const b1 = await seedBooking(s.db, { customerId: c, serviceId: s.serviceId, date: D, startMin: min("10:00"), assignedStaffId: s.staff01 });
    return { ...s, c, b1 };
  }

  it("TC-055: B1 moves to D 14:00 with a notice; the customer's view and staff01's board show 14:00", async () => {
    const { db, adminId, staff01, c, b1 } = await scene();
    expect(await moveBooking(db, adminId, b1, D, min("14:00"), true)).toEqual({ ok: true });
    const row = await statusOf(db, b1);
    expect([row.date, row.startMin]).toEqual([D, min("14:00")]);
    expect(row.startsAt.toISOString()).toBe("2027-01-06T19:00:00.000Z");
    const mail = await mailTo(db, "c55@example.test", "booking_moved");
    expect(mail).toHaveLength(1);
    expect(mail[0].body).toContain("Now: Wed, 6 Jan 2027 14:00");
    expect(mail[0].body).toContain("Was: Wed, 6 Jan 2027 10:00");
    expect((await listCustomerBookings(db, c)).find((b) => b.id === b1)?.startMin).toBe(min("14:00"));
    expect((await listJobs(db, { id: staff01, role: "staff" }, "2027-01-04"))[0].startMin).toBe(min("14:00"));
    // The reminder follows the booking: 24 hours before the new start.
    const [job] = await db.select().from(jobs).where(eq(jobs.id, row.reminderJobId!));
    expect(job.runAt.toISOString()).toBe("2027-01-05T19:00:00.000Z");
    // 10:00 is free again for customers; 14:00 is not.
    expect(await isOffered(db, D, min("10:00"), 90)).toBe(true);
    expect(await isOffered(db, D, min("14:00"), 90)).toBe(false);
  });

  it("TC-055: moving without the notice sends nothing", async () => {
    const { db, adminId, b1 } = await scene();
    expect((await moveBooking(db, adminId, b1, D, min("14:00"), false)).ok).toBe(true);
    expect(await mailTo(db, "c55@example.test", "booking_moved")).toHaveLength(0);
  });

  it("TC-056 row 1: onto B4 (staff01, D 13:00) is blocked with a reason; B1 stays at D 10:00", async () => {
    const { db, adminId, serviceId, staff01, b1 } = await scene();
    await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("13:00"), assignedStaffId: staff01 });
    const r = await moveBooking(db, adminId, b1, D, min("13:00"), true);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe("That clashes with Staff One's job at 13:00–14:30 (with the 30-minute buffer).");
    const row = await statusOf(db, b1);
    expect([row.date, row.startMin]).toEqual([D, min("10:00")]);
    expect(await mailTo(db, "c55@example.test", "booking_moved")).toHaveLength(0);
    expect((await listAudit(db)).filter((l) => l.action === "booking.move")).toHaveLength(0);
  });

  it("TC-056 row 2: onto day E when staff01 is off is blocked with a reason; B1 stays", async () => {
    const { db, adminId, staff01, b1 } = await scene();
    await db.insert(staffDaysOff).values({ staffId: staff01, date: E });
    const r = await moveBooking(db, adminId, b1, E, min("10:00"), true);
    expect(r).toEqual({ ok: false, error: "Staff One is off on Thu, 7 Jan 2027." });
    expect((await statusOf(db, b1)).date).toBe(D);
  });

  it("other refusals: the buffer, outside opening hours, a closed day, the past, a cancelled booking", async () => {
    const { db, adminId, serviceId, staff01, b1 } = await scene();
    await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("14:00"), assignedStaffId: staff01 });
    // 12:00–13:30 ends 30 minutes before 14:00: inside the buffer.
    expect((await moveBooking(db, adminId, b1, D, min("12:30"), false)).ok).toBe(false);
    expect((await moveBooking(db, adminId, b1, D, min("17:00"), false)) as { error: string }).toEqual({ ok: false, error: "The job wouldn't fit inside opening hours (08:00–18:00)." });
    expect((await moveBooking(db, adminId, b1, "2027-01-10", min("10:00"), false)) as { error: string }).toEqual({ ok: false, error: "The business is closed on Sun, 10 Jan 2027." });
    expect((await moveBooking(db, adminId, b1, "2027-01-04", min("06:30"), false)) as { error: string }).toEqual({ ok: false, error: "That time has already passed." });
    expect((await moveBooking(db, adminId, b1, D, min("10:15"), false)).ok).toBe(false);
    await cancelByAdmin(db, adminId, b1, "business", false);
    expect((await moveBooking(db, adminId, b1, E, min("10:00"), false)) as { error: string }).toEqual({ ok: false, error: "This booking is cancelled and can't be changed." });
  });

  it("an unassigned booking can move anywhere a staff member is free (D-21 capacity)", async () => {
    const { db, adminId, serviceId } = await setup();
    const b = await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("10:00") });
    await seedBooking(db, { customerId: null, serviceId, date: E, startMin: min("10:00") });
    // Only staff01 works, and they are busy at E 10:00.
    expect((await moveBooking(db, adminId, b, E, min("10:30"), false)).ok).toBe(false);
    expect((await moveBooking(db, adminId, b, E, min("13:00"), false)).ok).toBe(true);
  });
});

describe("FR-A3b phone or walk-in booking (TC-057) and TC-058 (D-03)", () => {
  const input = (serviceId: string, over: Partial<WalkInInput> = {}): WalkInInput => ({
    customerEmail: "",
    name: "Walk In Test",
    phone: "+1 555 0104",
    make: "",
    model: "",
    size: "sedan",
    serviceId,
    addOnIds: [],
    location: "shop",
    address: "",
    date: D,
    startMin: min("15:00"),
    staffId: null,
    notes: "",
    ...over,
  });

  it("TC-057: the booking appears at D 15:00 and 15:00 is no longer offered in the wizard", async () => {
    const { db, serviceId, adminId } = await setup();
    expect((await weekSlots(db, D, 90)).days.find((d) => d.date === D)?.times).toContain(min("15:00"));
    const r = await createWalkIn(db, adminId, input(serviceId));
    expect(r.ok).toBe(true);
    const id = (r as { id: string }).id;
    const row = await statusOf(db, id);
    expect([row.guestName, row.guestPhone, row.source, row.depositCents, row.totalCents, row.status]).toEqual(["Walk In Test", "+1 555 0104", "admin", 0, 8000, "booked"]);
    expect((await calendarItems(db, calendarRange("day", D), {})).map((i) => [i.id, i.startMin])).toEqual([[id, min("15:00")]]);
    expect((await weekSlots(db, D, 90)).days.find((d) => d.date === D)?.times).not.toContain(min("15:00"));
    expect(await isOffered(db, D, min("15:00"), 90)).toBe(false);
    expect((await listAudit(db))[0]).toMatchObject({ action: "booking.create", actorUserId: adminId });
  });

  it("validation, a taken time, and linking to an existing customer by email", async () => {
    const { db, serviceId, adminId } = await setup();
    const bad = await createWalkIn(db, adminId, input(serviceId, { name: "", phone: "abc", size: "", location: "mobile", address: "" }));
    expect(bad.ok).toBe(false);
    expect(Object.keys((bad as { errors: object }).errors).sort()).toEqual(["address", "name", "phone", "size"]);
    expect((await createWalkIn(db, adminId, input(serviceId))).ok).toBe(true);
    const clash = await createWalkIn(db, adminId, input(serviceId, { startMin: min("15:30") }));
    expect(clash.ok).toBe(false);
    const c = await customer(db, "known@example.test", "Known Person");
    const linked = await createWalkIn(db, adminId, input(serviceId, { customerEmail: "Known@Example.test", name: "", phone: "", date: E, startMin: min("09:00") }));
    expect(linked.ok).toBe(true);
    const row = await statusOf(db, (linked as { id: string }).id);
    expect([row.customerId, row.guestName]).toEqual([c, null]);
    expect((await listCustomerBookings(db, c)).map((b) => b.id)).toEqual([row.id]);
    expect(await mailTo(db, "known@example.test", "booking_confirmation")).toHaveLength(1);
  });

  it("TC-058 (D-03): staff may not create bookings; only admins hold manageBookings", () => {
    expect(AREAS.manageBookings).toEqual(["admin"]);
    const as = (role: "admin" | "staff" | "customer") => ({ id: "x", email: "x@example.test", name: null, role }) as unknown as Parameters<typeof canAccess>[0];
    expect(canAccess(as("admin"), "manageBookings")).toBe(true);
    expect(canAccess(as("staff"), "manageBookings")).toBe(false);
    expect(canAccess(as("customer"), "manageBookings")).toBe(false);
  });
});

describe("FR-A3d edit and cancel (TC-059)", () => {
  it("the note shows on B5 and on staff01's board; cancelling frees D 11:00 and shows Cancelled to the customer", async () => {
    const { db, serviceId, staff01, adminId } = await setup();
    const c = await customer(db, "c59@example.test");
    const b5 = await seedBooking(db, { customerId: c, serviceId, date: D, startMin: min("11:00"), status: "confirmed", assignedStaffId: staff01 });
    expect(await isOffered(db, D, min("11:00"), 90)).toBe(false);
    expect(await setInternalNote(db, adminId, b5, "Customer asked for extra tire shine")).toEqual({ ok: true });
    expect((await statusOf(db, b5)).internalNote).toBe("Customer asked for extra tire shine");
    expect((await listJobs(db, { id: staff01, role: "staff" }, "2027-01-04"))[0].internalNote).toBe("Customer asked for extra tire shine");
    expect(await cancelByAdmin(db, adminId, b5, "", false)).toEqual({ ok: false, error: "Choose a reason." });
    expect(await cancelByAdmin(db, adminId, b5, "customer_request", true)).toEqual({ ok: true, feeCents: 0, refundedCents: 0 }); // P6: nothing was paid, so no money moves (D-23)
    const row = await statusOf(db, b5);
    expect([row.status, row.cancelReason]).toEqual(["cancelled", "customer_request"]);
    expect((await getOwnBooking(db, { key: `user:${c}`, userId: c }, b5))?.status).toBe("cancelled");
    expect(await isOffered(db, D, min("11:00"), 90)).toBe(true);
    expect(await listJobs(db, { id: staff01, role: "staff" }, "2027-01-04")).toEqual([]);
    expect(await mailTo(db, "c59@example.test", "booking_cancelled")).toHaveLength(1);
    expect((await cancelByAdmin(db, adminId, b5, "business", false)).ok).toBe(false);
  });

  it("the note is never shown to the customer and is capped at 2,000 characters", async () => {
    const { db, serviceId, adminId } = await setup();
    const c = await customer(db, "c59b@example.test");
    const b = await seedBooking(db, { customerId: c, serviceId, date: D, startMin: min("11:00") });
    expect((await setInternalNote(db, adminId, b, "x".repeat(2001))).ok).toBe(false);
    await setInternalNote(db, adminId, b, "Private");
    const { readFileSync } = await import("node:fs");
    for (const f of ["src/components/BookingSummary.tsx", "app/account/appointments/[id]/page.tsx", "app/account/page.tsx", "app/(public)/book/confirmed/[id]/page.tsx"])
      expect(readFileSync(f, "utf8"), f).not.toContain("internalNote");
  });

  it("a no-show cancellation records its reason", async () => {
    const { db, serviceId, adminId } = await setup();
    const b = await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("11:00") });
    await cancelByAdmin(db, adminId, b, "no_show", false);
    expect((await statusOf(db, b)).cancelReason).toBe("no_show");
    expect((await listAudit(db))[0].details).toMatchObject({ summary: expect.stringContaining("No-show") });
  });
});

describe("FR-A1 / ADMIN-HOME overview (TC-052, TC-011 row 3, PT-10)", () => {
  it("TC-052: today 3 (1 in progress), this week 5, $260 received today, 2 new customers; PT-10 staff and unpaid", async () => {
    const { db, serviceId, staff01 } = await setup();
    // Customers from before this week don't count as new.
    const old = await customer(db, "old@example.test");
    await db.update(users).set({ createdAt: new Date(now().getTime() - 20 * DAY) }).where(eq(users.role, "customer"));
    await db.update(users).set({ createdAt: new Date(now().getTime() - 20 * DAY) }).where(eq(users.id, old));
    await customer(db, "new1@example.test");
    await customer(db, "new2@example.test");
    const today = "2027-01-04";
    const t1 = await seedBooking(db, { customerId: old, serviceId, date: today, startMin: min("09:00"), status: "in_progress", assignedStaffId: staff01, totalCents: 8000 });
    const t2 = await seedBooking(db, { customerId: old, serviceId, date: today, startMin: min("11:00"), totalCents: 22000 });
    const t3 = await seedBooking(db, { customerId: old, serviceId, date: today, startMin: min("14:00"), totalCents: 8000 });
    await seedBooking(db, { customerId: old, serviceId, date: D, startMin: min("10:00") });
    await seedBooking(db, { customerId: old, serviceId, date: "2027-01-10", startMin: min("10:00") }); // Sunday, still this week
    await seedBooking(db, { customerId: old, serviceId, date: "2027-01-11", startMin: min("10:00") }); // next week
    await seedBooking(db, { customerId: old, serviceId, date: today, startMin: min("16:00"), status: "cancelled" }); // not counted
    const pay = (bookingId: string, cents: number, at = now()) =>
      db.insert(payments).values({ bookingId, kind: "deposit", provider: "fake", providerRef: `pi_${Math.random()}`, amountCents: cents, createdAt: at });
    await pay(t1, 8000);
    await pay(t2, 18000);
    await pay(t3, 5000, new Date(now().getTime() - 2 * DAY)); // paid before today: not today's revenue
    const o = await overview(db);
    expect([o.todayCount, o.weekCount, o.revenueCents, o.newCustomers, o.inProgress]).toEqual([3, 5, 26000, 2, 1]);
    expect(o.averageRating).toBeNull(); // approved reviews arrive in P7 (TC-052's 4.5 is checked then)
    const jobsToday = o.todayJobs.map((j) => [j.startMin, j.staffName, j.unpaidCents]);
    expect(jobsToday).toEqual([
      [min("09:00"), "Staff One", 0],
      [min("11:00"), null, 4000],
      [min("14:00"), null, 3000],
    ]);
  });
});

describe("FR-A8 customer record (TC-064)", () => {
  it("contact details, both vehicles, both bookings, total spend $300; a note added and removed", async () => {
    const { db, serviceId, adminId } = await setup();
    const c = await customer(db, "cust64@example.test", "Cust Sixtyfour");
    await db.update(users).set({ phone: "+1 555 0164" }).where(eq(users.id, c));
    const v1 = await seedVehicle(db, c, { make: "Honda", model: "Civic", year: 2020, size: "sedan" });
    await seedVehicle(db, c, { make: "Ford", model: "F-150", year: 2019, size: "truck" });
    const b1 = await seedBooking(db, { customerId: c, serviceId, date: "2026-12-01", startMin: min("10:00"), status: "completed", vehicleId: v1, totalCents: 8000 });
    const b2 = await seedBooking(db, { customerId: c, serviceId, date: "2026-12-15", startMin: min("10:00"), status: "completed", totalCents: 22000 });
    await db.insert(payments).values([
      { bookingId: b1, kind: "deposit", provider: "fake", providerRef: "pi_a", amountCents: 5000, createdAt: now() },
      { bookingId: b1, kind: "balance", provider: "fake", providerRef: "pi_b", amountCents: 3000, createdAt: now() },
      { bookingId: b2, kind: "deposit", provider: "fake", providerRef: "pi_c", amountCents: 22000, createdAt: now() },
    ]);
    const r = (await customerRecord(db, c))!;
    expect([r.user.email, r.user.phone]).toEqual(["cust64@example.test", "+1 555 0164"]);
    expect(r.vehicles.map((v) => v.model).sort()).toEqual(["Civic", "F-150"]);
    expect(r.bookings.map((b) => b.id).sort()).toEqual([b1, b2].sort());
    expect(r.totalSpendCents).toBe(30000);
    expect(await addCustomerNote(db, adminId, c, "  ")).toEqual({ ok: false, error: "Write the note first." });
    expect(await addCustomerNote(db, adminId, c, "Ceramic coated, no harsh chemicals")).toEqual({ ok: true });
    const again = (await customerRecord(db, c))!;
    expect(again.notes.map((n) => [n.body, n.author])).toEqual([["Ceramic coated, no harsh chemicals", "Admin One"]]);
    await removeCustomerNote(db, adminId, again.notes[0].id);
    expect((await customerRecord(db, c))!.notes).toEqual([]);
    // A removed vehicle (D-15) is still on the record, marked.
    await db.update(vehicles).set({ hiddenAt: now() }).where(eq(vehicles.id, v1));
    expect((await customerRecord(db, c))!.vehicles.find((v) => v.id === v1)?.hiddenAt).not.toBeNull();
    // Staff and admins aren't customer records.
    expect(await customerRecord(db, adminId)).toBeNull();
  });
});

describe("FR-A15 audit log for booking and price changes (TC-071, P5 part)", () => {
  it("moving B1 by an hour and changing Exterior sedan $80 → $85 each make one entry naming admin01 with the time", async () => {
    const { db, serviceId, adminId, staff01, engineBayId } = await setup();
    const b1 = await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("10:00"), assignedStaffId: staff01 });
    const t1 = now().getTime();
    await moveBooking(db, adminId, b1, D, min("11:00"), false);
    const svc = (await listServicesAdmin(db)).find((s) => s.id === serviceId)!;
    const t2 = now().getTime();
    const res = await updateService(
      db,
      serviceId,
      { name: svc.name, description: svc.description, inclusions: svc.inclusions.join("\n"), durationMin: String(svc.durationMin), prices: { sedan: "85", suv: "100", truck: "110", van: "120" }, active: true, addOnIds: [engineBayId] },
      adminId,
    );
    expect(res.ok).toBe(true);
    const rows = await db.select().from(auditLog).where(and(eq(auditLog.actorUserId, adminId)));
    const move = rows.find((r) => r.action === "booking.move")!;
    const price = rows.find((r) => r.action === "service.price")!;
    expect((move.details as { summary: string }).summary).toMatch(/moved Wed, 6 Jan 2027 10:00 → Wed, 6 Jan 2027 11:00/);
    expect((price.details as { summary: string }).summary).toBe("Exterior price: Sedan $80 → $85");
    expect(Math.abs(move.at.getTime() - t1)).toBeLessThan(5000);
    expect(Math.abs(price.at.getTime() - t2)).toBeLessThan(5000);
    // Saving without a price change writes no price entry; an add-on price change does.
    await updateService(db, serviceId, { name: svc.name, description: svc.description, inclusions: svc.inclusions.join("\n"), durationMin: String(svc.durationMin), prices: { sedan: "85", suv: "100", truck: "110", van: "120" }, active: true, addOnIds: [engineBayId] }, adminId);
    expect((await listAudit(db)).filter((r) => r.action === "service.price")).toHaveLength(1);
    await updateAddOn(db, engineBayId, { name: "Engine bay", price: "35", extraMin: "0", active: true }, adminId);
    expect((await listAudit(db))[0]).toMatchObject({ action: "add_on.price", actorUserId: adminId });
  });

  it("checkSlot ignores the booking being moved, so a small shift onto its own time is allowed", async () => {
    const { db, serviceId, staff01 } = await setup();
    const b1 = await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("10:00"), assignedStaffId: staff01 });
    expect(await checkSlot(db, { date: D, startMin: min("10:30"), durationMin: 90, staffId: staff01, excludeId: b1 })).toEqual({ ok: true });
    expect((await checkSlot(db, { date: D, startMin: min("10:30"), durationMin: 90, staffId: staff01 })).ok).toBe(false);
  });
});

describe("Phase 5 review fixes", () => {
  it("M-1: a job already started today, or In progress, can be (re)assigned; A-42", async () => {
    const { db, serviceId, staff01, adminId } = await setup();
    pinClock("2027-01-04T16:00:00Z"); // Monday 11:00 New York
    const staff02 = await seedStaff(db, "staff02@example.test", "Staff Two");
    const started = await seedBooking(db, { customerId: null, serviceId, date: "2027-01-04", startMin: min("10:00"), status: "in_progress", assignedStaffId: staff01 });
    const late = await seedBooking(db, { customerId: null, serviceId, date: "2027-01-04", startMin: min("10:30"), durationMin: 60 });
    expect((await eligibleStaff(db, await statusOf(db, started))).map((o) => o.label)).toContain("Staff Two");
    expect(await assignStaff(db, adminId, started, staff02)).toEqual({ ok: true });
    expect((await statusOf(db, started)).assignedStaffId).toBe(staff02);
    // staff01 is free again from 10:00; staff02 now has 10:00–11:30, which clashes with 10:30.
    expect(await assignStaff(db, adminId, late, staff01)).toEqual({ ok: true });
    expect((await assignStaff(db, adminId, late, staff02)).ok).toBe(false);
    // Moves still refuse the past.
    expect((await moveBooking(db, adminId, late, "2027-01-04", min("09:00"), false)) as { error: string }).toEqual({ ok: false, error: "That time has already passed." });
  });

  it("L-1: a simultaneous confirm and cancel can't both succeed", async () => {
    const { db, serviceId, adminId } = await setup();
    const b = await seedBooking(db, { customerId: null, serviceId, date: D, startMin: min("10:00") });
    const rs = await Promise.all([confirmBooking(db, adminId, b), cancelByAdmin(db, adminId, b, "business", false)]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect((await listAudit(db)).filter((l) => l.entityId === b)).toHaveLength(1);
  });

  it("L-2: an unfinished guest-account offer isn't a customer (overview, list, walk-in link)", async () => {
    const { db, serviceId, adminId } = await setup();
    const t = now();
    const [shell] = await db.insert(users).values({ email: "shell@example.test", role: "customer", createdAt: t }).returning({ id: users.id });
    const { listCustomers } = await import("@/server/customers");
    expect((await listCustomers(db, "shell")).map((c) => c.id)).toEqual([]);
    expect((await overview(db)).newCustomers).toBe(0);
    const r = await createWalkIn(db, adminId, { customerEmail: "shell@example.test", name: "Shell Guest", phone: "+1 555 0109", make: "", model: "", size: "sedan", serviceId, addOnIds: [], location: "shop", address: "", date: D, startMin: min("15:00"), staffId: null, notes: "" });
    const row = await statusOf(db, (r as { id: string }).id);
    expect([row.customerId, row.guestEmail]).toEqual([null, "shell@example.test"]);
    expect(shell.id).toBeTruthy();
  });
});
