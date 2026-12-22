# Phase 3 report: profile, garage, staff and availability setup

Prepared 2026-12-11 · status: **independent review PASS (2026-12-12), five low findings; four fixed, one recorded as D-29.** On 2026-12-12 the user wrote "continue through all phasing without asking for user input continue with agent review": later phases proceed after a reviewer PASS without a stop for approval.

## 1. Starting state and approved scope

- **Approval:** the user wrote "Approve, start P3" on 2026-12-11. That approved Phase 2 and authorised Phase 3 only. D-27 and D-28 were accepted as recommended (plan §3.1).
- **Starting state:** Phase 2 as reviewed (PASS, round 2): typecheck OK, 160 unit tests, 29 browser tests. A checksum list of the 126 starting files is at `.data/baselines/p3-start.sha`. There is no git repository, by instruction.
- **Carried in from the approval:** D-27, the click-to-load map. It was applied first, before the Phase 3 features (section 2, first row).
- **Scope (plan §6, row P3):**
  - **Requirements:** FR-C2a, FR-C3 (garage), FR-A4 (configuration), FR-A6a, FR-A6b (set-up).
  - **Use cases:** UC-06, UC-15, UC-16 (staff part).
  - **Tests:** TC-035 steps 1–2, TC-036 steps 1 and 3, TC-063 steps 1–2. The garage half of TC-036 step 4 (remove the vehicle) is run too. Its wizard half is P4.
  - **Exit criteria:** data persists and reloads; a staff account signs in to the job board shell.

## 2. What was built

| Area | Files | Requirement |
|---|---|---|
| **D-27:** the homepage map shows a "Show map" button. The OpenStreetMap frame is created only after the click. | [src/components/MapEmbed.tsx](../src/components/MapEmbed.tsx), [app/(public)/page.tsx](../app/(public)/page.tsx) | FR-H8a, NFR-11 |
| Schema and migration. Users gain a default address and email/SMS preferences. New tables: `vehicles` (entity Vehicle), `staff_hours` and `staff_days_off` (entity StaffSchedule). `media.is_public`. Token kinds `set_password` and `change_email` with a payload. | [src/db/schema.ts](../src/db/schema.ts), [drizzle/0002_p3_profile_garage_staff.sql](../drizzle/0002_p3_profile_garage_staff.sql) | FR-C2, FR-C3, FR-A6 |
| Profile service: name, phone, default address and both preferences. An email change takes effect only through a link sent to the new address. | [src/server/profile.ts](../src/server/profile.ts), [app/(public)/confirm-email/page.tsx](../app/(public)/confirm-email/page.tsx) | FR-C2a |
| Garage service:<br>- validation;<br>- add, edit, remove, scoped to the owner;<br>- old photo files discarded when replaced or removed. | [src/server/garage.ts](../src/server/garage.ts) | FR-C3, UC-06 |
| Private files:<br>- vehicle photos are stored with `is_public = false`;<br>- `/media/<id>` refuses private files;<br>- the owner gets the photo from `/account/garage/<id>/photo`, which checks the session and ownership first (review P2 F-8). | [src/lib/media.ts](../src/lib/media.ts), [app/account/garage/[id]/photo/route.ts](../app/account/garage/%5Bid%5D/photo/route.ts), `requireRoute` in [src/server/web.ts](../src/server/web.ts) | FR-C3, NFR-7 |
| Staff service:<br>- create a staff or admin account (invitation link; the admin never sets a password);<br>- resend the invitation;<br>- weekly working hours;<br>- days off;<br>- remove access (all sessions end). | [src/server/staff.ts](../src/server/staff.ts), [src/lib/auth/tokens.ts](../src/lib/auth/tokens.ts), [src/server/accounts.ts](../src/server/accounts.ts), [app/(public)/set-password/page.tsx](../app/(public)/set-password/page.tsx) | FR-A6a, FR-A6b, UC-16 |
| Availability rules: slots per hour, buffer, booking window, time zone and specific closed dates. Business hours (which include the weekly closed days) are edited on the same page. | [src/server/site.ts](../src/server/site.ts) (`saveAvailability`, `addClosedDate`, `removeClosedDate`), [src/lib/settings.ts](../src/lib/settings.ts), [src/lib/dates.ts](../src/lib/dates.ts) | FR-A4, UC-15 |
| Access: new admin-only areas `manageStaff` and `availability`. | [src/lib/auth/policy.ts](../src/lib/auth/policy.ts) | ACCESS rule ("never sees … other staff members' data") |
| Customer pages: Profile and My garage (list, add, edit and remove), with links in the dashboard nav. | `app/account/{profile,garage}/`, [app/actions/account.ts](../app/actions/account.ts), [app/account/layout.tsx](../app/account/layout.tsx) | FR-C2a, FR-C3 |
| Admin pages:<br>- Staff (list and add);<br>- team member (hours, days off, resend link, remove access);<br>- Availability.<br>The Site content page now points to Availability for hours. | `app/admin/{staff,availability}/`, [app/actions/admin-team.ts](../app/actions/admin-team.ts), [app/actions/admin-availability.ts](../app/actions/admin-availability.ts), [app/admin/layout.tsx](../app/admin/layout.tsx), [app/admin/content/page.tsx](../app/admin/content/page.tsx) | FR-A4, FR-A6, UC-15, UC-16 |
| Styles:<br>- garage list and size choices;<br>- inputs fill their grid cell (fixes sideways scrolling at 360 px);<br>- fields align to the top of each row. | [app/globals.css](../app/globals.css) | NFR-3 |

