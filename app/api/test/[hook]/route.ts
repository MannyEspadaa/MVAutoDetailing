import { NextResponse, type NextRequest } from "next/server";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, usingEmbeddedDb } from "@/db";
import { auditLog, bookings, extraWork, fakeProviderEvents, fakeProviderSessions, holds, jobPhotos, jobs, media, messageTemplates, notifications, outbox, payments, reviews, savedCards, services, staffDaysOff, users } from "@/db/schema";
import { seedAddOn, seedBooking, seedBookingSetup, seedCardPayment, seedSavedCard, seedService, seedStaff, seedVehicle } from "@/server/booking/seed";
import { setSetting, SETTING_SCHEMAS, type SettingKey } from "@/lib/settings";
import "@/server/job-handlers";
import { advanceClock, getClockOffsetMs, now, setClockOffsetMs } from "@/lib/clock";
import { runDueJobs } from "@/lib/jobs";
import { createVerifiedUser } from "@/server/users-admin";

export const dynamic = "force-dynamic";

/**
 * Test hooks for the browser suite: clock control, mailbox and stored-state reads
 * (test environment assumptions in the test specification). They answer 404 unless
 * TEST_HOOKS=1 AND the app runs on the embedded database, so a production deployment
 * on PostgreSQL can't expose them even if the flag is set by mistake.
 */
