# Phase 2 report: catalog, content and public homepage

Prepared 2026-12-11 · status: **independent review PASS on round 2; approved by the user 2026-12-11 ("Approve, start P3"), D-27 and D-28 accepted as recommended.** D-27 was applied at the start of Phase 3 (see [phase-3-report.md](phase-3-report.md)); the hours editor moved to the Availability page in Phase 3 (A-17).

## 1. Starting state and approved scope

- **Approval:** the user wrote "Approve, start P2" on 2026-12-11. That approved Phase 1 and authorised Phase 2 only. D-26 was accepted as recommended (plan §3.1).
- **Starting state:** Phase 1 as reviewed (PASS, round 3): typecheck OK, 86 unit tests, 11 browser tests. A checksum list of the 83 starting files is at `.data/baselines/p2-start.sha`. There is no git repository, by instruction.
- **Scope (plan §6, row P2):**
  - **Requirements:** FR-H1–H4, H6–H8b, H9a, H10, H11, H14; FR-A5a/b (homepage part), A5d, A12, A16a (name and logo); ACCESS-2; NFR-11a, NFR-12, NFR-14.
  - **Use cases:** UC-01, UC-02 (gallery), UC-13 main flow and step 3, UC-20 (content).
  - **Tests:**
    - TC-001, 002, 003, 004, 006, 007;
    - TC-060 steps 1–2, TC-061 (homepage), TC-068, TC-072 steps 1–2;
    - TC-073 (prices and settings rows), TC-086 step 1, TC-087;
    - PT-06 (service card part).

## 2. What was built

| Area | Files | Requirement |
|---|---|---|
| Schema and migration: `media`, `services`, `service_prices`, `service_photos`, `add_ons`, `service_add_ons`, `gallery_pairs` (money in cents) | [src/db/schema.ts](../src/db/schema.ts), [drizzle/0001_p2_catalog.sql](../drizzle/0001_p2_catalog.sql) | FR-A5, FR-A12 |
| Typed settings: every key has a schema; bad stored values fall back to defaults; cleared values delete the row | [src/lib/settings.ts](../src/lib/settings.ts) | FR-A12, FR-A16 |
| Image uploads: type decided by decoding the bytes with sharp (JPEG, PNG, WebP, AVIF only; SVG refused); 8 MB cap; served from `/media/<uuid>` with `nosniff` and a restrictive CSP | [src/lib/media.ts](../src/lib/media.ts), [app/media/[id]/route.ts](../app/media/%5Bid%5D/route.ts) | FR-A5, FR-A12 |
| Catalog service: validation (name 1–80; duration 15–1440 min in steps of 5; a positive price for each of 4 sizes; add-on extra time 0–480 in steps of 5), create, update, hide/show, photos, add-ons, public listing (active services that have all four prices; active add-ons only) | [src/server/catalog.ts](../src/server/catalog.ts), [src/lib/money.ts](../src/lib/money.ts) | FR-A5a/b/d, FR-H2, FR-H7 |
| Content and settings service: hero, FAQ, policies, hours, business name/logo/phone/address/map/mobile flag/social links (http(s) only) | [src/server/site.ts](../src/server/site.ts) | FR-A12, FR-A16a |
| Access: new admin-only areas `manageCatalog`, `manageContent`, `businessSettings`. Refused server actions now end with **401** (no session) or **403** (wrong role) before the action runs | [src/lib/auth/policy.ts](../src/lib/auth/policy.ts), [src/server/protected-action.ts](../src/server/protected-action.ts), [app/unauthorized.tsx](../app/unauthorized.tsx) | ACCESS-2, NFR-7 |
| Admin pages: Services (list, add, edit with photos), Add-ons (list, create, edit), Site content (hero, FAQ, policies, hours), Gallery, Business settings. Forms keep typed values after a failed save | `app/admin/{services,add-ons,content,gallery,settings}/`, [app/actions/admin-catalog.ts](../app/actions/admin-catalog.ts), [app/actions/admin-site.ts](../app/actions/admin-site.ts), [src/components/useFormAction.ts](../src/components/useFormAction.ts), [src/components/FormFields.tsx](../src/components/FormFields.tsx) | UC-13, UC-20, NFR-14 |
| Public homepage, rendered on the server from the database:<br>- hero (image, business name, headline, promise, Book now)<br>- services with a vehicle-type switch<br>- before/after slider (pointer events plus a range input for keyboard)<br>- How it works<br>- location with map, hours, mobile flag, call and text<br>- FAQ | [app/(public)/page.tsx](../app/(public)/page.tsx), [src/components/ServiceList.tsx](../src/components/ServiceList.tsx), [src/components/BeforeAfter.tsx](../src/components/BeforeAfter.tsx), [src/server/homepage.ts](../src/server/homepage.ts), [src/server/public-data.ts](../src/server/public-data.ts), [src/lib/hours.ts](../src/lib/hours.ts) | FR-H1–H4, H6–H8b, H9a, H10 |
| Sticky header (logo, section links, Sign in, Book now; menu button under 900 px) and footer (social links, three policies, hours) | [src/components/PublicHeader.tsx](../src/components/PublicHeader.tsx), [src/components/PublicFooter.tsx](../src/components/PublicFooter.tsx), [app/(public)/layout.tsx](../app/(public)/layout.tsx) | FR-H11, FR-H14 |
| Policy pages; interim `/book` page | [app/(public)/policies/[key]/page.tsx](../app/(public)/policies/%5Bkey%5D/page.tsx), [app/(public)/book/page.tsx](../app/(public)/book/page.tsx) | FR-H14, NFR-11a |
| SEO: title and description per page; `AutomotiveBusiness` JSON-LD built only from entered data; `sitemap.xml` (public pages only); `robots.txt` | [app/sitemap.ts](../app/sitemap.ts), [app/robots.ts](../app/robots.ts), [app/layout.tsx](../app/layout.tsx) | NFR-12 |
| Config: `sharp` dependency; server-action body limit 20 MB (uploads); bundler hints so media file access doesn't trace the whole project | [package.json](../package.json), [next.config.ts](../next.config.ts) | — |

