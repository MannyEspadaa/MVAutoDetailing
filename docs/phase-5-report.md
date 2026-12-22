# Phase 5 report: admin booking operations

Status: **independent review PASS (round 2, 2026-12-12)**. Round 1 found 1 Medium and 4 Lows: all fixed or recorded (section 6).

Date: 2026-12-12. Nothing was committed or pushed; there is no git repository and no deployment.

## 1. Starting state and scope

**Starting state:**
- Phase 4 closed with an independent review PASS. Its seven Lows were handled first: six fixed and one (L-6) carried to the Stripe test-key run. See the [Phase 4 report](phase-4-report.md#6-independent-review-2026-12-12-pass).
- Checks at the start: typecheck 0; unit 252 passed; browser 65 passed.
- The file list with SHA-256 hashes is recorded in `.data/baselines/p5-start.sha` (188 files).

**Scope, from the plan's P5 row:**
- the calendar by day, week and month, with filters;
- drag-to-move with the conflict check and the notify prompt;
- confirm and assign;
- walk-in booking;
- editing notes;
- admin cancel (status and slot only; the money part waits for D-23 in P6);
- admin home and overview;
- customer records and notes;
- audit log entries for booking and price changes;
- a minimal staff own-jobs list (no checklist, photos or status changes).

**Tests in scope:**
- TC-011 row 3 (overview figures), TC-037 s3, TC-052, TC-053, TC-054, TC-055, TC-056, TC-057, TC-058 (D-03), TC-059, TC-063 s3, TC-064;
- TC-071 (the booking and price parts; payments come in P6);
- TC-074 s1 and s3; PT-10.

**Out of scope:** money on admin cancel (D-23, P6); the payment entry in TC-071 (P6); the job checklist, photos and staff status changes (P7); the average rating figure (reviews, P7); per-staff permission grants (D-09, P8).

## 2. What was built

| Area | Where |
|---|---|
| Schema: `bookings` gains `assigned_staff_id`, `internal_note`, `source`, `cancelled_at`, `cancel_reason`; new `customer_notes` table | `src/db/schema.ts`, migration `drizzle/0004_p5_admin_bookings.sql` |
| Audit helper: who, action, entity, a readable summary, time | `src/lib/audit.ts` |
| Admin booking logic: `checkSlot` (the reason when refused), `eligibleStaff`, `confirmBooking`, `assignStaff`, `moveBooking`, `cancelByAdmin`, `setInternalNote`, `createWalkIn`, `calendarItems`, `overview`, `listJobs` | `src/server/booking/admin.ts` |
| Customer records: list and search, record with total spend, notes | `src/server/customers.ts` |
| Price-change audit for services and add-ons | `src/server/catalog.ts` (`updateService`, `updateAddOn` take the actor) |
| Server actions, all `protectedAction` (`manageBookings` or `customerRecords`) | `app/actions/admin-bookings.ts` |
| New access areas `customerRecords` and `auditLog` (admin only) | `src/lib/auth/policy.ts` |
| Calendar: day and week grids with drag-to-move and a notify dialog; month grid; staff and service filters; "+" on an empty time opens the walk-in form | `app/admin/calendar/page.tsx`, `CalendarBoard.tsx` |
| Booking page: confirm, assign (only eligible staff listed), move, team note, cancel with a reason | `app/admin/bookings/[id]/page.tsx`, `AdminControls.tsx` |
| Walk-in booking form | `app/admin/bookings/new/` |
| Overview: six figures, plus today's jobs with assignee and unpaid amount | `app/admin/page.tsx` |
| Job board: staff see only their own jobs, with the customer's notes and the team note | `app/admin/jobs/page.tsx` |
| Customer list and record pages | `app/admin/customers/` |
| Audit log page | `app/admin/audit/page.tsx` |
| Nav: Calendar, Customers, Audit log | `app/admin/layout.tsx` |
| Test hooks: `staff`, `service`, `clear-day`, `audit`; `booking` takes `assignedStaffId`, `serviceName` and `payCents` | `app/api/test/[hook]/route.ts`, `src/server/booking/seed.ts` |

## 3. Assumptions made in this phase

| ID | Assumption | Why |
|---|---|---|
| A-39 | **Admin moves and walk-ins** follow the business rules but not the customer booking rules:<br>- the booking window and same-day notice don't apply;<br>- opening hours, closed dates, the hour cap and D-21 capacity do;<br>- for an assigned booking, the assignee must work that whole time, not be off that day, and have no overlapping job (buffer included).<br>The booking being moved doesn't count against itself. | UC-14 alternate 4a names a clash and a staff day off; the other rules stop the admin creating a day customers couldn't. |
| A-40 | A **phone or walk-in booking** takes no online deposit: deposit $0, the full total due at the visit. | UC-14 step 5 has no payment step, and the customer isn't at a card form. |
| A-41 | A walk-in gets the usual confirmation email if it is linked to an account (respecting their email preference) or an email was given. An email matching a customer account links the booking to that account. | The customer still needs the reference and the time. |
| A-42 | **Moving** a booking that is In progress or Ready is refused; it can still be reassigned, noted or cancelled. A move reschedules the 24-hour reminder. The "notify" choice sends one email, with the old and new times. | TC-055 step 1 asks; a started job has no new start time. |
| A-43 | **Admin cancel** needs a reason: customer request, no-show, or business. The customer email is optional (ticked by default). Cancelled bookings leave the calendar and the job board, and stay on the customer's list as Cancelled. | Lifecycle image (no-show). Money: D-23, P6. |
| A-44 | **Overview figures:**<br>- "today" and "this week" (Monday–Sunday) are in the business time zone;<br>- bookings count every status except Cancelled;<br>- revenue is money received that day (deposits and balances, less refunds);<br>- new customers are customer accounts created this week;<br>- unpaid is total minus net received.<br>The average rating shows "No reviews yet" until P7. | FR-A1, TC-052. |
| A-45 | **Total spend** on a customer record is money received across their bookings (net of refunds), not the booked totals. | TC-064 counts paid amounts. |
| A-46 | The **team note** (`internal_note`) is shown to admins and to the assigned staff member, never to the customer. It is separate from the customer's own booking notes. | TC-059 s1 shows it on the job board; nothing says the customer sees it. |
| A-47 | **D-03 applied:** staff can't create bookings (TC-058's expected result is "refused"). | D-03 recommendation; the use-case diagram has no Staff–Manage Bookings link. |
| A-49 | **Assigning** (including reassigning a started job) checks only the person: a current staff member, not off that day, working those hours, with no clashing job. The time, opening hours and the business-wide caps aren't re-checked, because the booking's time doesn't change. | Review M-1; A-42. |
| A-48 | **Browser test data:** the test-only booking seed gives `staff01` the name "Staff One" and the seed password even when `accounts.spec.ts` created it first. P5 browser tests use 19–22 January and empty those days first. The exact TC-052 figures are checked in the unit test, because the shared browser database carries other specs' payments. | One database per browser run. |

