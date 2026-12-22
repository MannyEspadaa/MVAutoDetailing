"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { FILM_CHAPTERS, type FilmCard } from "@/lib/film";

/**
 * Scroll-driven detailing film (user-supplied "Detail Studio" source, adapted).
 * Scrolling through the section scrubs the film and the chapter buttons jump to a chapter (the
 * Play and Skip buttons were removed at the owner's request, 14 Dec 2026). Only a 12 KB WebP poster frame loads with the page. When the film shows on
 * the first screen, the video is set up after the page has loaded, in idle time, and fetches only
 * its header (A-96). The film
 * itself downloads only when the visitor scrolls towards it or picks a chapter (a pick is carried
 * out once the film is ready), so a visitor who never scrolls never downloads it (NFR-2, D-20).
 *
 * At each chapter a card names the service with a short description; pressing anywhere on it
 * opens the booking form with that service chosen. The text is site content (Film chapters).
 */
const CHAPTERS: [string, number][] = FILM_CHAPTERS.map((c) => [c.name, c.at]);

// Card entrance: ease-out, 260 ms, its parts following 40 ms apart. Transform and opacity only,
// so it runs off the main thread while the film scrubs (NFR-1b). The old card is replaced at once
// (leaving costs nothing); a new chapter cancels a running entrance and starts its own.
const ENTER = "cubic-bezier(0.16, 1, 0.3, 1)";

const clamp = (x: number) => Math.min(1, Math.max(0, x));

export type FilmIntro = { headline: string; promise: string; phone: string; tel: string | null };

/**
 * The film is the first thing on the homepage (owner's choice after the design review): its
 * opening screen carries the headline and Book now, which give way to the chapter cards as soon
 * as the visitor scrolls, plays the film or picks a chapter.
 */
