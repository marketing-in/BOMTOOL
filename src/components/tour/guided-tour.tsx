"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { GUIDED_TOUR, TOUR_LOOK, type GuidedStop } from "@/knowledge/tour";
import { cn } from "@/lib/utils";

/**
 * The guided tour (Phase 69): a spotlight walk over the real pages — the overview, then one BoM from its files to its
 * estimate (src/knowledge/tour.ts GUIDED_TOUR). The page behind is blurred and held back (TOUR_LOOK, 80 %); the lit
 * part stays sharp and can be used — a link followed from it ends the tour. Between stops the spotlight glides and
 * reshapes; between pages the view closes to
 * dark, the page changes and the light opens on the next part. ← → move, Esc ends. Reduced motion: no glides.
 * Where it is lives in sessionStorage, so it carries on across pages and a reload; leaving it for another page ends it.
 */

const KEY = "guided-tour";
export const TOUR_START = "guided-tour:start";

type Saved = { i: number; bom: string | null };
type Box = { x: number; y: number; w: number; h: number };

/** Starts the tour from its first stop; BoM stops open `bom` (without one they are left out). */
export function startGuidedTour(bom: string | null) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ i: 0, bom } satisfies Saved));
  } catch {}
  window.dispatchEvent(new Event(TOUR_START));
}

const read = (): Saved | null => {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Saved | null;
    return v && typeof v.i === "number" ? v : null;
  } catch {
    return null;
  }
};
const write = (v: Saved | null) => {
  try {
    if (v) sessionStorage.setItem(KEY, JSON.stringify(v));
    else sessionStorage.removeItem(KEY);
  } catch {}
};

const PAD = 10;
const RADIUS = 14;
const ease = (t: number) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const center = (): Box => ({ x: window.innerWidth / 2, y: window.innerHeight / 2, w: 0, h: 0 });

/** The page with a rounded hole round the lit part, as a clip path (even-odd: the hole is not drawn). */
function clipFor(b: Box): string {
  const W = window.innerWidth;
  const H = window.innerHeight;
  if (b.w < 1 || b.h < 1) return `path(evenodd, "M0 0H${W}V${H}H0Z")`;
  const r = Math.min(RADIUS, b.w / 2, b.h / 2);
  const { x, y, w, h } = b;
  return `path(evenodd, "M0 0H${W}V${H}H0Z M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z")`;
}

const findTarget = (stop: GuidedStop): HTMLElement | null => {
  for (const sel of stop.target) {
    try {
      const el = document.querySelector<HTMLElement>(sel);
      if (el && el.getClientRects().length) return el;
    } catch {}
  }
  return null;
};

/** The lit box of an element: its rect plus a margin, kept inside the window. */
function boxOf(el: HTMLElement): Box {
  const r = el.getBoundingClientRect();
  const x = Math.max(6, r.left - PAD);
  const y = Math.max(6, r.top - PAD);
  return { x, y, w: Math.min(window.innerWidth - 6, r.right + PAD) - x, h: Math.min(window.innerHeight - 6, r.bottom + PAD) - y };
}

/**
 * Scrolls the page so a part stands where its light and card both fit: in the middle when there is room for the card
 * as well, else just under the sticky top bar (the card then goes below it). A part in the top bar is not scrolled to.
 */
function bringIntoView(el: HTMLElement, reduce: boolean) {
  const bar = document.querySelector<HTMLElement>("body .sticky.top-0");
  if (bar?.contains(el)) return;
  const top = bar ? bar.getBoundingClientRect().bottom : 0;
  const r = el.getBoundingClientRect();
  const room = window.innerHeight - top;
  const cardRoom = 260;
  const y = r.height + cardRoom + 40 <= room ? r.top - top - (room - r.height - cardRoom) / 2 : r.top - top - 20;
  window.scrollTo({ top: Math.max(0, window.scrollY + y), behavior: reduce ? "auto" : "smooth" });
}