## 3. Assumptions made in this phase

| ID | Assumption | Why |
|---|---|---|
| A-9 → **D-27 (your decision)** | The map is an OpenStreetMap embed (no API key), loaded lazily and only when the admin enters coordinates. With an address but no coordinates, a link to the map is shown instead. **The embed is a third-party frame**, so the visitor's browser contacts openstreetmap.org. The browser suite stubs it to stay offline; first-party cookies are verified as none (TC-086). | FR-H8a requires a map; the sources name no provider. If you'd rather avoid third-party frames, the alternative is a "Show map" button that loads it on request. |
| A-10 | Durations are shown in minutes everywhere ("240 min"). | Test data and expected results state minutes (TC-002, TC-060). |
| A-11 | Every "Book now" leads to `/book`. Until the wizard ships in P4, that page says online booking isn't open and gives the phone number. | FR-H1 and H11 need the button now; booking is P4. |
| A-12 | A homepage section with no content is left out, along with its header link: services, gallery, location, FAQ. Nothing is filled with invented text. "How it works" has fixed wording from FR-H6, so it's always shown. | Avoid placeholder content on a live site. |
| A-13 → **D-28 (your decision)** | **Change from the plan:** the reviews section is not shown until P7. Plan row FR-H5 said "section shell in P2", but with no approved reviews an empty shell would only be filler. | Same reason as A-12; TC-005 is P7. |
| A-14 | Uploads accept up to 8 MB per image, in JPEG, PNG, WebP or AVIF. iPhone HEIC (HEVC) photos are refused with a message asking for JPEG, because most browsers can't show them (review F-1). The originals are served unchanged until P9 adds resizing and modern formats (NFR-2, D-20 1920 px). | Phone photos are often 3–6 MB. |
| A-15 | Only active add-ons are shown on cards. An add-on is attached per service. | UC-13 step 3 "attaches available add-ons". |
| A-16 | Policy text is plain text; a blank line starts a paragraph. An unpublished policy page still loads and says so. | FR-A12 needs no-code editing; plain text avoids an HTML injection path. |

## 4. Checks run (exact commands, results on 2026-12-11, after the review-round-1 fixes)

| Command | Result |
|---|---|
| `npm run typecheck` (tsc 7.0.2) | OK, exit 0 |
| `npm test` (Vitest, in-memory PGlite) | **10 files, 160 tests passed** |
| `npm run test:e2e` (Playwright, Chromium headless, production build on port 3100, fresh DB) | **29 passed**, three runs in a row (34.7 s, 33.9 s, 34.3 s); load average 3–5 during the runs |
| `npx next build` | OK, 26 routes, no file-tracing warnings (before review) |
| Probe: TC-001's overflow check run with the header CSS fix removed | Failed as expected (379 px on a 360 px screen); passes with the fix |
| Visual check: full-page screenshots at 1440 × 900 and 360 × 800, admin Services page | Reviewed by eye; layout fixes below |

### Review round 1 findings and fixes

