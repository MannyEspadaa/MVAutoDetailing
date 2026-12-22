# Phase 4 report: booking with deposit

Status: **independent review PASS (2026-12-12)**, with 7 Low findings: 6 fixed, 1 carried forward (section 6).

The user's standing instruction of 2026-12-12 applies: "continue through all phasing without asking for user input continue with agent review". This phase therefore started without a separate approval. Nothing was committed, pushed or deployed.

## 1. Starting state and scope

- **Starting state:** Phase 3 had passed review, and the user-requested scroll film was added afterwards. The file list and hashes are in `.data/baselines/p4-start.sha` (158 files).
  - Phase 3's last results: typecheck exit 0; unit 200 passed (run one file at a time); browser 43 passed in two consecutive runs.
- **Scope**, from the P4 row of the [plan](phase-0-plan.md):
  - availability engine (D-21);
  - booking wizard, for signed-in customers and guests;
  - 10-minute holds with locking;
  - payment adapter (local stand-in, plus a Stripe adapter);
  - fixed deposit (D-22);
  - "save this card" option (D-24);
  - confirmation email that honours the customer's preferences;
  - reminder job;
  - account offer for guests;
  - dashboard home and upcoming appointments;
  - rebook;
  - price snapshot on each booking;
  - tax rate;
  - booking rate limit;
  - read-only booking list for admin.
- **Also reviewed with this phase:** the user-requested [scroll film](addition-scroll-film.md) and the Phase 3 review fixes.

## 2. What was built