export function GuidedTour() {
  const router = useRouter();
  const pathname = usePathname();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [phase, setPhase] = useState<"travel" | "seek" | "show">("travel");
  const [lit, setLit] = useState<Box | null>(null);
  const veil = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const shown = useRef<Box | null>(null);
  const tween = useRef<number>(0);
  const target = useRef<HTMLElement | null>(null);
  /** The page the tour last arrived on, and whether it is on its way to another. */
  const arrived = useRef<string | null>(null);
  const traveling = useRef(false);
  const reduce = useMemo(() => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches, []);

  useEffect(() => {
    setSaved(read());
    const on = () => setSaved(read());
    window.addEventListener(TOUR_START, on);
    return () => window.removeEventListener(TOUR_START, on);
  }, []);

  const stops = useMemo(() => (saved ? GUIDED_TOUR.filter((s) => saved.bom || !s.path.includes("{bom}")) : []), [saved]);
  const stop = saved ? (stops[saved.i] ?? null) : null;
  const path = stop && saved ? stop.path.replace("{bom}", saved.bom ?? "") : null;

  const end = useCallback(() => {
    write(null);
    setSaved(null);
    setLit(null);
    target.current = null;
    shown.current = null;
  }, []);
  const go = useCallback(
    (d: number) => {
      if (!saved) return;
      const i = saved.i + d;
      if (i < 0) return;
      if (i >= stops.length) return end();
      const next = { ...saved, i };
      write(next);
      setSaved(next);
    },
    [saved, stops.length, end],
  );

  // Paint the veil and the ring at a box: every frame of a glide, and whenever the lit part moves (scroll, layout).
  const paint = useCallback((b: Box) => {
    shown.current = b;
    if (veil.current) veil.current.style.clipPath = clipFor(b);
    if (ring.current) {
      ring.current.style.transform = `translate(${b.x}px, ${b.y}px)`;
      ring.current.style.width = `${b.w}px`;
      ring.current.style.height = `${b.h}px`;
      ring.current.style.opacity = b.w > 1 ? "1" : "0";
    }
  }, []);
  const glide = useCallback(
    (to: Box, ms: number) =>
      new Promise<void>((done) => {
        cancelAnimationFrame(tween.current);
        const from = shown.current ?? center();
        if (reduce || ms <= 0) {
          paint(to);
          return done();
        }
        const t0 = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - t0) / ms);
          const e = ease(t);
          paint({ x: lerp(from.x, to.x, e), y: lerp(from.y, to.y, e), w: lerp(from.w, to.w, e), h: lerp(from.h, to.h, e) });
          if (t < 1) tween.current = requestAnimationFrame(step);
          else done();
        };
        tween.current = requestAnimationFrame(step);
      }),
    [paint, reduce],
  );

  // Each stop: travel to its page (the light closes first), find its part, bring it to the middle, open the light on it.
  useEffect(() => {
    if (!stop || !path) return;
    let alive = true;
    const onPage = pathname === path;
    if (!onPage) {
      // Someone left the tour's page by their own hand (a link in the lit part): the tour ends there.
      if (!traveling.current && arrived.current && pathname !== arrived.current) {
        end();
        return;
      }
      setPhase("travel");
      setLit(null);
      target.current = null;
      traveling.current = true;
      void glide(center(), 420).then(() => {
        if (!alive) return;
        router.push(path);
      });
      return () => {
        alive = false;
      };
    }
    arrived.current = path;
    traveling.current = false;
    setPhase("seek");
    setLit(null);
    const started = performance.now();
    let timer = 0;
    const seek = () => {
      if (!alive) return;
      const el = stop.target.length ? findTarget(stop) : null;
      if (!el && stop.target.length && performance.now() - started < 8000) {
        timer = window.setTimeout(seek, 120);
        return;
      }
      target.current = el;
      if (!el) {
        void glide(center(), 500).then(() => alive && (setLit(center()), setPhase("show")));
        return;
      }
      bringIntoView(el, reduce);
      // Let the scroll settle, then the light glides onto the part.
      timer = window.setTimeout(
        () => {
          if (!alive) return;
          const b = boxOf(el);
          void glide(b, 900).then(() => {
            if (!alive) return;
            setLit(b);
            setPhase("show");
          });
        },
        reduce ? 0 : 650,
      );
    };
    seek();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [stop, path, pathname, router, glide, end, reduce]);

  // While a stop is shown the light follows its part (the page scrolls, a board finishes loading).
  useEffect(() => {
    if (phase !== "show" || !target.current) return;
    let raf = 0;
    const follow = () => {
      const el = target.current;
      if (el && el.isConnected) {
        const b = boxOf(el);
        const s = shown.current;
        if (!s || Math.abs(s.x - b.x) + Math.abs(s.y - b.y) + Math.abs(s.w - b.w) + Math.abs(s.h - b.h) > 0.5) {
          paint(b);
          setLit((l) => (l && Math.abs(l.y - b.y) + Math.abs(l.x - b.x) + Math.abs(l.h - b.h) < 24 ? l : b));
        }
      }
      raf = requestAnimationFrame(follow);
    };
    raf = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(raf);
  }, [phase, paint]);

  // A window that changes size: the light is laid on its part again.
  useEffect(() => {
    if (!saved) return;
    const on = () => shown.current && paint(target.current ? boxOf(target.current) : shown.current);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [saved, paint]);

  useEffect(() => {
    if (!saved) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") end();
      else if (e.key === "ArrowRight" && phase === "show") go(1);
      else if (e.key === "ArrowLeft" && phase === "show") go(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [saved, phase, go, end]);

  // The card beside the lit part: below it when there is room, else above, else at the side; on a phone, at the foot.
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (phase !== "show" || !lit || !card.current) return setPlace(null);
    const W = window.innerWidth;
    const H = window.innerHeight;
    const cw = card.current.offsetWidth;
    const ch = card.current.offsetHeight;
    if (W < 640) return setPlace({ left: 12, top: H - ch - 12 });
    const gap = 16;
    const clampX = (x: number) => Math.max(12, Math.min(W - cw - 12, x));
    const clampY = (y: number) => Math.max(12, Math.min(H - ch - 12, y));
    if (lit.w < 1) return setPlace({ left: (W - cw) / 2, top: (H - ch) / 2 });
    if (lit.y + lit.h + gap + ch < H - 12) return setPlace({ left: clampX(lit.x), top: lit.y + lit.h + gap });
    if (lit.y - gap - ch > 12) return setPlace({ left: clampX(lit.x), top: lit.y - gap - ch });
    if (lit.x + lit.w + gap + cw < W - 12) return setPlace({ left: lit.x + lit.w + gap, top: clampY(lit.y) });
    if (lit.x - gap - cw > 12) return setPlace({ left: lit.x - gap - cw, top: clampY(lit.y) });
    setPlace({ left: W - cw - 24, top: H - ch - 24 });
  }, [phase, lit, stop]);

  // Focus moves to the card with each stop, so the keys and a screen reader follow the tour.
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (phase === "show") next.current?.focus({ preventScroll: true });
  }, [phase, stop]);

  if (!saved || !stop) return null;
  const n = saved.i + 1;
  const last = n === stops.length;
  const strength = TOUR_LOOK.strength;
  return (
    <div className="print:hidden" data-tour-active="">
      {/* The page behind: blurred and held back, with a hole where the lit part is (clicks go through the hole). */}
      <div
        ref={veil}
        aria-hidden
        className="fixed inset-0 z-[70] transition-[background-color] duration-500 motion-reduce:transition-none"
        style={{
          backgroundColor: `rgba(8, 9, 11, ${phase === "travel" ? Math.min(0.9, strength * 0.95) : strength * 0.62})`,
          backdropFilter: `blur(${TOUR_LOOK.blurPx}px) saturate(${1 - strength * 0.5})`,
          WebkitBackdropFilter: `blur(${TOUR_LOOK.blurPx}px) saturate(${1 - strength * 0.5})`,
          clipPath: clipFor(shown.current ?? center()),
        }}
      />
      {/* The rim of the light: the part's colour, a soft glow. */}
      <div
        ref={ring}
        aria-hidden
        className="pointer-events-none fixed top-0 left-0 z-[71] rounded-[14px] opacity-0 ring-2 ring-white/85 shadow-[0_0_0_6px_rgb(255_255_255/0.10),0_0_56px_10px_rgb(255_255_255/0.16)] transition-opacity duration-300"
      />
      {/* The card. */}
      <div
        ref={card}
        key={stop.key}
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        className={cn(
          "fixed z-[72] w-[min(380px,calc(100vw-24px))] rounded-2xl border bg-card p-5 text-card-foreground shadow-2xl",
          phase === "show" && place ? "tour-card-in" : "pointer-events-none opacity-0",
        )}
        style={place ? { left: place.left, top: place.top } : { left: -9999, top: 0 }}
      >
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-foreground">{stop.chapter}</span>
          <span className="num text-muted-foreground">
            {n} of {stops.length}
          </span>
          <button
            type="button"
            onClick={end}
            aria-label="End the tour"
            className="ml-auto grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <h2 id="tour-title" className="mt-1 text-lg leading-snug font-semibold tracking-tight text-balance">
          {stop.title}
        </h2>
        <p id="tour-text" className="mt-1.5 text-sm text-muted-foreground text-pretty">
          {stop.text}
        </p>
        <div className="mt-4 flex items-center gap-3">
          <div className="flex min-w-0 flex-1 gap-1" aria-hidden>
            {stops.map((s, i) => (
              <span key={s.key} className={cn("h-1 flex-1 rounded-full transition-colors duration-300", i < n ? "bg-foreground" : "bg-muted")} />
            ))}
          </div>
          <button
            type="button"
            onClick={() => go(-1)}
            disabled={n === 1}
            aria-label="Back"
            className="grid size-9 place-items-center rounded-md border text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </button>
          <button
            ref={next}
            type="button"
            onClick={() => go(1)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-foreground px-3.5 text-sm font-semibold text-background outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {last ? "Finish" : "Next"} {last ? null : <ArrowRight className="size-4" aria-hidden />}
          </button>
        </div>
      </div>
    </div>
  );
}