## 3. Assumptions made in this phase

| ID | Assumption | Why |
|---|---|---|
| A-17 | **Business hours have a single source.** The hours shown on the website (FR-H8, FR-A12) and the hours that limit bookings (FR-A4) are one setting, edited on the Availability page. The Site content page links there. This answers the Phase 2 gap note on how the two relate. Staff working hours are separate (FR-A6b); in P4, a time is offered only inside both, per D-21. | Two copies could disagree, and visitors would be shown hours that can't be booked. |
| A-18 | The SMS preference is stored and shown with the note "Text messages aren't being sent yet". It takes effect when SMS is switched on. | D-12: the SMS channel is built but switched off at launch. FR-C2 lists the preference. |
| A-19 | Staff accounts are created by invitation:<br>- the admin enters name, email and role (Staff or Admin);<br>- the person chooses a password from an emailed link valid for 3 days;<br>- using the link also verifies the address;<br>- the admin can resend the link.<br>"Remove access" marks the account deleted and ends its sessions; the schedule stays for history. An admin can't remove their own account or the last admin. Adding a removed member again reuses their account and sends a new link. | The admin should never know a staff password. TC-063 needs the clean-up step "Remove staff03". |
| A-20 | A customer's new email address must be confirmed by a link sent to it, and the old address stays in use until then. If the new address already has an account, the form gives the same answer and nothing is sent. | Stops someone taking over an address they don't control, and stops the form being used to test which addresses have accounts. |
| A-21 | **Business time zone setting**, default `America/New_York`. It decides "today" when checking days off and closed dates, and P4 will use it for slot times. **The default is a placeholder**: the admin must set the real zone on the Availability page. | The sources give no location or time zone; the test data uses US phone formats. |
| A-22 | Vehicle photos are visible only to the vehicle's owner in this phase. Staff and admin access arrives with customer records (FR-A8, P5). | Photos of a customer's car and plate are personal data. |
| A-23 | Vehicle rules:<br>- year from 1950 to next year;<br>- plate: letters, numbers, spaces and dashes, up to 12 characters, upper-cased;<br>- size is one of the four price sizes (sedan, SUV, truck, van);<br>- up to 20 vehicles per garage;<br>- photo rules as A-14. | The size must match a price column. The other limits are guards; none is stated in the sources. |
| A-24 | Removing a vehicle deletes it and its photo. The D-15 rule (hide a vehicle that has history) takes effect in P4, when bookings exist. Until then no vehicle can have history. | D-15 needs booking history to apply. |
| A-25 | Rule ranges:<br>- slots per hour 1–20;<br>- buffer 0–240 minutes in steps of 5;<br>- booking window 1–365 days.<br>Defaults are 1, 30 and 30, matching TC-019's set-up. Closed dates and days off are specific dates, today or later. Weekly closed days are part of the hours table. | TC-019 states these settings. |