export function DetailFilm({ cards, intro }: { cards: FilmCard[]; intro: FilmIntro }) {
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const api = useRef<{ jump: (i: number) => void } | null>(null);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);
  const introRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const firstCard = useRef(true);

  // Pop the card in when the film reaches a new chapter (not on the first render).
  useEffect(() => {
    if (firstCard.current) {
      firstCard.current = false;
      return;
    }
    const card = cardRef.current;
    if (!card || typeof card.animate !== "function") return;
    const calm = document.documentElement.dataset.motion === "reduced";
    for (const a of card.getAnimations({ subtree: true })) a.cancel();
    if (calm) {
      card.animate({ opacity: [0, 1] }, { duration: 120, easing: "linear" });
      return;
    }
    card.animate({ opacity: [0, 1], transform: ["translateY(18px) scale(0.97)", "none"] }, { duration: 260, easing: ENTER });
    // The link only fades: a transform would make it the box its full-card ::after is sized to,
    // shrinking the target to the button while it moves.
    Array.from(card.children).forEach((el, i) =>
      el.animate(
        el.classList.contains("film-card-link") ? { opacity: [0, 1] } : { opacity: [0, 1], transform: ["translateY(10px)", "none"] },
        { duration: 260, delay: 40 * (i + 1), easing: ENTER, fill: "backwards" },
      ),
    );
  }, [active]);

  useEffect(() => {
    const section = sectionRef.current!;
    const stage = stageRef.current!;
    const video = videoRef.current!;
    let target = 0;
    let shown = -1;
    let started = false;
    // The opening screen shows until the visitor scrolls past the first 1.5% of the film (about
    // 30 px), plays it or picks a chapter, and comes back when they scroll to the very top.
    // Switched on the DOM directly, not through React state: a re-render on the first scroll
    // step cost a frame (TC-076 s2).
    const START = 0.015;
    const intro = introRef.current!;
    const card = cardRef.current;
    const hint = stage.querySelector<HTMLElement>(".film-hint");
    // Review F3: the header's Book now shows only while the opening screen's own is not on
    // screen (given way to the cards, or the visitor is further down the page).
    const root = document.documentElement;
    let introInView = true;
    const setHeaderCta = () => (root.dataset.heroCta = !started && introInView ? "shown" : "gone");
    const io = "IntersectionObserver" in window ? new IntersectionObserver(([e]) => ((introInView = e.isIntersecting), setHeaderCta())) : null;
    io?.observe(intro.querySelector(".hero-actions") ?? intro);
    setHeaderCta();
    // The leaving one fades out, is then taken out of drawing (is-off), and only then does the
    // other come in: never both on screen at once (see .film-slot in globals.css).
    let turn = 0;
    const markStart = (start: boolean) => {
      if (start === !started) return;
      started = !start;
      clearTimeout(turn);
      intro.inert = !start;
      if (card) card.inert = start;
      hint?.classList.toggle("is-gone", !start);
      // The leaving one starts fading now.
      if (start) card?.classList.add("is-waiting");
      else intro.classList.add("is-gone");
      const swap = () => {
        // Its fade done: stop drawing it, and bring the other in.
        (start ? card : intro)?.classList.add("is-off");
        if (start) intro.classList.remove("is-off", "is-gone");
        else card?.classList.remove("is-off", "is-waiting");
      };
      // With reduced motion the film never plays under a scroll, so there is no frame to save:
      // swap at once (a plain fade, see globals.css).
      if (calm()) swap();
      else turn = window.setTimeout(swap, start ? 120 : 150);
      setHeaderCta();
    };

    // Sit below the site's sticky header.
    const header = document.querySelector<HTMLElement>(".site-header");
    const setOffset = () => section.style.setProperty("--film-top", `${header?.offsetHeight ?? 0}px`);
    setOffset();

    // UI-M10 (review F-6): with reduced motion the film doesn't follow the scroll and never moves
    // the page; the chapters jump the film itself.
    const calm = () => document.documentElement.dataset.motion === "reduced";
    const isReady = () => Number.isFinite(video.duration) && video.duration > 0;
    const distance = () => Math.max(1, section.offsetHeight - stage.offsetHeight);
    const top = () => section.getBoundingClientRect().top + window.scrollY - (header?.offsetHeight ?? 0);

    function paint(seconds: number) {
      const index = CHAPTERS.reduce((last, [, t], i) => (seconds >= t ? i : last), 0);
      if (index !== shown) {
        shown = index;
        setActive(index);
      }
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${clamp(seconds / video.duration)})`;
    }
    // Keep only the latest target while the browser decodes the previous seek.
    function seek() {
      if (isReady() && !video.seeking && Math.abs(target - video.currentTime) > 0.016) video.currentTime = target;
    }
    function onScroll() {
      // In both motion modes (reduced motion can also switch on mid-visit, UI-M10), with at
      // least 30 px of scroll, as the reduced-motion film is a single screen.
      markStart(window.scrollY - top() < Math.max(30, distance() * START));
      if (!isReady() || calm()) return;
      target = clamp((window.scrollY - top()) / distance()) * video.duration;
      paint(target);
      seek();
    }
    function stop() {
      video.pause();
    }
    api.current = {
      jump(i) {
        markStart(false);
        if (!isReady()) {
          pending = () => api.current?.jump(i);
          return engage();
        }
        engage(); // after the header-only set-up (A-96), a press starts the full download
        stop();
        if (calm()) {
          target = CHAPTERS[i][1]; // also what the "seeked" handler holds the film to
          video.currentTime = target;
          paint(CHAPTERS[i][1]);
          return;
        }
        // Round up so a jump never lands just before the chapter boundary, and land the first
        // chapter just past the opening screen so its card shows.
        window.scrollTo({ top: Math.ceil(top() + Math.max(distance() * CHAPTERS[i][1] / video.duration, distance() * START * 2)), behavior: "instant" });
        onScroll();
      },
    };
    let pending: (() => void) | null = null;
    function init() {
      onScroll();
      const p = pending;
      pending = null;
      p?.();
    }
    const onError = () => {
      stop();
      setFailed(true);
    };
    const onResize = () => {
      setOffset();
      onScroll();
    };

    // The download starts on first engagement: scrolling to within half a screen of the film,
    // or picking a chapter.
    let engaged = false;
    let primed = false;
    const engage = () => {
      if (engaged) return;
      engaged = true;
      // Started in a frame's spare time: setting up the video mid-scroll otherwise costs one
      // frame (TC-076 s2 recorded a 33 ms frame right after load(), and after the resume below).
      const start = () => {
        video.preload = "auto";
        // Already set up after load (A-96). Chromium leaves a "none" load suspended after the
        // header; a seek to where the film already stands resumes the download (TC-077 s4).
        if (primed) {
          if (!video.seeking) video.currentTime = video.currentTime;
        } else video.load();
      };
      if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 300 });
      else setTimeout(start, 0);
    };
    // The film is the first screen (design review), so being near it is not enough: the visitor
    // has to have scrolled at all, or a page load would always fetch the whole film.
    const onScrollEngage = () => {
      if (window.scrollY > Math.max(0, top() - window.innerHeight / 2)) engage();
    };
    window.addEventListener("scroll", onScrollEngage, { passive: true });
    onScrollEngage();
    // A-96 (review F-3, F-8): when the film already shows on the first screen, set the video up
    // once the page has loaded and is idle, with preload left at "none" (Chromium then fetches
    // its header: 64 KB to 1 MB in repeat runs, against 4.1–4.6 MB for the whole film), so the costly set-up never lands in the middle of a scroll (it
    // cost a 33 ms frame). The film itself downloads only when the visitor scrolls to it or
    // presses a button. Not on Save-Data or 2G/3G connections, which keep the plain on-scroll start.
    const early = () => {
      if (engaged) return;
      const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
      if (c?.saveData || /2g|3g/.test(c?.effectiveType ?? "")) return;
      if (section.getBoundingClientRect().top >= window.innerHeight * 1.25) return;
      primed = true;
      video.load(); // preload is still "none": the player is set up, nothing is fetched
    };
    const idle = (fn: () => void) => ("requestIdleCallback" in window ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200));
    const onLoad = () => idle(early);
    if (document.readyState === "complete") onLoad();
    else window.addEventListener("load", onLoad, { once: true });

    video.addEventListener("loadedmetadata", init);
    video.addEventListener("seeked", seek);
    video.addEventListener("ended", stop);
    video.addEventListener("error", onError);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      stop();
      clearTimeout(turn);
      io?.disconnect();
      delete root.dataset.heroCta;
      window.removeEventListener("scroll", onScrollEngage);
      window.removeEventListener("load", onLoad);
      video.removeEventListener("loadedmetadata", init);
      video.removeEventListener("seeked", seek);
      video.removeEventListener("ended", stop);
      video.removeEventListener("error", onError);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      api.current = null;
    };
  }, []);

  return (
    <section ref={sectionRef} id="film" className="detail-film" aria-labelledby="film-h" data-testid="detail-film">
      <div ref={stageRef} className="film-stage">
        <video
          ref={videoRef}
          muted
          playsInline
          preload="none"
          poster="/film/poster.webp"
          aria-label="A camera moves around a parked car from its paint and headlights to the wheel, open door, leather seat and carpet."
          data-testid="film-video"
        >
          {/* WebM first: 2.6 MB (re-encoded in P10, A-98) instead of 10.1 MB where supported (review L-7); Safari takes the MP4. */}
          <source src="/film/Studio-Scroll.webm" type="video/webm" />
          <source src="/film/Studio-Scroll.mp4" type='video/mp4; codecs="avc1.64001f"' />
        </video>
        <div className="film-bottom">
          <div className="film-slot">
          {/* The is-gone / is-waiting classes and inert on these change in the scroll handler, never through React. */}
          <div ref={introRef} className="film-intro" data-testid="film-intro">
            <h1 id="hero-h">{intro.headline}</h1>
            {intro.promise && <p className="film-intro-promise">{intro.promise}</p>}
            <div className="hero-actions">
              <Link href="/book" className="btn btn-primary btn-big">
                Book now
              </Link>
              {intro.tel && (
                <a href={`tel:${intro.tel}`} className="btn btn-ghost btn-big">
                  Call {intro.phone}
                </a>
              )}
            </div>
          </div>
          {cards[active] && (
            <div ref={cardRef} className="film-card is-waiting is-off" data-testid="film-card" inert>
              <h2 id="film-h" aria-live="polite">
                {cards[active].title}
              </h2>
              {cards[active].text && <p className="film-card-text">{cards[active].text}</p>}
              <Link className="film-card-link" href={cards[active].href} prefetch={false}>
                {cards[active].cta}
                <span aria-hidden="true" className="film-card-arrow">
                  →
                </span>
              </Link>
            </div>
          )}
          </div>
          {/* Under the buttons, by the chapter bar it points to (design review: not a label above the headline). */}
          <p className="film-hint" data-testid="film-hint">
            <span className="hint-scroll">Scroll to explore</span>
            <span className="hint-calm">Pick a chapter to see it</span>
          </p>
          <div className="film-track" aria-hidden="true">
            <div ref={fillRef} className="film-fill" />
          </div>
          <nav aria-label="Film chapters" className="film-chapters">
            {CHAPTERS.map(([name], i) => (
              <button key={name} type="button" aria-current={i === active ? "step" : undefined} onClick={() => api.current?.jump(i)}>
                {name}
              </button>
            ))}
          </nav>
          {failed && (
            <p className="film-error" role="alert">
              Playback unavailable. <a href="/film/Studio-Scroll.mp4">Open the film directly</a>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
