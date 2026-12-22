import { describe, it, expect, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { bookings, fakeProviderSessions, holds, jobs, payments, savedCards, servicePrices, staffDaysOff, users, vehicles } from "@/db/schema";
import { createVerifiedUser } from "@/server/users-admin";
import { resetPassword, signIn } from "@/server/accounts";
import { saveProfile } from "@/server/profile";
import { listVehicles, removeVehicle } from "@/server/garage";
import { listPublicServices } from "@/server/catalog";
import { saveBusiness, parseDollars, parsePercentBps } from "@/server/site";
import { offeredTimes, isOffered, weekSlots } from "@/server/booking/availability";
import { quote } from "@/server/booking/pricing";
import {
  completeCheckout,
  createHold,
  getOwnBooking,
  linkGuestBookings,
  listCustomerBookings,
  nextAppointment,
  offerGuestAccount,
  startCheckout,
  type HoldInput,
  type Owner,
} from "@/server/booking/service";
import { submitFakeCard, TEST_CARDS, luhnValid } from "@/server/payments/fake";
import { seedBooking, seedBookingSetup, seedVehicle } from "@/server/booking/seed";
import { getSetting, setSetting } from "@/lib/settings";
import { runDueJobs } from "@/lib/jobs";
import "@/server/job-handlers";
import { setClockOffsetMs, advanceClock, MINUTE, HOUR, now } from "@/lib/clock";
import { linkToken, mailTo } from "./helpers";

process.env.PAYMENT_PROVIDER = "fake";
const PW = "correct-horse-9";
const TZ = "America/New_York";

// Monday 4 January 2027, 07:00 in New York. "Today" for every test below.
const TODAY = "2027-01-04";
const D = "2027-01-06"; // Wednesday
const E = "2027-01-07"; // Thursday
function pinClock(iso = "2027-01-04T12:00:00Z") {
  setClockOffsetMs(Date.parse(iso) - Date.now());
}
afterEach(() => setClockOffsetMs(0));

const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

async function setup(opts: { engineBayExtraMin?: number } = {}) {
  pinClock();
  const db = await getDb();
  const ids = await seedBookingSetup(db, opts);
  return { db, ...ids };
}
async function customer(db: DB, email: string) {
  const id = await createVerifiedUser(db, { email, password: PW, role: "customer" });
  return { id, owner: { key: `user:${id}`, userId: id } as Owner };
}
const guest = (n: string): Owner => ({ key: `guest:${n.padEnd(64, "0")}`, userId: null });

function holdInput(serviceId: string, over: Partial<HoldInput> = {}): HoldInput {
  return {
    serviceId,
    addOnIds: [],
    vehicleId: null,
    make: "Honda",
    model: "Civic",
    year: "2020",
    size: "sedan",
    location: "shop",
    address: "",
    zip: "",
    date: D,
    startMin: min("10:00"),
    notes: "",
    ...over,
  };
}

/** Pays the hold's deposit on the fake provider with the given card and returns to the site. */
async function pay(db: DB, owner: Owner, holdId: string, card = TEST_CARDS.success, guestDetails: { name: string; email: string; phone: string } | null = null, saveCard = false) {
  const c = await startCheckout(db, owner, holdId, { guest: guestDetails, saveCard });
  if (!c.ok) return { checkout: c } as const;
  const session = c.redirect.split("/pay/")[1];
  const card_ = await submitFakeCard(db, session, { number: card, expiry: "12 / 30", cvc: "987", saveCard });
  return { checkout: c, session, card: card_ } as const;
}

// ---------------------------------------------------------------------------------------------

describe("FR-C5 / PT-08 pricing", () => {
  it("TC-016: total, deposit and balance for each vehicle size (Exterior, no add-ons)", async () => {
    const { db, serviceId } = await setup();
    const svc = (await listPublicServices(db)).find((s) => s.id === serviceId)!;
    const rows: [string, number, number, number][] = [
      ["sedan", 8000, 5000, 3000],
      ["suv", 10000, 5000, 5000],
      ["truck", 11000, 5000, 6000],
      ["van", 12000, 5000, 7000],
    ];
    for (const [size, total, dep, bal] of rows) {
      const { owner } = await customer(db, `size-${size}@example.test`);
      const h = await createHold(db, owner, holdInput(serviceId, { size, startMin: min("08:00") + rows.findIndex((r) => r[0] === size) * 120 }));
      expect(h.ok, size).toBe(true);
      const [row] = await db.select().from(holds).where(eq(holds.id, (h as { id: string }).id));
      expect([row.price.totalCents, row.price.depositCents, row.price.balanceCents], size).toEqual([total, dep, bal]);
    }
    // The pure quote agrees.
    const q = quote(svc, "truck", [], { taxRateBps: 0, depositCents: 5000 });
    expect(q.ok && q.quote.snapshot.totalCents).toBe(11000);
  });

  it("TC-015 step 2: Exterior + Engine bay for a sedan is $110", async () => {
    const { db, serviceId, engineBayId } = await setup();
    const svc = (await listPublicServices(db)).find((s) => s.id === serviceId)!;
    const q = quote(svc, "sedan", [engineBayId], { taxRateBps: 0, depositCents: 5000 });
    expect(q.ok && q.quote.snapshot).toMatchObject({ totalCents: 11000, depositCents: 5000, balanceCents: 6000 });
  });

  it("PT-08: the tax rate from settings is added to the total, rounded to the cent", async () => {
    const { db, serviceId, engineBayId } = await setup();
    await setSetting(db, "taxRateBps", 825); // 8.25 %
    const { owner } = await customer(db, "tax@example.test");
    const h = await createHold(db, owner, holdInput(serviceId, { addOnIds: [engineBayId] }));
    const [row] = await db.select().from(holds).where(eq(holds.id, (h as { id: string }).id));
    // $110 × 8.25 % = $9.075 → $9.08
    expect(row.price).toMatchObject({ subtotalCents: 11000, taxRateBps: 825, taxCents: 908, totalCents: 11908, depositCents: 5000, balanceCents: 6908 });
  });

  it("D-22: the deposit is never more than the total", async () => {
    const { db, serviceId } = await setup();
    const svc = (await listPublicServices(db)).find((s) => s.id === serviceId)!;
    const q = quote(svc, "sedan", [], { taxRateBps: 0, depositCents: 20000 });
    expect(q.ok && q.quote.snapshot).toMatchObject({ totalCents: 8000, depositCents: 8000, balanceCents: 0 });
  });

  it("refuses an add-on the service doesn't offer", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "addon@example.test");
    const h = await createHold(db, owner, holdInput(serviceId, { addOnIds: ["00000000-0000-0000-0000-000000000000"] }));
    expect(h.ok).toBe(false);
    expect(!h.ok && h.errors.addOns).toMatch(/add-ons/);
  });
});

