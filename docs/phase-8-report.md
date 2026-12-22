# Phase 8 report: reports, discount codes, privacy, contact form and staff permissions

Status: **implemented, verified by execution, and passed independent review (2026-12-13) after one round of fixes.**

Date: 2026-12-13. Nothing was committed or pushed; there is no git repository and no deployment.

## 1. Starting state and scope

**Starting state:**
- Phase 7 closed with an independent review PASS (re-review, 2026-12-12). See the [Phase 7 report](phase-7-report.md#6-independent-review).
- Checks at the start: typecheck 0; unit 380 passed; browser 108 passed.
- The file list with SHA-256 hashes is recorded in `.data/baselines/p8-start.sha` (247 files).

**Scope, from the plan's P8 row:**
- revenue reports for a date range, with CSV export;
- discount-code management (D-17: no redemption);
- download of personal data, and account deletion (D-15);
- the contact form, delivered as D-14 decides;
- the cookie check;
- per-staff permission grants (D-09) and role editing (D-29).

**Requirements:** FR-H9b, FR-H9c, FR-C16a, FR-C16b, FR-A6d, FR-A10a–c, FR-A13a, ACCESS-1, ACCESS-4, NFR-11b, NFR-11c.

**Decisions applied:** D-09, D-14, D-15, D-17, D-29.

**Tests in scope:** TC-008, TC-046, TC-067, TC-069, TC-073 (reports row), TC-075, TC-086 s2 (s1 re-run), PT-07.

**Out of scope:**
- discount-code redemption, and expiry or usage limits enforced at checkout (FR-A13b, deferred by D-17);
- gift cards and memberships (FR-H12);
- business settings for staff (D-09 keeps them admin-only).

## 2. What was built

**Database:** migration `drizzle/0008_p8_reports_promotions_privacy.sql` adds:
- `users.permissions` (text array, default empty);
- the `promotions` table (code unique, kind percent|amount, value, expiry, usage limit, times used);
- the `enquiries` table (name, email, phone, message, new|handled, timestamps).

**Staff permissions (D-09, D-29):**
- `src/lib/auth/policy.ts`:
  - four grants: View reports, Manage services and pricing, View all jobs, Manage bookings;
  - `canAccess` opens an area for staff only through a grant that names it;
  - business settings, staff, customer records, enquiries, discount codes and refunds stay with admins.
- The session reads permissions on every request, so a change applies from the staff member's next page.
- The staff page has a Role form (staff ↔ admin) and a Permissions form. Both are audited.
  - You can't change your own role.
  - The last admin can't be made staff (checked inside a locked transaction).
  - A role change clears grants.
- "View all jobs" widens `listJobs`, the job page (read-only) and the job-photo route. Every change to a job still needs the assigned staff member or an admin (`loadJob(..., "work")`, review F-1).
- The admin menu lists only what the user can open. Without "View all jobs", the job board is labelled "My jobs".

**Reports (UC-19):**
- `src/server/reports.ts`:
  - `parseRange`, `buildReport`, `rate`;
  - six CSV reports, guarded against spreadsheet formula injection.
- `app/admin/reports/page.tsx` shows:
  - a GET date-range form;
  - summary figures (revenue, completed, cancellation rate, repeat-customer rate, tax, kept fees);
  - by service, by staff, by week, by month, by day;
  - a "Download CSV" link for each.
- `app/admin/reports/export/route.ts` checks access on the server with `requireRoute("reports")`. It only reads.

**Discount codes (FR-A13a):**
- `src/server/promotions.ts`, a list page with a "new code" form, and a page per code. Edit and delete are audited.

**Contact form (UC-03, D-14):**
- `src/components/ContactForm.tsx` sits on the homepage under "Send us a message" (`#contact`).
- `src/server/enquiries.ts`:
  - stores the enquiry and emails the "Business email" setting, or every admin if that is blank;
  - a hidden honeypot field, and rate limits per address and per IP.
- An admin **Enquiries** page lists them. Each can be marked handled or new, or deleted.

**Personal data (FR-C16, D-15):**
- `src/server/privacy.ts`.
- **Download:** `GET /account/data` returns a JSON attachment with:
  - profile, vehicles, bookings with their payments (brand and last 4 digits only), saved cards (brand and last 4), reviews and notifications.
- **Delete:** a form on the profile page asks for the password and a tick box. One transaction:
  - anonymises the user and sets `deletedAt`;
  - ends all sessions and sign-in links;
  - removes holds, saved cards, notifications and admin notes about the customer;
  - blanks vehicle plates and photos and hides the vehicles;
  - shows reviews as "A customer";
  - scrubs stored copies of emails sent to them;
  - audits the deletion.
- Bookings, payments and job photos stay. The customer is signed out and sees "Your account has been deleted." on the sign-in page.

**Cookies (NFR-11b):** browsing the public site sets no cookies. Only strictly necessary cookies exist: the session cookie after sign-in, and the booking wizard's 30-day guest cookie once a visitor starts a booking. The map frame loads only on request (D-27). So no consent prompt is shown (A-81).

## 3. Assumptions made in this phase

| # | Assumption | Basis |
|---|---|---|
| A-72 | **The four grants open exactly:** "View reports": reports and their CSVs. "Manage services and pricing": services, prices and add-ons. "View all jobs": every job on the board and its page, **read-only** (status, checklist, notes, photos, extra work and payments stay with the assigned staff member or an admin). "Manage bookings": bookings, calendar and phone/walk-in entry. | D-09 names the four toggles but not their extent; "view" taken literally (review F-1). |
| A-73 | **Grant and role changes apply from the person's next page**, not to a page already open. A role change clears grants. You can't change your own role, and the last admin can't be made staff. | Sessions are read per request; avoids locking the business out. |
| A-74 | **Manual refunds and fee waivers stay admin-only, even with "Manage bookings".** A granted staff member can cancel a booking; the usual cancellation rules (D-23) then decide any fee and policy refund, as they would for an admin who doesn't waive. The refund form and the waiver tick box aren't shown to them, and the server refuses a forced waiver. | Refunds move money; D-09 doesn't list them (review F-2). |
| A-75 | **Revenue is the pre-tax price of Completed bookings, dated by appointment.** Tax collected and kept cancellation fees are shown as separate figures and aren't in revenue. | TC-067: $600 = 2 × $80 + 2 × $220 with 1 cancellation not counted. |
| A-76 | **"By service" puts a booking's whole pre-tax price, add-ons included, under its main service.** | Add-ons belong to the service booked; TC-067 has no add-ons. |
| A-77 | **"Bookings by staff" counts non-cancelled bookings in the range by assigned staff, plus "Unassigned".** Cancellation rate = cancelled ÷ all bookings in the range. | TC-067: staff01 2, staff02 2 (the cancelled one was staff01's); 1 of 5. |
| A-78 | **A repeat customer is one with a non-cancelled booking before the range starts.** Customers are matched by account, or by email for guests. | TC-067: "2 had an earlier booking", 2 of 4. |
| A-79 | **Enquiries go to the "Business email" setting, or every admin when it is blank.** They are always listed on the admin Enquiries page. At most 3 per address an hour; 5 per IP an hour **only once the client address is known** (`TRUSTED_PROXY_HOPS`, pending D-26); and at most 30 enquiry emails an hour business-wide. Past that cap enquiries are still stored and listed, just not emailed. A filled honeypot field is accepted silently and stored nowhere. | D-14; keeps the form from being used to flood the inbox (review F-4). |
| A-80 | **An account can't be deleted while a booking is Booked, Confirmed, In progress or Ready.** The customer is asked to cancel it or call first. The email address is freed for a new account. | D-15 keeps bookings; an anonymous active booking couldn't be contacted or paid. |
| A-81 | **No cookie prompt:** only strictly necessary cookies are set (sign-in session; the booking wizard's guest cookie). TC-086 s2 checks an empty cookie jar after loading and scrolling the homepage. | NFR-11b "where required"; plan note. |
| A-82 | **Discount codes:** 3–20 letters, numbers or hyphens, stored in capitals and unique. Percent is a whole number 1–100; amount is $0.01–$10,000. Expiry is not before today (an unchanged past expiry can still be saved). The usage limit is 1–100,000, or blank for none. | No source gives limits; TC-069 values fit them. |
| A-83 | **A report range is at most 400 days**; with no dates it shows the current Monday–Sunday week. | Bounds the query; "a week" is TC-067's unit. |

## 4. Checks run (exact commands, results on 2026-12-13)

| Command | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx vitest run --no-file-parallelism tests/unit/p8.test.ts` | **21 passed** (after review fixes) |
| `npx vitest run --no-file-parallelism tests/unit/policy.test.ts` | **88 passed** (grant table added) |
| `npx vitest run --no-file-parallelism` | 16 files, **430 passed** (380 at the start) |
| `npx playwright test tests/e2e/p8.spec.ts` | **10 passed** (after review fixes) |
| `npx playwright test` (full browser suite; includes `next build`) | **118 passed** (2.1 min) |

### Implemented vs verified by execution

| Item | Implemented | Verified by execution |
|---|---|---|
| Contact form confirms; delivered per D-14 (TC-008) | yes | yes: browser (form on the homepage, confirmation text, one email to the business address, listed on Enquiries, deleted as cleanup) and unit (stored row, email subject and body; every-admin fallback; field errors; honeypot; rate limit) |
| Download data; delete account; sign-in refused; not found by admin (TC-046) | yes | yes: browser (JSON file with profile, vehicle and booking; delete through the form; redirected and signed out; sign-in refused; admin search by email and name finds nothing) and unit (wrong password, unticked box, sessions removed, anonymised row, bookings and payments kept, cards, notifications and plate removed, email copies scrubbed, address reusable; A-80 open-booking refusal; review kept as "A customer") |
| Reports for range R, empty week, CSVs, read-only (TC-067) | yes | yes: browser (all figures and tables, all six CSV downloads compared line by line, the empty week, bookings and payments snapshots equal before and after) and unit (same figures; snapshot) |
| Revenue by day and by month (PT-07) | yes | yes: browser (range across 28 Feb / 1 Mar) and unit (range across 31 Mar / 1 Apr, unfinished booking excluded, monthly CSV) |
| Discount codes entered and reopened, times used 0 (TC-069) | yes | yes: browser (both codes created through the form, list row values, edit form values, times used 0, both deleted) and unit (stored values; duplicate refused; 10 invalid inputs refused with nothing stored) |
| Reports refused to staff: menu, page, export replay (TC-073 reports row, ACCESS-1) | yes | yes: browser (no menu link; page 403; the admin's captured export URL 403 for staff01) |
| Grant and remove reports access (TC-075, ACCESS-4, FR-A6d) | yes | yes: browser (admin ticks "View reports"; staff01 then has the menu link, page 200, export 200, settings still 403; grant removed, page and export 403 again) and unit (session-level, audit summaries, all four grants and non-grantable areas in `policy.test.ts`) |
| "View all jobs" widens the job board and job pages, read-only (F-1) | yes | yes: unit (listed; page data with `canWork: false`; status, note and checklist refused and nothing stored; assigned staff and admin still can) and browser "Review F-1" (view-only line, no status buttons or payment form) |
| Fee waiver and manual refund admin-only with "Manage bookings" (F-2) | yes | yes: browser "Review F-2" (no refund form or tick box for staff01; a forced waiver refused, booking still Confirmed; admin still sees the refund form) |
| Unknown or built-in report names 404; data and export routes refuse anonymous, staff and admin (F-3, F-5) | yes | yes: browser "Review F-3 and F-5" |
| Business-wide enquiry email cap (F-4) | yes | yes: unit "review F-4" (cap lowered to 2: 3 stored, 2 emailed) |
| Open-booking check repeated under the lock (F-6) | yes | No: the race can't be produced in a test here; read in code (`privacy.ts`, inside the transaction) |
| Role editing (D-29) | yes | yes: unit (own role refused, promote clears grants, invalid role, last admin kept). Browser: form shown, not driven |
| No cookies before any choice (TC-086 s2); privacy policy from the footer (s1) | yes | yes: browser (fresh context: empty cookie jar after load and scroll; footer link opens the policy) |
| Business email setting | yes | yes: indirectly (set through the test hook in TC-008). The settings form field wasn't driven by a test |
| Access table for the new pages (PT-01) | yes | yes: browser `access.spec.ts` (4 new pages × 3 roles); the two new non-page routes (`/account/data`, `/admin/reports/export`) in "Review F-3 and F-5" |

### Safeguard checks (each removed in turn; the named tests must fail; file restored and compared byte for byte)

| Removed | Failed as expected |
|---|---|
| Report revenue limited to Completed | Unit "TC-067 s1" |
| The grant held by the staff member, in `canAccess` | Unit `policy.test.ts` "D-09" (4 tests); unit "TC-075" |
| Honeypot check | Unit "a filled hidden field stores nothing" |
| A-80 open-booking refusal | Unit "A-80" |
| Deleting the user's sessions in `deleteAccount` | Unit "s2–s4", after the test was changed to count session rows before `readSession` (which also refuses a deleted user and had hidden the gap) |
| Clearing grants on a role change | Unit "D-29" |
| F-1: the "view" restriction on the all-jobs grant | Unit "'View all jobs' … read-only" |
| F-2: the server's waiver refusal (together with F-3's `Object.hasOwn`) | Browser "Review F-2" and "Review F-3 and F-5" |
| F-4: the business-wide email cap | Unit "review F-4" |
| F-5: removing admin notes on deletion | Unit "s2–s4" |

## 5. Traceability updates (Phase 8 rows)

| Row | Status | Evidence |
|---|---|---|
| FR-H9b contact form confirms | Implemented, verified | Browser "TC-008" s1; unit "UC-03". |
| FR-H9c enquiry reaches the business (D-14) | Implemented, verified (unblocked by D-14) | Browser "TC-008" s2; unit "TC-008", "A-79". |
| FR-C16a download personal data | Implemented, verified | Browser "TC-046" s1; unit "s1". |
| FR-C16b delete account (D-15) | Implemented, verified | Browser "TC-046" s2–s4; unit "s2–s4", "A-80". |
| FR-A6d set permissions (D-09) | Implemented, verified (unblocked by D-09) | Browser "TC-075"; unit "TC-075", `policy.test.ts` "D-09 / ACCESS-4". Role editing (D-29): unit "D-29". |
| FR-A10a reports for a range | Implemented, verified | Browser and unit "TC-067" s1–s2. A-75 to A-78. |
| FR-A10b revenue by day and month | Implemented, verified | Browser and unit "PT-07". |
| FR-A10c CSV matches; read-only | Implemented, verified | Browser and unit "TC-067" s3–s4. |
| FR-A13a create discount codes | Implemented, verified | Browser and unit "TC-069". A-82. FR-A13b stays deferred (D-17). |
| ACCESS-1 staff never see reports (without a grant) | Implemented, verified | Browser "TC-073 (reports row)"; `access.spec.ts`. |
| ACCESS-4 admin grants access | Implemented, verified (unblocked by D-09) | Browser and unit "TC-075". |
| NFR-11b cookie consent where required | Implemented, verified | Browser "TC-086" s2. A-81. |
| NFR-11c data export and deletion | Implemented, verified | As FR-C16a/b. |

## 6. Independent review

**First review: CHANGES REQUIRED.** The reviewer confirmed TC-067 (figures, CSVs line by line, read-only), PT-07, the TC-073 reports row and TC-075, the grant boundaries, D-29, TC-069, TC-008 / D-14, TC-046 / D-15, TC-086 and migration 0008, and found no tests passing without exercising the behaviour. It re-ran typecheck (exit 0), unit (429 passed) and the full browser suite (115 passed). Its findings and what was done:

| # | Severity | Finding | Fix | Verified by |
|---|---|---|---|---|
| F-1 | Medium | "View all jobs" let staff change other people's jobs (status up to Completed, notes, photos, checklist, extra work), not just view them. | `loadJob` takes a mode: the grant opens "view" only; every write uses "work" (assigned staff or admin). The job page shows a "View only" line and no controls. A-72 and the hint updated. | Unit and browser "Review F-1"; with the mode check removed, the unit test failed; file restored and compared. |
| F-2 | Low | With "Manage bookings", staff could waive the fee (a larger refund) and saw a refund form the server refused. | The cancel action refuses a waiver without the `refunds` area; the page hides the tick box and the refund form. A-74 and the hint reworded. | Browser "Review F-2"; with the server check removed, it failed; restored and compared. |
| F-3 | Low | `kind in CSV_REPORTS` accepted `toString`, `constructor`, `__proto__`. | `Object.hasOwn`. | Browser "Review F-3 and F-5" (all three and an unknown name 404); with `in` back, it failed; restored and compared. |
| F-4 | Low | The per-IP limit is off without `TRUSTED_PROXY_HOPS` (D-26), so changing address on each message got past the limit. | A business-wide cap of 30 enquiry emails an hour; enquiries past it are stored but not emailed. A-79 states the D-26 dependency. | Unit "review F-4"; with the cap removed, it failed; restored and compared. |
| F-5 | Low | Report overstatements: "no cookies before sign-in" (the wizard's guest cookie); the access row; admin-note removal not asserted. | Wording corrected (section 2, A-81, section 4); browser checks for `/account/data` and the export route; unit asserts admin notes are removed. | Browser "Review F-3 and F-5"; unit "s2–s4" (failed with the note deletion removed). |
| F-6 | Low | The open-booking check ran before the deletion transaction. | Repeated inside the transaction after locking the user row. | Code only (see section 4). |

Observation kept as is: a deleted account's past bookings keep the booking's address and notes, and enquiries sent from that address remain, as D-15 keeps bookings. Noted for the owner.

**Re-review: PASS (2026-12-13).** The reviewer read each fix and its tests and re-ran typecheck (exit 0), unit (430 passed) and the full browser suite (118 passed). It closed F-1 to F-6, noting one Low residual on F-6: booking finalisation locks the date, not the customer's user row, so the re-check narrows the window rather than closing it under READ COMMITTED. Left as is and recorded here; closing it means `finalize` locking the customer row before inserting.
