# Phase 0: artifact review, traceability map and phase plan

Auto Detailing Web System · prepared 2026-12-11 · status: **draft for independent review**

## 1. Inputs and starting state

| Input | Source file | Extracted copy |
|---|---|---|
| Requirements and use cases (FR-H1–14, FR-C1–16, FR-A1–16, UI-M1–10, NFR-1–14, UC-01–20, status lifecycle, entities, owner questions) | `~/Downloads/Auto detailing web system requirements and use cases.docx` | [source/requirements-and-use-cases.txt](source/requirements-and-use-cases.txt), [lifecycle image](source/booking-status-lifecycle.png) |
| UML use case diagram (PlantUML, 4 actors + Payment Provider, 40 use cases, 2 include, 3 extend, its own traceability table and gaps) | `~/Downloads/Auto detailing web system use case diagram.docx` | [source/use-case-diagram.txt](source/use-case-diagram.txt) |
| Test case specifications (TC-001–TC-088, Q1–Q19, supplied traceability matrix, flow coverage, relationship coverage) | `~/Downloads/Auto detailing web system test case specifications.docx` | [source/test-case-specifications.txt](source/test-case-specifications.txt) |

The brief mentions four artifacts; three files were supplied. The fourth (the supplied traceability matrix) sits inside the test specification and is checked in section 4.

**Repository baseline.** The working folder was empty: no repository, no project instructions, no entry points, no data model, no test commands. A search of the home folder found no existing detailing project. There is no existing functionality and no reproducible baseline failure. Everything below is new work.

**Toolchain on this machine.** Node 26.13, npm 11.20, git 2.50, Python 3.12. No Docker, no PostgreSQL server, no pnpm. That rules out a container-based database for local work unless the user installs one (see D-01).

## 2. Proposed technical approach (needs approval: D-01)

Nothing in the artifacts fixes a stack. The proposal below follows what the artifacts do say: server-rendered pages (NFR-12), a PCI provider with tokens only (NFR-6), a slot lock (NFR-8), clock control for timed tests, a readable mailbox.

| Concern | Proposal | Why |
|---|---|---|
| App | Next.js (App Router) + TypeScript, one app serving the public site, customer dashboard and admin dashboard | Server rendering for NFR-12; one deployable |
| Database | PostgreSQL in production; **PGlite** (in-process Postgres) for local dev and automated tests; Drizzle ORM and migrations | No Postgres or Docker on this machine; same SQL dialect in tests and production; row locks and unique constraints for NFR-8 |
| Auth | Own email/password auth: Argon2id hashes, DB sessions in HTTP-only cookies, email verification and reset tokens, role on the user (customer, staff, admin) | FR-C1, NFR-5; Google sign-in is optional and deferred |
| Authorization | One server-side policy module called by every server action and route handler; UI hides what the policy denies | NFR-7, access rule, TC-073/074 replay checks |
| Payments | `PaymentProvider` interface with a Stripe test-mode adapter and a deterministic fake adapter for automated tests (success and decline cards, refunds) | NFR-6; tests run without network; manual checks use Stripe test mode |
| Email / SMS | `Notifier` with an outbox table; dev transport writes to a local mailbox viewable in the admin area; SMTP adapter for production; SMS channel stubbed until Q7 | Test environment needs a readable mailbox |
| Time | Injectable clock; a DB-backed job table (reminders, hold expiry, review requests) run by a worker tick | Test environment needs clock control (TC-021, 025, 030–033, 047, 070) |
| Files | Storage interface, local disk in dev; images resized and served as WebP/AVIF | FR-C3, FR-A7, FR-A12, NFR-2 |
| PDF | Server-generated invoice and receipt PDFs | FR-C10, TC-040 |
| Motion | GSAP + ScrollTrigger on the homepage only, all gated by `prefers-reduced-motion` | UI-M1–M10, dashboard motion rule |
| Tests | Vitest for domain and server-action tests against PGlite; Playwright for browser tests through real pages | "Normal entry points" |

## 3. Contradictions, missing details and decisions

**Blocking** means the item changes required behavior, permissions or a pass/fail criterion. Affected scope stays open until decided. Each item has a recommended default the user can accept.

### 3.1 Decisions needed