| Finding | Fix | Evidence |
|---|---|---|
| F-1 Medium: iPhone HEIC (HEVC) accepted and saved as broken AVIF | `storedKind()` accepts HEIF only when AV1-compressed (real AVIF); HEVC is refused with a message asking for JPEG | Unit: a HEVC HEIC made with macOS `sips` (`tests/fixtures/hevc-photo.heic`) is refused; an AV1 file is stored as AVIF. Browser "Review F-1 / F-7": HEIC logo refused, field error shown, nothing stored |
| F-2 Medium: browser suite timed out under heavy load (load average 20–31) | The homepage setup (about 15 admin steps) now has its own 240 s budget; the web server build may take up to 600 s | 29/29 three runs in a row on this machine (above). Re-run needed by the reviewer |
| F-3 Low: the map frame's own cookies are never observed | Raised as **D-27** for you (section 7) | — |
| F-4 Low: reviews shell moved from P2 to P7 | Raised as **D-28** for you (section 7) | — |
| F-5 Low: fixed homepage sentences made claims the owner never entered (deposit, balance, "home or workplace", add-on charging) | Reworded to neutral statements; the four FR-H6 stage names are unchanged | Browser TC-006 (stage names; "Mobile detailing available.") |
| F-6 Low: malformed ids caused a 500 | Every id from a form is checked against the UUID format; a bad one is ignored, or gets "That item no longer exists" | Unit "form ids must be UUIDs" |
| F-7 Low: uploads kept when the form was rejected | Service forms validate before storing the photo; hero, logo and gallery uploads are deleted (row and file) if the save is rejected | Unit `discardMedia`; browser "Review F-1 / F-7": a rejected service form with a photo and a rejected settings form with a logo leave the media count unchanged (count read through a new test hook, `GET /api/test/media`) |
| F-8 Note | Carried to section 6 | — |

Problems found while building, and their fixes:
1. **Bug (stored settings):** jsonb can't hold SQL NULL, so clearing the logo or map coordinates failed. A cleared value now deletes the row.
2. **Bug (forms):** React 19 clears a form after every action, so a failed save would wipe what the admin had typed. `useFormAction` prevents that; browser test "UC-13 validation".
3. **Bug (layout, found in screenshots):** at 360 px the header was 379 px wide and the Menu button sat partly off-screen. Fixed; TC-001 now asserts no sideways scroll.
4. **Layout:** "Book now" wrapped onto two lines; a single gallery pair stretched to 1180 px; the FAQ block was centred unlike the other sections. Fixed.
5. **Build:** dynamic paths in `media.ts` traced the whole project into the server bundle. Scoped.
6. **Test bugs (not app bugs):** label locators matched extra elements; two tests filled a field while client navigation was still in progress. Both fixed.

## 5. Traceability updates (Phase 2 rows)

"Verified" means a test that goes through the stated entry point passed. Browser tests seed their preconditions through the admin pages, not the database.

