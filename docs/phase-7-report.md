# Phase 7 report: jobs, progress, history, reviews, templates and notifications

Status: **implemented, verified by execution, and passed independent review (2026-12-12) after one round of fixes.**

Date: 2026-12-12. Nothing was committed or pushed; there is no git repository and no deployment.

## 1. Starting state and scope

**Starting state:**
- Phase 6 closed with an independent review PASS (re-review 2). See the [Phase 6 report](phase-6-report.md#6-independent-review).
- Checks at the start: typecheck 0; unit 338 passed; browser 94 passed.
- The file list with SHA-256 hashes is recorded in `.data/baselines/p7-start.sha` (226 files).

**Scope, from the plan's P7 row:**
- the staff job board with the service checklist, and a page per job: photos, status updates, notes, extra work;
- the customer's live progress, and service history per vehicle;
- reviews and moderation, with the homepage reviews section (D-28) and the average rating;
- the four editable message templates;
- the notification centre.

**Requirements:** FR-H5, FR-C2c (PT-03b), FR-C4a (PT-05b), FR-C8, FR-C9, FR-C11a, FR-C11b, FR-C15, FR-A7a–e, FR-A11, FR-A14, ACCESS-3.

**Decisions applied:** D-08 (decline extra work), D-18 (Completed needs a $0 balance), D-28 (reviews section appears with the first approved review), D-02 (staff record a balance on their own job, from P6).

**Tests in scope:** TC-005, TC-038, TC-039, TC-042, TC-043, TC-045, TC-047, TC-048, TC-049 (D-08), TC-050, TC-051, TC-070, TC-073 (the job row, which the spec says is covered by TC-051), PT-03b, PT-05b.

**Out of scope:**
- per-staff permission grants and role editing (D-09, D-29: P8);
- revenue reports (P8);
- text messages (FR-C2c covers email only; SMS stays a stored preference, as in P3);
- a way to create promotions (no source defines one; TC-045 uses seeded notifications, as the plan says).

## 2. What was built

**Data** (migration `drizzle/0007_p7_jobs_reviews.sql`, new tables only):
- `job_updates`: status changes and team notes, with who and when.
- `job_photos`: before and after photos, linked to private media rows.
- `job_checklist`: one row per ticked item per booking.
- `extra_work`: an add-on offered during a job; pending, approved, declined or withdrawn.
- `reviews`: one per booking (unique index), rating 1–5 enforced by a database check as well as by the code; pending, approved or hidden; admin reply.
- `message_templates`: the admin's edited wording; a missing row means the default wording.
- `notifications`: the customer's notification centre, with whether each one was emailed.

**Staff job page** (`/admin/jobs/[id]`, [page.tsx](../app/admin/jobs/[id]/page.tsx), [JobControls.tsx](../app/admin/jobs/[id]/JobControls.tsx)):
- open only to the assigned staff member and admins; another staff member gets 403 (ACCESS-3);
- one button for the next status only (Confirmed → In progress → Ready for pickup → Completed);
- the checklist, before and after photo upload, team notes and the update history, the customer's booking notes (PT-05b);
- extra work: pick an active add-on, see the new total, send it to the customer, withdraw it;
- payment: the P6 "record a payment" form, and "Mark Completed" refused while money is due (D-18).

The job board (`/admin/jobs`) now shows each job's checklist progress and links to the job page.

**Server** ([jobwork.ts](../src/server/booking/jobwork.ts)):
- each change checks the actor first (`loadJob`), then the job's state;
- status moves are forward only and one step at a time; each writes an update row and an audit entry, and tells the customer (In progress notice, the "ready" template, the invoice on Completed);
- on Completed for an account holder, a `review_request` job is scheduled 4 hours later (A-64);
- extra work is approved or declined by the booking's own customer once; approving adds the add-on to the price lines and recomputes tax and total; either answer is sent to the assigned staff member.

**Customer** ([appointment page](../app/account/appointments/[id]/page.tsx), [ProgressControls.tsx](../app/account/appointments/[id]/ProgressControls.tsx)):
- a Progress section: status changes with times, before and after photos (notes are not shown, A-66);
- an Extra work section with "Approve {add-on}" and "No thanks";
- a Your review section on Completed bookings: 1–5 stars and optional text, or the review already given;
- service history on each garage vehicle (`/account/garage/[id]#history`);
- the notification centre (`/account/notifications`), linked in the account navigation.

**Photos** are private: `/job-photos/[id]` serves a photo only to the booking's customer, its assigned staff member and admins (others get 404).

**Admin:**
- `/admin/reviews`: approve, hide and reply, newest pending first, each change audited;
- `/admin/templates`: the four templates (booking confirmation, reminder, ready for pickup, review request), with the list of placeholders; unknown placeholders are refused; "Use the default wording" restores one;
- the overview's average rating now comes from approved reviews.

**Homepage:** a "What customers say" section with the average, star ratings, first name and last initial, and the admin's reply. It appears only once a review is approved, and adds "Reviews" to the section links (D-28).

**Messages** ([messages.ts](../src/server/messages.ts)): confirmation and reminder emails from P4 now go through the templates. Their default wording is the P4 wording, so the earlier tests still check the same text. Every message to an account holder is also listed in their notification centre, marked "Not emailed" when they have turned email off (PT-03b).

## 3. Assumptions made in this phase

| # | Assumption | Basis |
|---|---|---|
| A-63 | **The job checklist is the service's list of what it includes** ("Hand wash", "Wheels and tyres", …), ticked per booking. Changing a service's list later doesn't remove ticks already saved for items still on it. | FR-A7a says "service checklist"; no source defines a separate checklist, and the inclusions list is already per service (P2). |
| A-64 | **The review request goes 4 hours after the job is marked Completed**, once, and not if the customer has already reviewed it or the booking is no longer Completed. Guests get none (they can't sign in to review). | UC-17 step 6: "a few hours later". TC-047 s7 checks it at +24 h. |
| A-65 | **The homepage shows the reviewer's first name and last initial** ("Casey S."), or "A customer" with no name. | Privacy: the homepage is public; no source says what name to show. |
| A-66 | **Team notes are not shown to the customer**; status changes and photos are. The note box says so. | FR-C8 names "status updates and photos"; TC-047 s3's note ("Scratch on rear bumper on arrival") is a staff record. |
| A-67 | **Extra work can be offered only while the job is In progress**, only for an account holder (a guest is asked in person or by phone), only for an active add-on not already on the booking, and staff may withdraw it before it's answered. **Ready for pickup is refused while a request is waiting.** | UC-17 alt 3a happens "during" the work; a pending request would otherwise outlive the job. |
| A-68 | **Approved extra work doesn't lengthen the booking.** The extra time is absorbed in the current appointment. | Changing the duration mid-job could overlap the next booking; no source covers it. |
| A-69 | **Staff may mark their own job Completed** once the balance is $0 (they can record it under D-02). | UC-17 step 5 "Admin or staff"; D-18. |
| A-70 | **Invoice, "work has started" and extra-work emails keep fixed wording**; only the four templates FR-A14 names are editable. | FR-A14 and TC-070 list exactly four. |
| A-71 | **A job can have up to 30 photos**, JPEG, PNG or WebP up to 8 MB each (the P2 image rules). | Limits the private storage one job can use. |

## 4. Checks run (exact commands, results on 2026-12-12)

| Command | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx vitest run --no-file-parallelism tests/unit/p7.test.ts` | **26 passed** |
| `npx vitest run --no-file-parallelism` | 15 files, **378 passed** (338 at the start) |
| `npx playwright test tests/e2e/p7.spec.ts tests/e2e/access.spec.ts` | **18 passed** |
| `npx playwright test` (full browser suite; includes `next build`) | **107 passed** (1.9 min) |

Note on the unit count: 338 + 26 (p7) = 364. The other 14 come from the existing access-policy test, which checks every area against every role; it gained the two new areas (`moderateReviews`, `messageTemplates`), so its table was updated.

Final run after the visual fixes and the extra TC-050 step (one command chain, 2026-12-12): `npx tsc --noEmit` exit 0; `npx vitest run --no-file-parallelism` 15 files, **378 passed**; `npx playwright test` **107 passed** (1.9 min).

**Problems found by these runs, and fixed:**
1. **The review thank-you disappeared.** After sending, the page refreshed into "You gave this job N stars" and the form, with its message, was removed. The form now stays mounted and shows either the thank-you or the saved review (the same rule as P6's forms).
2. **Test-only:** the TC-051 test closed staff02's browser before replaying its captured request; the TC-042 replay looked for the wrong form-field name (the browser sends `_1_rating`). Both fixed in the tests.
3. **TC-050 browser test didn't catch a missing step check.** With the "one step at a time" check removed, it still passed, because it only tried statuses with no next step. A replayed Confirmed → Ready request was added; it now fails without the check (see the safeguard table).

**Visual check:** screenshots at 1440 px of the job board, job page, customer progress, extra-work question, review form, service history, notification centre, admin reviews, templates and the homepage reviews section. Fixes from that review:
- the job page showed "Checklist" twice (section heading and form legend); the legend is now for screen readers only;
- times on the job page, progress and notification centre were in US format ("Feb 3, 2027, 9:00 AM"), unlike the rest of the app; a shared `formatMoment` now gives "Wed 3 Feb 2027, 09:00" in the business's time zone.

### Implemented vs verified by execution

| Item | Implemented | Verified by execution |
|---|---|---|
| Full job flow: board and checklist, photos, statuses, notices, note, cash balance, Completed, invoice, one review request, history photos (TC-047) | yes | yes: browser (all 8 steps, as staff01, then an admin) and unit (with the audit trail) |
| Customer sees In progress and the before photo, not the note (TC-038) | yes | yes: browser (photo fetched as the customer: 200 image/jpeg; another customer: 404) and unit |
| Service history: Civic has two, F-150 none (TC-039) | yes | yes: unit (both rows, dates, services, photos; cancelled excluded; another customer sees nothing); browser TC-047 s8 (one row, both photos load) |
| Ratings 0, 1, 5, 6 (TC-042) | yes | yes: browser (0 and 6 sent by replaying the captured request) and unit; the database check refuses 6 and a second row |
| No review for Confirmed; no second review (TC-043) | yes | yes: browser (form absent; replays refused; exactly one stored) and unit |
| Moderation and homepage display (TC-005) | yes | yes: browser (stars by their labels, reply, hidden one absent, Reviews link) and unit (average 4.5 of 2; audit) |
| Notification centre (TC-045) | yes | yes: browser and unit |
| Extra work approve (TC-048) and decline (TC-049, D-08) | yes | yes: browser (customer's buttons; staff page total and "To collect: $70") and unit (price lines, staff email). With a 10% tax rate: browser and unit "Review F-1" (added after review) |
| Status forward only (TC-050) | yes | yes: browser (pages and replayed requests for Booked, Completed, Cancelled, and a skipped step) and unit (all rows, skip and back) |
| Another staff member's job (TC-051, ACCESS-3, TC-073 job row) | yes | yes: browser (not listed; page 403; replay 403, status unchanged) and unit (every job action refused) |
| Completed refused while money is due (D-18) | yes | yes: unit; browser TC-047 (staff page says so, admin records the $30, then completes) |
| Edited templates used for the next message (TC-070) | yes | yes: browser (all four through the real flows: booking wizard, reminder job, staff Ready, Completed + 24 h) and unit; templates restored after |
| Email off: no emails, still listed (PT-03b) | yes | yes: browser (profile switch, booking through the wizard, reminder job; mailbox empty; both listed as "Not emailed") and unit |
| Customer notes shown to the assigned staff member (PT-05b) | yes | yes: browser (job board card and job page). The wizard storing the note is PT-05a (P4). |
| Photo upload through the form | yes | yes: browser (real JPEG files uploaded and fetched back). Unit tests insert media rows directly. |
| Access table for the new pages (PT-01) | yes | yes: browser `access.spec.ts` (4 new routes × 3 roles) |

### Safeguard checks (each removed in turn; the named tests must fail)

| Removed | Failed as expected |
|---|---|
| ACCESS-3: the assigned-staff check in `loadJob` | Unit "staff02's board doesn't list …"; browser "TC-051" |
| FR-A7c: "one step at a time" (kept only "has a next step") | Unit "skipping a step … or going back … is refused"; browser "TC-050" (after the replayed skip was added) |
| FR-C11a: the 1–5 range in `parseRating` | Unit "TC-042: 0 and 6 are refused …" |
| A-66: notes left out of the customer's progress | Unit "after a before photo and In progress … the team note isn't included" |

Each file was copied before its change, restored afterwards, and compared with the original (identical in every case). Script: run from the scratchpad, not kept in the project.

## 5. Traceability updates (Phase 7 rows)

| Row | Status | Evidence |
|---|---|---|
| FR-H5 approved reviews with stars and reply | Implemented, verified | Browser "TC-005", "TC-042" s2; unit "FR-A11 / TC-005". D-28 applied. |
| FR-C2c notification preference (PT-03b) | Implemented, verified | Browser and unit "PT-03b". (PT-03a in P4.) |
| FR-C4a notes visible to staff (PT-05b) | Implemented, verified | Browser "PT-05b". (PT-05a in P4.) |
| FR-C8 status and photos on the customer's booking | Implemented, verified | Browser "TC-038"; unit "FR-C8 / TC-038". A-66. |
| FR-C9 service history per vehicle | Implemented, verified | Unit "FR-C9 / TC-039"; browser "TC-047" s8. |
| FR-C11a review, rating 1–5 on the server | Implemented, verified | Browser and unit "TC-042". |
| FR-C11b refused when unfinished or reviewed | Implemented, verified | Browser and unit "TC-043". |
| FR-C15 notification centre | Implemented, verified | Browser and unit "TC-045". Promotions seeded only (plan note). |
| FR-A7a own jobs with checklist | Implemented, verified | Browser "TC-047" s1, "TC-051"; unit "UC-17 main flow", "ACCESS-3". A-63. |
| FR-A7b photos, statuses, notes, customer notified | Implemented, verified | Browser "TC-047" s2–s4, "TC-038"; unit "UC-17 main flow". |
| FR-A7c forward only | Implemented, verified | Browser and unit "TC-050". |
| FR-A7d extra work approved | Implemented, verified | Browser and unit "TC-048". A-67, A-68. |
| FR-A7e extra work declined (D-08) | Implemented, verified (unblocked by D-08) | Browser and unit "TC-049". |
| FR-A11 moderation | Implemented, verified | Browser and unit "TC-005". |
| FR-A14 four templates | Implemented, verified | Browser and unit "TC-070". A-70. |
| ACCESS-3 staff see only their own jobs | Implemented, verified | Browser and unit "TC-051"; TC-073 job row covered by it. |
| D-18 Completed needs $0 | Implemented, verified | Unit "D-18"; browser "TC-047" s5. A-69. |

## 6. Independent review

**First review: CHANGES REQUIRED.** The reviewer confirmed access (ACCESS-3, the photo route, admin-only moderation and templates), forward-only status with D-18, the notices and the review request, D-08, reviews with their database checks, D-28, the notification centre and PT-03b, PT-05b and migration 0007. It found no tests passing without exercising the behaviour, and re-ran typecheck (exit 0), unit (378 passed) and the full browser suite (107 passed). Its findings and what was done:

| # | Severity | Finding | Fix | Verified by |
|---|---|---|---|---|
| F-1 | Medium | With a tax rate set, the customer's approval screen and the staff add-on list showed the new total without tax ($88 → $128 at 10%), while the server stored and emailed $132. | One server function, `totalWithExtra`, gives the figure `decideExtraWork` stores. The job page's choices and the customer's page get it from the server; the components no longer add it up themselves. | Unit and browser "Review F-1" at 10% tax: staff label, email, customer screen and stored total all $132. With either screen put back to its old sum, the browser test failed; files restored and compared. |
| F-2 | Low | The report claimed unit coverage of tax for TC-048; every test ran at 0% tax. | Wording corrected in section 4; the F-1 tests now cover tax. | — |
| F-3 | Low | Nothing tested the invoice on each service-history entry (TC-039 s1). | Browser TC-047 s8 checks the entry's "Invoice (PDF)" link and that it returns a PDF (200, `application/pdf`, starts `%PDF-`). | Browser "TC-047" |
| F-4 | Low | `{details}` (several lines) was allowed in a subject, so a saved subject could contain line breaks: a header-injection risk once real mail is sent. | Saving refuses `{details}` in a subject, and every rendered subject is collapsed to one line (`renderSubject`). | Unit "saving checks …" (refusal, and a placeholder holding `\r\nBcc:` comes out on one line). With the collapsing removed, it failed; file restored and compared. |
| F-5 | Info | The "no pending extra work" check for Ready ran outside the locked transaction, so a request and a Ready at the same moment could both succeed. | Both now run under the booking's row lock: `requestExtraWork` re-checks In progress and inserts inside the lock; `advanceJob` checks pending requests inside its lock. | Unit "Review F-5" (Ready refused while one waits). The race itself can't be run on PGlite (transactions run one at a time), as with the date locks. |

Checks after the fixes (2026-12-12): `npx tsc --noEmit` exit 0; `npx vitest run --no-file-parallelism` 15 files, **380 passed** (`p7.test.ts` 28); `npx playwright test` **108 passed** (1.9 min; `p7.spec.ts` 14).

**Re-review: PASS** (2026-12-12). All five findings fixed; no new findings. The reviewer re-ran typecheck (exit 0), the unit suite (380 passed) and the full browser suite (108 passed). Not verified by the reviewer: the revert checks (it is read-only; it judged from the assertions that they would catch a revert), the F-5 race (PGlite), and the Stripe and PostgreSQL items carried from earlier phases.

## 7. Gaps carried forward

- **Text messages:** still not sent (as in P3); the email path is the one checked.
- **Creating promotions:** no feature; the notification centre lists them when they exist.
- **Stripe test-mode run (D-13)** and **date locks on real PostgreSQL:** as in Phases 4–6. Phase 7 adds no provider calls.
- P8: per-staff permissions (D-09) and role editing (D-29), revenue reports, enquiries (D-14).
