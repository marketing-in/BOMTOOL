"use client";

import { useEffect, useRef, type MutableRefObject } from "react";

/** What the viewer's tool buttons ask of the view on show. */
type FlatApi = { zoom: (factor: number) => void; pan: (on: boolean) => void };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const MAX_ZOOM = 24;

/**
 * The bare board flat, from straight above (or below): the same face the 3D view wears, drawn as a picture with its
 * size marked along two edges, the way a fab drawing shows a board. Drag to move it, scroll or pinch to zoom, arrow
 * keys and + / − from the keyboard. Nothing but the board: no parts, no box.
 */
export function BareFlat({
  face,
  width,
  height,
  label,
  api,
  nonce,
}: {
  /** The face as painted for the 3D board. The bottom one is already as seen from below. */
  face: HTMLCanvasElement;
  /** Board size, mm. */
  width: number;
  height: number;
  label: string;
  api: MutableRefObject<FlatApi | null>;
  /** Bumped by "Reset view". */
  nonce: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Zoom on top of "fits the stage", and how far the board's centre is from the stage's, in CSS px.
  const view = useRef({ zoom: 1, x: 0, y: 0 });
  const draw = useRef<() => void>(() => {});

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const g = el.getContext("2d");
    if (!g) return;
    let frame = 0;

    const fit = () => {
      const r = el.getBoundingClientRect();
      // Room for the size marks under and beside the board, and the tool buttons at the right.
      return Math.max(0.1, Math.min((r.width - 190) / width, (r.height - 200) / height));
    };

    const paint = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const [W, H] = [Math.round(r.width * dpr), Math.round(r.height * dpr)];
      if (el.width !== W || el.height !== H) {
        el.width = W;
        el.height = H;
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, r.width, r.height);
      const v = view.current;
      const s = fit() * v.zoom;
      const [bw, bh] = [width * s, height * s];
      const x = r.width / 2 + v.x - bw / 2;
      const y = r.height / 2 + v.y - bh / 2;

      // The board lies on the bench: a soft shadow under it, then the face itself.
      g.save();
      g.shadowColor = "rgba(20, 20, 18, 0.28)";
      g.shadowBlur = 26;
      g.shadowOffsetY = 10;
      g.fillStyle = "#1c1c1a";
      g.fillRect(x, y, bw, bh);
      g.restore();
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(face, x, y, bw, bh);

      // Its size, marked the way a drawing marks it: a line with end ticks under the board and one beside it.
      const ink = getComputedStyle(el).color;
      g.strokeStyle = ink;
      g.fillStyle = ink;
      g.lineWidth = 1;
      g.font = "500 12px ui-sans-serif, system-ui, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      const gap = 22;
      const tick = 5;
      const mark = (x0: number, y0: number, x1: number, y1: number, text: string, turned: boolean) => {
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        if (turned) {
          g.moveTo(x0 - tick, y0);
          g.lineTo(x0 + tick, y0);
          g.moveTo(x1 - tick, y1);
          g.lineTo(x1 + tick, y1);
        } else {
          g.moveTo(x0, y0 - tick);
          g.lineTo(x0, y0 + tick);
          g.moveTo(x1, y1 - tick);
          g.lineTo(x1, y1 + tick);
        }
        g.stroke();
        g.save();
        g.translate((x0 + x1) / 2, (y0 + y1) / 2);
        if (turned) g.rotate(-Math.PI / 2);
        g.fillText(text, 0, turned ? -11 : 13);
        g.restore();
      };
      mark(x, y + bh + gap, x + bw, y + bh + gap, `${width.toFixed(1)} mm`, false);
      mark(x - gap, y + bh, x - gap, y, `${height.toFixed(1)} mm`, true);
    };
    const ask = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    draw.current = ask;

    /** Zoom by `k` keeping the point under (px, py) — stage coordinates — where it is. */
    const zoomAt = (k: number, px?: number, py?: number) => {
      const r = el.getBoundingClientRect();
      const v = view.current;
      const next = clamp(v.zoom * k, 0.5, MAX_ZOOM);
      const real = next / v.zoom;
      const [cx, cy] = [(px ?? r.width / 2) - r.width / 2, (py ?? r.height / 2) - r.height / 2];
      v.x = cx - (cx - v.x) * real;
      v.y = cy - (cy - v.y) * real;
      v.zoom = next;
      ask();
    };
    // The tool buttons speak in camera distance: 0.8 is "closer".
    api.current = { zoom: (factor) => zoomAt(1 / factor), pan: () => {} };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    // One finger or the mouse drags the board; two fingers pinch it.
    const fingers = new Map<number, { x: number; y: number }>();
    let spread = 0;
    const down = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()];
        spread = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const move = (e: PointerEvent) => {
      const was = fingers.get(e.pointerId);
      if (!was) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 1) {
        view.current.x += e.clientX - was.x;
        view.current.y += e.clientY - was.y;
        ask();
      } else if (fingers.size === 2) {
        const [a, b] = [...fingers.values()];
        const now = Math.hypot(a.x - b.x, a.y - b.y);
        const r = el.getBoundingClientRect();
        if (spread > 0 && now > 0) zoomAt(now / spread, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        spread = now;
      }
    };
    const up = (e: PointerEvent) => {
      fingers.delete(e.pointerId);
      spread = 0;
    };
    const key = (e: KeyboardEvent) => {
      const step = 40;
      const v = view.current;
      if (e.key === "ArrowLeft") v.x += step;
      else if (e.key === "ArrowRight") v.x -= step;
      else if (e.key === "ArrowUp") v.y += step;
      else if (e.key === "ArrowDown") v.y -= step;
      else if (e.key === "+" || e.key === "=") return void (e.preventDefault(), zoomAt(1.25));
      else if (e.key === "-") return void (e.preventDefault(), zoomAt(0.8));
      else return;
      e.preventDefault();
      ask();
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("keydown", key);
    const watch = new ResizeObserver(ask);
    watch.observe(el);
    ask();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      watch.disconnect();
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("keydown", key);
      api.current = null;
    };
  }, [face, width, height, api]);

  // "Reset view": back to the whole board, centred.
  useEffect(() => {
    view.current = { zoom: 1, x: 0, y: 0 };
    draw.current();
  }, [nonce, face]);

  return <canvas ref={canvas} tabIndex={0} role="img" aria-label={label} className="absolute inset-0 size-full cursor-grab touch-none text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing" />;
}