| Area | Files | Requirement |
|---|---|---|
| Schema and migration:<br>- tables `booking_days` (one row per date, locked to serialise slot decisions), `holds`, `bookings`, `payments`, `saved_cards`, `fake_provider_sessions`;<br>- enums for booking status and location;<br>- `vehicles.hidden_at`;<br>- a `PriceSnapshot` type. | [src/db/schema.ts](../src/db/schema.ts), [drizzle/0003_p4_booking.sql](../drizzle/0003_p4_booking.sql) | FR-C4, FR-A5c, NFR-8 |
| **Availability engine.**<br>- Start times every 30 minutes, within business hours.<br>- Not on closed dates or past the booking window (day 30 included, D-20).<br>- Same-day starts need 60 minutes' notice.<br>- **D-21:** bookings and live holds starting in that hour must be fewer than slots per hour, **and** more staff must be working (whole job inside their hours, not on a day off) than there are jobs overlapping the time widened by the buffer on both sides.<br>- Add-on extra minutes lengthen the job.<br>- Week view; when a week is empty, the next 3 dates that have times. | [src/server/booking/availability.ts](../src/server/booking/availability.ts) | FR-A4, FR-C4c, FR-C4d, PT-06 |
| **Pricing.** A line for the service at the vehicle's size and one per add-on. Tax = subtotal × rate, rounded to the cent. Deposit = the fixed deposit, never more than the total. The whole breakdown is stored on the hold and copied to the booking. | [src/server/booking/pricing.ts](../src/server/booking/pricing.ts) | FR-C5, FR-A5c, FR-A16a, FR-A16b |
| **Holds and checkout.**<br>- Every choice is checked again on the server: the vehicle must be the customer's own and not hidden; the add-ons must belong to the service; mobile needs an address, and a ZIP inside the service area when one is set (D-11).<br>- The slot is re-checked and the hold written inside a transaction that locks that date's row. A customer's new hold replaces their earlier one. A hold lasts 10 minutes.<br>- Guests must give name, email and phone.<br>- The deposit is **authorised** at the provider and **captured only on return, if the hold is still valid**. Otherwise the authorisation is voided and the customer is sent back to pick a time (UC-07 6a).<br>- Returning twice can't create a second booking.<br>- Each booking gets a confirmation email and a reminder job 24 hours before. | [src/server/booking/service.ts](../src/server/booking/service.ts), [src/server/job-handlers.ts](../src/server/job-handlers.ts), [instrumentation.ts](../instrumentation.ts) | UC-07 steps 2–8, 5a, 6a, 7a, 7b, postcondition; NFR-8 |
| **Payment provider boundary.**<br>- **Local stand-in:** a hosted page at `/pay/<id>`, clearly marked as a test page. It takes the provider's published test cards (4242… succeeds, 4000 0000 0000 0002 is declined). It keeps only a token, the brand and the last four digits, and the page expires with the hold.<br>- **Stripe Checkout adapter:** manual capture; saving the card for later uses Stripe's own `setup_future_usage`.<br>- **Choosing the provider:** `PAYMENT_PROVIDER`, or Stripe when `STRIPE_SECRET_KEY` is set. With neither, the stand-in runs only outside production, and a production server takes no online bookings. | [src/server/payments/](../src/server/payments/) | NFR-6, FR-C10a (saving), FR-C10c, D-13, D-24 |
| **Wizard.** Steps in the FR-C4a order: vehicle (saved, or make, model and size), service and add-ons with a live price, where (shop, or mobile with address and ZIP), week of times, notes. Then the summary page with total, deposit and balance and a hold countdown, guest details, the "save card" option, and payment. A return page and a confirmation page follow, and the confirmation page offers guests an account. | `app/(public)/book/**`, `app/(public)/pay/[id]/`, [app/actions/booking.ts](../app/actions/booking.ts), [app/actions/pay.ts](../app/actions/pay.ts) | FR-H3, FR-H13a/b, FR-C2b, FR-C4a/b, FR-C5, FR-C14 |
| **Guest account offer.** It emails a "choose your password" link, and using it proves the address. On password set, the guest's bookings with that email move into the account. No offer is made when the email already has an account, including a staff or admin account. | `offerGuestAccount` in [service.ts](../src/server/booking/service.ts), [src/server/accounts.ts](../src/server/accounts.ts) | FR-H13b, UC-04 |
| **Customer pages.**<br>- Dashboard: the next appointment, "Book a detail" and "Book <last service> again".<br>- Appointments: upcoming and past, with status names and "Book again".<br>- Appointment detail: the price snapshot, payments (card brand and last four) and balance. | [app/account/page.tsx](../app/account/page.tsx), `app/account/appointments/**`, [src/components/BookingSummary.tsx](../src/components/BookingSummary.tsx) | CUST-HOME, FR-C6, FR-C14 |
| **Admin pages.** Bookings, as the upcoming list or one day, and booking detail with the customer's contact details, price snapshot and payments. Both are admin only: new area `manageBookings`. | `app/admin/bookings/**`, [src/lib/auth/policy.ts](../src/lib/auth/policy.ts) | FR-A5a s3 (admin view), UC-07 postcondition |
| **Business settings:** deposit ($), tax rate (%), mobile service area (ZIP list). | [src/server/site.ts](../src/server/site.ts), [app/admin/settings/](../app/admin/settings/) | FR-A16a, FR-A16b, D-11 |
| **D-15:** removing a vehicle with booking history hides it (garage and wizard) and keeps it for the history. One without history is deleted as before. | [src/server/garage.ts](../src/server/garage.ts) | FR-C3 |
| **Booking rate limit:** 10 hold attempts per IP per hour, then a 1-hour lock (D-10). It applies only when the client IP is trustworthy (D-26). | `createHold` in [service.ts](../src/server/booking/service.ts) | NFR-5c |
| **Test hooks** (404 unless `TEST_HOOKS=1` on the embedded database): booking setup, seed booking/vehicle/day-off/settings, read bookings/payments/holds/jobs/saved cards/provider sessions, and a text search across every table (TC-041). | [app/api/test/[hook]/route.ts](../app/api/test/%5Bhook%5D/route.ts), [src/server/booking/seed.ts](../src/server/booking/seed.ts) | Test environment |
| **Styles:** the wizard, time buttons (44 px), summary, hold notice, and contrast on the dark public theme. | [app/globals.css](../app/globals.css) | NFR-3, NFR-14 |

## 3. Assumptions made in this phase

