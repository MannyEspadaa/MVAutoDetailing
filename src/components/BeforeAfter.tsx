"use client";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { variantSrcSet } from "@/lib/media-urls";

/**
 * FR-H4 before/after slider. Pointer events cover mouse, touch and pen; the range input
 * gives keyboard and screen-reader control. pos = share of the frame showing the before photo:
 * 0 shows only the after photo, 100 only the before photo.
 *
 * Phase 9: the split is drawn with transforms only (NFR-1): the before layer slides left inside
 * the frame while its photo slides right by the same amount, so the photo stays put. UI-M7: the
 * first time the slider is mostly on screen it sweeps once by itself; any touch, drag or key
 * stops the sweep and the slider then follows the visitor. No sweep with reduce-motion (UI-M10).
 */
const SIZES = "(max-width: 960px) 100vw, 560px";

function Photo({ id, alt, width, testId }: { id: string; alt: string; width?: number | null; testId?: string }) {
  return (
    <picture>
      <source type="image/avif" srcSet={variantSrcSet(id, "avif", width)} sizes={SIZES} />
      <source type="image/webp" srcSet={variantSrcSet(id, "webp", width)} sizes={SIZES} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/media/${id}?w=960&f=webp`} sizes={SIZES} alt={alt} className="ba-img" draggable={false} loading="lazy" decoding="async" data-testid={testId} />
    </picture>
  );
}

const SWEEP: [number, number][] = [
  [0, 50],
  [0.3, 82],
  [0.7, 18],
  [1, 50],
];

export function BeforeAfter({
  beforeId,
  afterId,
  beforeWidth,
  afterWidth,
  beforeAlt,
  afterAlt,
  caption,
  index,
}: {
  beforeId: string;
  afterId: string;
  beforeWidth?: number | null;
  afterWidth?: number | null;
  beforeAlt: string;
  afterAlt: string;
  caption: string;
  index: number;
}) {
  const [pos, setPos] = useState(50);
  const frame = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const touched = useRef(false);
  const [sweep, setSweep] = useState<"waiting" | "running" | "done">("waiting");

  useEffect(() => {
    const el = frame.current!;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setSweep("done");
      return;
    }
    let raf = 0;
    const run = () => {
      setSweep("running");
      const start = performance.now();
      const ms = 1800;
      const tick = (t: number) => {
        if (touched.current) return;
        const k = Math.min(1, (t - start) / ms);
        let i = 1;
        while (SWEEP[i][0] < k) i++;
        const [k0, p0] = SWEEP[i - 1];
        const [k1, p1] = SWEEP[i];
        const local = (k - k0) / (k1 - k0);
        const eased = local < 0.5 ? 2 * local * local : 1 - Math.pow(-2 * local + 2, 2) / 2;
        setPos(Math.round(p0 + (p1 - p0) * eased));
        if (k < 1) raf = requestAnimationFrame(tick);
        else setSweep("done");
      };
      raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          io.disconnect();
          if (!touched.current) run();
        }
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  const stopSweep = () => {
    touched.current = true;
    setSweep("done");
  };
  const moveTo = (clientX: number) => {
    const r = frame.current!.getBoundingClientRect();
    setPos(Math.round(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100))));
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    stopSweep();
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    moveTo(e.clientX);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => dragging.current && moveTo(e.clientX);
  const up = () => (dragging.current = false);
  const hidden = 100 - pos; // share of the before layer slid out of the frame

  return (
    <figure className="ba">
      <div
        ref={frame}
        className="ba-frame"
        data-testid={`ba-${index}`}
        data-pos={pos}
        data-sweep={sweep}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <Photo id={afterId} alt={afterAlt} width={afterWidth} testId="ba-after" />
        <div className="ba-before" style={{ transform: `translate3d(-${hidden}%, 0, 0)` }} data-testid="ba-before">
          <div className="ba-before-inner" style={{ transform: `translate3d(${hidden}%, 0, 0)` }}>
            <Photo id={beforeId} alt={beforeAlt} width={beforeWidth} />
          </div>
        </div>
        <div className="ba-track" style={{ transform: `translate3d(${pos}%, 0, 0)` }} aria-hidden="true">
          <div className="ba-handle">
            <span />
          </div>
        </div>
        <span className="ba-tag ba-tag-before" aria-hidden="true">
          Before
        </span>
        <span className="ba-tag ba-tag-after" aria-hidden="true">
          After
        </span>
      </div>
      <label className="sr-only" htmlFor={`ba-range-${index}`}>
        Show more of the before photo
      </label>
      <input
        id={`ba-range-${index}`}
        className="ba-range"
        type="range"
        min={0}
        max={100}
        value={pos}
        onPointerDown={stopSweep}
        onKeyDown={stopSweep}
        onChange={(e) => {
          stopSweep();
          setPos(Number(e.target.value));
        }}
        aria-valuetext={`${pos}% before`}
      />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