| ID | Issue and sources | Blocks | Recommended default |
|---|---|---|---|
| D-01 | No technology stack is specified anywhere. | All phases | Section 2 as written. |
| D-02 (=Q1) | Staff recording payments. UC-17 step 5 says "Admin or staff"; UC-18 names Admin only; the access rule limits staff financial access; the diagram links Staff to Record Payment or Refund. | TC-066; staff side of FR-A9 / UC-17 step 5 (P6, P7) | Staff may record a balance payment (cash or card) on their own assigned job only. No refunds, no payment history beyond that job. |
| D-03 (=Q2) | Staff entering phone/walk-in bookings. FR-A3 says staff do; UC-14 and the diagram give Manage Bookings to Admin only. | TC-058 (P5) | Admin only, per UC-14 and the diagram; staff can be granted it later through D-09. |
| D-04 (=Q3) | Is a cancellation at exactly the cutoff inside or outside it? | TC-033 (P6) | Exactly 24 h before is **outside** (no fee). Inside means strictly less than the cutoff. |
| D-05 (=Q4) | Does the fee apply to a reschedule inside the cutoff? FR-C7's wording ("Reschedule or cancel … inside the cutoff, show the fee") and UC-08 3a (step 3 runs for both choices) suggest yes. | TC-032 (P6) | Yes, the same fee applies to a reschedule inside the cutoff, shown and confirmed first. |
| D-06 (=Q19) | After a fee is kept from the deposit, is the rest refunded? UC-08 3a: "the fee is kept from the deposit." | Refund amount in UC-08 3a (P6); TC-031 doesn't check it | Refund the remainder (deposit − fee) to the original card. |
| D-07 | Deposit refund outside the cutoff. UC-08 3b and TC-030 say the deposit is refunded; the owner questions ask whether it is refundable at all. | UC-08 3b, TC-030 (P6) | Follow UC-08 3b: full refund outside the cutoff. |
| D-08 (=Q6) | Customer declines extra work (UC-17 3a). | TC-049 (P7) | The add-on is dropped, the total is unchanged, staff are notified and the job continues. |
| D-09 (=Q9) | Which staff permissions the admin can grant, and how. | TC-075; "unless the admin grants it" (P5 staff mgmt, P8) | Per-staff toggles: view reports, manage services & pricing, view all jobs, manage bookings. Business settings stay admin-only. |
| D-10 (=Q10) | Rate-limit thresholds and session lifetime (NFR-5). | TC-014 (P1 sign-in/session, P4 booking) | Sign-in: 5 failures per account per 15 min, then 15-minute lockout; also 20 per IP per 15 min. Booking holds: 10 per IP per hour. Session: 30 min idle, 7 days absolute. |
| D-11 (=Q5) | Shop, mobile, or both; mobile service-area limit. | TC-018; mobile branch of UC-07 step 4 (P4) | Both, with a "mobile offered" setting. Service area = list of ZIP/postcodes set by the admin; outside addresses are refused with a message. Travel time between mobile jobs = the existing buffer. |
| D-12 (=Q7) | SMS at launch, and the provider. UC-07 step 8 requires email **and** SMS. | TC-026; SMS part of UC-07 step 8, FR-C2 SMS preference | Email only at launch; SMS channel built behind the notifier but disabled. The SMS part of step 8 stays open. |
| D-13 | Payment provider (owner question). | P4, P6 | Stripe. Test-mode keys are needed for manual checks; you set them in a local `.env` yourself. |
| D-14 (=Q13) | Where contact-form enquiries go. | TC-008 (P8) | Stored in an admin "Enquiries" list and emailed to the business address. |
| D-15 (=Q16) | Password rules; deleted accounts' past bookings; removing a vehicle that has history. | Parts of FR-C1, FR-C16, FR-C3 | Passwords at least 10 characters, no other composition rules. Deleting an account anonymises the user and keeps bookings and payments for the business. A vehicle with history is hidden from the garage and wizard but kept in history. |
| D-16 (=Q8 + owner question) | Loyalty rules and whether loyalty and memberships launch in v1. FR-C12 and FR-C13 are "Could". | FR-C12, UC-12, TC-027; FR-C13, TC-044 | Defer both to after v1. TC-044 is "Ready" in the spec but the owner has not decided memberships are in v1. |
| D-17 (=Q14, Q15) | Discount-code redemption and gift-card pages have no defined behavior. FR-H12 is "Could". | FR-A13 redemption; FR-H12 | Build code management only (TC-069). Defer redemption and gift cards / membership pages. |
| D-18 | Can a job be marked Completed with balance still due? The lifecycle image labels Completed "balance paid"; UC-17 step 5 records payment and then marks Completed. | P7 | Completed requires a $0 balance; otherwise the system refuses and says why. |
| D-19 (=Q11, Q12) | NFR-1 device, network and frame-rate method; NFR-13 definition of a step and participants. | TC-076, TC-088 (P9, P10) | NFR-1: Lighthouse mobile preset (emulated Moto G Power, slow 4G), median of 5 runs; frame rate from a Chrome performance trace with no frames over 16.7 ms during scroll animations. NFR-13: a step is one wizard screen needing user input; timed by a scripted Playwright run as a proxy, with a real participant session left to the owner. |
| D-20 (=Q17, Q18) | "About 3 MB", "wide desktop" and whether day 30 is inside the booking horizon. | TC-077, TC-078, TC-019 | 3 MB, 1920 px; day 30 is bookable. |
| D-21 | Booking capacity. FR-A4 "slots per hour" and the owner question "How many detailers work at once? This sets how many bookings a time slot can hold" both set it. Changes which times are offered whenever there is more than one staff member or slot. | FR-A4, FR-C4c beyond the TC-019 settings (P4) | A start time is offered only if bookings starting in that hour are below slots-per-hour **and** at least one staff member is working, not off, and free for duration + buffer. With TC-019's settings (1 slot, 1 staff) both rules agree. |
| D-22 | Deposit: fixed amount or percentage (owner question). FR-A16 says "deposit amount"; tests use $50 fixed. | FR-A16a, FR-C5 (P4) | Fixed amount, configurable. |
| D-23 | Refund or fee when the **admin** cancels. The lifecycle image says cancellations "by customer, admin, or a no-show" carry a "refund or fee [that] depends on the cutoff (UC-08)"; FR-A3 and TC-059 don't define it. | Money part of FR-A3d / TC-059 s2 (P5); no-show handling | Admin cancel applies the same cutoff rule as UC-08 (refund outside, fee inside), with an admin override to waive the fee. A "no-show" reason keeps the full deposit. |
| D-24 | How a card gets saved with the provider (FR-C10 "saved cards"; TC-040 precondition). | FR-C10a (P4, P6) | A "save this card" option at deposit payment stores a provider customer/payment-method token. |
| D-25 | Guests and reschedule/cancel. UC-08 requires a signed-in customer; guests have no account unless they accept the 7b offer. | UC-08 for guest bookings (P6) | No online reschedule/cancel for guests without an account; the confirmation email tells them to create the account or contact the business. |
| D-26 (raised in P1 review) | The per-IP part of D-10 needs the client's real address, which is only reliable behind a trusted reverse proxy. | Per-IP sign-in limit (P1); NFR-5c | Off unless `TRUSTED_PROXY_HOPS` is set; setting it becomes a required step of the P10 HTTPS deployment. **Accepted by the user 2026-12-11.** |
| D-27 (raised in P2 review) | The map (FR-H8a) is a third-party OpenStreetMap frame that may set its own cookies. | FR-H8a; NFR-11; TC-006 s2, TC-086 s2 | A "Show map" button loads the frame only when the visitor asks. **Accepted by the user 2026-12-11; applied at the start of P3.** |
| D-28 (raised in P2 review) | Plan said "reviews section shell in P2"; an empty section would be filler. | FR-H5; TC-005 | Reviews section appears in P7 when the first review is approved. **Accepted by the user 2026-12-11.** |
| D-29 (raised in P3 review) | FR-A6 "set roles": a role is chosen only when the account is created. | FR-A6 | Role editing is added with the per-staff permission toggles (D-09) in P8. Taken by the implementer under the user's 2026-12-12 instruction to continue without stopping; change it if you disagree. |
| D-30 (raised in P6 review, F-6) | FR-A16 lists payment provider keys among the business settings the admin configures. | FR-A16c | Provider keys stay server secrets (environment variables), never stored in the database or shown; the settings page shows only which provider is in use and whether it is live or test. **Approved by the user 2026-12-12.** |

### 3.2 Contradictions resolved without a decision

These don't change required behavior, so the plan follows the more specific source.

1. **Status lifecycle count.** The caption says "6 statuses", the image says "five statuses". The image shows six boxes, five of them on the main line, so both readings name the same set: Booked, Confirmed, In progress, Ready for pickup, Completed, Cancelled (FR-C6).
2. **Reschedule loop.** The image draws a reschedule loop on Confirmed only; the text says Booked and Confirmed bookings can be rescheduled (UC-08 precondition, TC-029). The text is followed.
3. **Booked → Confirmed transition.** Unlabelled in the image; UC-14 step 3 has the admin confirm. Plan: admin confirms (and the system does not auto-confirm).
4. **No-show cancellation.** The image says a booking can be cancelled "by … a no-show". No requirement, use case or test defines a no-show. Its money handling is raised as D-23; no automatic no-show detection is planned.
5. **"Review request a few hours later"** (UC-17 step 6) has no exact delay; TC-047 checks within 24 h. Plan: configurable delay, default 3 h. (Does not change any pass/fail criterion.)
6. **"Customer or Visitor" for UC-07** vs the diagram (both associated): consistent.

Capacity, deposit type and admin-cancel refunds were first resolved here silently; after review they are decisions D-21 to D-23.

### 3.3 Working IDs

The source gives no ID to some requirement groups. The map uses these working IDs, each tied to its source section:

| Working ID | Source section |
|---|---|
| ACCESS-1 to ACCESS-5 | "Actors and roles", access rule sentence |
| ADMIN-HOME, CUST-HOME | Intro sentences of "Functional requirements: admin dashboard" and "…: customer dashboard" |
| THEME-1 to THEME-4 | "Visual theme and scroll animation", colour-use table and bullets |
| DASH-MOTION | Same section, dashboard-motion paragraph |
| FR-xxa, b, c… | Split acceptance conditions of one source requirement |
| PT-xx | Proposed tests (section 7), not supplied specifications. PT-02 was withdrawn while drafting; the number is not reused. |