| ID | Assumption | Why |
|---|---|---|
| A-26 | Start times are offered every 30 minutes. A same-day start needs at least 60 minutes' notice. | The sources give no step or notice. TC-019's rows are all on the half hour, and 30 minutes is the buffer step. |
| A-27 | **Guest account offer:** the guest asks for the account on the confirmation page and chooses the password from an emailed link valid for 3 days. Using the link moves every guest booking with that email into the account (TC-024 s5). | Setting a password straight from a payment return page would let anyone who knows the email take over its bookings. The link proves ownership. |
| A-28 | **Holds:**<br>- one hold per customer or guest; picking a new time releases the earlier one;<br>- holds and bookings both count against capacity;<br>- the stand-in payment page expires with the hold;<br>- Stripe Checkout sessions must stay open at least 30 minutes, so a Stripe payment authorised after the hold ends is voided on return, never captured. | NFR-8, UC-07 6a. Stripe's documented minimum session life is 30 minutes. |
| A-29 | **Authorise, then capture:** the deposit is captured only after the hold is checked again on return. A guest is identified by a random cookie (`ads_guest`, httpOnly); only its hash is stored. | "No charge is made" when the hold has run out (TC-021 row 2). |
| A-30 | **Provider choice and the stand-in:**<br>- the stand-in runs when `PAYMENT_PROVIDER=fake`, or outside production when no Stripe key is set;<br>- a production server with no provider shows "Online booking isn't open yet" with the business phone;<br>- with a $0 deposit, the booking is confirmed with no payment step. | D-13. A live site must never take "payments" through the stand-in. |
| A-31 | Booking reference: 6 random letters and digits, shown on the confirmation page and in emails. | Customers need something short to quote on the phone. |
| A-32 | Staff and admins who use the public wizard book as guests. | Their accounts have no garage or customer history (the access rule keeps roles apart). |
| A-33 | Upcoming appointments are every booking dated today or later, whatever its status; past ones are earlier. The dashboard's "next appointment" skips cancelled and completed bookings. | TC-037 s2 expects all six statuses to be listed under Upcoming. |
| A-34 | The booking list and detail are **admin only** until per-staff grants (D-09, P8). Staff get their own jobs on the job board in P5. | They show customers' contact details and money. The access rule keeps other customers' data from staff. |
| A-35 | **Tax:**<br>- applied to the subtotal of service plus add-ons, and rounded to the nearest cent;<br>- shown as its own line when the rate is above 0;<br>- the deposit is part of the total, not added to it. | FR-A16b. TC-072 notes that tax display is undefined. |
| A-36 | **Service area (D-11):**<br>- an exact match on the ZIP or postcode, case-insensitive;<br>- the admin separates codes with commas;<br>- an empty list accepts any address;<br>- the ZIP is asked for only when a list is set, and is stored at the end of the address. | D-11. |
| A-37 | **Reminders:**<br>- sent only for bookings still Booked or Confirmed when the job runs;<br>- not scheduled when the start is less than 24 hours away at booking time;<br>- the confirmation email and the reminder both follow the customer's email preference; guests always get them. | UC-07 postcondition, PT-03a. |
| A-38 | The browser suite shares one database across a run, so TC-015 uses `cust01-p4@example.test`, because `accounts.spec.ts` already registers `cust01@example.test`. TC-060 s3 reuses the "Interior Deep Clean" service that `admin-catalog.spec.ts` may already have created. Every other input matches the specification. | Tests in one run can't use the same address for two different accounts. |