describe("FR-A4 / D-21 availability", () => {
  it("TC-019: offered times respect hours, closed days, buffers, staff time off and the horizon", async () => {
    const { db, serviceId, staffId } = await setup();
    const { id: other } = await customer(db, "other@example.test");
    await seedBooking(db, { customerId: other, serviceId, date: D, startMin: min("10:00") }); // 10:00–11:30
    await db.insert(staffDaysOff).values({ staffId, date: E, note: "" });
    const off = async (date: string, t: string) => isOffered(db, date, min(t), 90);
    expect(await off(D, "08:00"), "D 08:00").toBe(true);
    expect(await off(D, "11:30"), "D 11:30 (no buffer after the 11:30 end)").toBe(false);
    expect(await off(D, "12:00"), "D 12:00 (buffer satisfied)").toBe(true);
    expect(await off(D, "17:00"), "D 17:00 (would end 18:30)").toBe(false);
    expect(await off(D, "16:30"), "D 16:30 (ends 18:00)").toBe(true);
    for (const sunday of ["2027-01-10", "2027-01-17"]) expect((await weekSlots(db, sunday, 90)).days[0].times, `Sunday ${sunday}`).toEqual([]);
    expect((await weekSlots(db, E, 90)).days[0].times, "day E, staff01 off").toEqual([]);
    expect((await weekSlots(db, "2027-02-02", 90)).days[0].times.length, "today + 29").toBeGreaterThan(0);
    expect((await weekSlots(db, "2027-02-03", 90)).days[0].times.length, "today + 30 (D-20: bookable)").toBeGreaterThan(0);
    expect((await weekSlots(db, "2027-02-04", 90)).days[0].times, "today + 31").toEqual([]);
  });

  it("closed dates and past dates offer nothing; same-day starts need 60 minutes' notice", async () => {
    const { db } = await setup();
    await setSetting(db, "closedDates", [{ date: D, note: "Holiday" }]);
    expect((await weekSlots(db, D, 90)).days[0].times).toEqual([]);
    expect((await weekSlots(db, "2027-01-01", 90)).days[0].times).toEqual([]);
    // Today, 07:00 now: 08:00 is the first start (60 min notice satisfied by 08:00).
    pinClock("2027-01-04T14:10:00Z"); // 09:10 local
    const today = (await weekSlots(db, TODAY, 90)).days[0].times;
    expect(today[0]).toBe(min("10:30"));
  });

  it("D-21: two staff members allow overlapping jobs, but slots per hour still caps starts in an hour", async () => {
    const { db, serviceId } = await setup();
    const s2 = await createVerifiedUser(db, { email: "staff02@example.test", password: PW, role: "staff" });
    const { staffHours } = await import("@/db/schema");
    await db.insert(staffHours).values({ staffId: s2, weekday: "wed", start: "08:00", end: "18:00" });
    const { id: c } = await customer(db, "cap@example.test");
    await seedBooking(db, { customerId: c, serviceId, date: D, startMin: min("10:00") });
    expect(await isOffered(db, D, min("10:30"), 90), "same hour, 1 slot per hour").toBe(false);
    expect(await isOffered(db, D, min("11:00"), 90), "second staff member is free").toBe(true);
    await setSetting(db, "slotsPerHour", 2);
    expect(await isOffered(db, D, min("10:30"), 90), "2 slots per hour").toBe(true);
    await seedBooking(db, { customerId: c, serviceId, date: D, startMin: min("11:00") });
    expect(await isOffered(db, D, min("11:30"), 90), "both staff busy").toBe(false);
  });

  it("D-21: with no staff working, nothing is offered", async () => {
    const { db, staffId } = await setup();
    await db.update(users).set({ deletedAt: now() }).where(eq(users.id, staffId));
    expect((await weekSlots(db, D, 90)).days[0].times).toEqual([]);
  });

  it("PT-06: an add-on's extra minutes lengthen the slot", async () => {
    const { db, serviceId, engineBayId } = await setup({ engineBayExtraMin: 60 });
    const svc = (await listPublicServices(db)).find((s) => s.id === serviceId)!;
    const q = quote(svc, "sedan", [engineBayId], { taxRateBps: 0, depositCents: 5000 });
    expect(q.ok && q.quote.durationMin).toBe(150);
    expect(await isOffered(db, D, min("16:30"), 90)).toBe(true);
    expect(await isOffered(db, D, min("16:30"), 150), "would end 19:00").toBe(false);
    const { owner } = await customer(db, "pt06@example.test");
    const h = await createHold(db, owner, holdInput(serviceId, { addOnIds: [engineBayId], startMin: min("16:30") }));
    expect(h.ok).toBe(false);
    const h2 = await createHold(db, owner, holdInput(serviceId, { addOnIds: [engineBayId], startMin: min("15:30") }));
    expect(h2.ok).toBe(true);
    const [row] = await db.select().from(holds).where(eq(holds.id, (h2 as { id: string }).id));
    expect(row.durationMin).toBe(150);
  });

  it("TC-020: a week with no open slots leads to the next available dates, the first in week W+1", async () => {
    const { db, serviceId } = await setup();
    const W = "2027-01-11"; // Monday
    const { id: c } = await customer(db, "filler@example.test");
    for (let i = 0; i < 6; i++) {
      const date = `2027-01-${String(11 + i).padStart(2, "0")}`;
      for (let s = min("08:00"); s <= min("16:30"); s += 120) await seedBooking(db, { customerId: c, serviceId, date, startMin: s });
    }
    const w = await weekSlots(db, W, 90);
    expect(w.days.every((d) => d.times.length === 0)).toBe(true);
    expect(w.nextAvailable[0]).toBe("2027-01-18");
    expect(w.nextAvailable.length).toBe(3);
  });

  it("the pure rule agrees with the table (no database)", () => {
    const rules = { hours: { mon: null, tue: null, wed: { open: "08:00", close: "18:00" }, thu: null, fri: null, sat: null, sun: null }, closedDates: [], slotsPerHour: 1, bufferMin: 30, horizonDays: 30 };
    const staff = [{ hours: [{ weekday: "wed", start: "08:00", end: "18:00" }], daysOff: new Set<string>() }];
    const t = offeredTimes(D, 90, rules, staff, [{ date: D, startMin: 600, durationMin: 90 }], { date: TODAY, minutes: 420 });
    expect(t).toContain(480);
    expect(t).not.toContain(690);
    expect(t).toContain(720);
    expect(t).toContain(990);
    expect(t).not.toContain(1020);
  });
});