## 4. Checks run (exact commands, results on 2026-12-11)

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | 11 files, **197 passed** (160 before; 20 new in [tests/unit/p3.test.ts](../tests/unit/p3.test.ts); the policy matrix covers 2 new areas) |
| `npx next build` | compiled; 34 route entries, 9 of them new (`/account/profile`, `/account/garage`, `/account/garage/[id]`, `/account/garage/[id]/photo`, `/admin/staff`, `/admin/staff/[id]`, `/admin/availability`, `/set-password`, `/confirm-email`) |
| `npm run test:e2e` | **37 passed** in two consecutive runs (42.3 s, 41.8 s), load average 8–11. That is 29 from earlier phases plus 8 in [tests/e2e/p3.spec.ts](../tests/e2e/p3.spec.ts). |

Other checks:
- **Phase 3 browser tests, on their own:** `npx playwright test p3`, 8 passed.
- **Earlier suites after the hours move:** `npx playwright test p3 access homepage admin-catalog`, 31 passed.
- **The phone-width assertion is not vacuous.** With the CSS fix removed, the UC-06 browser test fails on page width (409 > 360). With the fix, it passes.
- **Screenshots** of the garage (1440 px and 360 px), profile (360 px), staff member and Availability pages were reviewed. They led to the input-width fix and the field-alignment fix, and "Bookings per time slot" was renamed "Slots per hour" to match FR-A4 and D-21.

How each supplied test is exercised:

| Test | Through | Asserts |
|---|---|---|
| TC-035 s1–s2 | Browser, signed in as cust03 | Step 1: "Profile saved." Step 2: after sign-out and sign-in, the five values match the test data. |
| TC-036 s1, s3, s4 (garage) | Browser | Step 1: every field and the photo, decoded with `naturalWidth > 0`, in an empty garage. Step 3: color shows white, and the plate and photo are unchanged. Step 4: the vehicle is gone, the garage is empty again, and its photo and edit page return 404. |
| TC-063 s1–s2 | Browser, as admin, then as staff03 in a separate browser context | Step 1: the row shows role Staff and Mon–Fri 9:00–17:00, and the day off is listed. Hours and day off survive a reload. Step 2: staff03 sets a password from the emailed link, signs in and lands on "My jobs"; `/admin/staff` is 403 for staff03. Clean-up: staff03 is removed and their open session is sent to sign-in. |
| UC-15 | Browser | Rules and a closed date are saved and still there after a reload. Buffer 7 is refused and the stored value is unchanged. Defaults are restored afterwards. Hours are saved on this page by every TC-006/TC-068 run (helper `saveHoursUi`). |
| PT-01 | Browser | The table of every protected page on disk now includes the 7 new pages. Anonymous visitors go to sign-in; each role gets the expected 200, 403 or 404. |
| Vehicle photo privacy | Browser | No session: 401. Another customer: 404. Staff: 403. After removal: 404. Unit test: `/media`'s reader refuses the private file. |

### Independent review (2026-12-12): PASS

The first two review attempts ended on network errors before a verdict; the third (the second agent, resumed) completed. Its own checks:
- typecheck exit 0;
- `npx vitest run --no-file-parallelism`: 197/197;
- `npm run test:e2e`: 37/37.

