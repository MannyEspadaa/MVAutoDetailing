# Phase 9 report: motion, accessibility, responsive layout and performance

Status: **implemented and verified by execution; independent review PASS on the third round (section 6), with owner decisions open.** One requirement is not met: the hero video is over 3 MB (NFR-2, see A-89). The stand-in measurements (A-85 to A-87) and the film gap are open owner decisions (section 7).

Date: 2026-12-13. Nothing was committed or pushed; there is no git repository and no deployment.

## 1. Starting state and scope

**Starting state:**
- Phase 8 closed with an independent review PASS (re-review, 2026-12-13). See the [Phase 8 report](phase-8-report.md#6-independent-review).
- Checks at the start: typecheck 0; unit 430 passed; browser 118 passed.
- The file list with SHA-256 hashes is recorded in `.data/baselines/p9-start.sha` (251 files).

**Scope, from the plan's P9 row:**
- homepage motion UI-M1 to UI-M9, and reduced motion (UI-M10);
- dashboard motion (DASH-MOTION);
- colour roles and contrast (THEME-1 to THEME-3);
- load time and frame rate (NFR-1a, NFR-1b, method fixed by D-19);
- images and the hero video (NFR-2, D-20);
- 360 to 1920 px layouts (NFR-3);
- keyboard and screen-reader basics (NFR-10);
- the before/after sweep in UC-02 (UI-M7).

**Tests in scope:** TC-076 (unblocked by D-19), TC-077, TC-078, TC-080, TC-081, TC-082, TC-083, TC-084.

**Out of scope:** TC-079 (browser matrix), TC-085 (backups) and TC-088 (NFR-13 timed run) are Phase 10 items.

## 2. What was built

**Images (NFR-2):**
- `src/lib/media.ts` `readVariant` makes resized copies of a public image:
  - widths 320, 480, 640, 960, 1280, 1600, 1920 and 2400, never larger than the original;
  - formats AVIF (quality 50) and WebP (quality 72), made with sharp (already installed);
  - each copy is made on first request, then kept under `variants/`; after an upload, all copies are made in the background;
  - unknown widths, unknown formats and private photos (vehicle photos) are refused;
  - removing a photo removes its copies.
- `app/media/[id]/route.ts` serves `?w=&f=`; the plain URL still serves the original.
- `src/lib/media-urls.ts` builds `srcset`s whose `w` descriptors match each file's real width.
- `src/components/Picture.tsx` renders `<picture>` with AVIF and WebP sources and a WebP fallback. Images below the first screen use `loading="lazy"`; the hero uses `fetchpriority="high"`.
- These are used by the hero, the gallery pairs, the service photos and the header logo (the 320 px copy; it shows at most 40 px tall). The film poster is now a 12 KB WebP.

**Homepage motion:**
- `src/components/HomeMotion.tsx`, with a small inline script that sets `html[data-motion]` before first paint.
- No animation library is installed (see A-88). Only `transform` and `opacity` change.

| Row | What happens |
|---|---|
| UI-M1 | The hero photo settles from 1.1 to 1.02 scale over 8 s. Name, headline, text and buttons rise in at 80, 220, 360 and 500 ms. |
| UI-M2 | Each section fades in and rises 32 px over 600 ms, with an ease-out curve, when it enters the screen. |
| UI-M3 | Service cards and the four stages come in 80 ms apart. |
| UI-M4 | The hero photo moves at 30% of the scroll speed. |
| UI-M5 | The red line in "How it works" draws in step with the scroll. |
| UI-M6 | New stats band "Our record so far": completed jobs, average rating (when reviews exist) and services offered. It counts up from 0 over 1.2 s, once only. The figures come from the system's own records (A-84). |
| UI-M7 | The before/after slider sweeps 50 → 82 → 18 → 50 % once, when 60% of it is visible. Touching, dragging or using the keyboard stops it. Rewritten to use transforms only. |
| UI-M8 | After 8 px of scroll the header's background turns solid black (from 55% opacity) and its contents shrink slightly, over 200 ms. |
| UI-M9 | Buttons lift 2 px and cards 3 px, and section links get a red underline, all over 180 ms. |
| UI-M10 | Under reduced motion all of the above is off: content shows in place, the line is fully drawn, the numbers show their final values, there is no sweep and no lift. |

**Dashboard motion (DASH-MOTION):**
- Page content fades in over 150 ms. There is no parallax or scroll reveal, and hover lift is turned off in dashboards.
- While a menu link's page is loading, the dashboard shows skeleton placeholders (`DashSkeleton`) in place of the old page. `DashNav` uses Next.js's `useLinkStatus` for this.
  - A route `loading.tsx` was tried first and removed. It made Next.js stream every dashboard response with status 200 before the page could answer 403 or 404, and the full suite caught it: 11 access tests from Phases 1 to 8 failed. See A-95.
- `src/components/FlashOnChange.tsx` briefly highlights (1.2 s) the status line on the admin booking page when the status or the assigned staff member changes.

**Layout (NFR-3):**
- The dashboard's main column can now shrink (`minmax(0, 1fr)` and `min-width: 0`). Before this fix the admin bookings page scrolled sideways at 360 and 768 px.
- Below 1100 px, wide tables scroll inside their own box with cells on one line, so columns aren't squeezed to one word per line.
- On phones (760 px and below), the dashboard menu is one sideways-scrolling row with the current page brought into view. It used to wrap over 11 rows and fill the first screen. "Sign out" no longer wraps.

**Smoothness fixes found by the frame test (TC-076 s2):**
- The film used to be set up when the visitor first scrolled, which cost one 33 ms frame in about a quarter of runs. Moving only the `load()` call into idle time cut it to about 1 in 20; the rest of the set-up still landed mid-scroll.
- The film's poster shows on the first screen at every tested width. So the video is now set up once the page has loaded, in idle time, unless the connection is Save-Data or 2G/3G (A-96). It fetches only the film's header then; the film itself downloads when the visitor scrolls to it or presses a button (re-review F-8). See A-96 for the measured frames and bytes.
- The stages line no longer rewrites unchanged values on every frame.

**Review fixes (section 6):**
- F-1: the format allow-list is an own-property check.
- F-5: the top of the hero is darkened behind the see-through header.
- F-6: under reduced motion the film is one screen tall; it doesn't follow the scroll or move the page. Play plays it in place, and chapters jump the film itself.
- F-8 (re-review): a visitor who never scrolls no longer downloads the film.

**Homepage hero:** sits under the header, so the header can start out transparent (UI-M8).

**Tests changed in earlier specs:**
- `homepage.spec.ts` TC-001 step 1 now measures the hero section. The hero image box is deliberately larger than the screen because of the UI-M1 zoom.
- `admin-catalog.spec.ts` TC-068 now checks the file the browser actually loaded (`currentSrc`): a 1200 px WebP or AVIF copy. It no longer checks `naturalWidth`, which follows the `srcset` descriptor.

## 3. Assumptions made in this phase

| ID | Assumption |
|---|---|
| A-84 | UI-M6 needs figures to count. The project rule is to show nothing invented, so the band shows only figures from the system: completed bookings, the number of services on the page, and the published-review average and count. The band is hidden until one job is completed. The theme's example lists "years in business", which the system doesn't record, so "services offered" takes its place; the owner may want to change this. |
| A-85 | NFR-1a / D-19: Lighthouse is not installed (installing it needs permission). The measurement uses Lighthouse's mobile-preset values, applied to Playwright Chromium through the DevTools protocol: Moto G Power screen (412 × 823 at 1.75×), 4× CPU slowdown, 150 ms round trip, 1.6 Mbps down and 750 kbps up, cache off, a new browser profile per run. LCP comes from the browser's `largest-contentful-paint` entries. The throttling is applied, not simulated as Lighthouse does by default. The page is served from this machine, so server distance is not included. |
| A-86 | NFR-1b / D-19: the frame check records the time between animation frames while the whole homepage is wheel-scrolled; this stands in for a Chrome performance trace. On a 60 Hz display the intervals come in whole display refreshes (16.7, 33.3, 50 ms…), with small timing jitter (16.8). So "a frame over 16.7 ms" shows up as an interval of 33 ms or more, and the test's 25 ms cut is the midpoint between one refresh and two. Before measuring, the test waits until every image copy exists (on a live site they are made at upload). If a pass has a missed frame, it is recorded and annotated, and a second pass on a fresh page must be clean. The second pass is a relaxation of D-19's wording and is listed for owner acceptance (section 7). It runs in headless Chromium on this Mac, not on a phone. |
| A-87 | "Automated accessibility checks" are project checks, not axe-core (not installed): field labels, gallery alt text, visible focus along the whole keyboard path, contrast of every text node on 11 main pages, and red fills. They cover the conditions TC-080 and TC-081 name, not every WCAG rule. |
| A-88 | Motion is built with CSS transitions, an IntersectionObserver and one scroll handler (no GSAP or other library: installing one needs permission). The effects are the ones the theme lists. |
| A-89 | NFR-2's "hero video ≤ 3 MB" is **not met**. The supplied film is 4.56 MB (WebM) and 10.07 MB (MP4). No video encoder is installed here. A test asserts the limit and is marked as an expected failure, so the gap stays visible in every run. A 12 KB WebP poster shows first; the film downloads only when the visitor scrolls to it or presses a button (A-96). Meeting the limit needs a re-encode, by the owner or with permission to install ffmpeg. |
| A-90 | Reduced motion: the header still turns solid when scrolled, a colour change with no movement, because it keeps the menu readable over content. The motion script falls back to "reduced" if it hasn't run within 4 s, so content is never left hidden. |
| A-91 | TC-084 s3 "the changed row" is the booking's status line on the admin booking page, where status is changed. The bookings list does not change status in place. |
| A-92 | NFR-3 "no horizontal scroll" applies to the page. Below 1100 px a wide table can scroll inside its own box, which is the usual way to keep columns readable on a phone. |
| A-93 | Image copies are made on first request and also ahead of time after an upload. Originals are kept unchanged and still served at the plain URL, for admins and for existing links. |
| A-95 | TC-084 s2 skeletons appear when a dashboard page is opened from the dashboard menu (client navigation). A page opened directly (typed address, refresh) is rendered on the server before it is sent, so it has nothing to hold the place of. This keeps real 403 and 404 answers (PT-01, TC-073, TC-074). |
| A-96 | The film shows on the first screen. Setting the video up on the first scroll cost a 33 ms frame in about 1 run in 4. So it is set up after the page's load event, in idle time, with nothing but its header fetched. The film itself downloads when the visitor scrolls to within half a screen of it or presses Play or a chapter, and that switch also runs in idle time. On Save-Data or 2G/3G connections, and when the film isn't near the first screen, nothing is set up early.<br>**Data:** a visitor who never scrolls gets the header only. Chromium's header read varied from 64 KB to 1 MB across 21 runs (typically 64–400 KB), against 4.1–4.6 MB for the whole film. The test allows at most 1.25 MB.<br>**Frames:** the first version of A-96 downloaded the whole film after load (re-review F-8 found this). It was clean in 12 of 12 runs on a quiet machine. With header only, 2 of 12 runs had one 33 ms frame just as scrubbing began (y = 720 and 960), and the second pass was clean in one of the two. That run was on a machine also running heavy system work (load 6–10). Under the same load, the earlier version also had a missed frame in 2 of 12 runs (at random places), so the difference is within this machine's noise. Data saved for every visitor was chosen over a possible single dropped frame at the start of scrubbing. |
| A-97 | Phone emulation in the tests sets the screen size as well as the viewport. Without it, headless Chromium reported a 1920 px screen, and the phone first fetched the 2400 px hero (524 KB) before the right 960 px one. Real phones report their own screen, so this was a test artifact, not a site fault. Playwright's built-in device profiles also set the screen. |
| A-94 | THEME-1 has no supplied test. It is covered by the colour checks in TC-081 and by screenshots at four widths (`docs/evidence/p9-shots/`). |

## 4. Checks run (exact commands, results on 2026-12-13)

| Command | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx vitest run --no-file-parallelism tests/unit/p9.test.ts` | **6 passed** (with the F-1 cases and the rotated-photo case) |
| `npx vitest run --no-file-parallelism` | 17 files, **436 passed** (430 at the start) |
| `npx playwright test tests/e2e/p9.spec.ts` | **29 passed** (after F-8; 27 before), one of them the expected failure for the film size (A-89) |
| `SHOTS=docs/evidence/p9-shots npx playwright test --reporter=json` (full browser suite; includes `next build`) | **147 expected, 0 unexpected, 0 flaky** after F-8 (4.0 min; 145 before F-8; 118 at the start); the expected failure is the film size; no second frame pass needed. Bytes before any scroll in this run: 64 KB (1440 px), 512 KB (360 px), 708 KB (412 px); the whole film followed the scroll each time (4.1–4.5 MB) |
| `npx playwright test tests/e2e/p9.spec.ts -g "TC-076 s2" --repeat-each N` | Film set up on first scroll: 28 runs, a missed frame in about 1 of 4. Only `load()` in idle time: 1 of 20 to 1 of 26. A-96 with the whole film after load: 12 of 12 clean (quiet machine). A-96 header only (final): 12 runs, 2 needed the second pass and 1 failed it, on a machine under system load 6–10; the previous version in the same conditions: 2 needed it, 1 failed. A 16-run attempt during a load of about 25 (2.3 hours) was discarded |
| `npx playwright test tests/e2e/p9.spec.ts -g "TC-077 s4 — \d" --repeat-each 5` | 15 passed; bytes before any scroll: 1440 px 64 KB each run; 360 px 64–393 KB; 412 px 68 KB–1 MB | 

**Measurements** (files in `docs/evidence/`):

| Measure | Result | File |
|---|---|---|
| LCP, 5 cold throttled mobile loads (A-85), final full run, busy test photo (review F-4) | 1456, 1456, 1464, 1456 and 1464 ms; median 1456 ms (target < 2500 ms each). The largest paint is the headline | `p9-lcp.json` |
| Hero photo arrival in the same runs | 960 px AVIF, 83,226 bytes, complete at about 1.93 s each run (also held to < 2500 ms) | `p9-lcp.json` (`heroPhoto`) |
| Frames while scrolling the whole homepage (A-86), final full run | 282 frames; median 16.7 ms, 95th percentile 16.7 ms, longest 16.8 ms; none missed, first pass | `p9-frames.json` |
| Header links over an all-white hero, measured from rendered pixels (review F-5) | 8.74:1 for each link | `p9-header-over-white-hero.json` |
| Dashboard pages, both roles | 8 pages; longest animation 180 ms (a hover transition), page fade-in 150 ms; nothing started by scrolling | `p9-dashboard-motion.json` |
| Contrast, four theme pairs as rendered | red text on near-black 6.03:1 (text red #FF4D52); white on red 5.24:1; #B5B5B5 on near-black 9.59:1; black on white 18.86:1 | `p9-contrast-pairs.json` |
| Contrast sweep, every text on 11 pages | no failures | `p9-contrast-sweep.json` |
| Properties changed by animation during load, a full scroll and hover | animations: `opacity`, `transform`; changing inline styles: `transform` (set once: `--i`, `--film-top`) | `p9-animated-properties.json` |
| Hero image (busy test photo, 1.6 MB JPEG upload) | 1440 × 900: 1600 px AVIF, 141,312 bytes; 360 × 800: 480 px AVIF, 26,979 bytes | `p9-images.json` |
| Layout at 360, 768, 1440 and 1920 px (5 pages) | no sideways scroll, nothing cut off, no overlapping controls | `p9-responsive.json`, screenshots in `p9-shots/` |
| Film files | WebM 4.56 MB, MP4 10.07 MB: **over 3 MB** | expected-failure test |

### Implemented vs verified by execution

| Item | Implemented | Verified by execution |
|---|---|---|
| TC-076 s1: LCP under 2.5 s on 5 cold mobile loads | yes | yes: browser (A-85 method) |
| TC-076 s2: 60 fps while scrolling | yes | yes: browser (A-86 method) |
| TC-077 s1: content images WebP/AVIF; below-fold images not requested before scroll | yes | yes: browser (every image response type, logo included; no gallery or service photo more than two screens down is requested at 1440 × 900 before scrolling) |
| TC-077 s2: scrolling requests the rest | yes | yes: browser |
| TC-077 s3: smaller hero on a phone | yes | yes: browser (bytes compared) and unit (sizes, never enlarged) |
| TC-077 s4: poster first; header only until the visitor scrolls (A-96, F-8) | yes | yes: browser at 1440, 360 and 412 px (WebP poster; first film request after the load event; preload still "none"; 6 s without scrolling stays ≤ 1.25 MB; a scroll then brings the film past 1 MB; with Save-Data, no film request until a scroll) |
| TC-077 s4: film ≤ 3 MB | **no** | Runs as an expected failure (A-89) |
| TC-078 s1: 4 widths × homepage, customer and admin dashboards | yes | yes: browser (5 pages per width; sideways scroll, cut-off controls and text, overlapping controls) |
| TC-078 s2: booking at 360 px | yes | yes: browser (full wizard and test payment at 360 × 800 with touch; page width measured at each of the 4 screens: choices, summary, payment, confirmation; the booking found by its own id, Booked on the chosen day; cleared afterwards) |
| TC-080 s1–s2: keyboard-only sign-in and booking; focus visible | yes | yes: browser (Tab, arrow keys, Space and Enter only, from sign-in to the confirmation page; every focused control checked for a focus ring) |
| TC-080 s3–s4: alt text; labels | yes | yes: browser (gallery images; every field on sign-in, registration, profile and booking) |
| TC-081 s1: four pairs ≥ 4.5:1 | yes | yes: browser (measured from computed colours), plus the 11-page sweep |
| TC-081 s2: red fills only controls, lines, badges | yes | yes: browser (homepage, booking, sign-in) |
| TC-082 UI-M1 to UI-M9 | yes | yes: browser, one test per row (timings, distances, curves and delays read from the page's own animations and styles; parallax offset, line progress, count-up, sweep positions and header state measured while scrolling) |
| TC-082 NFR-1 row: only transform and opacity | yes | yes: browser |
| TC-083 reduced motion | yes | yes: browser (no running animations; everything in place; final numbers; no parallax, sweep or lift; the film one screen tall, not scrubbed by scrolling, a chapter jumps the film and Play plays it without moving the page; slider works by keyboard; booking opens) |
| TC-081 header over the hero (review F-5) | yes | yes: browser (hero swapped for a white image; contrast measured from screenshot pixels) |
| TC-084 s1 / s4: transitions < 200 ms; no parallax or scroll reveal | yes | yes: browser (4 admin and 4 customer pages through the menu: every running animation under 200 ms, a 150 ms fade-in on each; no parallax or reveal markers; scrolling starts nothing) |
| TC-084 s2: skeletons under throttling | yes | yes: browser (the page's data request held back 2.5 s; skeleton shows, then the page and the skeleton is hidden) |
| TC-084 s3: changed row highlighted | yes | yes: browser (confirm a booking; the line is highlighted with a 1.2 s animation; not on first load) |
| Copies refused for private photos and unknown sizes; removed with the photo | yes | yes: unit |
| Stats band counts completed jobs only (A-84) | yes | yes: unit and browser |

### Safeguard checks (each removed in turn; the named tests must fail; file restored and compared byte for byte)

| Removed | Failed as expected |
|---|---|
| `withoutEnlargement` in `readVariant` | Unit "makes a copy" |
| Removing copies in `discardMedia` | Unit "removing a photo" |
| Public-only read in `readVariant` | Unit "refuses widths" |
| Width and format allow-list | Unit "refuses widths" |
| `status = completed` in the stats count | Unit "counts completed" |
| Real width on the last `srcset` entry | Unit "srcset" |

Browser checks (`npx playwright test tests/e2e/p9.spec.ts -g <test>` after each removal, which rebuilds the app):

| Removed | Failed as expected |
|---|---|
| The CSS reduced-motion block | Browser "TC-083" |
| `loading="lazy"` on service photos | Browser "TC-077 s1" |
| `loading="lazy"` on gallery photos | Browser "TC-077 s1" |
| `minmax(0, 1fr)` and `min-width: 0` on the dashboard column (together; either one alone is enough) | Browser "TC-078 s1" (page 804 px wide at 360) |
| The skeleton trigger in the dashboard menu | Browser "TC-084 s2" |
| The status value watched by the row highlight | Browser "TC-084 s3" |
| F-1: the own-property format check (back to `in`) | Unit "refuses widths" |
| F-5: the darkened top of the hero | Browser "header links over the hero" |
| F-6: the reduced-motion check in the film's scroll handler | Browser "TC-083" |
| F-6: the reduced-motion check before the film moves the page | Browser "TC-083" |
| A-96: starting the film after load | Browser "starts only after the page has loaded" (first version) |
| F-8: the early set-up made to download the whole film | Browser "TC-077 s4 — 1440" |
| F-8: the download resume on scroll removed | Browser "TC-077 s4 — 1440" |
| Upright size for EXIF-rotated photos | Unit "a phone photo stored sideways" |

Not every removal failed at first. Each case was fixed:
- **The inline reduced-motion check:** `HomeMotion` makes the same check again, so the test still passed. The CSS block was targeted instead.
- **`loading="lazy"` in `Picture`:** only the hero uses `Picture`, and it loads eagerly on purpose. The gallery and service photos were targeted instead, and the test was widened to cover service photos.
- **The `table.data` scroll rule:** the bookings table already has an earlier scroll wrapper. The grid rule was targeted instead.

## 5. Traceability updates (Phase 9 rows)

| Row | Status | Evidence |
|---|---|---|
| THEME-1 colour roles | Implemented, verified as far as tested | TC-081 checks; screenshots (A-94) |
| THEME-2 red not behind long text | Implemented, verified | Browser "TC-081 s2" |
| THEME-3 contrast ≥ 4.5:1 | Implemented, verified | Browser "TC-081 s1": red text uses #FF4D52 (6.03:1); fills keep #D7141A |
| UI-M1 to UI-M9 | Implemented, verified | Browser "TC-082", one test per row |
| UI-M10 reduced motion | Implemented, verified | Browser "TC-083"; A-90 |
| DASH-MOTION | Implemented, verified | Browser "TC-084" s1–s4; A-91 |
| NFR-1a LCP < 2.5 s (D-19) | Implemented, verified by proxy (unblocked by D-19) | Browser "TC-076 s1"; A-85. Lighthouse itself not run |
| NFR-1b transform/opacity; 60 fps | Implemented, verified by proxy | Browser "TC-082 NFR-1", "TC-076 s2"; A-86 |
| NFR-2 images | Implemented, verified | Browser "TC-077" s1–s3; unit "NFR-2" |
| NFR-2 hero video ≤ 3 MB | **Not met** | Expected-failure test; A-89 |
| NFR-3 360–1920 px; booking on a phone | Implemented, verified | Browser "TC-078" s1–s2; A-92 |
| NFR-10 keyboard, focus, alt, labels, reduced motion | Implemented, verified (project checks, not axe) | Browser "TC-080", "TC-081", "TC-083"; A-87 |
| UC-02 UI-M7 sweep | Implemented, verified | Browser "UI-M7" |

## 6. Independent review

**First review (2026-12-13): CHANGES REQUIRED.**

The reviewer re-ran tsc, the unit suite (435), the Phase 9 file (25) and the full suite (143), all passing. In 12 repeats of the frame test, one run failed. The reviewer also probed the image route and checked layouts and booking at 360 px with full motion.

| ID | Severity | Finding | Fix | Evidence |
|---|---|---|---|---|
| F-1 | Major | `format in VARIANT_MIME` accepted inherited names (`constructor`, `__proto__`, `toString`…). A signed-out request with one of them got 200 and wrote a file. | `Object.hasOwn`; unit cases for five inherited names | Unit "refuses widths" (fails with `in` restored) |
| F-2 | Major, owner decision | The plan's P9 exit names Lighthouse, a trace and automated accessibility checks; stand-ins were used. The film is over 3 MB. | Can't be fixed without installs or a re-encode; listed for the owner in section 7 | A-85 to A-87, A-89 |
| F-3 | Minor | The frame test failed about 1 run in 12–26; its 25 ms rule differs from D-19's wording. | Cause found: the film's set-up on first scroll. Fixed by A-96 (12/12 clean, and clean in the full suite). The 25 ms rule is explained in A-86. A second, fresh pass runs only after a missed frame, and both passes are recorded. | Browser "TC-076 s2"; `p9-frames.json` |
| F-4 | Minor | The hero test image was a smooth gradient (8 KB), so LCP was optimistic. | Busy test photo (141 KB at 1600 px AVIF). The hero photo's own arrival is now recorded and held to 2.5 s. This found a test emulation gap (A-97), now fixed. | `p9-lcp.json`, `p9-images.json` |
| F-5 | Minor | Header links over a bright hero could drop to about 2.5:1 and were never measured. | Darkened top band on the hero; pixel-measured test over a white hero (8.74:1) | Browser "header links over the hero" |
| F-6 | Minor | Reduce-motion didn't cover the film's scroll scrubbing or the page movement during Play. | Calm film under reduced motion | Browser "TC-083" (fails with either check removed) |
| F-7 | Minor | TC-078 s2 checked width only on full page loads; the status lookup had a fallback. | `bookViaUi` takes a callback per screen; width checked on all 4 screens; lookup by id only | Browser "TC-078 s2" |

Information items, no change made:
- `row-flash` animates `background-color`: this is a dashboard animation, outside NFR-1's homepage rule.
- Table semantics with `display: block` under VoiceOver were not tested (no screen reader here).
- `srcset` labels for EXIF-rotated photos: fixed anyway. The upright width and height are now stored at upload (unit "a phone photo stored sideways"; fails with the rotation handling removed).
- "Services offered" in place of "years in business" is now stated in A-84.

**Re-review (2026-12-13): CHANGES REQUIRED.** F-1 and F-3 to F-7 resolved; F-2 accepted as recorded for the owner. New finding:

| ID | Severity | Finding | Fix | Evidence |
|---|---|---|---|---|
| F-8 | Major | A-96 made every homepage visitor download the whole film (4.1–4.6 MB WebM, likely 10 MB MP4 in Safari) without scrolling; the Save-Data check exists only in Chromium. | The video is set up after load with only its header fetched; the film downloads on scroll or a press. The test now measures bytes at three widths. | Browser "TC-077 s4 — 1440/360/412 px"; `p9-film-idle-bytes.json`; A-96 |

**Second re-review (2026-12-13): PASS, with the owner decisions in section 7 open.** The reviewer re-ran tsc (0) and the full browser suite (147 passed). It also probed the built site:
- not scrolling: one film request, 196–266 KB;
- Play pressed about 4 s after load: the whole film arrived, playing at 5 s;
- Wheels pressed: the film jumped to 8.4 s;
- Play pressed before the header read: the film still loaded and played.

Notes:
- The new byte test's 1.25 MB cap was approached once (1,048,576 bytes), so the test may need watching.
- The PASS covers the work the implementer can do. NFR-1a, NFR-1b and NFR-2 are not signed off as written until the owner decides the items in section 7.

## 7. Known gaps carried forward

- **NFR-2 film size (A-89):** needs a re-encode to 3 MB or less, by the owner or with permission to install ffmpeg.
- **Lighthouse and axe-core** were not run (A-85, A-87). They can be added if installing them is approved.
- **Admin dashboard thumbnails** (gallery, service and hero previews) still load the original file. They are small previews for admins and not part of TC-077's pages.
- **Owner decisions (review F-2):**
  - accept the stand-in measurements for Lighthouse, the Chrome trace and axe-core, or approve installing them;
  - supply or approve a re-encode of the film;
  - accept the header read before any scroll (64 KB to 1 MB in Chromium, A-96), or have the early set-up removed (one line) at the cost of a possible dropped frame on the first scroll;
  - accept the frame test's second pass (A-86).
- **Header read in other browsers:** Safari would set up the MP4 (10 MB) the same way; how much of it Safari fetches for a header-only load wasn't measured (no WebKit here).