## 4. Checks run (exact commands, results on 2026-12-12)

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run --no-file-parallelism` | 12 files, **248 passed**. That is 40 new in [tests/unit/p4.test.ts](../tests/unit/p4.test.ts), plus the policy matrix's new area. Two per-file PT-01 checks no longer run, because `booking.ts` and `pay.ts` are on the public list. The suite runs one file at a time because the shared database-reset hook times out under heavy parallel load (noted in Phase 3). |
| `npx next build` | compiled; 42 route entries, 9 of them new: `/book`, `/book/review/[id]`, `/book/return`, `/book/confirmed/[id]`, `/pay/[id]`, `/account/appointments`, `/account/appointments/[id]`, `/admin/bookings`, `/admin/bookings/[id]` |
| `npm run test:e2e` | **65 passed** in two consecutive runs (1.2 min each, load average 3–5). That is 43 from earlier phases plus 22 in [tests/e2e/p4.spec.ts](../tests/e2e/p4.spec.ts). |
| `npx playwright test p4` | 21 passed when run on its own, before TC-018 was added (each test resets the booking set-up it needs) |

Screenshots of the wizard (1440 px and 360 px), the summary and the payment page were checked by eye. They led to three fixes: the hold notice was unreadable on the dark theme; secondary text was too faint; and the countdown now runs from the server's remaining time, not the device clock.

**Bug found while writing TC-018:** after any server-side error, the wizard reloaded the week's times and cleared the chosen time. It now keeps the time while it is still offered. TC-022 still checks that a taken time disappears.

### Implemented vs verified by execution

| Item | Status |
|---|---|
| Stripe adapter ([stripe.ts](../src/server/payments/stripe.ts)) | **Implemented, not verified by execution.** It needs test-mode keys, which this machine doesn't have (D-13). Every payment test runs the local stand-in through the same `PaymentProvider` interface. |
| Date-row lock (`booking_days … FOR UPDATE`) under real PostgreSQL | **Implemented.** The outcome (exactly one of 2 or 20 simultaneous holds) is verified on the embedded database. That database runs transactions one at a time, so removing the lock doesn't make the test fail there. No PostgreSQL server or Docker is available here to show the lock is needed. |
| Hold rate limit (TC-014 booking part) | Verified by unit test through `createHold` with a client IP. It isn't exercised in the browser, because the client IP is trusted only when `TRUSTED_PROXY_HOPS` is set (D-26) and the browser suite doesn't set it. |
| SMS confirmation (TC-026) | **Not implemented:** D-12 keeps SMS off at launch. |
| TC-015 step 11 "provider test dashboard" | Checked against the stand-in's session records: authorised, then captured once; one payment row of $50. |

### Safeguard checks (each removed in turn; the named test must fail)

| Safeguard removed | Test | Result |
|---|---|---|
| Void the authorisation when the hold expired before return | Unit "TC-021 (6a) … voided, never captured" | Failed as expected; passes with the code restored |
| Email preference check | Unit "PT-03a …" | Failed as expected; passes with the code restored |
| Date-row lock | Unit "TC-022", "NFR-8 twenty simultaneous holds" | **Still passed** (see above) |

## 5. Traceability updates (Phase 4 rows)

| Row | Status | Evidence |
|---|---|---|
| FR-H3 vehicle type updates prices in the wizard | Implemented, verified | Browser "TC-036 s2 & s4" (truck shows $110 on the service card and total), "TC-060 s3" (SUV $170), "TC-016". |
| FR-H8c service area (D-11) | Implemented, verified | Browser "TC-018 (D-11)"; unit "D-11: with a service area set …". TC-018 was blocked on Q5; D-11 supplies the expected result (refused with a message). |
| FR-H13a guest books without an account | Implemented, verified | Browser "TC-024" s1–s3; unit "TC-024". |
| FR-H13b account offered after guest booking; booking then in the account | Implemented, verified | Browser "TC-024" s4–s5 (password from the emailed link, sign-in, booking under Upcoming); "TC-015" s7 (no offer when signed in); unit "no account offer is made when the email already has an account". |
| CUST-HOME next appointment with one-tap rebook | Implemented, verified | Browser "TC-037 s1–s2". |
| FR-C2b default address prefills a mobile booking | Implemented, verified | Browser "TC-035 s3". |
| FR-C2c email preference honoured | Implemented, verified (sending) | Unit "PT-03a" (the reminder job runs, and nothing is sent); "TC-025" (sent when on). Notification centre: P7. |
| FR-C2d SMS | Not implemented | D-12; TC-026 stays blocked. |
| FR-C3 removed vehicle leaves the wizard; D-15 | Implemented, verified | Browser "TC-036 s2 & s4"; unit "D-15 …" (hidden with history, deleted without). |
| FR-C4a wizard order; notes stored (PT-05a) | Implemented, verified | Browser "TC-015", "TC-017 / PT-05a" (notes shown to admin). Staff view of notes: P7. |
| FR-C4b mobile requires an address and stores it | Implemented, verified | Browser "TC-017"; unit "TC-017". |
| FR-C4c offered times respect hours, closed days, buffer, time off, horizon | Implemented, verified | Browser "TC-019" (every row, including today + 29 and + 31); unit "TC-019" (also today + 30, D-20), closed dates, same-day notice, D-21 capacity, no-staff case. |
| FR-C4d empty week leads to the next dates | Implemented, verified | Browser and unit "TC-020". |
| FR-C5 total, deposit, balance per size | Implemented, verified | Browser "TC-016" (4 sizes), "TC-015" s5, "TC-072 s3"; unit "TC-016", "D-22". |
| FR-C6 bookings with status names | Implemented, verified (list) | Browser "TC-037 s1–s2". Admin changing status (s3): P5. |
| FR-C10a save a card with the provider | Implemented, verified (saving) | Unit "D-24 / TC-041"; browser "TC-041". Paying the balance with it: P6. |
| FR-C10c / NFR-6 no card numbers stored | Implemented, verified (deposit records) | Browser "TC-041": a search of every table (more than 20) for the number, with and without spaces, finds nothing. Payment rows hold only a reference, brand and last four; saved cards hold `tok_…` references. Unit: no CVC either. |
| FR-C14 rebook prefills | Implemented, verified | Browser "TC-028". |
| FR-A4 rules applied | Implemented, verified | As FR-C4c. |
| FR-A5a s3 new service in the wizard | Implemented, verified | Browser "TC-060 s3" (SUV $170; last start 16:00 for 120 min). |
| FR-A5b hidden service gone from the wizard | Implemented, verified | Browser "TC-061". |
| FR-A5c price change doesn't alter bookings | Implemented, verified | Browser "TC-062" (admin and customer views still show $80; a new booking shows $95); unit "TC-062". |
| FR-A16a deposit applied | Implemented, verified | Browser "TC-072 s3" ($40); unit. Cutoff and fee: P6. |
| FR-A16b tax applied | Implemented, verified | Browser "PT-08" (8.25 % on $110 → $9.08 tax, $119.08 total); unit "PT-08". |
| NFR-5c booking rate limit | Implemented, verified (unit) | Unit "NFR-5c / D-10" (11th attempt refused, other IP allowed, allowed after the lock). |
| NFR-8 hold and no double booking | Implemented, verified (embedded DB) | Browser "TC-021" (both rows, B's view), "TC-022" (two browsers); unit "TC-021" ×3, "TC-022", "NFR-8 twenty simultaneous holds". Real-PostgreSQL limit noted in section 4. |
| PT-06 add-on time lengthens the slot | Implemented, verified | Unit "PT-06" (150 min: 16:30 refused, 15:30 accepted, hold stores 150). |
| PT-01 access table | Updated, verified | Browser access table now includes `/account/appointments`, `/account/appointments/[id]`, `/admin/bookings`, `/admin/bookings/[id]`; static PT-01 lists `booking.ts` and `pay.ts` as public by design (guests book). |

## 6. Independent review (2026-12-12): PASS

The reviewer read the source artifacts and the code. It re-ran the typecheck (exit 0), the unit suite (248 passed) and the browser suite (65 passed), and worked the TC-019 boundaries by hand. It found no Critical, High or Medium issues. It also reviewed the scroll film and the Phase 3 fix-ups and found no problems in either. The reviewer could not verify: Stripe, the PostgreSQL lock, film playback in Safari and Firefox.

| Finding | Fix | Evidence |
|---|---|---|
| L-1 Low: each "Pay deposit" press opened a new provider session and left the earlier one payable. An authorisation there was never captured or released. | The earlier session is cancelled first. New `PaymentProvider.cancel`: on the stand-in it voids the open or authorised session; on Stripe it expires the Checkout Session or cancels the authorisation. | Unit "L-1 …": the stale page refuses the card and is voided; the new one books with one payment. |
| L-2 Low: of two simultaneous returns, the second was sent to "hold ran out", although the booking existed. | When finalising fails, the booking is looked up by the hold's id and shown. | Unit "L-2 …": both returns give "booked"; one booking, one payment. |
| L-3 Low: an unfinished guest account offer counted as an existing account. | `accountExists` ignores a customer row with no password that isn't deleted. The offer can be sent again. | Unit "L-3 …" |
| L-4 Low: the purge job was registered but never scheduled, so expired holds with guest details built up. | The worker runs `purgeOldHolds` on every tick. It also removes stand-in payment pages that ended without a payment. | Unit "L-4 …": a live hold is kept; after 71 minutes, the holds and the page are gone. |
| L-5 Low: the browser TC-041 test didn't search for the CVC. | It now searches every table for "987" as a value of its own (whole token, so it can't match inside ids or hashes). | Browser "TC-041" |
| L-6 Low: Stripe capture runs inside the database transaction; if the booking insert then failed, money would be captured with no booking. | **Carried forward** to the Stripe test-key run (D-13). The stand-in is unaffected. The insert can only fail on a 6-character reference clash or an outage. | Section 7 |
| L-7 Low: the film listed the 10.1 MB MP4 before the 4.6 MB WebM. | WebM first; Safari still takes the MP4. | Browser "film" tests: 6 passed |

Each of the four new unit tests (L-1 to L-4) was run against the old code: all four failed, and all pass with the fixes.

**After the fixes:**

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run --no-file-parallelism` | 12 files, **252 passed** |
| `npm run test:e2e` | **65 passed** (1.3 min) |

## 7. Gaps carried forward

- **TC-026 / FR-C2d (SMS):** blocked by D-12 (no SMS at launch).
- **TC-037 s3** (admin changes a status): P5.
- **TC-072 s4** (cancellation fee) and FR-C10a's balance payment: P6.
- **PT-05b** (staff see the notes) and the notification centre (PT-03b): P7.
- **Stripe adapter:** to be run with test keys before launch (D-13). Review L-6: move the capture after the booking is committed, or release it if the insert fails.
- **Date-row lock:** to be run on PostgreSQL before launch.
- **A-21:** the business time zone is still the placeholder default; the business must set it.