## 4. Checks run (exact commands, results on 2026-12-12)

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run tests/unit/p5.test.ts` | **20 passed** |
| `npx vitest run --no-file-parallelism` | 13 files, **286 passed** |
| `npx next build` | exit 0 |
| `npx playwright test p5` | **12 passed** |
| `npm run test:e2e` (full browser suite) | **77 passed** (1.4 min) |

The first full browser run had 8 Phase 5 failures, all from the shared database:
- `staff01` already existed from `accounts.spec.ts`, with another password and no name;
- an audit entry from an earlier test carried a later time, because each test re-pins the clock.

Fixed in the test seed (A-48) and by filtering the audit check by booking.

Screenshots were reviewed at 1440 px (overview; week, month and booking page) and 375 px (day view). Fixes from that review:
- the walk-in button now looks like a button;
- the filter dropdowns have sizes;
- "No reviews yet" is no longer set in the figure font.

### Implemented vs verified by execution

| Item | Implemented | Verified by execution |
|---|---|---|
| Calendar views and filters (TC-053) | yes | yes: unit and browser |
| Confirm and assign; customer and staff views (TC-054, TC-037 s3) | yes | yes: unit and browser |
| Drag-to-move with the notify prompt (TC-055) | yes | yes: browser drag in Chromium; unit |
| Clash and day-off refusal with reason (TC-056) | yes | yes: browser and unit |
| Walk-in; slot leaves the wizard (TC-057) | yes | yes: browser (the wizard) and unit |
| Staff refused (TC-058, D-03) | yes | yes: browser 403 and unit policy |
| Note and cancel (TC-059) | yes | yes: browser and unit |
| Staff off on F not offered (TC-063 s3) | yes | yes: browser and unit |
| Customer record (TC-064) | yes | yes: browser and unit |
| Overview figures (TC-052, TC-011 row 3) and PT-10 | yes (rating in P7) | yes: unit with exact figures; browser with the row contents |
| Audit for booking and price (TC-071 part) | yes | yes: browser audit page; unit |
| TC-074 s1, s3 | yes | yes: browser, and the PT-01 access table |
| Date locks in admin moves on PostgreSQL | yes | **no**: PGlite runs transactions one at a time (as in P4) |
| Drag-and-drop in Safari and Firefox | yes | **no**: only Chromium is run; the booking page's Move form works without dragging |

### Safeguard checks (each removed in turn; the named test must fail)

| Removed | Failed as expected |
|---|---|
| The assigned staff member's clash check in `checkSlot` | Unit "TC-056 row 1" (the reason no longer names the clash) |
| Excluding the moved booking from its own conflict check | Unit "checkSlot ignores the booking being moved …", "TC-054", "TC-063 s3", "TC-071" |

The file was restored after each check, and `cmp` confirmed it matched the copy taken before the change.

## 5. Traceability updates (Phase 5 rows)

| Row | Status | Evidence |
|---|---|---|
| ADMIN-HOME today's jobs, assignee, unpaid | Implemented, verified | Unit "TC-052 …" (`todayJobs`); browser "TC-011 row 3 / TC-052 / PT-10". |
| FR-A1 overview figures | Implemented, verified except rating | Unit "TC-052": 3, 5, $260, 2, 1 in progress. Average rating: P7 (reviews). |
| FR-A2a calendar day/week/month | Implemented, verified | Browser and unit "TC-053". |
| FR-A2b filter by staff and service | Implemented, verified | Browser and unit "TC-053". |
| FR-A2c drag to move, notify prompt, shows everywhere | Implemented, verified | Browser "TC-055" (calendar, customer list, staff board, email); unit "TC-055". |
| FR-A2d clash or day off blocked with reason | Implemented, verified | Browser "TC-056"; unit "TC-056 rows 1–2", "other refusals". |
| FR-A3a confirm and assign | Implemented, verified | Browser and unit "TC-054". |
| FR-A3b admin phone or walk-in booking | Implemented, verified | Browser and unit "TC-057". |
| FR-A3c staff booking entry | Refused (D-03) | Browser "TC-058"; unit "TC-058". |
| FR-A3d edit notes and cancel; slot freed | Implemented, verified (status and slot) | Browser and unit "TC-059". Refund or fee: D-23, P6. |
| FR-A6b staff not offered on a day off | Implemented, verified | Browser and unit "TC-063 s3"; "TC-056 row 2". |
| FR-A6c assign jobs | Implemented, verified | "TC-054", "TC-063 s3". |
| FR-A7a own-jobs list | Implemented, verified (list only) | "TC-054 s3", "TC-055 s3", "TC-059 s1". Checklist: P7. |
| FR-A8 customer record | Implemented, verified | Browser and unit "TC-064". |
| FR-A15 audit log (booking, price) | Implemented, verified | Browser and unit "TC-071 (P5 part)". Payment entries: P6. |
| FR-C6 admin status change shows to customer | Implemented, verified | "TC-054 / TC-037 s3". |
| ACCESS-5 admin pages | Implemented, verified | Browser "TC-074 s1, s3"; PT-01 table (5 new routes). |
| PT-10 | Implemented, verified | Browser "TC-011 row 3 / TC-052 / PT-10". |

## 6. Independent review

### Round 1 (2026-12-12): CHANGES REQUIRED

The reviewer:
- read the source specs, the plan's P5 row and decisions, and every new page, action and test;
- re-ran the typecheck (exit 0), the unit suite (286 passed) and the browser suite (77 passed), plus three probes in the scratch area;
- confirmed every in-scope main flow, and that the team note never reaches customers.

| Finding | Fix | Evidence |
|---|---|---|
| **M-1 Medium:** an In progress job couldn't be reassigned, and no job could be assigned after its start time today ("That time has already passed."), which contradicts A-42. | `checkSlot` gains an assign-only mode. The booking's time isn't changing, so only the person is checked: a current staff member, not off that day, working those hours, with no clashing job. Moves and walk-ins keep every rule. | Unit "M-1 …". It failed with the old calls and passes now. |
| L-1 Low: confirm and cancel updated by id only, so a simultaneous confirm and cancel both succeeded. | Both now update only if the status is still the one that was read, and refuse with "This booking changed …" otherwise. | Unit "L-1 …": exactly one of the two succeeds, with one audit entry. |
| L-2 Low: unfinished guest-account offers (no password) counted as new customers, appeared in the customer list, and could be linked to a walk-in. | All three now require a password. | Unit "L-2 …". |
| L-3 Low: TC-058 is checked through the page and the policy table, not by calling the action as staff. | No code change. The action is `protectedAction("manageBookings")`, which the reviewer confirmed refuses staff, and the PT-01 static test requires the wrapper on every action. | Recorded as a coverage note. |
| L-4 Low: a drop used the cursor position, not the card's top edge; admin cancel had no second step. | The grab offset is subtracted, so the card's start lands where it's dropped. Cancel now asks "Yes, cancel this booking" or "Keep it". | Browser "TC-055", "TC-056" (now grab the card near its top), "TC-059" (two-step cancel). |

**After the fixes:**

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run --no-file-parallelism` | **289 passed** |
| `npm run test:e2e` | **77 passed** |

### Round 2 (2026-12-12): PASS

The reviewer re-ran its round-1 probes:
- the M-1 cases (reassigning an In progress job; assigning after the start time) now succeed;
- a simultaneous confirm and cancel gives one success and one refusal.

It checked the L-2 exclusions in all three places and the two-step cancel. It re-ran the typecheck (exit 0), the unit suite (**289 passed**) and the browser suite (**77 passed**). No new Critical, High or Medium findings.

The reviewer noted that the doc comment on `checkSlot` didn't mention the assign-only exception; it now does. The reviewer couldn't verify the PostgreSQL date locks under real concurrency, or drag-and-drop outside Chromium (both in section 7).

## 7. Gaps carried forward

- **D-23** (money on admin cancel) and the payment entry in TC-071: P6.
- **Average rating:** P7.
- **Date locks on real PostgreSQL:** as in Phase 4. Admin moves lock both dates in a fixed order (`lockDates`), but this can only be shown under real concurrency.
- **Drag-and-drop:** run in Chromium only. Keyboard and touch users move a booking with the form on its page.
- From Phase 4: L-6 (Stripe capture inside the transaction) and the Stripe test-key run (D-13).