## 4. Check of the supplied traceability matrix

The test specification's matrix was compared with the requirements doc, the diagram and the test bodies. Corrections carried into the working map:

| Row | Supplied | Finding | Working map |
|---|---|---|---|
| FR-C6 | Related UC-09 | The requirements doc maps UC-09 to FR-C8 only. The link comes from the diagram's "Track Job Progress" row (FR-C6, FR-C8), which is a diagram inference. | Kept, marked "diagram only". |
| FR-C2 | Related UC-07; tests TC-035, TC-025 | UC-07 never mentions the profile. FR-C2 maps to the diagram's inferred "Manage Profile". TC-025 checks the reminder, not the preference; no test checks that turning email off suppresses mail. | Use case changed to "none in source; diagram Manage Profile (inferred)". TC-025 kept as indirect. Proposed test PT-03 for the preference. |
| FR-C9 | No use case | Correct for the requirements doc; the diagram adds "View Service History" (inferred). | Diagram reference added. |
| FR-H8 | Related UC-07 | Only the mobile part touches UC-07 step 4; the location section itself has no use case. | UC-07 step 4 applies to the mobile flag only. |
| NFR-7 | Direct | NFR-7 says "every admin and staff action". Tests replay only reports, prices, settings, another staff member's job, admin pages and booking status. | **Partial.** Proposed test PT-01: automated authorization sweep over every admin/staff server action. |
| FR-A1 | Direct | TC-052 averages only approved ratings; FR-A1 doesn't say. | Kept Direct; assumption logged (average of approved reviews). |
| FR-A9 | Direct | "Refunds" by admin outside a cancellation is covered by TC-065; fine. | No change. |
| FR-C13 | Partial, TC-044 Ready | The owner question on memberships at launch is open; the spec doesn't mark TC-044 blocked. | Deferred pending D-16. |
| UC-08 | Main flow covered by TC-029, TC-030, TC-034 | Step 4 "notifies the customer and the assigned staff member" is checked only for reschedule (TC-029 step 4), not for cancel. | Proposed test PT-04 for cancel notifications. |
| FR-C4 | Partial (notes) | Agreed. | Proposed test PT-05 for wizard notes. |
| FR-A5 | Partial (add-ons) | Agreed: add-on create/edit is untested. | Proposed test PT-06. |
| FR-A10 | Partial | Agreed: revenue by day and by month are not checked separately. | Proposed test PT-07. |
| FR-A16 | Partial | Agreed: tax rate and provider keys not checked. Business phone (used by TC-007) is not listed in FR-A16 but the test says "set in settings". | Phone added to settings; PT-08 for tax rate. |
| Access rule | UC-05, UC-17 | UC-05 is sign-in; the rule is enforced across all admin use cases. | Kept, plus UC-13/14/16/18/19 noted. |
| FR-H1, FR-H11 | Related UC-01 | Both source docs map UC-01 to FR-H2, H3, H7 only; the link comes from TC-001's source references. | Kept, marked "test-spec inference". |
| Counts | 52 Direct, 18 Partial, 3 Not covered | NFR-7 moves from Direct to Partial. | Working design coverage: **51 Direct, 19 Partial, 3 Not covered** (FR-H12, FR-C12, NFR-13) of 73. FR-C13 stays Partial in design coverage but is deferred (D-16). |

Proposed tests (PT-xx) are mine, not supplied specifications. They are listed in section 7.

## 5. Working traceability map

