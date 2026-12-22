# User-requested addition: scroll film on the homepage

Added 2026-12-12 at the user's request ("source code I want implemented into the website of a scrollable ui"), from the supplied archive `Detail-Studio-Source.zip`:
- `index.html`, `styles.css` and `scroll.js`;
- a 15-second film as `Studio-Scroll.mp4` (10.1 MB) and `Studio-Scroll.webm` (4.6 MB).

It is outside the original requirements. It relates to FR-H1 (hero image or video), NFR-2 (page weight) and the P9 motion work. It is reviewed together with Phase 4.

## What it does

The section sits directly after the hero:
- Scrolling through it scrubs the film.
- Seven chapter buttons jump to a point in the film: Exterior 0 s, Paint 2.8 s, Lights 5.6 s, Wheels 8.4 s, Cabin 10.3 s, Leather 12.55 s, Carpet 14.1 s.
- "Play film" plays the film and moves the page along with it. Any scroll, swipe, key or click stops it.

## Changes from the supplied source

| Change | Why |
|---|---|
| Rewritten as a React client component with cleanup on unmount: [src/components/DetailFilm.tsx](../src/components/DetailFilm.tsx) | It runs inside the Next.js page, not as a global script. |
| The pinned stage sits below the site's sticky header (`--film-top`) | Otherwise the header covers the top of the film. |
| The brand text shows the business name from Business settings, not "DETAIL STUDIO" | Same rule as the rest of the site: no hard-coded business details. |
| The chapter title is an `h2` with `aria-live="polite"` | The hero already holds the page's `h1`. |
| Site fonts; the progress bar and current-chapter underline use the brand red | Theme. |
| **Loading:**<br>- nothing but a 35 KB poster frame (`public/film/poster.jpg`, taken from the film's first frame) loads with the page;<br>- the film downloads when the visitor scrolls to within half a screen of it, or presses a button;<br>- a press made before the film is ready is carried out once it is. | Measured in Chromium: `preload="auto"` fetched 9.96 MB with the page, and even `preload="metadata"` fetched 1.58 MB. The homepage target is about 3 MB (NFR-2, D-20). |
| Files are served from `public/film/` by the Next.js static server | It supports byte-range requests, as the source's README asks. |

## Tests

[tests/e2e/film.spec.ts](../tests/e2e/film.spec.ts) (6 tests):
1. No video bytes before scrolling (counted at the network layer), then a download of more than 1 MB after scrolling towards the film. This test fails if the preload is changed back to "metadata" or "auto".
2. Scrolling to 60% shows "Wheels" and seeks to about 9 s. The stage stays pinned between the header and the bottom of the window. Scrolling back shows "Exterior".
3. A chapter pressed before the film has loaded is carried out once it is ready.
4. The "Cabin" button jumps to 10.3–12.55 s.
5. "Play film" advances the film and the page; "Pause" stops it.
6. At 360 px there is no sideways scroll, and all seven chapter buttons are on screen and at least 44 px tall.

One regression was found and fixed. TC-060 checked a lazy-loaded service photo without scrolling to it, and the services section now sits below the film. The test now scrolls the photo into view, as a visitor would.

## Open points

- Chromium in the test browser plays the MP4. Safari and Firefox behaviour is checked in the P10 browser matrix.
- The film adds about 6.7 screens of scrolling between the hero and the services section. The height is set by `.detail-film { height: 670svh }` in [app/globals.css](../app/globals.css).
