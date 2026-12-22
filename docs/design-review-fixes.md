# Design review fixes (the 10 major findings)

Source: the critique saved at `.impeccable/critique/2026-12-14T03-15-27Z__app-public-page-tsx.md`
(21/40). Owner's choices: booking form first; the scroll film becomes the first thing on the
homepage, replacing the hero ("Film replaces the hero"); scope is the 10 P1 findings.

Not reviewed by an independent reviewer. Nothing pushed or deployed.

## What changed

| Finding | Change | Files |
|---|---|---|
| F17 wizard error off-screen | Continue with something missing: each incomplete step shows its own message (role=alert), the page scrolls to the first one and focuses it, and its heading clears the sticky header | `app/(public)/book/BookingWizard.tsx`, `app/globals.css` |
| F18 opens on an empty week | On first load only, a week with no times moves to the first week with times, with a note saying so. Never after the customer changes week | `BookingWizard.tsx` |
| F20 long form, 108 time chips | A sticky bar at the bottom: service · date and time · total, "Still to choose: …", and Continue. On phones each day is one sideways-scrolling row of times. Steps were **not** collapsed into an accordion | `BookingWizard.tsx`, `globals.css` |
| F23 "Change something" loses state | Goes to `/book?hold=<id>`: vehicle, service, add-ons, where, notes and the held time come back (the customer's own hold never hides that time) | `app/(public)/book/page.tsx`, `review/[id]/page.tsx` |
| F28 no terms under Pay | One line from the real settings: refund window (`cancelCutoffHours`), the fee kept after it (`cancelFeeCents`, capped at the deposit), that card details are entered on the provider's page and not stored, and a link to the cancellation policy when there is one | `review/[id]/page.tsx` |
| F1 film over half the page | The film is the first screen; 670svh became 320svh; a "Skip to prices" link | `src/components/DetailFilm.tsx`, `globals.css` |
| F2 brand name ×3 | The film's brand label and the hero's name line are gone; the logo carries the name | `DetailFilm.tsx`, `app/(public)/page.tsx` |
| F3 duplicate Book now | One Book now on the first screen; the header's appears once that one is off screen (both motion modes) | `DetailFilm.tsx`, `HomeMotion.tsx`, `globals.css` |
| F5 stats anti-proof | The stats band appears from 25 completed jobs (`STATS_MIN_JOBS`, the owner may change it); the "services to choose from" figure is gone | `app/(public)/page.tsx` |
| F9 three left edges | `--gutter` lines the header, the film and every `.wrap` section up on one edge | `globals.css` |

Retired with the hero (owner's choice): the hero photo upload, UI-M1's photo zoom and UI-M4's
photo parallax. The admin form is now "Homepage opening screen" (headline and promise);
saving it clears any old hero photo setting.

## Problems found and fixed on the way

- With the film at the top, it began downloading in full (about 4 MB) on every page load. It
  now waits for the first scroll or a button press, as before.
- With reduced motion, the header's Book now never came back. It now follows what is on screen.
- The first scroll step dropped a frame (TC-076 s2), traced to drawing cost: the video's
  `mask-image` redrew the whole screen on every film frame, and the opening text and the card
  were drawn at once while they cross-faded. The mask is now two fixed gradient strips (same
  look on the black background), and the two take turns.

## Checks (all run on the final source)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npx vitest run --no-file-parallelism` | 19 files, 452 passed |
| `npx playwright test` (both projects) | 166 passed, 0 failed, 0 flaky, no frame retry, 4.4 min |
| New spec `tests/e2e/redesign.spec.ts` | F17, F18, F20, F23 + F28 |

Safeguards (break one fix, run its test, restore; each file restored byte-identical):
F17 scroll/focus, F17 header margin, F18 jump, F20 sticky bar, F23 rehydration, F28 terms
line, F3 header button, film download on load, reduced-motion header button: all **caught**.
Video mask restored: **not caught** in its one run (the frame test passed). The frame test is
timing-based; with the mask, most first passes had dropped a frame in earlier runs, so it
catches this often but not every time.

## Still placeholder: needs real material from the owner

- The film chapter descriptions are my starter text, not the owner's words.
- Headline and promise in the demo are test text.
- Services, prices, hours, address, phone, reviews and before/after photos in the demo are test data.
- The logo is a test image (a red block).
- What the business is known for locally, in the owner's words; no copy says this yet.

## Follow-up, 14 Dec 2026: Play/Skip removed, glass theme

- **Removed** the film's "Play film" and "Skip to prices" buttons and all play code. The film is
  driven by scrolling and the chapter buttons only. Tests that pressed Play were replaced by one
  that checks neither button exists.
- **Glass theme** (`.glass` on the public layout in `app/(public)/layout.tsx`; all rules at the
  end of `app/globals.css`, so removing the class restores the flat look):
  - a fixed black backdrop with two soft red lights;
  - see-through dark glass panels with a thin light edge on services, how it works, location,
    FAQ, contact, reviews, booking steps and the payment summary;
  - real blur only on the header, the booking bar and the phone menu (blurring every panel
    would cost frames while the film plays);
  - a glossy red primary button and selected time; a clear-glass chapter bar over the film.
  - Not applied to the admin and customer dashboards.
- **Fixed during checks:** the floated step headings pushed the vehicle fields sideways and
  made the form 113 px too wide on a 360 px phone; the bar was too see-through to read over the
  list; the top of the glossy button measured 4.3:1 with white text (now #d81e24, 5.1:1).
- **Test changes:** the contrast test now blends glass layers over the brightest point of the
  backdrop (the red light), the worst case for light text; UI-M8 expects the glass header colour.
- **Results:** tsc 0; unit 452/452; browser 166/166 (both projects), no frame retry; contrast
  sweep 0 failures on 11 pages.