describe("UC-07 booking with deposit", () => {
  it("TC-015: a signed-in customer books Exterior + Engine bay at 10:00 and pays the $50 deposit", async () => {
    const { db, serviceId, engineBayId } = await setup();
    const { id, owner } = await customer(db, "cust01@example.test");
    const civic = await seedVehicle(db, id, { make: "Honda", model: "Civic", year: 2020, size: "sedan" });
    const h = await createHold(db, owner, holdInput(serviceId, { vehicleId: civic, make: "", model: "", size: "", addOnIds: [engineBayId] }));
    expect(h.ok).toBe(true);
    const holdId = (h as { id: string }).id;
    const r = await pay(db, owner, holdId);
    expect(r.card).toMatchObject({ ok: true });
    const done = await completeCheckout(db, owner, holdId);
    expect(done.kind).toBe("booked");
    const [b] = await db.select().from(bookings);
    expect(b).toMatchObject({ status: "booked", customerId: id, vehicleId: civic, vehicleLabel: "2020 Honda Civic", date: D, startMin: 600, totalCents: 11000, depositCents: 5000, location: "shop", address: null });
    // Step 11: one $50 payment; reminder 24 hours before 10:00.
    const ps = await db.select().from(payments);
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ kind: "deposit", amountCents: 5000, cardBrand: "visa", cardLast4: "4242" });
    const [job] = await db.select().from(jobs).where(eq(jobs.id, b.reminderJobId!));
    expect(job.kind).toBe("booking_reminder");
    expect(job.runAt.getTime()).toBe(b.startsAt.getTime() - 24 * HOUR);
    expect(b.startsAt.toISOString()).toBe("2027-01-06T15:00:00.000Z"); // 10:00 New York (EST)
    // Step 8: confirmation email.
    const mail = await mailTo(db, "cust01@example.test", "booking_confirmation");
    expect(mail).toHaveLength(1);
    expect(mail[0].body).toContain("Total: $110");
    expect(mail[0].body).toContain("Balance due at the visit: $60");
    // Step 10: another customer is not offered 10:00.
    const { owner: o2 } = await customer(db, "cust02@example.test");
    expect(await isOffered(db, D, 600, 90, o2.key)).toBe(false);
    // The provider session was captured exactly once.
    const [s] = await db.select().from(fakeProviderSessions);
    expect(s.status).toBe("captured");
    // Returning again (refresh) doesn't create a second booking or payment.
    expect((await completeCheckout(db, owner, holdId)).kind).toBe("booked");
    expect(await db.select().from(bookings)).toHaveLength(1);
    expect(await db.select().from(payments)).toHaveLength(1);
  });

  it("TC-017: a mobile booking requires an address and stores it", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "mobile@example.test");
    const empty = await createHold(db, owner, holdInput(serviceId, { location: "mobile", address: "" }));
    expect(empty.ok).toBe(false);
    expect(!empty.ok && empty.errors.address).toBeTruthy();
    const h = await createHold(db, owner, holdInput(serviceId, { location: "mobile", address: "200 Sample Ave, Testville" }));
    expect(h.ok).toBe(true);
    await pay(db, owner, (h as { id: string }).id);
    await completeCheckout(db, owner, (h as { id: string }).id);
    const [b] = await db.select().from(bookings);
    expect(b).toMatchObject({ location: "mobile", address: "200 Sample Ave, Testville" });
  });

  it("D-11: with a service area set, a mobile address outside it is refused and inside it is accepted", async () => {
    const { db, serviceId } = await setup();
    await setSetting(db, "serviceAreaZips", ["10001", "10002"]);
    const { owner } = await customer(db, "zip@example.test");
    const out = await createHold(db, owner, holdInput(serviceId, { location: "mobile", address: "1 Far Rd", zip: "90210" }));
    expect(!out.ok && out.errors.zip).toMatch(/outside our mobile service area/);
    const none = await createHold(db, owner, holdInput(serviceId, { location: "mobile", address: "1 Near Rd", zip: "" }));
    expect(!none.ok && none.errors.zip).toBeTruthy();
    const ok = await createHold(db, owner, holdInput(serviceId, { location: "mobile", address: "1 Near Rd", zip: "10002" }));
    expect(ok.ok).toBe(true);
    // Shop drop-off needs no ZIP.
    const shop = await createHold(db, owner, holdInput(serviceId, { location: "shop", startMin: min("13:00") }));
    expect(shop.ok).toBe(true);
  });

  it("mobile service can't be chosen when the business doesn't offer it", async () => {
    const { db, serviceId } = await setup();
    await setSetting(db, "mobileOffered", false);
    const { owner } = await customer(db, "nomobile@example.test");
    const h = await createHold(db, owner, holdInput(serviceId, { location: "mobile", address: "200 Sample Ave" }));
    expect(!h.ok && h.errors.location).toMatch(/isn't offered/);
  });

  it("TC-021: the hold lasts 10 minutes; at 9 min 30 s payment succeeds", async () => {
    const { db, serviceId } = await setup();
    const { owner: A } = await customer(db, "a@example.test");
    const { owner: B } = await customer(db, "b@example.test");
    const h = await createHold(db, A, holdInput(serviceId));
    expect(await isOffered(db, D, 600, 90, B.key), "B during the hold").toBe(false);
    expect(await isOffered(db, D, 600, 90, A.key), "A's own hold doesn't block A").toBe(true);
    advanceClock(9 * MINUTE + 30_000);
    const r = await pay(db, A, (h as { id: string }).id);
    expect(r.card).toMatchObject({ ok: true });
    expect((await completeCheckout(db, A, (h as { id: string }).id)).kind).toBe("booked");
    expect(await db.select().from(bookings)).toHaveLength(1);
  });

  it("TC-021: at 10 min 30 s the slot is released, A is sent back and no charge is made", async () => {
    const { db, serviceId } = await setup();
    const { owner: A } = await customer(db, "a@example.test");
    const { owner: B } = await customer(db, "b@example.test");
    const h = await createHold(db, A, holdInput(serviceId));
    const holdId = (h as { id: string }).id;
    // A opens the provider page in time but completes it at 10 min 30 s.
    const c = await startCheckout(db, A, holdId, { guest: null, saveCard: false });
    expect(c.ok).toBe(true);
    const session = (c as { redirect: string }).redirect.split("/pay/")[1];
    advanceClock(10 * MINUTE + 30_000);
    // Step 4: B sees 10:00 again.
    expect(await isOffered(db, D, 600, 90, B.key)).toBe(true);
    // The provider page has expired with the hold, so the card is not taken.
    const card = await submitFakeCard(db, session, { number: TEST_CARDS.success, expiry: "12 / 30", cvc: "987", saveCard: false });
    expect(card).toMatchObject({ ok: false, expired: true });
    expect((await completeCheckout(db, A, holdId)).kind).toBe("expired");
    expect(await db.select().from(bookings)).toHaveLength(0);
    expect(await db.select().from(payments)).toHaveLength(0);
    expect(await db.select().from(holds)).toHaveLength(0);
  });

  it("TC-021 (6a): an authorisation that arrives after the hold ran out is voided, never captured", async () => {
    const { db, serviceId } = await setup();
    const { owner: A } = await customer(db, "a@example.test");
    const h = await createHold(db, A, holdInput(serviceId));
    const holdId = (h as { id: string }).id;
    const r = await pay(db, A, holdId); // authorised at minute 0
    expect(r.card).toMatchObject({ ok: true });
    advanceClock(10 * MINUTE + 30_000); // returns late
    expect((await completeCheckout(db, A, holdId)).kind).toBe("expired");
    const [s] = await db.select().from(fakeProviderSessions);
    expect(s.status).toBe("voided");
    expect(await db.select().from(bookings)).toHaveLength(0);
    expect(await db.select().from(payments)).toHaveLength(0);
  });

  it("TC-022: two customers picking the same single-capacity slot at once get one hold between them", async () => {
    const { db, serviceId } = await setup();
    const { owner: A } = await customer(db, "a@example.test");
    const { owner: B } = await customer(db, "b@example.test");
    expect(await isOffered(db, D, min("14:00"), 90, A.key)).toBe(true);
    expect(await isOffered(db, D, min("14:00"), 90, B.key)).toBe(true);
    const [ra, rb] = await Promise.all([createHold(db, A, holdInput(serviceId, { startMin: min("14:00") })), createHold(db, B, holdInput(serviceId, { startMin: min("14:00") }))]);
    const results = [ra, rb];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const loser = results.find((r) => !r.ok)!;
    expect(!loser.ok && loser.errors.time).toBe("Sorry, that time is no longer available. Pick another time.");
    const winner = ra.ok ? A : B;
    const holdId = (results.find((r) => r.ok) as { id: string }).id;
    await pay(db, winner, holdId);
    await completeCheckout(db, winner, holdId);
    expect(await db.select().from(bookings).where(eq(bookings.date, D))).toHaveLength(1);
  });

  it("NFR-8: twenty simultaneous holds for one slot produce exactly one", async () => {
    const { db, serviceId } = await setup();
    const owners = await Promise.all(Array.from({ length: 20 }, (_, i) => customer(db, `race${i}@example.test`)));
    const rs = await Promise.all(owners.map(({ owner }) => createHold(db, owner, holdInput(serviceId, { startMin: min("14:00") }))));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(await db.select().from(holds)).toHaveLength(1);
  });

  it("TC-023: a declined card keeps the hold, and the success card then books with one $50 payment", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "decline@example.test");
    const h = await createHold(db, owner, holdInput(serviceId));
    const holdId = (h as { id: string }).id;
    const c = await startCheckout(db, owner, holdId, { guest: null, saveCard: false });
    const session = (c as { redirect: string }).redirect.split("/pay/")[1];
    const bad = await submitFakeCard(db, session, { number: TEST_CARDS.decline, expiry: "12 / 30", cvc: "987", saveCard: false });
    expect(bad).toEqual({ ok: false, error: "Your card was declined." });
    expect(await db.select().from(bookings)).toHaveLength(0);
    expect((await completeCheckout(db, owner, holdId)).kind).toBe("unpaid"); // back on the site: still held
    const { owner: other } = await customer(db, "other@example.test");
    expect(await isOffered(db, D, 600, 90, other.key)).toBe(false);
    const good = await submitFakeCard(db, session, { number: TEST_CARDS.success, expiry: "12 / 30", cvc: "987", saveCard: false });
    expect(good.ok).toBe(true);
    expect((await completeCheckout(db, owner, holdId)).kind).toBe("booked");
    const ps = await db.select().from(payments);
    expect(ps).toHaveLength(1);
    expect(ps[0].amountCents).toBe(5000);
    const [s] = await db.select().from(fakeProviderSessions);
    expect(s).toMatchObject({ declines: 1, status: "captured" });
  });

  it("the fake provider rejects bad card numbers, expired cards and bad codes", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "card@example.test");
    const h = await createHold(db, owner, holdInput(serviceId));
    const c = await startCheckout(db, owner, (h as { id: string }).id, { guest: null, saveCard: false });
    const session = (c as { redirect: string }).redirect.split("/pay/")[1];
    const t = (number: string, expiry = "12 / 30", cvc = "987") => submitFakeCard(db, session, { number, expiry, cvc, saveCard: false });
    expect(await t("4242424242424241")).toMatchObject({ error: "Your card number is invalid." });
    expect(await t(TEST_CARDS.success, "12 / 20")).toMatchObject({ error: "Your card has expired." });
    expect(await t(TEST_CARDS.success, "13 / 30")).toMatchObject({ error: "Enter the expiry as MM / YY." });
    expect(await t(TEST_CARDS.success, "12 / 30", "9")).toMatchObject({ error: "Your card's security code is invalid." });
    expect(luhnValid("4242424242424242")).toBe(true);
  });

  it("TC-024: a guest books without an account, then accepts the account offer", async () => {
    const { db, serviceId } = await setup();
    const g = guest("guestA");
    const h = await createHold(db, g, holdInput(serviceId, { make: "Toyota", model: "Camry", year: "" }));
    expect(h.ok).toBe(true);
    const holdId = (h as { id: string }).id;
    const full = { name: "Guest Tester", email: "guest01@example.test", phone: "+1 555 0101" };
    for (const missing of ["name", "email", "phone"] as const) {
      const r = await startCheckout(db, g, holdId, { guest: { ...full, [missing]: "" }, saveCard: false });
      expect(r.ok, missing).toBe(false);
      expect(!r.ok && r.errors[`guest${missing[0].toUpperCase()}${missing.slice(1)}`], missing).toBeTruthy();
    }
    const r = await pay(db, g, holdId, TEST_CARDS.success, full);
    expect(r.card).toMatchObject({ ok: true });
    const done = await completeCheckout(db, g, holdId);
    expect(done.kind).toBe("booked");
    const [b] = await db.select().from(bookings);
    expect(b).toMatchObject({ status: "booked", customerId: null, guestName: "Guest Tester", guestEmail: "guest01@example.test", guestPhone: "+1 555 0101", vehicleLabel: "Toyota Camry" });
    expect(await mailTo(db, "guest01@example.test", "booking_confirmation")).toHaveLength(1);
    // Another guest can't open this booking.
    expect(await getOwnBooking(db, guest("guestB"), b.id)).toBeNull();
    // Step 5: accept the offer and set the password from the emailed link.
    expect(await offerGuestAccount(db, g, b.id)).toBe("sent");
    const [mail] = await mailTo(db, "guest01@example.test", "guest_account");
    const token = linkToken(mail.body, "/set-password");
    expect((await resetPassword(db, token, "Tst-Passw0rd!91")).ok).toBe(true);
    const s = await signIn(db, { email: "guest01@example.test", password: "Tst-Passw0rd!91", ip: null });
    expect(s.ok).toBe(true);
    const [u] = await db.select().from(users).where(eq(users.email, "guest01@example.test"));
    expect(u).toMatchObject({ role: "customer", name: "Guest Tester" });
    expect((await listCustomerBookings(db, u.id)).map((x) => x.id)).toEqual([b.id]);
    expect((await nextAppointment(db, u.id))?.id).toBe(b.id);
  });

  it("FR-H13b: no account offer is made when the email already has an account", async () => {
    const { db, serviceId } = await setup();
    await customer(db, "taken@example.test");
    const g = guest("guestC");
    const h = await createHold(db, g, holdInput(serviceId));
    await pay(db, g, (h as { id: string }).id, TEST_CARDS.success, { name: "X", email: "taken@example.test", phone: "+1 555 0101" });
    await completeCheckout(db, g, (h as { id: string }).id);
    const [b] = await db.select().from(bookings);
    expect(await offerGuestAccount(db, g, b.id)).toBe("exists");
    expect(await mailTo(db, "taken@example.test", "guest_account")).toHaveLength(0);
    // ...nor for a staff member's email.
    await createVerifiedUser(db, { email: "crew@example.test", password: PW, role: "staff" });
    await db.update(bookings).set({ guestEmail: "crew@example.test" }).where(eq(bookings.id, b.id));
    expect(await offerGuestAccount(db, g, b.id)).toBe("exists");
    // The guest's bookings join an account only when its owner proves the email.
    await linkGuestBookings(db, (await db.select().from(users).where(eq(users.email, "taken@example.test")))[0].id, "nobody@example.test");
    expect((await db.select().from(bookings))[0].customerId).toBeNull();
  });

  it("TC-025: a reminder is sent 24 hours before (D-1 09:55 none, D-1 10:05 one)", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "cust01@example.test");
    const h = await createHold(db, owner, holdInput(serviceId));
    await pay(db, owner, (h as { id: string }).id);
    await completeCheckout(db, owner, (h as { id: string }).id);
    pinClock("2027-01-05T14:55:00Z"); // D-1 09:55 New York
    await runDueJobs(db);
    expect(await mailTo(db, "cust01@example.test", "booking_reminder")).toHaveLength(0);
    pinClock("2027-01-05T15:05:00Z"); // D-1 10:05
    await runDueJobs(db);
    const rem = await mailTo(db, "cust01@example.test", "booking_reminder");
    expect(rem).toHaveLength(1);
    expect(rem[0].body).toContain("10:00");
    await runDueJobs(db);
    expect(await mailTo(db, "cust01@example.test", "booking_reminder")).toHaveLength(1);
  });

  it("PT-03a: a customer with email notifications off gets no confirmation or reminder email", async () => {
    const { db, serviceId } = await setup();
    const { id, owner } = await customer(db, "quiet@example.test");
    await saveProfile(db, id, { name: "Quiet", phone: "", defaultAddress: "", notifyEmail: false, notifySms: false });
    const h = await createHold(db, owner, holdInput(serviceId));
    await pay(db, owner, (h as { id: string }).id);
    expect((await completeCheckout(db, owner, (h as { id: string }).id)).kind).toBe("booked");
    pinClock("2027-01-05T15:05:00Z");
    expect(await runDueJobs(db)).toBe(1); // the reminder job ran...
    expect(await mailTo(db, "quiet@example.test")).toHaveLength(0); // ...and sent nothing
  });

  it("the reminder skips a cancelled booking", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "cancelled@example.test");
    const h = await createHold(db, owner, holdInput(serviceId));
    await pay(db, owner, (h as { id: string }).id);
    await completeCheckout(db, owner, (h as { id: string }).id);
    await db.update(bookings).set({ status: "cancelled" });
    pinClock("2027-01-05T15:05:00Z");
    await runDueJobs(db);
    expect(await mailTo(db, "cancelled@example.test", "booking_reminder")).toHaveLength(0);
  });

  it("PT-05a: wizard notes are stored on the booking", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "notes@example.test");
    const h = await createHold(db, owner, holdInput(serviceId, { notes: "Gate code 4411, dog in yard" }));
    await pay(db, owner, (h as { id: string }).id);
    await completeCheckout(db, owner, (h as { id: string }).id);
    expect((await db.select().from(bookings))[0].notes).toBe("Gate code 4411, dog in yard");
  });

  it("D-24 / TC-041: 'save this card' stores only provider references, brand and last four; no card number or CVC anywhere", async () => {
    const { db, serviceId } = await setup();
    const { id, owner } = await customer(db, "save@example.test");
    const h = await createHold(db, owner, holdInput(serviceId));
    await pay(db, owner, (h as { id: string }).id, TEST_CARDS.success, null, true);
    await completeCheckout(db, owner, (h as { id: string }).id);
    const cards = await db.select().from(savedCards);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ userId: id, provider: "fake", brand: "visa", last4: "4242" });
    expect(cards[0].paymentMethodRef).toMatch(/^tok_/);
    const dump = JSON.stringify({
      bookings: await db.select().from(bookings),
      payments: await db.select().from(payments),
      cards,
      sessions: await db.select().from(fakeProviderSessions),
      holds: await db.select().from(holds),
    });
    expect(dump).not.toContain("4242424242424242");
    expect(dump).not.toMatch(/"cvc"|987"/);
  });

  it("guests can't save a card", async () => {
    const { db, serviceId } = await setup();
    const g = guest("guestD");
    const h = await createHold(db, g, holdInput(serviceId));
    await pay(db, g, (h as { id: string }).id, TEST_CARDS.success, { name: "G", email: "g@example.test", phone: "+1 555 0101" }, true);
    await completeCheckout(db, g, (h as { id: string }).id);
    expect(await db.select().from(savedCards)).toHaveLength(0);
  });

  it("TC-062: a price change doesn't alter an existing booking; a new booking uses the new price", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "b6@example.test");
    const h = await createHold(db, owner, holdInput(serviceId));
    await pay(db, owner, (h as { id: string }).id);
    await completeCheckout(db, owner, (h as { id: string }).id);
    await db.update(servicePrices).set({ priceCents: 9500 }).where(eq(servicePrices.serviceId, serviceId));
    const [b6] = await db.select().from(bookings);
    expect(b6.totalCents).toBe(8000);
    expect(b6.price.totalCents).toBe(8000);
    const { owner: o2 } = await customer(db, "new@example.test");
    const h2 = await createHold(db, o2, holdInput(serviceId, { startMin: min("13:00") }));
    const [row] = await db.select().from(holds).where(eq(holds.id, (h2 as { id: string }).id));
    expect(row.price.totalCents).toBe(9500);
  });

  it("TC-072 s3: a changed deposit setting applies to the next summary", async () => {
    const { db, serviceId } = await setup();
    await setSetting(db, "depositCents", 4000);
    const { owner } = await customer(db, "dep@example.test");
    const h = await createHold(db, owner, holdInput(serviceId));
    const [row] = await db.select().from(holds).where(eq(holds.id, (h as { id: string }).id));
    expect(row.price.depositCents).toBe(4000);
  });

  it("picking a new time releases the customer's earlier hold", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "move@example.test");
    await createHold(db, owner, holdInput(serviceId, { startMin: min("10:00") }));
    await createHold(db, owner, holdInput(serviceId, { startMin: min("13:00") }));
    const rows = await db.select().from(holds);
    expect(rows).toHaveLength(1);
    expect(rows[0].startMin).toBe(min("13:00"));
  });

  it("a customer can't book with another customer's vehicle, or a hidden one", async () => {
    const { db, serviceId } = await setup();
    const { id: a } = await customer(db, "owner@example.test");
    const { owner: b } = await customer(db, "thief@example.test");
    const v = await seedVehicle(db, a, { make: "Honda", model: "Civic", year: 2020, size: "sedan" });
    const r = await createHold(db, b, holdInput(serviceId, { vehicleId: v }));
    expect(!r.ok && r.errors.vehicle).toBeTruthy();
    expect(await getOwnBooking(db, b, "00000000-0000-0000-0000-000000000000")).toBeNull();
  });

  it("NFR-5c / D-10: the 11th hold attempt from one IP in an hour is refused", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "spam@example.test");
    for (let i = 0; i < 10; i++) {
      const r = await createHold(db, owner, holdInput(serviceId, { startMin: min("08:00") + (i % 4) * 120 }), "203.0.113.9");
      expect(r.ok, `attempt ${i + 1}`).toBe(true);
    }
    const r = await createHold(db, owner, holdInput(serviceId), "203.0.113.9");
    expect(!r.ok && r.errors.time).toMatch(/Too many booking attempts/);
    expect((await createHold(db, owner, holdInput(serviceId), "203.0.113.10")).ok, "another IP").toBe(true);
    advanceClock(61 * MINUTE);
    expect((await createHold(db, owner, holdInput(serviceId), "203.0.113.9")).ok, "after the lock").toBe(true);
  });
});

