# Phase 6 report: reschedule, cancel and payments

Status: **implemented, verified by execution, and passed independent review (2026-12-12) after two rounds of fixes.**

Date: 2026-12-12. Nothing was committed or pushed; there is no git repository and no deployment.

## 1. Starting state and scope

**Starting state:**
- Phase 5 closed with an independent review PASS (round 2). See the [Phase 5 report](phase-5-report.md#6-independent-review).
- Checks at the start: typecheck 0; unit 289 passed; browser 77 passed.
- The file list with SHA-256 hashes is recorded in `.data/baselines/p6-start.sha` (206 files).

**Scope, from the plan's P6 row:**
- customer reschedule and cancel, with the cutoff and fee (D-04 to D-07);
- the guest rule (D-25);
- deposit refund through the provider;
- the status guard;
- admin payments: deposit, cash or card balance, refund;
- invoice paid or outstanding;
- the customer paying the balance with a saved card;
- invoice and receipt PDFs;
- audit of payments;
- cutoff and fee settings;
- provider keys (FR-A16c).

**Money on admin cancel (D-23):** carried here from P5.

**Requirements:** FR-C7a–h, FR-C10a–c, FR-A9a, FR-A9b (D-02), FR-A15 (payments), FR-A16a (cutoff and fee), FR-A16c.

**Tests in scope:**
- TC-029, TC-030, TC-031, TC-034, TC-040, TC-041, TC-065;
- TC-032 (D-05), TC-033 (D-04) and TC-066 (D-02), each unblocked by its decision;
- TC-071 (whole), TC-072 s4, TC-074 s2;
- PT-04.

**Out of scope:**
- job checklist, photos and staff status changes (P7);
- reviews and the average rating (P7);
- per-staff permission grants (D-09, P8);
- running the Stripe adapter against Stripe's test mode (D-13; needs keys and network).

## 2. What was built

| Area | Where |
|---|---|
| Schema: `payments` gains `method` (card, cash, in_person_card), `recorded_by`, `refund_of`, `note`; kinds are now deposit, balance, refund and fee. New `fake_provider_events` table (the stand-in provider's charges and refunds). | `src/db/schema.ts`, migration `drizzle/0005_p6_payments.sql` |
| Settings: `cancelCutoffHours` (0–336, default 24) and `cancelFeeCents` (0–$10,000, default $25), validated and saved from the business settings form | `src/lib/settings.ts`, `src/server/site.ts`, `app/admin/settings/*` |
| Provider interface: `refund(paymentRef, cents)` and `chargeSaved(...)`. The stand-in records each charge (on capture too) and each refund, and refuses a refund above what is left on the charge. Stripe: `POST /v1/refunds` and an off-session, confirmed PaymentIntent. | `src/server/payments/{types,fake,stripe}.ts` |
| Money rules: ledger (paid, refunded, fees, credit, due, paid or outstanding); cutoff check; fee kept from the deposit; refund to the original card or in cash; settling a cancellation; payments recorded by admin or staff; admin refunds; customer balance payment with a saved card | `src/server/booking/money.ts` |
| Customer changes (UC-08): preview of the terms; cancel; reschedule (own time excluded, reminder moved, staff kept only if free); fee confirmation; notices to customer and staff | `src/server/booking/changes.ts`, `src/server/booking/notices.ts` |
| Admin cancel with D-23 money: terms per reason shown before cancelling; waive option; no-show keeps the deposit | `src/server/booking/admin.ts` (`adminCancelTerms`, `cancelByAdmin`) |
| Availability can leave one booking out (for rescheduling it) | `src/server/booking/availability.ts` |
| PDF writer (no dependency; Helvetica, text and rules, uncompressed) and invoice and receipt documents | `src/lib/pdf.ts`, `src/server/booking/documents.ts` |
| PDF routes: customer (own booking only) and admin | `app/account/appointments/[id]/{invoice,receipt}/route.ts`, `app/admin/bookings/[id]/{invoice,receipt}/route.ts`, `src/server/booking/document-routes.ts` |
| Server actions: customer cancel, reschedule times, reschedule, pay balance; admin record payment and refund; staff record payment (`recordPayment` area: staff and admin, ownership checked in the service) | `app/actions/booking-changes.ts`, `app/actions/admin-bookings.ts`, `src/lib/auth/policy.ts` |
| Customer appointment page: Reschedule and Cancel with the fee or "No fee"; Pay the balance; invoice and receipt links; invoice status | `app/account/appointments/[id]/{page,ChangeControls}.tsx`, `src/components/BookingSummary.tsx` |
| Admin booking page: record payment, refund, cancel with money preview, PDF links | `app/admin/bookings/[id]/{page,AdminControls}.tsx` |
| Job board: amount to collect; record a payment on your own job | `app/admin/jobs/page.tsx` |
| Dev provider dashboard (only while the stand-in is in use) and the provider status on settings | `app/admin/provider/page.tsx`, `app/admin/settings/page.tsx` |
| Overview: a kept fee is not counted as new revenue; today's unpaid amounts use the ledger | `src/server/booking/admin.ts` |
| Test hooks: `provider-events` (GET); `payment` and `saved-card` (POST); the `booking` hook's `payCents` now also records the charge at the stand-in | `app/api/test/[hook]/route.ts`, `src/server/booking/seed.ts` |

## 3. Assumptions made in this phase

| ID | Assumption | Why |
|---|---|---|
| A-50 | **The cutoff is compared to the minute.** For a 10:00 booking and a 24-hour cutoff, the whole minute D-1 10:00 counts as exactly at the cutoff, and so as outside (D-04). From 10:01 it is inside. | Bookings start on whole minutes. TC-033 says "cancel at exactly D-1 10:00", which can only be run if that minute counts. |
| A-51 | **Rescheduling and staff.** The new time must be one the customer could book (same rules as the wizard, with this booking left out). The assigned staff member keeps the job only if they can work the new time; otherwise it becomes unassigned and they are told. The 24-hour reminder moves with the booking. | UC-08 step 4 tells the staff member; the admin reassigns as in P5. |
| A-52 | **Online balance payment** is offered once the job is Ready for pickup or Completed, for the full amount due, with a card the customer saved (D-24). Before that, or with no saved card, the page says to pay at pickup. | UC-10 and TC-040 start from Ready; nothing defines part payments. |
| A-53 | **A kept fee** is a `fee` row against the deposit; no money moves. The customer's credit drops by the fee. After a late reschedule the deposit counts for $25 and the balance due rises to $55. After a late cancel the rest of the deposit is refunded (D-06). | UC-08 3a: "the fee is kept from the deposit". |
| A-54 | **Fee confirmation.** The customer's request carries the fee they were shown. The server works the fee out again and goes ahead only if they match. Otherwise it asks again with the current fee. A request without a fee never pays one silently. | UC-08 3a: "show the fee and ask for confirmation". This also covers a stale page and a tampered request. |
| A-55 | **Provider keys (FR-A16c)** are server secrets (`PAYMENT_PROVIDER`, `STRIPE_SECRET_KEY`), set in the environment, never stored in the database or shown. The settings page says which provider is in use and whether the key is live or test. | "Stored as secrets, never shown back" (plan row FR-A16c). Approved by the user as D-30. |
| A-56 | **Refunds.** "To the card" refunds card payments only, through the provider, against the charge they came from; asking for more than the cards can take is refused, and the admin chooses cash for the rest (review F-3). "Cash" refunds are recorded only. An admin can refund at most the money still held (received less refunds and kept fees). | UC-18; TC-065. |
| A-57 | **D-23 applied.** For any reason except a no-show, an admin cancel uses the customer's cutoff rule: inside the cutoff the fee is kept and the rest refunded; outside, a full refund. The admin can waive the fee. A no-show keeps what is left of the deposit, and any other payment is refunded. The money outcome is shown before cancelling. | D-23. An earlier draft made "business had to cancel" always refund in full. That went beyond D-23 and was removed before this report. |
| A-58 | **Staff payments (D-02).** On the job board, staff record cash or in-person card payments on jobs assigned to them, up to the amount due. They can't refund or open the booking page. | D-02. |
| A-59 | **Invoice and receipt.** The invoice is "Paid" when nothing is due, otherwise "Outstanding". It isn't shown for a cancelled booking. The PDF invoice lists the price lines, tax, total, deposit, balance paid, refunds, fees kept, balance due and status. The receipt lists each payment with date and method. | FR-C10b, FR-A9a. |
| A-61 | **A refund the provider refuses undoes the cancellation** (review F-1, F-2). The whole change is rolled back: status, fee row and notices. The customer is told their booking has not been cancelled and to try again or call; the admin is told why. The failure is written to the audit log (`payment.refund_failed`). If one card refund had already gone through before another failed, that refund is kept and recorded, because the money really moved. | UC-08 postcondition: "Cancelled with any refund or fee recorded". Cancelling without the refund would lose the customer's money silently. |
| A-62 | **The admin cancel outcome shown is the outcome applied** (review F-5). The page sends back the fee and refund it showed. If the server now works out a different outcome (the cutoff passed, a payment changed), it refuses and shows the new figures. | Same rule as the customer's fee confirmation (A-54). |
| A-60 | The **overview's revenue** leaves out fee rows (that money was counted when the deposit came in); refunds are subtracted. | Avoids counting the fee twice. |

## 4. Checks run (exact commands, results on 2026-12-12)

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run --no-file-parallelism tests/unit/p6.test.ts` | **33 passed** |
| `npx vitest run --no-file-parallelism` | 14 files, **328 passed** |
| `npx playwright test tests/e2e/p6.spec.ts` | **14 passed** |
| `npx playwright test` (full browser suite; includes `next build`) | **91 passed** (1.7 min) |

After the review fixes (section 6), on 2026-12-12:

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run --no-file-parallelism tests/unit/p6.test.ts` | **41 passed** |
| `npx vitest run --no-file-parallelism` | 14 files, **336 passed** |
| `npx playwright test tests/e2e/p6.spec.ts tests/e2e/p4.spec.ts` | **39 passed** |
| `npx playwright test` (full suite, fresh build), run twice in a row | **94 passed** both times (1.7 min each) |
| Safeguard: the three refund-failure fixes removed together | the 4 "Review F-1, F-2" unit tests failed; files restored and confirmed identical with `cmp` |

**Problems found by these runs, and fixed:**
1. **Success messages disappeared** (9 browser failures in the first run). After a successful cancel, payment or refund, the page refreshed into a state where that form no longer applied, and the form was removed along with its message. The forms now stay in a fixed place and show their result.
2. **New provider events were found by position.** The tests took the events added since a count, but events are sorted by time and the test clock moves between tests. They now compare by id, in both the unit and browser tests.
3. **TC-059 (P5) unit test.** It expected `cancelByAdmin` to return exactly `{ ok: true }`. P6 adds the fee and refund amounts, so it now expects `{ ok: true, feeCents: 0, refundedCents: 0 }`.
4. **TC-041 (P4) browser test.** It lists the payment columns; the four new ones (no card data) were added to that list.

**Visual check:** screenshots at 1440 px of:
- the customer page (cancel with fee, reschedule, pay balance);
- the admin booking page;
- the staff job board.

Fixes from that review:
- radio groups had the text-box styling and sat above their labels;
- the Cancel panel was full width above the other panels;
- the booking's own current time was offered as a reschedule option.

**Tooling note (disclosure):** while tidying files I ran `npx prettier`. npx downloaded Prettier 3.10.2 into the npx cache (`~/.npm/_npx`). It was not added to the project, and the project's dependencies are unchanged. Its only effect was rewrapping four P6 files at 80 columns: the admin booking page and controls, the customer change controls, and the job board. This broke my own rule of downloading nothing without permission. It was not used again.

### Implemented vs verified by execution

| Item | Implemented | Verified by execution |
|---|---|---|
| Reschedule outside the cutoff, Booked and Confirmed (TC-029) | yes | yes: browser (all 5 steps) and unit |
| Cancel outside the cutoff, refund to card 4242 (TC-030) | yes | yes: browser (provider dashboard, admin payments, wizard) and unit |
| Cancel inside the cutoff: fee shown, decline, confirm (TC-031); remainder refunded (D-06) | yes | yes: browser and unit |
| Reschedule inside the cutoff (TC-032, D-05) | yes | yes: browser and unit |
| Exactly at the cutoff (TC-033, D-04); 25 h, 24 h, 23 h 59 min, 23 h | yes | yes: browser (24 h) and unit (all four) |
| Status guard and replayed requests (TC-034) | yes | yes: browser (captured `next-action` requests replayed for each status) and unit |
| Another customer's booking (TC-074 s2) | yes | yes: browser (page 404, PDFs 404, replay refused; admin PDFs 403/401) and unit |
| Guests can't change bookings online (D-25) | yes | yes: unit |
| Pay balance with saved card; PDFs (TC-040) | yes | yes: browser (PDF bytes read for $80, $50, $30) and unit |
| No card numbers stored, re-run after the balance payment (TC-041) | yes | yes: browser (`search-db` over every table) and unit |
| Admin payments and refunds, invoice state (TC-065) | yes | yes: browser and unit |
| Staff record a balance on their own job only (TC-066, D-02) | yes | yes: browser (replay for another's job refused) and unit |
| Audit log of a move, a price change and a payment (TC-071 whole) | yes | yes: browser (audit page names the admin) and unit |
| Cutoff and fee settings (TC-072 s4) | yes | yes: browser and unit |
| Cancel notices to customer and staff (PT-04) | yes | yes: browser and unit |
| Admin cancel money (D-23) | yes | yes: browser and unit |
| Provider status, keys never shown (FR-A16c) | yes | yes: browser (status text; no `sk_` string in the page) |
| Stripe `refund` and `chargeSaved` | yes | **no**: not run without Stripe test keys and network (D-13) |
| Date locks in reschedule on PostgreSQL | yes | **no**: PGlite runs transactions one at a time (as in P4 and P5) |
| PDFs in a PDF viewer | yes | **partly**: the structure is checked (xref offsets, stream length, escaping) and the text is read from the bytes; not opened in Acrobat or Preview |

### Safeguard checks (each removed in turn; the named tests must fail)

| Removed | Failed as expected |
|---|---|
| D-04: changed `msLeft < cutoff` to `<=` | Unit "exactly 24 hours before: outside, no fee, full refund" |
| D-02: the staff ownership check in `recordPayment` | Unit "staff01 records $30 cash … staff02 is refused …" |
| UC-08 3a: the fee confirmation check | Unit TC-031 "12 hours before …", "a fee that differs …", TC-032 "12 hours before …" |

Each file was restored after its check, and `cmp` confirmed it matched the copy taken before the change.

## 5. Traceability updates (Phase 6 rows)

| Row | Status | Evidence |
|---|---|---|
| FR-C7a reschedule outside cutoff | Implemented, verified | Browser "TC-029 (booked)", "TC-029 (confirmed)"; unit "UC-08 reschedule outside the cutoff (TC-029)". |
| FR-C7b cancel outside cutoff refunds deposit (D-07) | Implemented, verified | Browser "TC-030 / PT-04"; unit "UC-08 3b …". |
| FR-C7c cancel inside cutoff keeps the fee; remainder refunded (D-06) | Implemented, verified | Browser "TC-031"; unit "UC-08 3a …". |
| FR-C7d reschedule inside cutoff (D-05) | Implemented, verified (unblocked) | Browser "TC-032 (D-05)"; unit "D-05 …". |
| FR-C7e exactly at the cutoff (D-04) | Implemented, verified (unblocked) | Browser "TC-033 (D-04)"; unit "D-04 …" (4 rows). A-50. |
| FR-C7f only Booked or Confirmed, enforced on the server | Implemented, verified | Browser "TC-034"; unit "UC-08 precondition …". |
| FR-C7g cancel notifies customer and staff | Implemented, verified | Browser "TC-030 / PT-04"; unit "PT-04". |
| FR-C7h guests (D-25) | Implemented, verified | Unit "D-25 …"; the P4 confirmation email tells guests to create an account or call. |
| FR-C10a pay balance with a saved card | Implemented, verified | Browser and unit "TC-040". A-52. |
| FR-C10b invoice and receipt PDF | Implemented, verified | Browser "TC-040 / TC-041" step 5; unit PDF structure test. |
| FR-C10c no card numbers stored | Implemented, verified | Browser "TC-040 / TC-041" (after the balance payment) and P4 "TC-041". |
| FR-A9a record payments and refunds; invoice state | Implemented, verified | Browser and unit "TC-065"; "TC-030" step 4; "TC-040" step 4. |
| FR-A9b staff record a balance (D-02) | Implemented, verified (unblocked) | Browser "TC-066 (D-02)"; unit "D-02 …". |
| FR-A15 audit log (now including payments) | Implemented, verified (whole) | Browser "TC-071"; unit "FR-A15 …". |
| FR-A16a cutoff and fee | Implemented, verified | Browser "TC-072 s4"; unit "FR-A16a …". |
| FR-A16c provider keys | Implemented, verified (status only) | Browser "TC-072 s4" (provider status, no key in page). A-55. |
| FR-A3d money on admin cancel (D-23) | Implemented, verified | Browser "D-23 …"; unit "D-23 …". A-57. |
| ACCESS (TC-074 s2) | Implemented, verified | Browser "TC-074 s2"; PT-01 table gains `/admin/provider`. |

## 6. Independent review

**First review: CHANGES REQUIRED.** The reviewer confirmed the cutoff and fee rules (D-04 to D-07, D-23), the status guard, ownership checks, the guest rule, staff payments, PDFs, audit entries and settings, and found no tests that pass without exercising the behaviour. Its findings and what was done:

| # | Severity | Finding | Fix | Verified by |
|---|---|---|---|---|
| F-1 | High | A customer cancel went ahead when the card refund failed; nothing recorded the failure, and the customer was told only "cancelled". This also hit card deposits captured before P6, which the stand-in had no charge record for. | A refused refund now throws inside the transaction, so the cancel (status, fee row, notices) is rolled back. The customer is told it has not been cancelled. The failure is audited. Migration `0006_p6_backfill_charges.sql` adds the missing charge records for earlier deposits. (A-61) | Unit "Review F-1, F-2" (4 tests); browser "Review F-1"; unit "migration 0006" |
| F-2 | Medium | An admin cancel returned an error when the refund failed, but the cancel and a $25 fee row were already saved. With several card payments, earlier provider refunds were kept while the admin saw only an error. | The same rollback. Refunds that had already gone through are recorded (in payments, the audit log and the stand-in's records), and the message says how much. | Unit "F-2 admin cancel", "F-2 partial" |
| F-3 | Low | "Refund to the card" quietly recorded any amount beyond the card payments as a cash refund. | Refused, with "Only $50 can go back to a card. Refund the rest in cash." (A-56) | Unit "Review F-3" |
| F-4 | Low | Inside the cutoff with a $0 fee, the page said "more than 24 hours before". | Separate wording: "It's less than 24 hours before your appointment, but no fee applies." | Browser "Review F-4" |
| F-5 | Low | The admin cancel outcome wasn't checked again at submit. | The form sends the outcome it showed; a different outcome is refused. (A-62) | Unit "Review F-5"; browser "Review F-5" |
| F-6 | Low | FR-A16 lists payment provider keys as a business setting; A-55 keeps them as server secrets. | **Not changed. The user approved keeping them as secrets on 2026-12-12 (D-30).** Storing a live secret key in the database and editing it in a web form is a security risk, and the settings page already shows which provider and mode are active. | — |
| F-7 | Low | The TC-041 CVC search (`987`) hit one `outbox` row in one full run. | Short-value searches now look only in text, JSON and number columns. Searching each whole row as text also matched timestamps whose digits happened to include `987`. | Full suite twice: 94 passed both times |
| F-8 | Info | The PDF writer had one page only; Stripe refund and charge calls had no idempotency key. | Lines past the bottom margin start a new page, with page numbers. Refunds and saved-card charges send an `Idempotency-Key` built from the payment, the amount already handled and the amount, so a retry is not done twice. (Stripe calls still not run: D-13.) | Unit "Review F-8"; Stripe part by reading only |

**Re-review 1: CHANGES REQUIRED, one new finding.** The reviewer confirmed F-1 to F-5, F-7 and the PDF part of F-8 as fixed, F-6 as settled by D-30, and re-ran its probe (both flows now roll back). It found:

| # | Severity | Finding | Fix | Verified by |
|---|---|---|---|---|
| N-1 | Medium | The balance charge's idempotency key (`balance:<id>:<credit>:<due>`) repeats after a refund puts the amount due back where it was. On Stripe, a second real payment within 24 hours would return the first charge without taking money, and the invoice would show Paid. Found by reading; Stripe isn't run here. | The key is now `balanceKey(id, rows, due)`: the number of payment rows and the latest row's id. A true retry (rolled back, rows unchanged) repeats it; any money movement adds a row and changes it. The stand-in provider now honours keys the way Stripe does (same key, first response, nothing new), so this can be tested. | Unit "Re-review N-1" (2 tests). With the old key put back, the pay–refund–pay test failed; file restored and checked with `cmp`. |

Checks after N-1: `npm run typecheck` exit 0; `npx vitest run --no-file-parallelism` 14 files, **338 passed** (`tests/unit/p6.test.ts` 43); `npx playwright test` **94 passed**.

**Re-review 2: PASS** (2026-12-12). N-1 fixed; no new findings. The reviewer re-ran typecheck (exit 0), the unit suite (338 passed) and the full browser suite (94 passed). It noted, as not blocking, that the latest row id depends on rows sorted by creation time; the row count already changes the key after any money movement. Still not verified, by the reviewer or by me: the Stripe calls (D-13), locks on real PostgreSQL, the PDFs in a viewer.

## 7. Gaps carried forward

- **Settled (review F-6):** D-30, approved by the user 2026-12-12: payment provider keys stay server secrets (A-55).

- **Stripe test-mode run (D-13):** the new `refund` and `chargeSaved` calls join capture and void on the list to run with test keys. Phase 4's L-6 (capture inside the transaction) still applies, and refunds and saved-card charges also call the provider inside a transaction.
- **Date locks on real PostgreSQL:** as in Phases 4 and 5.
- **Staff payment history:** D-02 allows nothing beyond the job. Staff see only "To collect" or "Paid in full" on their board.
- P7: job checklist, photos, statuses, reviews and the average rating.