| Row | Status | Evidence |
|---|---|---|
| FR-H1 hero in first screen at 360 and 1440 | Implemented, verified | Browser "TC-001 steps 1–4" (hero image 1440 px wide; name, promise, Book now inside 900 px) and "steps 5–6" (inside 800 px at 360) |
| FR-H2 active services with price, duration, inclusions; hidden absent | Implemented, verified | Browser "TC-002"; "TC-061"; unit `catalog.test.ts` |
| FR-H3 vehicle type updates every price without reload | Implemented, verified (homepage) | Browser "TC-003" (all four sizes on two services; a window marker proves no reload). Wizard part: P4 |
| FR-H4 before/after slider, mouse and touch | Implemented, verified | Browser "TC-004 steps 1–2" (mouse drag to both ends; pixel colours sampled at 9 points: only after / only before) and "step 3" (CDP touch drag at 360 × 800) |
| FR-H5 reviews | Not built (P7) | A-13 |
| FR-H6 How it works, four stages | Implemented, verified | Browser "TC-006" step 1 (exact stage names) |
| FR-H7 add-ons on cards | Implemented, verified | Browser "TC-002", "TC-060", "PT-06" |
| FR-H8a address, map, hours | Implemented, verified | Browser "TC-006" step 2 (map frame title and coordinates, `Mon–Sat 8:00–18:00`); A-9 |
| FR-H8b mobile service shown | Implemented, verified | Browser "TC-006" step 2 |
| FR-H9a click-to-call and click-to-text | Implemented, partly verified | Browser "TC-007" at 360 × 800 touch emulation: `tel:+15550100` and `sms:+15550100`. That the phone's dialer or messaging app opens can't be observed by an automated browser. |
| FR-H10 FAQ | Implemented, verified | Browser "TC-006" step 3 (four topics answered, opened by click) |
| FR-H11 sticky header; menu on phone | Implemented, verified | Browser "TC-001" steps 2–6 (header stays at y = 0 after scrolling 1800 px; links scroll to sections; menu opens and closes on choice; no sideways scroll at 360) |
| FR-H14 footer: social, policies (each opens), hours | Implemented, verified | Browser "TC-006" step 4 (each policy link opened from the footer) |
| FR-A5a add service with per-size prices, duration, inclusions, photo, add-ons; on homepage | Implemented, verified (homepage) | Browser "TC-060 steps 1–2" (listed Active; card $150, 120 min, vacuum, steam, Odor removal, photo loads). Step 3 (wizard): P4 |
| FR-A5b hidden service gone | Implemented, verified (homepage) | Browser "TC-061" (Hidden in admin list; absent from the homepage; shown again) |
| FR-A5d add-ons with price and extra duration | Implemented, verified (card part) | Browser "PT-06" (create, edit to $27.50 / 20 min, card updates); unit add-on validation. Slot length: P4 |
| UC-13 input boundaries | Implemented, verified | Unit `catalog.test.ts` (duration 15/1440 accepted, 10/1445/17/90.5 refused; name 80/81; prices per size); browser "UC-13 validation" (error tied to the field; values kept) |
| FR-A12 hero text and image, gallery, FAQ, policies, hours without code | Implemented, verified | Browser "TC-068", all six rows; unit `site.test.ts` (hours grouping and refusal, FAQ, policy cap, hero alt required) |
| FR-A16a name and logo on homepage | Implemented, verified | Browser "TC-072 steps 1–2" (logo image 300 px loads; name in hero). Deposit, cutoff, fee: P4/P6 |
| ACCESS-2 staff never see pricing or settings | Implemented, verified | Browser "TC-073" prices and settings rows:<br>- not in staff navigation;<br>- direct addresses return 403;<br>- requests captured from an admin session and replayed with staff's session return **403**, and with no session **401**;<br>- the admin confirms the price ($80) and name are unchanged;<br>- the admin opens each area.<br>Also browser PT-01 (8 new routes discovered from disk; staff and customer get 403) and unit `policy.test.ts` |
| NFR-11a privacy policy reachable | Implemented, verified | Browser "TC-086" step 1; step 2: no cookies at all (first-party, `document.cookie`) after loading the homepage, and no consent prompt. Map frame: A-9 |
| NFR-12 server-rendered, metadata, JSON-LD, sitemap | Implemented, verified | Browser "TC-087": raw HTML without scripts contains the service names; title and description on the homepage and all 3 policies; JSON-LD `AutomotiveBusiness` with name, phone, address and 6 opening days; sitemap lists `/` and the 3 policy pages and no `/admin` |
| NFR-14 owner edits without code | Implemented, verified | Browser "TC-060", "TC-068", "TC-072" |
| Media upload safety | Implemented, verified | Unit: non-image renamed `.jpg`, empty, oversized and SVG all refused; non-UUID ids return nothing |

## 6. Known gaps carried forward

- **P4 (wizard):** TC-060 step 3, TC-061 wizard part, TC-003 inside the wizard, PT-06 slot length, TC-072 step 3 (deposit).
- **P6:** TC-072 step 4 (cutoff and fee).
- **P7:** FR-H5 reviews section (TC-005).
- **P8:**
  - TC-073 revenue-reports row;
  - per-staff permission grants (D-09);
  - contact form (FR-H9b, TC-008).
- **P9:**
  - hero video;
  - image resizing, WebP/AVIF and responsive sizes (NFR-2, TC-077/078);
  - scroll animation;
  - contrast audit of `--red-text`.
- **For later phases (review F-8):**
  - Everything under `/media/<uuid>` is public with a one-year cache. That is right for admin-uploaded site images. P3 vehicle photos and P7 job photos need a protected route.
  - Opening hours (FR-A12, shown on the site) and staff availability (FR-A4, P3) are separate settings unless you say otherwise. P3 will propose how they relate.
- **Content:** the business name ("Redline Detailing"), headline and every text field are placeholders until the owner fills them in. All homepage text comes from the admin pages; none of it is invented.

## 7. Decisions needed from you

| ID | Issue | Effect until decided | Recommended |
|---|---|---|---|
| D-27 | The map (FR-H8a) is an OpenStreetMap frame. Visitors' browsers contact openstreetmap.org, which may set its own cookies. Tests stub the frame, so those cookies are never observed. | The frame loads lazily when coordinates are set. | Switch to a "Show map" button that loads the frame only when the visitor asks. No third-party request happens until a choice is made, which fits NFR-11 without a consent banner. About 30 minutes of work in this phase. |
| D-28 | Plan row FR-H5 said "reviews section shell in P2". It was left out, because an empty reviews block on a live site is filler. | No reviews section until P7 builds reviews (TC-005). | Accept: the section appears in P7 when the first review is approved. |