describe("D-15 vehicles with booking history", () => {
  it("removing a vehicle with history hides it; one without history is deleted", async () => {
    const { db, serviceId } = await setup();
    const { id } = await customer(db, "garage@example.test");
    const used = await seedVehicle(db, id, { make: "Honda", model: "Civic", year: 2020, size: "sedan" });
    const unused = await seedVehicle(db, id, { make: "Ford", model: "F-150", year: 2019, size: "truck" });
    await seedBooking(db, { customerId: id, serviceId, date: D, startMin: 600, vehicleId: used });
    expect(await removeVehicle(db, id, used)).toBe(true);
    expect(await removeVehicle(db, id, unused)).toBe(true);
    expect((await listVehicles(db, id)).map((v) => v.id)).toEqual([]);
    const rows = await db.select().from(vehicles);
    expect(rows.map((v) => v.id)).toEqual([used]);
    expect(rows[0].hiddenAt).not.toBeNull();
    // The booking still names the vehicle.
    expect((await db.select().from(bookings))[0].vehicleId).toBe(used);
  });
});

describe("FR-A16 booking settings", () => {
  const base = { businessName: "Test Detail Co", phone: "", address: "", mapLat: "", mapLng: "", mobileOffered: true, socialLinks: "", newLogoId: null, removeLogo: false };
  it("saves deposit, tax rate and service area", async () => {
    const db = await getDb();
    const r = await saveBusiness(db, { ...base, deposit: "40", taxRate: "8.25", serviceAreaZips: "10001, 10002\nsw1a 1aa" });
    expect(r.ok).toBe(true);
    expect(await getSetting(db, "depositCents")).toBe(4000);
    expect(await getSetting(db, "taxRateBps")).toBe(825);
    expect(await getSetting(db, "serviceAreaZips")).toEqual(["10001", "10002", "SW1A 1AA"]);
  });
  it("rejects bad values and keeps the old ones", async () => {
    const db = await getDb();
    const r = await saveBusiness(db, { ...base, deposit: "-5", taxRate: "31", serviceAreaZips: "10001, <script>" });
    expect(r.ok).toBe(false);
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(["deposit", "serviceAreaZips", "taxRate"]);
    expect(await getSetting(db, "depositCents")).toBe(5000);
  });
  it("parses amounts", () => {
    expect([parseDollars("50"), parseDollars("$49.5"), parseDollars("0"), parseDollars("1.234"), parseDollars("abc")]).toEqual([5000, 4950, 0, null, null]);
    expect([parsePercentBps("8.25"), parsePercentBps("0"), parsePercentBps("30"), parsePercentBps("30.01"), parsePercentBps("7%")]).toEqual([825, 0, 3000, null, 700]);
  });
});

