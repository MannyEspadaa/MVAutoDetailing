"use client";
import { useEffect } from "react";

/**
 * Homepage motion, UI-M1 to UI-M7 (the header, UI-M8, is in PublicHeader; hovers, UI-M9, are CSS).
 * Everything moves with transform and opacity only (NFR-1). With the system's reduce-motion
 * setting on (UI-M10) nothing here runs: content is shown in place, the "how it works" line is
 * drawn in full and the stats show their final numbers.
 *
 * Markup hooks: [data-reveal] (UI-M2), [data-stagger] (UI-M3, children 80 ms apart),
 * [data-parallax] (UI-M4), [data-draw] (UI-M5, a line drawn with the scroll), [data-count]
 * (UI-M6, counts up once). UI-M1 is CSS keyframes keyed on html[data-motion="full"].
 */
export const MOTION_SCRIPT = `(function(){try{var d=document.documentElement;d.dataset.heroCta="shown";if(matchMedia("(prefers-reduced-motion: reduce)").matches){d.dataset.motion="reduced";return}d.dataset.motion="full";setTimeout(function(){if(!d.dataset.motionReady)d.dataset.motion="reduced"},4000)}catch(e){}})();`;

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function countUp(el: HTMLElement) {
  const target = Number(el.dataset.count);
  const decimals = Number(el.dataset.decimals ?? 0);
  const start = performance.now();
  const ms = 1200;
  const step = (t: number) => {
    const k = Math.min(1, (t - start) / ms);
    const eased = 1 - Math.pow(1 - k, 3);
    el.textContent = (target * eased).toFixed(decimals);
    if (k < 1) requestAnimationFrame(step);
    else el.dataset.counted = "1";
  };
  requestAnimationFrame(step);
}

export function HomeMotion() {
  useEffect(() => {
    const root = document.documentElement;
    if (reduced()) {
      root.dataset.motion = "reduced";
      root.dataset.motionReady = "1";
      return;
    }
    root.dataset.motion = "full";
    root.dataset.motionReady = "1";

    // UI-M2 / UI-M3: reveal once on entering the viewport.
    document.querySelectorAll<HTMLElement>("[data-stagger]").forEach((list) => {
      Array.from(list.children).forEach((c, i) => (c as HTMLElement).style.setProperty("--i", String(i)));
    });
    const reveal = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) {
            const el = e.target as HTMLElement;
            el.classList.add("is-in");
            reveal.unobserve(el);
            // Once a staggered list has arrived, its cards switch to the short hover lift (UI-M9).
            if (el.hasAttribute("data-stagger")) setTimeout(() => el.classList.add("is-done"), 600 + el.children.length * 80);
          }
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    document.querySelectorAll("[data-reveal], [data-stagger]").forEach((el) => reveal.observe(el));

    // UI-M6: count up the first time the stats are seen, never again.
    const counters = Array.from(document.querySelectorAll<HTMLElement>("[data-count]"));
    counters.forEach((el) => (el.textContent = (0).toFixed(Number(el.dataset.decimals ?? 0))));
    const counting = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) {
            counting.unobserve(e.target);
            countUp(e.target as HTMLElement);
          }
      },
      { threshold: 0.6 },
    );
    counters.forEach((el) => counting.observe(el));

    // UI-M4 parallax and UI-M5 line, both driven by the scroll position, one frame at a time.
    const parallax = Array.from(document.querySelectorAll<HTMLElement>("[data-parallax]"));
    const lines = Array.from(document.querySelectorAll<HTMLElement>("[data-draw]"));
    let queued = false;
    const update = () => {
      queued = false;
      const vh = window.innerHeight;
      for (const el of parallax) {
        const box = el.parentElement!.getBoundingClientRect();
        if (box.bottom < 0 || box.top > vh) continue;
        el.style.transform = `translate3d(0, ${Math.round(-box.top * Number(el.dataset.parallax || 0.35))}px, 0)`;
      }
      for (const el of lines) {
        const box = el.getBoundingClientRect();
        // 0 when the line reaches 85% down the screen, 1 when it reaches 35%.
        const k = Math.min(1, Math.max(0, (vh * 0.85 - box.top) / (vh * 0.5)));
        const next = `scaleX(${k.toFixed(3)})`;
        if (el.style.transform === next) continue; // nothing to change off-screen
        el.style.transform = next;
        el.dataset.progress = k.toFixed(2);
      }
    };
    const onScroll = () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      reveal.disconnect();
      counting.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);
  return null;
}