Its parallel `npm test` runs failed 25 and 29 tests, all on the shared 60 s database reset under a load average of 23–46. That is a machine-load fragility, not a code fault. It is noted for the final phase (P10), where the full suite is run.

| Finding | Fix | Evidence |
|---|---|---|
| F-1 Low: a removed account's invitation or reset link could still set a password | `resetPassword` refuses deleted accounts; removing a member voids all their unused links (`voidTokens`) | Unit "a removed member's invitation link no longer works" |
| F-2 Low: links sent to the old address stayed valid after an email change | Confirming the change voids unused verify, reset and change links | Unit "voids reset links sent to the old address …" |
| F-3 Low: "last admin" check and the 20-vehicle limit were read-then-write | Both run in a transaction that locks the relevant rows (`FOR UPDATE`) | Unit "two admins removing each other at once leave one admin". It fails on the old logic (both removals succeed) and passes on the fix. |
| F-4 Low: roles can only be set when an account is created | Recorded as **D-29**: role editing joins the per-staff permission work (D-09) in P8 | — |
| F-5 Low: UC-15 test title promised hours it didn't check | The test now saves Saturday 9:00–14:00 on the Availability page and checks it after a reload | Browser "UC-15 …" |

## 5. Traceability updates (Phase 3 rows)

| Row | Status | Evidence |
|---|---|---|
| FR-C2a profile saved and shown after sign-in | Implemented, verified | Browser "TC-035"; "FR-C2 — a bad phone number …"; "FR-C2 — email change …"; unit "TC-035 profile", "email change". Notification *sending* honours preferences in P4 (FR-C2c). |
| FR-C3 garage: add, edit, remove with every field and photo | Implemented, verified (garage) | Browser "TC-036"; "UC-06 — the garage refuses …"; unit "TC-036 garage" (owner scoping, photo clean-up, field limits). Wizard parts (TC-036 s2, s4 wizard half): P4. |
| FR-A4 hours, closed days, slots/hour, buffer, horizon configurable | Implemented, verified (configuration) | Browser "UC-15 …"; unit "UC-15 availability rules". Applying them to offered times (TC-019): P4. |
| FR-A6a staff account with role; staff signs in to the job board | Implemented, verified | Browser "TC-063 — admin creates …"; "TC-063 — a duplicate email …"; unit "TC-063 staff accounts". |
| FR-A6b working hours and days off (set-up) | Implemented, verified (set-up) | Same browser test (hours and day off persist); unit "saves Mon–Fri 9:00–17:00 and a day off …". Staff not offered on a day off: TC-019 (P4), TC-063 s3 and TC-056 (P5). |
| FR-H8a map (D-27) | Changed, verified | Browser "TC-006": no frame before "Show map", then the frame's title and marker. "TC-086": no request leaves the site before a choice. |
| ACCESS rule (staff never see other staff members' data) | Implemented, verified for P3 pages | PT-01 table; TC-063 step 2 extra check (403); unit `policy.test.ts`. |

## 6. Known gaps carried forward

- **Phase 4:**
  - TC-035 step 3 (address prefilled);
  - TC-036 steps 2 and 4 (wizard);
  - applying FR-A4 to offered times (TC-019, D-21);
  - the D-15 hide-with-history rule for vehicles.
- **Phase 5:**
  - TC-063 step 3 (staff not offered on a day off);
  - staff and admin access to vehicle photos and customer records (FR-A8).
- **Phase 8:** per-staff permission toggles (D-09).
- **Not in any P3 test:**
  - staff editing their own name or phone;
  - customers deleting their account (FR-C16);
  - changing a team member's role after creation (the admin can remove and re-add).
- **A-21:** the time zone default is a placeholder that the business must set.
- **Still open from the Phase 2 review (low):**
  - a replaced hero or logo file is not deleted;
  - a photo uploaded while its service is deleted at the same moment is orphaned.
  Vehicle photos do not have the first problem.
- **D-26:** setting `TRUSTED_PROXY_HOPS` is a P10 deployment step.