describe("Phase 4 review fixes", () => {
  it("L-1: pressing Pay again cancels the earlier payment page, so it can't leave a hanging authorisation", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "l1@example.test");
    const h = await createHold(db, owner, holdInput(serviceId));
    const holdId = (h as { id: string }).id;
    const first = await startCheckout(db, owner, holdId, { guest: null, saveCard: false });
    const firstSession = (first as { redirect: string }).redirect.split("/pay/")[1];
    const second = await startCheckout(db, owner, holdId, { guest: null, saveCard: false });
    const secondSession = (second as { redirect: string }).redirect.split("/pay/")[1];
    const stale = await submitFakeCard(db, firstSession, { number: TEST_CARDS.success, expiry: "12 / 30", cvc: "987", saveCard: false });
    expect(stale.ok).toBe(false);
    const [s1] = await db.select().from(fakeProviderSessions).where(eq(fakeProviderSessions.id, firstSession));
    expect(s1.status).toBe("voided");
    expect((await submitFakeCard(db, secondSession, { number: TEST_CARDS.success, expiry: "12 / 30", cvc: "987", saveCard: false })).ok).toBe(true);
    expect((await completeCheckout(db, owner, holdId)).kind).toBe("booked");
    expect(await db.select().from(payments)).toHaveLength(1);
  });

  it("L-2: two simultaneous returns both land on the booking", async () => {
    const { db, serviceId } = await setup();
    const { owner } = await customer(db, "l2@example.test");
    const h = await createHold(db, owner, holdInput(serviceId));
    const holdId = (h as { id: string }).id;
    await pay(db, owner, holdId);
    const rs = await Promise.all([completeCheckout(db, owner, holdId), completeCheckout(db, owner, holdId)]);
    expect(rs.map((r) => r.kind)).toEqual(["booked", "booked"]);
    expect(await db.select().from(bookings)).toHaveLength(1);
    expect(await db.select().from(payments)).toHaveLength(1);
  });

  it("L-3: an unfinished guest account offer doesn't count as an existing account", async () => {
    const { db, serviceId } = await setup();
    const g = guest("guestL3");
    const h = await createHold(db, g, holdInput(serviceId));
    await pay(db, g, (h as { id: string }).id, TEST_CARDS.success, { name: "G", email: "l3@example.test", phone: "+1 555 0101" });
    await completeCheckout(db, g, (h as { id: string }).id);
    const [b] = await db.select().from(bookings);
    const { accountExists } = await import("@/server/booking/service");
    expect(await offerGuestAccount(db, g, b.id)).toBe("sent");
    expect(await accountExists(db, "l3@example.test")).toBe(false); // offer not finished
    expect(await offerGuestAccount(db, g, b.id)).toBe("sent"); // can be sent again
    await customer(db, "real@example.test");
    expect(await accountExists(db, "real@example.test")).toBe(true);
  });

  it("L-4: expired holds (with guest details) and dead payment pages are purged after an hour", async () => {
    const { db, serviceId } = await setup();
    const g = guest("guestL4");
    const h = await createHold(db, g, holdInput(serviceId));
    await startCheckout(db, g, (h as { id: string }).id, { guest: { name: "G", email: "l4@example.test", phone: "+1 555 0101" }, saveCard: false });
    const { purgeOldHolds } = await import("@/server/booking/service");
    await purgeOldHolds(db);
    expect(await db.select().from(holds)).toHaveLength(1); // still live
    advanceClock(71 * MINUTE);
    await purgeOldHolds(db);
    expect(await db.select().from(holds)).toHaveLength(0);
    expect(await db.select().from(fakeProviderSessions)).toHaveLength(0);
  });
});
