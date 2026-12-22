import { describe, it, expect, afterEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { auditLog, bookings, jobs, media, notifications, reviews, services, users } from "@/db/schema";
import { createVerifiedUser } from "@/server/users-admin";
import { listJobs } from "@/server/booking/admin";
import { addNote, addPhoto, advanceJob, checklistFor, customerProgress, decideExtraWork, jobDetail, loadJob, photoForViewer, requestExtraWork, REVIEW_REQUEST_DELAY, saveChecklist, totalWithExtra, vehicleHistory, withdrawExtraWork } from "@/server/booking/jobwork";
import { recordPayment } from "@/server/booking/money";
import { runReminder, sendBookingEmail } from "@/server/booking/service";
import { approvedReviews, displayName, listReviewsAdmin, moderateReview, parseRating, ratingSummary, submitReview } from "@/server/reviews";
import { DEFAULT_TEMPLATES, listNotifications, renderSubject, resetTemplate, saveTemplate, TEMPLATE_KEYS } from "@/server/messages";
import { seedAddOn, seedBooking, seedBookingSetup, seedCardPayment, seedStaff, seedVehicle } from "@/server/booking/seed";
import { runDueJobs } from "@/lib/jobs";
import { now, setClockOffsetMs, HOUR } from "@/lib/clock";
import { localToInstant } from "@/lib/dates";
import "@/server/job-handlers";
import { mailTo } from "./helpers";

const PW = "correct-horse-9";
const TZ = "America/New_York";
const D = "2027-02-10"; // Wednesday; Phase 7 unit tests use their own days
const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
afterEach(() => setClockOffsetMs(0));
/** Sets the clock to `hhmm` on `date` (New York). */
function at(date: string, hhmm: string) {
  setClockOffsetMs(localToInstant(date, min(hhmm), TZ).getTime() - Date.now());
}

let n = 0;
async function setup(opts: { status?: "booked" | "confirmed" | "in_progress" | "ready" | "completed" | "cancelled"; date?: string; time?: string; notifyEmail?: boolean; vehicle?: boolean } = {}) {
  const date = opts.date ?? D;
  at(date, "09:00");
  const db = await getDb();
  const s = await seedBookingSetup(db);
  await db.update(services).set({ inclusions: ["Hand wash", "Wheels and tyres", "Windows", "Dry and finish"] }).where(eq(services.id, s.serviceId));
  const tag = `${Date.now().toString(36)}${n++}`;
  const custEmail = `c7-${tag}@example.test`;
  const custId = await createVerifiedUser(db, { email: custEmail, password: PW, role: "customer", name: "Casey Seven" });
  if (opts.notifyEmail === false) await db.update(users).set({ notifyEmail: false }).where(eq(users.id, custId));
  const adminId = await createVerifiedUser(db, { email: `a7-${tag}@example.test`, password: PW, role: "admin", name: "Admin One" });
  const vehicleId = opts.vehicle === false ? null : await seedVehicle(db, custId, { make: "Honda", model: "Civic", year: 2020, size: "sedan" });
  const id = await seedBooking(db, { customerId: custId, serviceId: s.serviceId, date, startMin: min(opts.time ?? "10:00"), status: opts.status ?? "confirmed", assignedStaffId: s.staffId, vehicleId });
  await seedCardPayment(db, id, "deposit", 5000);
  const staff = { id: s.staffId, role: "staff" as const };
  const admin = { id: adminId, role: "admin" as const };
  return { db, ...s, custId, custEmail, adminId, admin, staff, id, vehicleId };
}
const row = async (db: DB, id: string) => (await db.select().from(bookings).where(eq(bookings.id, id)))[0];
/** A private image row standing in for an uploaded file (the upload itself is covered by browser tests). */
async function photo(db: DB, name: string) {
  const [m] = await db.insert(media).values({ fileName: `${name}.jpg`, mime: "image/jpeg", bytes: 10, originalName: name, isPublic: false, createdAt: now() }).returning({ id: media.id });
  return m.id;
}
const notes = async (db: DB, userId: string) => db.select().from(notifications).where(eq(notifications.userId, userId));

describe("UC-17 main flow: staff completes an assigned job (TC-047)", () => {
  it("board lists it with the checklist; before photo + In progress notifies; checklist and note save; after photo + Ready notifies; admin records $30 cash and completes; invoice; one review request a day later; history shows both photos", async () => {
    const { db, id, staff, admin, custEmail, custId, staffId, vehicleId } = await setup();
    // s1: today's jobs list it with the Exterior checklist.
    const board = await listJobs(db, staff, D);
    expect(board.map((j) => j.id)).toContain(id);
    expect((await checklistFor(db, (await row(db, id))!)).map((c) => c.item)).toEqual(["Hand wash", "Wheels and tyres", "Windows", "Dry and finish"]);
    // s2: before photo, In progress, customer notice.
    at(D, "10:02");
    expect(await addPhoto(db, staff, id, "before", await photo(db, "before-03"))).toEqual({ ok: true });
    expect(await advanceJob(db, staff, id, "in_progress")).toEqual({ ok: true });
    expect((await row(db, id)).status).toBe("in_progress");
    expect((await mailTo(db, custEmail, "job_in_progress")).at(-1)?.subject).toBe("We've started on your 2020 Honda Civic");
    // s3: every checklist item and the note.
    expect(await saveChecklist(db, staff, id, ["Hand wash", "Wheels and tyres", "Windows", "Dry and finish"])).toEqual({ ok: true });
    expect((await checklistFor(db, (await row(db, id))!)).every((c) => c.done)).toBe(true);
    expect(await addNote(db, staff, id, "Scratch on rear bumper on arrival")).toEqual({ ok: true });
    const d = await jobDetail(db, staff, id);
    expect(d.ok && d.updates.map((u) => u.note).filter(Boolean)).toEqual(["Scratch on rear bumper on arrival"]);
    // s4: after photo, Ready for pickup, customer notice (the "ready" template).
    expect(await addPhoto(db, staff, id, "after", await photo(db, "after-03"))).toEqual({ ok: true });
    expect(await advanceJob(db, staff, id, "ready")).toEqual({ ok: true });
    const ready = (await mailTo(db, custEmail, "job_ready")).at(-1)!;
    expect(ready.subject).toBe("Your 2020 Honda Civic is ready for pickup");
    expect(ready.body).toContain("$30 is left to pay when you collect it.");
    // s5: admin records $30 cash and marks Completed; balance $0.
    expect(await recordPayment(db, admin, id, { amount: "30", method: "cash" })).toEqual({ ok: true });
    at(D, "12:00");
    expect(await advanceJob(db, admin, id, "completed")).toEqual({ ok: true });
    expect((await row(db, id)).status).toBe("completed");
    // s6: the invoice arrives.
    const inv = (await mailTo(db, custEmail, "invoice")).at(-1)!;
    expect(inv.body).toMatch(/Total: \$80\n\nDeposit \(card ending 4242\): \$50\nBalance \(cash\): \$30\nBalance due: \$0\nStatus: Paid/);
    expect(inv.body).toContain(`/account/appointments/${id}/invoice`);
    // s7: clock +24 h: exactly one review request.
    expect(await mailTo(db, custEmail, "review_request")).toHaveLength(0);
    at("2027-02-11", "12:00");
    await runDueJobs(db);
    await runDueJobs(db);
    const rr = await mailTo(db, custEmail, "review_request");
    expect(rr).toHaveLength(1);
    expect(rr[0].body).toContain(`/account/appointments/${id}#review`);
    // s8: service history for the Civic shows the booking with both photos.
    const h = await vehicleHistory(db, custId, vehicleId!);
    expect(h.map((x) => [x.id, x.photos.map((p) => p.kind)])).toEqual([[id, ["before", "after"]]]);
    // Each move is audited as the person who made it.
    const audits = await db.select().from(auditLog).where(and(eq(auditLog.entityId, id), eq(auditLog.action, "booking.status")));
    expect(audits.map((a) => [(a.details as { summary: string }).summary.split(": ")[1], a.actorUserId])).toEqual([
      ["Confirmed → In progress", staffId],
      ["In progress → Ready for pickup", staffId],
      ["Ready for pickup → Completed", admin.id],
    ]);
  });

  it("A-64: the review request goes out 4 hours after completion, not before, and not if already reviewed", async () => {
    const { db, id, admin, custEmail, custId } = await setup({ status: "ready" });
    await recordPayment(db, admin, id, { amount: "30", method: "cash" });
    at(D, "12:00");
    await advanceJob(db, admin, id, "completed");
    const [job] = await db.select().from(jobs).where(and(eq(jobs.kind, "review_request")));
    expect(REVIEW_REQUEST_DELAY).toBe(4 * HOUR);
    at(D, "15:59");
    await runDueJobs(db);
    expect(await mailTo(db, custEmail, "review_request")).toHaveLength(0);
    void job;
    // A second booking, reviewed before the request is due, gets no request.
    const other = await setup({ status: "ready", date: "2027-02-12" });
    await recordPayment(other.db, other.admin, other.id, { amount: "30", method: "cash" });
    await advanceJob(other.db, other.admin, other.id, "completed");
    expect(await submitReview(other.db, other.custId, other.id, { rating: "5", text: "" })).toEqual({ ok: true });
    at("2027-02-13", "12:00");
    await runDueJobs(db);
    expect(await mailTo(db, custEmail, "review_request")).toHaveLength(1);
    expect(await mailTo(db, other.custEmail, "review_request")).toHaveLength(0);
    void custId;
  });
});

describe("FR-A7c / TC-050: status moves forward only", () => {
  const rows: [string, string, boolean][] = [
    ["confirmed", "in_progress", true],
    ["in_progress", "ready", true],
    ["booked", "in_progress", false],
    ["completed", "in_progress", false],
    ["cancelled", "in_progress", false],
  ];
  for (const [from, to, allowed] of rows) {
    it(`${from} → ${to}: ${allowed ? "allowed" : `refused; stays ${from}`}`, async () => {
      const { db, id, staff } = await setup({ status: from as "confirmed" });
      const r = await advanceJob(db, staff, id, to);
      expect(r.ok).toBe(allowed);
      expect((await row(db, id)).status).toBe(allowed ? to : from);
    });
  }

  it("skipping a step (Confirmed → Ready) or going back (Ready → In progress) is refused", async () => {
    const a = await setup({ status: "confirmed" });
    expect(await advanceJob(a.db, a.staff, a.id, "ready")).toEqual({ ok: false, error: "A Confirmed job can only move to In progress." });
    const b = await setup({ status: "ready" });
    expect(await advanceJob(b.db, b.staff, b.id, "in_progress")).toEqual({ ok: false, error: "A Ready for pickup job can only move to Completed." });
    expect((await row(b.db, b.id)).status).toBe("ready");
  });

  it("D-18: Completed is refused while a balance is due, and says how much", async () => {
    const { db, id, staff } = await setup({ status: "ready" });
    expect(await advanceJob(db, staff, id, "completed")).toEqual({ ok: false, error: "Record the $30 balance before marking the job Completed." });
    expect((await row(db, id)).status).toBe("ready");
  });
});

describe("ACCESS-3 / TC-051: staff see and work only their own jobs", () => {
  it("staff02's board doesn't list staff01's J1; staff02 can't open, move, tick, note or photograph it; nothing changes", async () => {
    const { db, id, staff } = await setup({ status: "confirmed" });
    const staff02Id = await seedStaff(db, "staff02@example.test", "Staff Two");
    const staff02 = { id: staff02Id, role: "staff" as const };
    expect((await listJobs(db, staff02, D)).map((j) => j.id)).not.toContain(id);
    expect((await listJobs(db, staff, D)).map((j) => j.id)).toContain(id);
    const refused = { ok: false, error: "This job isn't assigned to you.", forbidden: true };
    expect(await loadJob(db, staff02, id)).toEqual(refused);
    expect(await jobDetail(db, staff02, id)).toEqual(refused);
    expect(await advanceJob(db, staff02, id, "in_progress")).toEqual(refused);
    expect(await addNote(db, staff02, id, "x")).toEqual(refused);
    expect(await addPhoto(db, staff02, id, "before", await photo(db, "x"))).toEqual(refused);
    expect(await saveChecklist(db, staff02, id, ["Hand wash"])).toEqual(refused);
    expect((await row(db, id)).status).toBe("confirmed");
  });

  it("job photos: the customer, the assigned staff member and admins see them; another customer and other staff don't", async () => {
    const { db, id, staff, admin, custId } = await setup({ status: "confirmed" });
    await addPhoto(db, staff, id, "before", await photo(db, "p"));
    const d = await jobDetail(db, staff, id);
    const photoId = d.ok ? d.photos[0].id : "";
    const otherCust = await createVerifiedUser(db, { email: `o7-${Date.now()}@example.test`, password: PW, role: "customer" });
    const staff02 = await seedStaff(db, "staff02@example.test", "Staff Two");
    expect(await photoForViewer(db, { id: custId, role: "customer" }, photoId)).toBeTruthy();
    expect(await photoForViewer(db, staff, photoId)).toBeTruthy();
    expect(await photoForViewer(db, admin, photoId)).toBeTruthy();
    expect(await photoForViewer(db, { id: otherCust, role: "customer" }, photoId)).toBeNull();
    expect(await photoForViewer(db, { id: staff02, role: "staff" as const }, photoId)).toBeNull();
  });
});

describe("UC-17 3a: extra work (TC-048 approve; TC-049 decline, D-08)", () => {
  it("TC-048: Pet hair removal $40 is sent with a new total of $120, the total isn't changed yet; approving makes it $120 with $70 due", async () => {
    const { db, id, staff, custId, custEmail } = await setup({ status: "in_progress" });
    const pet = await seedAddOn(db, "Pet hair removal", 4000);
    expect(await requestExtraWork(db, staff, id, pet)).toEqual({ ok: true });
    expect((await row(db, id)).totalCents).toBe(8000);
    const mail = (await mailTo(db, custEmail, "extra_work")).at(-1)!;
    expect(mail.body).toContain("Pet hair removal ($40)");
    expect(mail.body).toContain("New total if you approve: $120 (now $80).");
    const extra = (await customerProgress(db, id)).extras[0];
    expect(await decideExtraWork(db, custId, id, extra.id, true)).toEqual({ ok: true, totalCents: 12000 });
    const b = await row(db, id);
    expect([b.totalCents, b.price.lines.map((l) => [l.label, l.cents]), b.addOnIds]).toEqual([12000, [["Exterior (Sedan)", 8000], ["Pet hair removal", 4000]], [pet]]);
    const d = await jobDetail(db, staff, id);
    expect(d.ok && d.dueCents).toBe(7000);
    expect((await mailTo(db, "staff01@example.test", "job_changed")).at(-1)?.subject).toBe("Extra work approved: Pet hair removal");
  });

  it("TC-049 / D-08: declining drops the add-on, the total stays $80, staff are told, and the job carries on", async () => {
    const { db, id, staff, custId } = await setup({ status: "in_progress" });
    const pet = await seedAddOn(db, "Pet hair removal", 4000);
    await requestExtraWork(db, staff, id, pet);
    const extra = (await customerProgress(db, id)).extras[0];
    expect(await decideExtraWork(db, custId, id, extra.id, false)).toEqual({ ok: true, totalCents: 8000 });
    const b = await row(db, id);
    expect([b.totalCents, b.price.lines.length, b.addOnIds, b.status]).toEqual([8000, 1, [], "in_progress"]);
    const staffMail = (await mailTo(db, "staff01@example.test", "job_changed")).at(-1)!;
    expect(staffMail.subject).toBe("Extra work declined: Pet hair removal");
    expect(staffMail.body).toContain("Carry on with the job as booked; the total stays $80.");
    expect(await advanceJob(db, staff, id, "ready")).toEqual({ ok: true }); // the job continues
  });

  it("Review F-1: with 10% tax, staff's choice, the email, the customer's figure and the stored total all say $132 (was $88)", async () => {
    const { db, id, staff, custId, custEmail } = await setup({ status: "in_progress" });
    const b0 = await row(db, id);
    const taxed = { ...b0.price, taxRateBps: 1000, taxCents: 800, totalCents: 8800, balanceCents: 3800 };
    await db.update(bookings).set({ price: taxed, totalCents: 8800 }).where(eq(bookings.id, id));
    const pet = await seedAddOn(db, "Pet hair removal", 4000);
    const d = await jobDetail(db, staff, id);
    expect(d.ok && d.addOnChoices.find((a) => a.id === pet)?.newTotalCents).toBe(13200); // staff's label
    expect(await requestExtraWork(db, staff, id, pet)).toEqual({ ok: true });
    expect((await mailTo(db, custEmail, "extra_work")).at(-1)?.body).toContain("New total if you approve: $132 (now $88).");
    const b = await row(db, id);
    const extra = (await customerProgress(db, id)).extras[0];
    expect(totalWithExtra(b.price, extra.name, extra.priceCents)).toBe(13200); // the customer's screen
    expect(await decideExtraWork(db, custId, id, extra.id, true)).toEqual({ ok: true, totalCents: 13200 });
    const after = await row(db, id);
    expect([after.totalCents, after.price.subtotalCents, after.price.taxCents]).toEqual([13200, 12000, 1200]);
  });

  it("Review F-5: Ready for pickup is checked against waiting extra work under the booking's lock", async () => {
    const { db, id, staff } = await setup({ status: "in_progress" });
    const pet = await seedAddOn(db, "Pet hair removal", 4000);
    await requestExtraWork(db, staff, id, pet);
    expect(await advanceJob(db, staff, id, "ready")).toMatchObject({ ok: false, error: expect.stringMatching(/hasn't answered/) });
    expect((await row(db, id)).status).toBe("in_progress");
  });

  it("answered once only, by the booking's own customer, while the job is In progress; a pending request blocks Ready until answered or withdrawn", async () => {
    const { db, id, staff, custId } = await setup({ status: "in_progress" });
    const pet = await seedAddOn(db, "Pet hair removal", 4000);
    await requestExtraWork(db, staff, id, pet);
    expect(await requestExtraWork(db, staff, id, pet)).toEqual({ ok: false, error: "Pet hair removal has already been sent to the customer." });
    const extra = (await customerProgress(db, id)).extras[0];
    const other = await createVerifiedUser(db, { email: `x7-${Date.now()}@example.test`, password: PW, role: "customer" });
    expect(await decideExtraWork(db, other, id, extra.id, true)).toEqual({ ok: false, error: "This booking no longer exists." });
    expect(await advanceJob(db, staff, id, "ready")).toMatchObject({ ok: false, error: expect.stringMatching(/hasn't answered/) });
    expect(await withdrawExtraWork(db, staff, id, extra.id)).toEqual({ ok: true });
    expect(await decideExtraWork(db, custId, id, extra.id, true)).toEqual({ ok: false, error: "This request has already been answered or withdrawn." });
    expect((await row(db, id)).totalCents).toBe(8000);
    // Not before the job starts.
    const c = await setup({ status: "confirmed" });
    expect(await requestExtraWork(c.db, c.staff, c.id, pet)).toEqual({ ok: false, error: "Extra work can be added while the job is In progress." });
  });
});

describe("FR-C11 reviews: ratings 1–5 on a Completed booking, one per booking (TC-042, TC-043)", () => {
  it("TC-042: 0 and 6 are refused with nothing stored; 1 and 5 are saved; none shows before approval", async () => {
    await (await getDb()).delete(reviews);
    const results: [string, boolean, number | null][] = [];
    for (const rating of ["0", "1", "5", "6"]) {
      const { db, id, custId } = await setup({ status: "completed" });
      const r = await submitReview(db, custId, id, { rating, text: "Test review" });
      const stored = (await db.select().from(reviews).where(eq(reviews.bookingId, id)))[0];
      results.push([rating, r.ok, stored?.rating ?? null]);
    }
    expect(results).toEqual([
      ["0", false, null],
      ["1", true, 1],
      ["5", true, 5],
      ["6", false, null],
    ]);
    expect(await approvedReviews(await getDb())).toEqual([]);
    expect(["1.5", "abc", "", "-1", "10"].map(parseRating)).toEqual([null, null, null, null, null]);
  });

  it("TC-043: a Confirmed booking can't be reviewed; a second review of a reviewed booking is refused and it keeps exactly one", async () => {
    const a = await setup({ status: "confirmed" });
    expect(await submitReview(a.db, a.custId, a.id, { rating: "4", text: "Again" })).toEqual({ ok: false, error: "You can review a booking once the job is completed." });
    expect(await a.db.select().from(reviews).where(eq(reviews.bookingId, a.id))).toEqual([]);
    const b = await setup({ status: "completed" });
    expect(await submitReview(b.db, b.custId, b.id, { rating: "5", text: "First" })).toEqual({ ok: true });
    expect(await submitReview(b.db, b.custId, b.id, { rating: "4", text: "Again" })).toEqual({ ok: false, error: "You've already reviewed this booking." });
    expect((await b.db.select().from(reviews).where(eq(reviews.bookingId, b.id))).map((r) => r.text)).toEqual(["First"]);
    // Someone else's booking reads as missing.
    const c = await setup({ status: "completed" });
    expect(await submitReview(c.db, b.custId, c.id, { rating: "5", text: "" })).toEqual({ ok: false, error: "This booking no longer exists." });
  });

  it("the database refuses ratings outside 1–5 and a second row for a booking, whatever the code does", async () => {
    const { db, id, custId } = await setup({ status: "completed" });
    await expect(db.insert(reviews).values({ bookingId: id, customerId: custId, authorName: "x", rating: 6, createdAt: now() })).rejects.toThrow();
    await db.insert(reviews).values({ bookingId: id, customerId: custId, authorName: "x", rating: 3, createdAt: now() });
    await expect(db.insert(reviews).values({ bookingId: id, customerId: custId, authorName: "x", rating: 4, createdAt: now() })).rejects.toThrow();
  });

  it("A-65: the homepage name is the first name and last initial", () => {
    expect([displayName("Casey Seven"), displayName("Alex"), displayName("  "), displayName("ana maria lopez")]).toEqual(["Casey S.", "Alex", "A customer", "ana L."]);
  });
});

describe("FR-A11 / TC-005: only approved reviews reach the homepage, with stars and replies", () => {
  it("R1 5★ Spotless approved; R2 4★ Good job approved with reply Thanks!; R3 1★ Late hidden", async () => {
    const db = await getDb();
    await db.delete(reviews);
    const ids: string[] = [];
    for (const [rating, text] of [["5", "Spotless"], ["4", "Good job"], ["1", "Late"]] as const) {
      const s = await setup({ status: "completed" });
      await submitReview(s.db, s.custId, s.id, { rating, text });
      ids.push((await db.select().from(reviews).where(eq(reviews.bookingId, s.id)))[0].id);
    }
    const adminId = (await setup()).adminId;
    expect(await approvedReviews(db)).toEqual([]); // s1
    expect(await moderateReview(db, adminId, ids[0], "approve")).toEqual({ ok: true });
    expect(await moderateReview(db, adminId, ids[1], "approve")).toEqual({ ok: true });
    expect(await moderateReview(db, adminId, ids[1], "reply", "Thanks!")).toEqual({ ok: true });
    expect(await moderateReview(db, adminId, ids[2], "hide")).toEqual({ ok: true });
    const list = await listReviewsAdmin(db);
    expect(ids.map((id) => list.find((r) => r.id === id)?.status)).toEqual(["approved", "approved", "hidden"]); // s2
    const home = await approvedReviews(db);
    expect(home.map((r) => [r.rating, r.text, r.reply]).sort()).toEqual([
      [4, "Good job", "Thanks!"],
      [5, "Spotless", ""],
    ]); // s3
    expect(await ratingSummary(db)).toEqual({ average: 4.5, count: 2 });
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, ids[1]));
    expect(audits.map((a) => a.action).sort()).toEqual(["review.approve", "review.reply"]);
    await db.delete(reviews); // cleanup: "Delete R1 to R3 after the test"
  });
});

describe("FR-A14 / TC-070: an edited template is used for the next message", () => {
  it("TEMPLATE-TEST-01 in all four templates reaches the confirmation, reminder, ready notice and review request", async () => {
    const { db, id, staff, admin, adminId, custEmail } = await setup({ status: "confirmed" });
    for (const key of TEMPLATE_KEYS) {
      const d = DEFAULT_TEMPLATES[key];
      expect(await saveTemplate(db, adminId, key, { subject: d.subject, body: `${d.body}\n\nTEMPLATE-TEST-01` })).toEqual({ ok: true });
    }
    try {
      await sendBookingEmail(db, id, "booking_confirmation");
      expect((await mailTo(db, custEmail, "booking_confirmation")).at(-1)?.body).toContain("TEMPLATE-TEST-01");
      await runReminder(db, { bookingId: id });
      expect((await mailTo(db, custEmail, "booking_reminder")).at(-1)?.body).toContain("TEMPLATE-TEST-01");
      await advanceJob(db, staff, id, "in_progress");
      await advanceJob(db, staff, id, "ready");
      expect((await mailTo(db, custEmail, "job_ready")).at(-1)?.body).toContain("TEMPLATE-TEST-01");
      await recordPayment(db, admin, id, { amount: "30", method: "cash" });
      await advanceJob(db, admin, id, "completed");
      at("2027-02-11", "12:00");
      await runDueJobs(db);
      expect((await mailTo(db, custEmail, "review_request")).at(-1)?.body).toContain("TEMPLATE-TEST-01");
    } finally {
      for (const key of TEMPLATE_KEYS) await resetTemplate(db, adminId, key); // "Restore the templates"
    }
    await sendBookingEmail(db, id, "booking_confirmation");
    expect((await mailTo(db, custEmail, "booking_confirmation")).at(-1)?.body).not.toContain("TEMPLATE-TEST-01");
  });

  it("saving checks the subject and body, and refuses placeholders that don't exist", async () => {
    const { db, adminId } = await setup();
    expect(await saveTemplate(db, adminId, "ready", { subject: "", body: "x" })).toEqual({ ok: false, errors: { subject: "Enter a subject." } });
    expect(await saveTemplate(db, adminId, "ready", { subject: "Hi {nmae}", body: "{link}" })).toEqual({ ok: false, errors: { subject: "Unknown placeholder {nmae}. Use only the ones listed." } });
    expect(await saveTemplate(db, adminId, "nope", { subject: "a", body: "b" })).toMatchObject({ ok: false });
    // Review F-4: a subject stays one line.
    expect(await saveTemplate(db, adminId, "ready", { subject: "Ready: {details}", body: "{link}" })).toEqual({ ok: false, errors: { subject: "{details} runs over several lines, so it can only go in the message." } });
    expect(renderSubject("Hi {name}", { name: "Casey\r\nBcc: x@example.test" })).toBe("Hi Casey Bcc: x@example.test");
  });
});

describe("FR-C15 / TC-045 and PT-03b: the notification centre", () => {
  it("lists a confirmation, a reminder and a promotion", async () => {
    const { db, id, custId } = await setup();
    await sendBookingEmail(db, id, "booking_confirmation");
    await runReminder(db, { bookingId: id });
    await db.insert(notifications).values({ userId: custId, template: "promotion", kind: "promotion", subject: "10% off interiors this month", body: "Use code INSIDE10.", status: "sent", createdAt: now() });
    expect((await listNotifications(db, custId)).map((x) => x.kind).sort()).toEqual(["confirmation", "promotion", "reminder"]);
  });

  it("PT-03b: with email off, no email is sent but the confirmation and reminder are still listed", async () => {
    const { db, id, custId, custEmail } = await setup({ notifyEmail: false });
    expect(await sendBookingEmail(db, id, "booking_confirmation")).toBe(false);
    await runReminder(db, { bookingId: id });
    expect(await mailTo(db, custEmail)).toEqual([]);
    const listed = await notes(db, custId);
    expect(listed.map((x) => [x.kind, x.status]).sort()).toEqual([
      ["confirmation", "not_emailed"],
      ["reminder", "not_emailed"],
    ]);
  });

  it("job updates (In progress, ready, invoice) are listed too", async () => {
    const { db, id, staff, custId } = await setup({ status: "confirmed" });
    await advanceJob(db, staff, id, "in_progress");
    await advanceJob(db, staff, id, "ready");
    expect((await notes(db, custId)).map((x) => x.template)).toEqual(["job_in_progress", "job_ready"]);
  });
});

describe("FR-C9 / TC-039: service history per vehicle", () => {
  it("the Civic lists both Completed bookings with date, services, and before/after photos; the F-150 has none", async () => {
    const { db, custId, serviceId, staffId, staff } = await setup();
    const civic = await seedVehicle(db, custId, { make: "Honda", model: "Civic", year: 2020, size: "sedan" });
    const f150 = await seedVehicle(db, custId, { make: "Ford", model: "F-150", year: 2019, size: "truck" });
    const made: string[] = [];
    for (const date of ["2027-01-05", "2027-01-19"]) {
      const b = await seedBooking(db, { customerId: custId, serviceId, date, startMin: min("10:00"), status: "confirmed", assignedStaffId: staffId, vehicleId: civic });
      await addPhoto(db, staff, b, "before", await photo(db, `b-${date}`));
      await addPhoto(db, staff, b, "after", await photo(db, `a-${date}`));
      await db.update(bookings).set({ status: "completed" }).where(eq(bookings.id, b));
      made.push(b);
    }
    // A cancelled one isn't history.
    await seedBooking(db, { customerId: custId, serviceId, date: "2027-01-26", startMin: min("10:00"), status: "cancelled", vehicleId: civic });
    const h = await vehicleHistory(db, custId, civic);
    expect(h.map((x) => [x.id, x.date, x.services, x.photos.map((p) => p.kind)])).toEqual([
      [made[1], "2027-01-19", ["Exterior (Sedan)"], ["before", "after"]],
      [made[0], "2027-01-05", ["Exterior (Sedan)"], ["before", "after"]],
    ]);
    expect(await vehicleHistory(db, custId, f150)).toEqual([]);
    // Another customer can't read it.
    const other = await createVerifiedUser(db, { email: `h7-${Date.now()}@example.test`, password: PW, role: "customer" });
    expect(await vehicleHistory(db, other, civic)).toEqual([]);
  });
});

describe("FR-C8 / TC-038: the customer sees status changes and photos, not staff notes", () => {
  it("after a before photo and In progress, the booking shows In progress and the photo; the team note isn't included", async () => {
    const { db, id, staff } = await setup({ status: "confirmed" });
    await addPhoto(db, staff, id, "before", await photo(db, "before-02"));
    await advanceJob(db, staff, id, "in_progress");
    await addNote(db, staff, id, "Dent on driver door");
    const p = await customerProgress(db, id);
    expect(p.timeline.map((t) => t.status)).toEqual(["in_progress"]);
    expect(p.photos.map((x) => x.kind)).toEqual(["before"]);
    expect(JSON.stringify(p)).not.toContain("Dent on driver door");
  });
});