function enabled() {
  return process.env.TEST_HOOKS === "1" && usingEmbeddedDb();
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ hook: string }> }) {
  if (!enabled()) return new NextResponse("Not found", { status: 404 });
  const { hook } = await ctx.params;
  const db = await getDb();
  const q = req.nextUrl.searchParams;
  switch (hook) {
    case "mailbox": {
      const to = (q.get("to") ?? "").toLowerCase();
      const rows = await db.select().from(outbox).where(eq(outbox.toAddress, to)).orderBy(asc(outbox.createdAt));
      return NextResponse.json(rows);
    }
    case "users": {
      const email = (q.get("email") ?? "").toLowerCase();
      const rows = await db.select().from(users).where(eq(users.email, email));
      return NextResponse.json(rows);
    }
    case "clock":
      return NextResponse.json({ now: now().toISOString(), offsetMs: getClockOffsetMs() });
    case "media":
      return NextResponse.json({ count: (await db.select({ id: media.id }).from(media)).length });
    // Phase 4 stored-state reads.
    case "bookings":
      return NextResponse.json(await db.select().from(bookings).orderBy(asc(bookings.createdAt)));
    case "payments":
      return NextResponse.json(await db.select().from(payments).orderBy(asc(payments.createdAt)));
    case "saved-cards":
      return NextResponse.json(await db.select().from(savedCards));
    case "holds":
      return NextResponse.json(await db.select().from(holds));
    case "provider-sessions":
      return NextResponse.json(await db.select().from(fakeProviderSessions).orderBy(asc(fakeProviderSessions.createdAt)));
    case "audit":
      return NextResponse.json(await db.select().from(auditLog).orderBy(desc(auditLog.at)).limit(50));
    case "jobs":
      return NextResponse.json(await db.select().from(jobs).orderBy(asc(jobs.runAt)));
    // Phase 7 stored-state reads.
    case "notifications":
      return NextResponse.json(await db.select().from(notifications).where(eq(notifications.userId, q.get("userId") ?? "")).orderBy(asc(notifications.createdAt)));
    case "reviews":
      return NextResponse.json(await db.select().from(reviews).orderBy(asc(reviews.createdAt)));
    case "job-photos":
      return NextResponse.json(await db.select().from(jobPhotos).where(eq(jobPhotos.bookingId, q.get("bookingId") ?? "")));
    case "extra-work":
      return NextResponse.json(await db.select().from(extraWork).where(eq(extraWork.bookingId, q.get("bookingId") ?? "")));
    // Phase 6: the stand-in provider's record of charges and refunds (its "test dashboard").
    case "provider-events":
      return NextResponse.json(await db.select().from(fakeProviderEvents).orderBy(asc(fakeProviderEvents.createdAt)));
    case "search-db": {
      // TC-041: look for a value in every column of every table.
      const text = q.get("text") ?? "";
      if (text.length < 3) return NextResponse.json({ error: "text too short" }, { status: 400 });
      const tables = (await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)) as unknown as {
        rows: { table_name: string }[];
      };
      const hits: { table: string; count: number }[] = [];
      const token = q.get("token") === "1";
      const cols = (await db.execute(
        sql`select table_name, column_name, data_type from information_schema.columns where table_schema = 'public'`,
      )) as unknown as { rows: { table_name: string; column_name: string; data_type: string }[] };
      for (const { table_name } of tables.rows) {
        let r: { rows: { n: number }[] };
        if (!token) {
          r = (await db.execute(sql`select count(*)::int as n from ${sql.identifier(table_name)} t where t::text like ${"%" + text + "%"}`)) as unknown as { rows: { n: number }[] };
        } else {
          // token=1: the value as a whole token, for short values like a CVC (review F-7). Only
          // columns that could hold it are searched: text, JSON and numbers. Searching the whole row
          // as text also hit timestamps whose milliseconds happened to be the same digits.
          const pattern = "(^|[^0-9A-Za-z_-])" + text.replace(/[^0-9A-Za-z ]/g, "") + "($|[^0-9A-Za-z_-])";
          const searchable = cols.rows.filter(
            (c) => c.table_name === table_name && /^(text|character varying|character|json|jsonb|integer|bigint|smallint|numeric|ARRAY)$/.test(c.data_type),
          );
          if (!searchable.length) continue;
          const conds = searchable.map((c) => sql`${sql.identifier(c.column_name)}::text ~ ${pattern}`);
          r = (await db.execute(sql`select count(*)::int as n from ${sql.identifier(table_name)} where ${sql.join(conds, sql` or `)}`)) as unknown as { rows: { n: number }[] };
        }
        if (r.rows[0].n > 0) hits.push({ table: table_name, count: r.rows[0].n });
      }
      return NextResponse.json({ tables: tables.rows.length, hits });
    }
  }
  return new NextResponse("Not found", { status: 404 });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ hook: string }> }) {
  if (!enabled()) return new NextResponse("Not found", { status: 404 });
  const { hook } = await ctx.params;
  const db = await getDb();
  const body = await req.json().catch(() => ({}));
  switch (hook) {
    case "users": {
      const id = await createVerifiedUser(db, body);
      return NextResponse.json({ id });
    }
    case "clock": {
      if (typeof body.advanceMs === "number") advanceClock(body.advanceMs);
      if (typeof body.offsetMs === "number") setClockOffsetMs(body.offsetMs);
      return NextResponse.json({ now: now().toISOString(), offsetMs: getClockOffsetMs() });
    }
    case "run-jobs":
      return NextResponse.json({ ran: await runDueJobs(db) });
    // Phase 4 preconditions.
    case "booking-setup":
      return NextResponse.json(await seedBookingSetup(db, body));
    case "booking": {
      const id = await seedBooking(db, body);
      // P5: optionally record money received for it (overview and customer-record tests).
      // P6: a card deposit is also a charge at the stand-in provider, so it can be refunded.
      if (body.payCents) await seedCardPayment(db, id, "deposit", body.payCents);
      return NextResponse.json({ id });
    }
    case "vehicle":
      return NextResponse.json({ id: await seedVehicle(db, body.ownerId, body) });
    // Phase 6 preconditions: a card payment, and a card saved with the provider (D-24).
    case "payment":
      await seedCardPayment(db, body.bookingId, body.kind ?? "deposit", body.cents, body.last4 ?? "4242", body.unrefundable !== true);
      return NextResponse.json({ ok: true });
    case "saved-card":
      return NextResponse.json({ id: await seedSavedCard(db, body.userId, body.last4) });
    case "day-off":
      await db.insert(staffDaysOff).values({ staffId: body.staffId, date: body.date, note: "" }).onConflictDoNothing();
      return NextResponse.json({ ok: true });
    case "settings": {
      for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
        if (!(k in SETTING_SCHEMAS)) return NextResponse.json({ error: `unknown setting ${k}` }, { status: 400 });
        await setSetting(db, k as SettingKey, SETTING_SCHEMAS[k as SettingKey].parse(v) as never);
      }
      return NextResponse.json({ ok: true });
    }
    case "booking-status": {
      await db.update(bookings).set({ status: body.status }).where(eq(bookings.id, body.id));
      return NextResponse.json({ ok: true });
    }
    case "staff":
      return NextResponse.json({ id: await seedStaff(db, body.email, body.name, body.days, body.start, body.end) });
    case "service":
      return NextResponse.json({ id: await seedService(db, body.name, body.durationMin, body.cents) });
    // Phase 7 preconditions.
    case "add-on":
      return NextResponse.json({ id: await seedAddOn(db, body.name, body.cents) });
    case "service-inclusions":
      await db.update(services).set({ inclusions: body.inclusions }).where(eq(services.id, body.serviceId));
      return NextResponse.json({ ok: true });
    case "review": {
      // TC-005 / TC-043 preconditions: a review already left on a Completed booking.
      const [r] = await db
        .insert(reviews)
        .values({ bookingId: body.bookingId, customerId: body.customerId ?? null, authorName: body.authorName ?? "Test C.", rating: body.rating, text: body.text ?? "", status: body.status ?? "pending", createdAt: now() })
        .returning({ id: reviews.id });
      return NextResponse.json({ id: r.id });
    }
    case "delete-reviews":
      // TC-005 / TC-042 cleanup ("Delete R1 to R3 after the test"); all reviews when no ids are given.
      if (Array.isArray(body.ids)) await db.delete(reviews).where(inArray(reviews.id, body.ids as string[]));
      else await db.delete(reviews);
      return NextResponse.json({ ok: true });
    case "notification": {
      // TC-045 precondition: seeded notifications (there is no feature that creates promotions).
      await db.insert(notifications).values({ userId: body.userId, channel: "email", template: body.template ?? body.kind, kind: body.kind, subject: body.subject, body: body.body ?? body.subject, status: "sent", createdAt: now() });
      return NextResponse.json({ ok: true });
    }
    case "booking-tax": {
      // Review F-1 precondition: a booking priced while a tax rate was set.
      const [b] = await db.select().from(bookings).where(eq(bookings.id, body.id));
      const subtotal = b.price.lines.reduce((s, l) => s + l.cents, 0);
      const taxCents = Math.round((subtotal * body.taxRateBps) / 10_000);
      const price = { ...b.price, subtotalCents: subtotal, taxRateBps: body.taxRateBps, taxCents, totalCents: subtotal + taxCents, balanceCents: subtotal + taxCents - b.price.depositCents };
      await db.update(bookings).set({ price, totalCents: price.totalCents }).where(eq(bookings.id, b.id));
      return NextResponse.json({ ok: true, totalCents: price.totalCents });
    }
    case "booking-notes":
      // PT-05b precondition: what the customer typed in the wizard's notes field (stored by PT-05a).
      await db.update(bookings).set({ notes: body.notes }).where(eq(bookings.id, body.id));
      return NextResponse.json({ ok: true });
    case "reset-templates":
      // TC-070 cleanup ("Restore the templates").
      await db.delete(messageTemplates);
      return NextResponse.json({ ok: true });
    // Phase 8 (review F-2): set a staff member's D-09 grants directly.
    case "grants": {
      await db.update(users).set({ permissions: body.permissions as string[] }).where(eq(users.email, String(body.email).toLowerCase()));
      return NextResponse.json({ ok: true });
    }
    case "clear-day": {
      // P5 browser tests: removes bookings on the given dates so each test starts from an empty day.
      await db.delete(bookings).where(inArray(bookings.date, body.dates as string[]));
      await db.delete(staffDaysOff).where(inArray(staffDaysOff.date, body.dates as string[]));
      return NextResponse.json({ ok: true });
    }
  }
  return new NextResponse("Not found", { status: 404 });
}