> **Implementation evidence by phase:** [Phase 1](phase-1-report.md#5-traceability-updates-phase-1-rows), [Phase 2](phase-2-report.md#5-traceability-updates-phase-2-rows) (note A-13: the FR-H5 reviews shell moved from P2 to P7), [Phase 3](phase-3-report.md#5-traceability-updates-phase-3-rows) (D-27 applied; A-17: one set of business hours drives both the website and booking). [Phase 4](phase-4-report.md#5-traceability-updates-phase-4-rows) (TC-018 unblocked by D-11; Stripe adapter and the PostgreSQL date lock are implemented but not run here). [Phase 5](phase-5-report.md#5-traceability-updates-phase-5-rows) (D-03 applied to TC-058; A-39 to A-48; money on admin cancel stays with D-23 in P6). [Phase 6](phase-6-report.md#5-traceability-updates-phase-6-rows) (D-02, D-04, D-05 and D-23 applied: TC-032, TC-033 and TC-066 unblocked; A-50 to A-60; Stripe refund and saved-card charge implemented, not run). [Phase 7](phase-7-report.md#5-traceability-updates-phase-7-rows) (D-08 applied: TC-049 unblocked; D-18 and D-28 applied; A-63 to A-71). [Phase 8](phase-8-report.md#5-traceability-updates-phase-8-rows) (D-09, D-14, D-15 and D-29 applied: TC-008, TC-075 unblocked; A-72 to A-83; FR-A13b stays deferred by D-17). [Phase 9](phase-9-report.md#5-traceability-updates-phase-9-rows) (D-19 and D-20 applied: TC-076 unblocked and measured by proxy; A-84 to A-97; NFR-2 film size not met, A-89). [Phase 10](phase-10-report.md#6-traceability-updates-phase-10-rows): final acceptance in requirement order ([section 5](phase-10-report.md#5-final-acceptance-in-requirement-order)); TC-013 s2, TC-079, TC-085 and TC-088 run in the proxy forms stated there; A-98 to A-102. User-requested addition: [scroll film](addition-scroll-film.md) (2026-12-12, reviewed with P4). Approval of D-10 unblocked TC-014 (sign-in and session parts run in P1; booking part in P4).

Columns: **Req** · **Acceptance condition** · **Use case and flow** · **UML actor / relationship** · **Test IDs** (supplied; (B) = blocked; PT = proposed) · **Phase** · **Evidence or gap**. Phase 0 evidence for every row is "not implemented" (empty repository); the column below records gaps and decisions only.

### Actors and roles

| Req | Acceptance condition | Use case and flow | UML | Tests | Phase | Evidence or gap |
|---|---|---|---|---|---|---|
| ACCESS-1 | Staff never see revenue reports | UC-19 | Admin–View and Export Reports (Admin only) | TC-073 | P8 | — |
| ACCESS-2 | Staff never see pricing settings | UC-13 | Admin–Manage Services and Pricing | TC-073 | P2 | — |
| ACCESS-3 | Staff never see other staff members' data | UC-17 precondition | Staff–Complete Assigned Job | TC-051 | P7 | — |
| ACCESS-4 | Admin can grant a staff member access | UC-16 | Admin–Manage Staff | TC-075 (B) | P8 | Blocked: D-09 |
| ACCESS-5 | Customers and visitors cannot reach admin pages or others' bookings | all | association set | TC-074 s1, s3 (admin overview, calendar); TC-074 s2 (B8 view and cancel replay); PT-01 | P1 (policy + PT-01 on admin shell), P5 (TC-074 s1, s3), P6 (TC-074 s2) | — |

### Public homepage

| Req | Acceptance condition | Use case and flow | UML | Tests | Phase | Evidence or gap |
|---|---|---|---|---|---|---|
| FR-H1 | Hero with full-width image/video, business name, one-line promise, Book now — all in first screen at 360 and 1440 px | UC-01 (test-spec inference) | Visitor–Browse Services and Prices | TC-001 s1, s5 | P2 | — |
| FR-H2 | Each active service listed with starting price, duration, inclusions; hidden ones absent | UC-01 | Visitor–Browse Services and Prices | TC-002 | P2 | — |
| FR-H3 | Switching vehicle type updates every price without a full reload | UC-01; UC-07 step 3 | Visitor–Browse Services and Prices | TC-003, TC-016 | P2 (homepage), P4 (wizard) | — |
| FR-H4 | Before/after slider by mouse and touch, ends show only before / only after | UC-02 | Visitor–View Gallery and Reviews | TC-004 | P2 | — |
| FR-H5 | Only approved reviews shown, with stars and admin reply | UC-02, UC-20 | Visitor–View Gallery and Reviews; Admin–Moderate Reviews | TC-005, TC-042 s2 | P7 (section shell in P2) | — |
| FR-H6 | "How it works" shows the four stages | none | none | TC-006 s1 | P2 | — |
| FR-H7 | Add-ons shown on service cards | UC-01 | Browse Services and Prices | TC-002 s2 | P2 | — |
| FR-H8a | Address, map, hours shown | none | none | TC-006 s2 | P2 | — |
| FR-H8b | Whether mobile detailing is offered is shown | UC-07 step 4 (mobile flag only) | none | TC-006 s2 | P2 | Depends on D-11 |
| FR-H8c | Service-area limit | UC-07 step 4 | none | TC-018 (B) | P4 | Blocked: D-11 |
| FR-H9a | Click-to-call and click-to-text use the business phone | UC-03 | Visitor–Send Contact Enquiry | TC-007 | P2 | Phone added to settings (section 4) |
| FR-H9b | Contact form submits and confirms | UC-03 | Visitor–Send Contact Enquiry | TC-008 s1 | P8 | — |
| FR-H9c | Enquiry reaches the business | UC-03 | Visitor–Send Contact Enquiry | TC-008 s2 (B) | P8 | Blocked: D-14 |
| FR-H10 | FAQ answers weather, duration, what to remove, payment methods | none | none | TC-006 s3 | P2 | — |
| FR-H11 | Sticky header: logo, section links, Sign in, Book now; menu on mobile | UC-01 (test-spec inference) | Browse Services and Prices | TC-001 s2–s6 | P2 | — |
| FR-H12 | Gift card and membership plan pages | none | not in diagram | none | Deferred | D-17 (Could; no behavior defined) |
| FR-H13a | Guest can book without an account | UC-07 alt 7b | Visitor–Book Appointment | TC-024 s1–s3 | P4 | — |
| FR-H13b | Account offered after guest confirmation; booking then appears in the account | UC-07 alt 7b; UC-04 | Register Account «extend» Book Appointment (condition met) | TC-024 s4–s5; TC-015 s7 (not met) | P4 | — |
| FR-H14 | Footer: social links, cancellation/privacy/terms policies (each opens), hours | none | none | TC-006 s4, TC-086 s1 | P2 | — |

### Customer dashboard

| Req | Acceptance condition | Use case and flow | UML | Tests | Phase | Evidence or gap |
|---|---|---|---|---|---|---|
| CUST-HOME | Customer dashboard opens on the next appointment with one-tap rebook | none | Customer–Rebook Past Service | TC-037 s1 | P4 | — |
| FR-C1a | Register with email/password; verification email; verify link | UC-04 | Visitor–Register Account | TC-009 | P1 | — |
| FR-C1b | Duplicate or malformed email refused, no account created | UC-04 | Visitor–Register Account | TC-010 | P1 | Password rules: D-15 |
| FR-C1c | Each role signs in to its own dashboard; wrong password refused | UC-05 | Customer/Staff/Admin–Sign In | TC-011 | P1 | — |
| FR-C1d | Password reset by email; old password refused after | UC-05 | Customer/Staff/Admin–Reset Password | TC-012 | P1 | — |
| FR-C1e | Google sign-in (optional) | UC-05 | none | none | Deferred | "Optional" in source |
| FR-C2a | Profile fields saved and shown after sign-in | none in source; diagram Manage Profile (inferred) | Customer–Manage Profile | TC-035 s1–s2 | P3 | Supplied matrix corrected (section 4) |
| FR-C2b | Default address prefills a mobile booking | Only this condition touches UC-07 (step 4) | Customer–Book Appointment | TC-035 s3 | P4 | — |
| FR-C2c | Notification preferences are honoured (email) | none in source (messages come from UC-07 step 8 / postcondition) | Customer–Manage Profile | TC-025 (indirect), PT-03 | P4 (PT-03a email suppression), P7 (PT-03b notification centre) | No supplied test checks opt-out |
| FR-C2d | SMS preference / SMS delivery | none in source (UC-07 step 8 is the SMS sender) | Customer–Manage Profile | TC-026 (B) | P4 | Blocked: D-12 |
| FR-C3 | Add, edit, remove vehicles with all fields and photo; removed vehicle leaves wizard | UC-06 | Customer–Manage Vehicles | TC-036 | P3 (garage), P4 (wizard steps 2, 4) | Removal with history: D-15 |
| FR-C4a | Wizard order: vehicle, service, add-ons, location, date/time, notes, review, pay | UC-07 steps 1–7 | Customer/Visitor–Book Appointment | TC-015, PT-05 (notes) | P4 (PT-05a stored, visible to admin); P7 (PT-05b staff visibility) | — |
| FR-C4b | Mobile requires an address and stores it | UC-07 step 4 | Book Appointment | TC-017 | P4 | — |
| FR-C4c | Offered times respect hours, closed days, buffers, staff time off, horizon | UC-07 step 5; UC-15 | Book Appointment; Admin–Set Availability Rules | TC-019 | P4 | Day 30: D-20; capacity rule: D-21 |
| FR-C4d | Week with no slots offers next available dates | UC-07 alt 5a | Book Appointment | TC-020 | P4 | — |
| FR-C5 | Summary shows total, deposit now, balance at visit per vehicle size | UC-07 steps 3, 7 | Book Appointment «include» Make Card Payment | TC-015 s5, TC-016, TC-072 s3 | P4 | Deposit type: D-22 |
| FR-C6 | Bookings shown with status names; dashboard opens on next appointment with one-tap rebook | none in source (UC-09 per diagram only) | Customer–Track Job Progress (diagram only) | TC-037 | P4 (list), P5 (s3 admin change) | Supplied matrix corrected |
| FR-C7a | Reschedule outside cutoff moves booking, frees old slot, notifies customer and staff, no charge | UC-08 main 1–4 | Customer–Reschedule Appointment | TC-029 | P6 | — |
| FR-C7b | Cancel outside cutoff refunds deposit to original card, recorded | UC-08 alt 3b | Refund Deposit «extend» Cancel Appointment (met); Refund Deposit–Payment Provider | TC-030 | P6 | D-07 |
| FR-C7c | Cancel inside cutoff shows fee, asks confirmation, keeps fee | UC-08 alt 3a | Refund Deposit «extend» (not met) | TC-031 | P6 | Remainder: D-06 |
| FR-C7d | Reschedule inside cutoff | UC-08 alt 3a | Reschedule Appointment | TC-032 (B) | P6 | Blocked: D-05 |
| FR-C7e | Exactly at the cutoff | UC-08 3a/3b | Cancel Appointment (extension point: cutoff check) | TC-033 (B) | P6 | Blocked: D-04 |
| FR-C7f | Only Booked/Confirmed can be rescheduled or cancelled, enforced on the server | UC-08 precondition; lifecycle | Customer–Reschedule Appointment; Customer–Cancel Appointment | TC-034 | P6 | — |
| FR-C7g | Cancel notifies customer and assigned staff | UC-08 step 4 | Customer–Cancel Appointment | PT-04 | P6 | Not in supplied tests |
| FR-C7h | Guest bookings and reschedule/cancel | UC-08 precondition (signed in) | Customer only | none | P6 | Blocked: D-25 |
| FR-C8 | Staff status updates and photos appear on the customer's booking | UC-09; UC-17 steps 2, 4 | Customer–Track Job Progress | TC-038 | P7 | — |
| FR-C9 | Service history per vehicle: dates, services, invoice, before/after photos | none in source; diagram View Service History (inferred) | Customer–View Service History | TC-039, TC-047 s8 | P7 | — |
| FR-C10a | Pay balance online with a provider-saved card | UC-10 | Pay Balance «include» Make Card Payment; Payment Provider | TC-040 s1–s4 | P4 (card saving), P6 | How cards get saved: D-24 |
| FR-C10b | Invoice and receipt as PDF | UC-10 | Customer–Download Invoice | TC-040 s5 | P6 | — |
| FR-C10c | No card numbers stored; only tokens, brand, last four | UC-07, UC-10 | Make Card Payment–Payment Provider | TC-041 | P4, P6 | — |
| FR-C11a | Review a Completed booking, rating 1–5 enforced on server | UC-11 | Customer–Leave Review | TC-042 | P7 | — |
| FR-C11b | Refused for unfinished bookings and second reviews | UC-11 | Customer–Leave Review | TC-043 | P7 | — |
| FR-C12 | Loyalty progress and redeem at checkout | UC-12 | Redeem Loyalty Reward «extend» Book Appointment | TC-027 (B); TC-015 s5 (not met) | Deferred | D-16 |
| FR-C13 | Membership renew, pause, cancel | none; diagram Manage Membership (inferred) | Customer–Manage Membership | TC-044 | Deferred | D-16 |
| FR-C14 | Rebook prefills vehicle, service, add-ons, location | none; diagram Rebook Past Service (inferred) | Customer–Rebook Past Service | TC-028 | P4 | Rebook vs Book include: diagram gap, no behavior change |
| FR-C15 | Notification centre lists confirmations, reminders, promotions | none; diagram View Notifications | Customer–View Notifications | TC-045 | P7 | No source defines how a promotion notification is created; TC-045 uses seeded notifications and no creation feature is planned |
| FR-C16a | Download personal data (profile, vehicles, bookings) | none; diagram Download Personal Data | Customer–Download Personal Data | TC-046 s1 | P8 | — |
| FR-C16b | Delete account; session ends; sign-in refused; not an active customer | none; diagram Delete Account | Customer–Delete Account | TC-046 s2–s4 | P8 | Past bookings: D-15 |

### Admin dashboard

| Req | Acceptance condition | Use case and flow | UML | Tests | Phase | Evidence or gap |
|---|---|---|---|---|---|---|
| ADMIN-HOME | Admin dashboard opens on today: day's jobs, who is assigned, what is unpaid, today's revenue | none | Admin–View Business Overview | TC-011 row 3 (opens on overview), TC-052 (figures), PT-10 | P5 | "Who is assigned" and "what is unpaid" have no supplied test: PT-10 |
| FR-A1 | Overview: today/week bookings, revenue, new customers, average rating, in-progress | none; diagram View Business Overview | Admin–View Business Overview | TC-052 | P5 | Average of approved reviews assumed |
| FR-A2a | Calendar day/week/month | UC-14 step 1 | Admin–Manage Bookings | TC-053 s1 | P5 | — |
| FR-A2b | Filter by staff and service | UC-14 step 2 | Admin–Manage Bookings | TC-053 s2–s3 | P5 | — |
| FR-A2c | Drag to move; asks to notify; change shows on calendar, customer dashboard, job board | UC-14 step 4, postcondition | Admin–Manage Bookings | TC-055 | P5 | — |
| FR-A2d | Move onto clash or staff day off blocked with a reason | UC-14 alt 4a | Admin–Manage Bookings | TC-056 | P5 | — |
| FR-A3a | Confirm and assign | UC-14 step 3; UC-16 | Admin–Manage Bookings; Admin–Assign Job | TC-054 | P5 | — |
| FR-A3b | Admin enters phone/walk-in booking; slot no longer offered | UC-14 step 5 | Admin–Manage Bookings | TC-057 | P5 | — |
| FR-A3c | Staff enter phone/walk-in booking | UC-14 | no Staff–Manage Bookings link | TC-058 (B) | P5 | Blocked: D-03 |
| FR-A3d | Edit notes and cancel a booking; slot freed | UC-14 step 3 | Admin–Manage Bookings | TC-059 | P5 | Refund/fee on admin cancel blocked: D-23 (TC-059 itself doesn't check money) |
| FR-A4 | Hours, closed days, slots/hour, buffer, horizon configurable and applied | UC-15 | Admin–Set Availability Rules | TC-019 | P3 (config), P4 (applied) | Capacity rule: D-21 |
| FR-A5a | Add service with per-size prices, duration, inclusions, photos, add-ons; appears on homepage and wizard | UC-13 main 1–4 | Admin–Manage Services and Pricing | TC-060 | P2 (homepage), P4 (s3 wizard) | — |
| FR-A5b | Hidden service gone from homepage and wizard | UC-13 step 3 | same | TC-061 | P2, P4 | — |
| FR-A5c | Price change doesn't alter existing bookings | UC-13 alt 4a | same | TC-062 | P4 | — |
| FR-A5d | Add-ons created and edited with price and extra duration | UC-13 step 3 | same | PT-06 | P2 | Not in supplied tests |
| FR-A6a | Create staff account with role; staff signs in to job board | UC-16 | Admin–Manage Staff | TC-063 s1–s2 | P3 | — |
| FR-A6b | Working hours and days off; staff not offered on a day off | UC-16 | Admin–Manage Staff | TC-063 s3, TC-019, TC-056 | P3 (setup), P4 (TC-019), P5 (TC-063 s3, TC-056) | — |
| FR-A6c | Assign jobs | UC-16; UC-14 step 3 | Admin–Assign Job | TC-054 | P5 | — |
| FR-A6d | Set permissions | UC-16 | Admin–Manage Staff | TC-075 (B) | P8 | Blocked: D-09 |
| FR-A7a | Job board lists only own assigned jobs with service checklist | UC-17 step 1 | Staff–Complete Assigned Job | TC-047 s1, TC-051; TC-054 s3, TC-055 s3, TC-059 s1 (list only) | P5 (own-jobs list), P7 (checklist, TC-047 s1, TC-051) | — |
| FR-A7b | Photos, status updates, notes; customer notified | UC-17 steps 2–4 | same | TC-047 s2–s4, TC-038 | P7 | — |
| FR-A7c | Status moves forward only | lifecycle; UC-17 precondition | same | TC-050 | P7 | — |
| FR-A7d | Extra work sent to customer to approve | UC-17 alt 3a | same | TC-048 | P7 | — |
| FR-A7e | Customer declines extra work | UC-17 alt 3a | diagram gap | TC-049 | P7 | D-08 applied (decided before P7) |
| FR-A8 | Customer record: contact, vehicles, bookings, total spend, notes | none; diagram Manage Customer Records | Admin–Manage Customer Records | TC-064 | P5 | — |
| FR-A9a | Record deposits, cash/card balances, refunds; invoice paid/outstanding follows | UC-18 | Admin–Record Payment or Refund–Payment Provider | TC-065, TC-040 s4, TC-030 s4 | P6 | — |
| FR-A9b | Staff record a balance payment | UC-17 step 5; UC-18 | Staff–Record Payment or Refund | TC-066 (B) | P6 | Blocked: D-02 |
| FR-A10a | Revenue by week, by service, bookings by staff, cancellation rate, repeat-customer rate for a range | UC-19 main | Admin–View and Export Reports | TC-067 s1–s2 | P8 | — |
| FR-A10b | Revenue by day and by month | UC-19 step 2 | same | PT-07 | P8 | Not separately in supplied tests |
| FR-A10c | CSV export matches; reports read-only | UC-19 step 3, postcondition | same | TC-067 s3–s4 | P8 | — |
| FR-A11 | Approve, hide, reply before homepage display | UC-20 | Admin–Moderate Reviews | TC-005 | P7 | — |
| FR-A12 | Edit hero text/image, gallery, FAQ, policies, hours without code | UC-20 | Admin–Manage Site Content | TC-068 | P2 | — |
| FR-A13a | Create discount codes: amount/percent, expiry, usage limit, times used 0 | none; diagram Manage Promotions | Admin–Manage Promotions | TC-069 | P8 | — |
| FR-A13b | Expiry and usage limit enforced at redemption | none | diagram gap | none | Deferred | D-17 |
| FR-A14 | Four editable templates used for the next message | none; diagram Manage Message Templates | Admin–Manage Message Templates | TC-070 | P7 | Confirmation/reminder sent from P4 with fixed templates first |
| FR-A15 | Audit log of booking, price and payment changes: who, what, when | none; diagram View Audit Log | Admin–View Audit Log | TC-071 | P5 (log for booking and price changes, checked by unit tests), P6 (TC-071 run whole) | — |
| FR-A16a | Name, logo, deposit, cutoff, fee saved and applied to new bookings | none; diagram Configure Business Settings | Admin–Configure Business Settings | TC-072 | P2 (name, logo), P4 (deposit), P6 (cutoff, fee) | Deposit type: D-22 |
| FR-A16b | Tax rate applied | same | same | PT-08 | P4 | Display undefined (spec notes it) |
| FR-A16c | Payment provider keys | same | same | none | P6 | Stored as secrets, never shown back (D-30) |

### Visual theme and motion

| Req | Acceptance condition | Use case and flow | UML | Tests | Phase | Evidence or gap |
|---|---|---|---|---|---|---|
| THEME-1 | Colour roles applied: near-black base and cards, white/grey text, red for action and emphasis, white dashboards and invoices, status colours on dashboard badges only | none | none | visual review in P9 | P1 (tokens), P9 | No supplied test for roles |
| THEME-2 | Red never fills large areas behind long text | none | none | TC-081 s2 | P9 | — |
| THEME-3 | Body-text contrast ≥ 4.5:1 for red on near-black, white on red, #B5B5B5 on near-black, black on white | none | none | TC-081 s1 (four rows) | P9 | Spec note: #D7141A on #0B0B0C ≈ 3.75:1, fails; a lighter red for text is needed; brand-red owner question open |
| THEME-4 | One display face for headings, one sans for body and data | none | none | none (visual review) | P1 | No supplied test |
| UI-M1 | Hero image scales or pans on load; headline then button fade up in sequence | none | none | TC-082 row UI-M1 | P9 | — |
| UI-M2 | Sections fade and rise 24–40 px over 400–700 ms, ease-out, on entering the viewport | none | none | TC-082 row UI-M2 | P9 | — |
| UI-M3 | Service cards stagger in about 80 ms apart | none | none | TC-082 row UI-M3 | P9 | — |
| UI-M4 | Parallax: background slower than foreground on large photos | none | none | TC-082 row UI-M4 | P9 | — |
| UI-M5 | Red line/bar draws with scroll through "How it works" | none | none | TC-082 row UI-M5 | P9 | — |
| UI-M6 | Stats count up once, first time in view only | none | none | TC-082 row UI-M6 | P9 | — |
| UI-M7 | Before/after slider auto-sweeps once, then follows drag | UC-02 | Visitor–View Gallery and Reviews | TC-082 row UI-M7 | P9 | — |
| UI-M8 | Header shrinks and turns solid black after first scroll | none | none | TC-082 row UI-M8 | P9 | — |
| UI-M9 | Buttons and cards lift or show red underline on hover, 150–200 ms | none | none | TC-082 row UI-M9 | P9 | — |
| UI-M10 | Reduced motion turns off or reduces every animation | none | none | TC-083 | P9 | — |
| DASH-MOTION | Transitions < 200 ms, skeletons, row highlight, no parallax in dashboards | none | none | TC-084 | P9 | — |

### Non-functional

| Req | Acceptance condition | Use case and flow | UML | Tests | Phase | Evidence or gap |
|---|---|---|---|---|---|---|
| NFR-1a | LCP < 2.5 s on mid-range phone over 4G | none | none | TC-076 (B) | P9 | Blocked: D-19 |
| NFR-1b | Animations use transform/opacity only; 60 fps | none | none | TC-082 last row, TC-076 (B) | P9 | Frame method: D-19 |
| NFR-2 | WebP/AVIF, sized per screen, lazy below fold; hero video ≤ 3 MB with poster | none | none | TC-077 | P9 | D-20 |
| NFR-3 | 360–1920 px, no horizontal scroll; booking usable on a phone | UC-07 | none | TC-078 | P9 | — |
| NFR-4 | Chrome, Safari macOS/iOS, Edge, Firefox | UC-07 | none | TC-079 | P10 | Local machine has no iOS Safari device; Playwright WebKit is a proxy only |
| NFR-5a | Passwords hashed with bcrypt/Argon2 | UC-05 | none | TC-013 s1 | P1 | — |
| NFR-5b | HTTPS everywhere | none | none | TC-013 s2 | P10 | Needs a TLS deployment; locally only the redirect/HSTS config can be tested |
| NFR-5c | Rate limiting on sign-in and booking; sessions expire | UC-05, UC-07 | none | TC-014 (B) | P1 (sign-in, session), P4 (booking) | Blocked: D-10 |
| NFR-6 | Provider handles cards; only tokens stored | UC-07, UC-10 | Payment Provider | TC-015, TC-040, TC-041 | P4, P6 | — |
| NFR-7 | Server checks role on every admin and staff action | all admin/staff UCs | Admin/Staff associations | TC-034, TC-051, TC-073, TC-074, PT-01 | P1 (policy), every phase | Corrected to Partial in supplied matrix |
| NFR-8 | Slot locked during checkout, released after timeout; never double-booked | UC-07 step 6, alt 6a | none | TC-021, TC-022 | P4 | — |
| NFR-9 | Daily backups kept ≥ 30 days, restorable | none | none | TC-085 | P10 | Needs 31 days of operation; only the script, schedule and a restore drill can be shown |
| NFR-10 | Keyboard, visible focus, alt text, labels, reduced motion | none | none | TC-080, TC-081, TC-083 | P9 (+ each phase for its forms) | — |
| NFR-11a | Privacy policy reachable | none | none | TC-086 s1 | P2 | — |
| NFR-11b | Cookie consent where required | none | none | TC-086 s2 | P8 | "Where required" undefined; plan sets no non-essential cookies, so no prompt is needed |
| NFR-11c | Data export and deletion on request | diagram Download Personal Data, Delete Account | Customer | TC-046 | P8 | — |
| NFR-12 | Server-rendered; title and description; LocalBusiness JSON-LD; sitemap | none | none | TC-087 | P2 | — |
| NFR-13 | New customer books in < 3 min and ≤ 6 steps | UC-07 | none | TC-088 (B), PT-09 | P10 | Blocked: D-19 |
| NFR-14 | Owner changes services, prices, photos, text without code | UC-13, UC-20 | Admin | TC-060, TC-068 | P2 | — |

### Use case flows not tied to one requirement row

| Use case / relationship | Covered in map rows | Phase |
|---|---|---|
| UC-07 step 8: confirmation email, booking on admin calendar | FR-C4a; TC-015 s8–s9 | P4 |
| UC-07 postcondition: reminder 24 h before | TC-015 s11, TC-025 | P4 |
| UC-17 step 5–6 and postcondition: Completed, invoice, review request, photos in history | TC-047 s5–s8 | P7 (needs P6 payments) |
| Book Appointment «include» Make Card Payment | TC-015, TC-023 | P4 |
| Pay Balance «include» Make Card Payment | TC-040 | P6 |
| Register Account «extend» Book Appointment | TC-024 (met), TC-015 s7 (not met) | P4 |
| Redeem Loyalty Reward «extend» Book Appointment | TC-027 (B), TC-015 s5 (not met) | Deferred (D-16); "not met" verified in P4 |
| Refund Deposit «extend» Cancel Appointment | TC-030 (met), TC-031 (not met) | P6 |
| Status lifecycle (6 statuses, allowed moves) | TC-034, TC-037, TC-050 | P4, P6, P7 |
| No-show cancellation (lifecycle image only) | none | P5 (admin cancel reason); money handling blocked by D-23 |

### Coverage summary (working map)

- Supplied test specifications: 88 (75 Ready, 13 Blocked). Scheduled: **74 Ready** (all except TC-044) and **12 Blocked** pending their decisions (all except TC-027). **Deferred:** TC-027 and TC-044 (D-16). 74 + 12 + 2 = 88.
- Working design coverage of the 73 source requirements: 51 Direct, 19 Partial, 3 Not covered (section 4).
- Proposed tests: PT-01 and PT-03 to PT-10 (nine).
- Requirements with no implementation phase until a decision: FR-H12, FR-C12, FR-C13, FR-A13b; FR-C1e (Google sign-in, optional).

## 6. Phase plan

Each phase is a workflow slice reachable through real pages and server actions. It ends with its tests run, the map updated, an independent review and your approval.

**Rules that apply to every phase's exit:**
1. Every Ready supplied test listed for the phase, and every proposed test, passes when executed, or its failure is reported with output and the phase is not presented as done.
2. Blocked tests (B) are not run. The affected acceptance conditions stay open in the map, with the decision ID. If the decision arrives during the phase, the test is written and run in that phase.
3. Tests from earlier phases are re-run as regressions.
4. Where a test step needs a feature from a later phase, that step is listed in the later phase. Seeded fixtures are used only to set up preconditions, never to stand in for the behavior under test.
5. Tables are added by the phase that first needs them, not all up front.

| Phase | Scope | Requirements | Use case flows | Tests | Exit criteria |
|---|---|---|---|---|---|
| **P1 Foundation and accounts** | Repo, Next.js app, migrations for users, sessions, tokens, settings, audit, outbox, jobs only; PGlite test harness; injectable clock and job worker; dev mailbox; theme tokens and the three layout shells; register, verify, sign in, reset, sign out; role routing; server policy module; sign-in rate limit and session expiry | FR-C1a–d, NFR-5a, NFR-5c (sign-in, session), NFR-7 (framework), ACCESS-5 (policy), THEME-1 and THEME-4 (tokens) | UC-04, UC-05 | TC-009, 010, 011 (row 3 checks the overview shell only; figures in P5), 012, 013 s1, 014 (B: D-10), PT-01 (admin shell routes) | Each role lands on its dashboard; anonymous and customer refused admin routes on the server |
| **P2 Catalog, content and public homepage** | Admin: services, per-size prices, add-ons, hide/show; site content (hero, gallery, FAQ, policies, hours); business name, logo, phone. Public: homepage sections H1–H11, H14 (static, no motion yet), vehicle-type price switch, before/after slider, policy pages, SEO metadata, JSON-LD, sitemap | FR-H1–H4, H6–H8b, H9a, H10, H11, H14; FR-A5a/b (homepage), A5d, A12, A16a (name, logo); ACCESS-2; NFR-11a, 12, 14 | UC-01, UC-02 (gallery), UC-13 main + step 3, UC-20 (content) | TC-001, 002, 003, 004, 006, 007, 060 s1–s2, 061 (homepage), 068, 072 s1–s2, 073 (prices and settings rows), 086 s1, 087, PT-06 (service card part) | Homepage server-rendered from DB content; admin edits show on reload; staff refused prices and settings on the server |
| **P3 Profile, garage, staff and availability setup** | Customer profile and notification preferences; garage CRUD with photo; admin staff accounts, working hours, days off; availability rules UI | FR-C2a, C3 (garage), A4 (config), A6a, A6b (setup) | UC-06, UC-15, UC-16 (staff part) | TC-035 s1–s2, 036 s1 & s3, 063 s1–s2 | Data persists and reloads; staff account signs in to the job board shell |
| **P4 Booking with deposit** | Availability engine (D-21); booking wizard (signed-in and guest); 10-min holds with locking; payment adapter (fake + Stripe test); fixed deposit (D-22); save-card option (D-24); confirmation email honouring preferences; reminder job; account offer for guests; dashboard home and upcoming appointments; rebook; price snapshot on bookings; tax rate; booking rate limit; read-only booking list for admin | FR-H3 (wizard), H8c (B), H13a/b; CUST-HOME; FR-C2b, C2c (sending), C2d (B), C3 (wizard), C4a–d, C5, C6 (list), C10a (card saving), C10c, C14; FR-A4 (applied), A5a s3, A5b (wizard), A5c, A16a (deposit), A16b; NFR-5c (booking), 6, 8 | UC-07 main 1–8, alt 5a, 6a, 7a, 7b, postcondition; include and extends on Book Appointment | TC-014 (B, booking part), 015, 016, 017, 018 (B), 019, 020, 021, 022, 023, 024, 025, 026 (B), 028, 035 s3, 036 s2 & s4, 037 s1–s2, 041 (deposit records), 060 s3, 061 (wizard), 062, 072 s3, PT-03a, PT-05a, PT-06 (slot length part), PT-08 | No double booking under concurrent test; clock-driven hold and reminder tests pass; no card data in DB |
| **P5 Admin booking operations** | Calendar day/week/month, filters, drag-to-move with conflict check and notify prompt, confirm and assign, walk-in booking, edit notes, admin cancel (status and slot only; money by D-23); admin home and overview; customer records and notes; audit log entries for booking and price changes; **minimal staff own-jobs list** (no checklist, photos or status changes) | ADMIN-HOME, FR-A1, A2a–d, A3a, A3b, A3c (B), A3d (money part B: D-23), A6b (assign refusal), A6c, A7a (list only), A8, A15 (booking, price); FR-C6 (status change); ACCESS-5 (admin pages) | UC-14 main 1–5, alt 4a, postcondition; UC-16 assign | TC-011 row 3 (overview figures), 037 s3, 052, 053, 054, 055, 056, 057, 058 (B), 059, 063 s3, 064, 074 s1 & s3, PT-10 | Every change shows on calendar, customer dashboard and staff list |
| **P6 Reschedule, cancel and payments** | Customer reschedule/cancel with cutoff and fee (D-04 to D-07); guest rule (D-25); deposit refund via provider; status guard; admin payments (deposit, cash/card balance, refund), invoice paid/outstanding; customer pay balance with saved card; invoice and receipt PDFs; audit of payments; cutoff and fee settings | FR-C7a–h, C10a, C10b, C10c; FR-A9a, A9b (B), A15 (payment), A16a (cutoff, fee), A16c | UC-08 main, 3a, 3b; UC-10; UC-18; Pay Balance include; Refund Deposit extend | TC-029, 030, 031, 032 (B), 033 (B), 034, 040, 041, 065, 066 (B), 071 (whole), 072 s4, 074 s2, PT-04 | Provider fake records exactly the expected charges and refunds; replayed requests refused |
| **P7 Job board, tracking, history and reviews** | Full staff job board: checklist, photos, notes, forward-only status, extra-work approval (decline by D-08); customer live progress; Completed needs $0 balance (D-18); invoice email and review request; service history; reviews 1–5, one per booking; moderation and replies; homepage reviews; message templates; notification centre | FR-H5; FR-C2c (PT-03b), C4a (PT-05b), C8, C9, C11a/b, C15; FR-A7a–e, A11, A14; ACCESS-3 | UC-09, UC-11, UC-17 main 1–6, alt 3a, postcondition; UC-20 (moderation) | TC-005, 038, 039, 042, 043, 045, 047, 048, 049 (B), 050, 051, 070, 073 (job row), PT-03b, PT-05b | Full job from Confirmed to Completed with notices; staff cannot reach other staff jobs |
| **P8 Reports, promotions, privacy, contact, permissions** | Reports with date range and CSV; discount code management; data export and account deletion (D-15); contact form (D-14); cookie check; staff permission grants (D-09) | FR-H9b, H9c (B); FR-C16a/b; FR-A6d (B), A10a–c, A13a; ACCESS-1, ACCESS-4 (B); NFR-11b/c | UC-19; UC-03 (form) | TC-008 (B), 046, 067, 069, 073 (reports row), 075 (B), 086 s2, PT-07 | CSV matches on-screen figures; deleted user cannot sign in |
| **P9 Motion, accessibility, responsive and performance** | Homepage motion UI-M1–M10 with reduced motion; dashboard motion; contrast-safe red; image pipeline (WebP/AVIF, sizes, lazy), hero video poster; responsive pass 360–1920; keyboard, focus, labels, alt text sweep | THEME-1 to THEME-3, UI-M1 to UI-M10, DASH-MOTION; NFR-1a (B), 1b, 2, 3, 10 | UC-02 (UI-M7) | TC-076 (B), 077, 078, 080, 081, 082, 083, 084 | Lighthouse and trace evidence recorded; automated accessibility checks clean on key pages |
| **P10 Integration and final acceptance** | Full test suite; cross-feature runs (guest → account → book → admin confirm/assign → staff job → pay → review → moderation → homepage → reports); browser matrix; HTTPS/HSTS config; backup script, 30-day retention and restore drill; NFR-13 timed run; final report | NFR-4, NFR-5b, NFR-9, NFR-13 (B); all rows re-verified | All | Full suite, TC-013 s2, 079, 085, 088 (B), PT-09 | Final acceptance report in requirement order, execution results separate from design coverage. Known limits stated up front: TC-013 s2 needs a TLS deployment; TC-079 has no iOS Safari device here (WebKit is a proxy); TC-085 needs 31 days of operation, so only the script, schedule and a restore drill can be shown |

**Dependency order:** P1 → P2 → P3 → P4 → P5 → P6 → P7 → P8 → P9 → P10, strictly linear. P2 and P3 could swap. P5 needs P4 (bookings). P6 needs P5: TC-029 s4 needs an assigned booking, TC-031 starts from Confirmed, and TC-030/031 s4 use the admin booking screens. P7 needs P6, because a job is marked Completed only after the balance is paid.

## 7. Proposed tests (not in the supplied specification)

| ID | Purpose | Requirement | Phase |
|---|---|---|---|
| PT-01 | Enumerate every admin and staff server action and assert that customer, anonymous and unpermitted-staff calls are refused; grows each phase | NFR-7 | P1, then every phase |
| PT-03 | (a) A customer with email notifications off gets no confirmation or reminder email; (b) the notification centre still lists them | FR-C2c | (a) P4, (b) P7 |
| PT-04 | Cancelling a booking notifies the customer and the assigned staff member | UC-08 step 4 | P6 |
| PT-05 | Notes entered in the wizard are (a) stored on the booking and shown to admin, (b) shown to the assigned staff member on the job board | FR-C4a | (a) P4, (b) P7 |
| PT-06 | Admin creates and edits an add-on (price, extra duration); it appears on the service card (P2) and its duration lengthens the slot (P4) | FR-A5d | P2, P4 |
| PT-07 | Revenue by day and by month for a seeded range | FR-A10b | P8 |
| PT-08 | Tax rate in settings is applied to the booking total | FR-A16b | P4 |
| PT-09 | Scripted booking from homepage to confirmation counts screens and time (proxy for NFR-13) | NFR-13 | P10 |
| PT-10 | Admin home shows today's jobs with assigned staff and unpaid amounts | ADMIN-HOME | P5 |

## 8. Phase 0 exit

- [x] All three artifacts read; repository inspected (empty)
- [x] Working traceability map in source order with acceptance conditions split
- [x] Supplied matrix checked and corrected
- [x] Contradictions and missing details listed with blocking scope
- [x] Dependency-ordered phase plan with scope, IDs and exit criteria
- [x] Independent review (2026-12-11: CHANGES REQUIRED on passes 1 and 2, all findings fixed; PASS on pass 3)
- [x] User approval of the plan and decisions D-01 to D-25 (2026-12-11: "Approve, start P1"; all recommended defaults accepted)
