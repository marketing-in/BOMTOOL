"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EYE, fitDistance, nearestMachine, walkStep, type Near } from "@/lib/ops/factory-layout";
import { buildFactory, type FactoryLineIn, type FactoryMode, type FactoryScene, type FactoryUnit } from "./factory-scene";
import { KEYS, PAD } from "./line-3d";
import { showState } from "./line-scene";

export type { FactoryLineIn, FactoryMode } from "./factory-scene";

/** A machine of a line: the line's code and the machine's id. */
export type FactoryPick = { line: string; id: string };

/**
 * The whole factory in 3D: every line with machines stood in one hall (factory-scene.ts).
 *
 * - overview: from above the operator's side; drag to turn, wheel or pinch to zoom. Fitted to the panel until the
 *   viewer moves it.
 * - plan: straight down, to scale; drag to move, wheel or pinch to zoom.
 * - walk: at eye height from just inside the personnel door. Drag to look; arrow keys, W A S D or the pad to walk.
 *   Machines, conveyors and walls stop the walker; `onNear` says which machine they stand at.
 *
 * A running line runs, an idle one shows amber; nothing moves when the viewer prefers reduced motion. Keys are heard
 * only while the view has the focus.
 */
type Props = {
  lines: FactoryLineIn[];
  mode: FactoryMode;
  /** Count it up to put the camera back where the mode starts. */
  home: number;
  selected: FactoryPick | null;
  onSelect: (p: FactoryPick) => void;
  onNear: (p: FactoryPick | null) => void;
  /** Once the hall stands: the lines that could not be drawn. */
  onBuilt: (skipped: string[]) => void;
};

/** From the hall's middle towards the overview camera: the operator's side, the entry end, above. */
const FROM = new THREE.Vector3(-0.4, 0.72, 0.76).normalize();
/** Walking pace (m/s), how near a machine counts as "at" it, and how far away machines are still moved while walking. */
const PACE = 2;
const AT = 2.6;
const MOVED_WITHIN = 15;

export default function Factory3D({ lines, mode, home, selected, onSelect, onNear, onBuilt }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const api = useRef<{ select: (p: FactoryPick | null) => void; setMode: (m: FactoryMode) => void; move: (k: string, on: boolean) => void } | null>(null);
  const cb = useRef({ onSelect, onNear, onBuilt });
  const [failed, setFailed] = useState<"webgl" | "hall" | null>(null);
  cb.current = { onSelect, onNear, onBuilt };

  useEffect(() => {
    const box = wrap.current;
    const el = host.current;
    const tags = labels.current;
    if (!box || !el || !tags) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed("webgl");
      return;
    }
    let factory: FactoryScene;
    try {
      factory = buildFactory(lines);
    } catch (e) {
      console.error("The hall could not be drawn.", e);
      renderer.dispose();
      setFailed("hall");
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Only heads and boards move: the shadows are redrawn a few times a second (see the frame), not with every frame.
    renderer.shadowMap.autoUpdate = false;
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";

    const scene = new THREE.Scene();
    scene.add(factory.root);
    const { layout, units } = factory;
    const { hall } = layout;
    const L = hall.x1 - hall.x0, D = hall.z1 - hall.z0;
    const middle = new THREE.Vector3((hall.x0 + hall.x1) / 2, 1, (hall.z0 + hall.z1) / 2);
    const room = { ...hall, y0: 0, y1: layout.height + 0.4 + D * 0.07 };
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const moving = !still && factory.lines.some((l) => l.running);
    for (const l of factory.lines) for (const u of l.units) showState(u.unit, l.running);
    if (still) for (const u of units) u.unit.update(0, false, 0);

    const over = new THREE.PerspectiveCamera(36, 1, 0.5, 400);
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    const walker = new THREE.PerspectiveCamera(62, 1, 0.08, 200);
    walker.rotation.order = "YXZ";
    let camera: THREE.OrthographicCamera | THREE.PerspectiveCamera = over;
    let view: FactoryMode = mode;
    const controls = new OrbitControls(over, renderer.domElement);
    controls.enableDamping = true;
    controls.screenSpacePanning = false;
    controls.minZoom = 0.8;
    controls.maxZoom = 8;
    // The view is fitted to the panel until the viewer moves it.
    let touched = false;
    controls.addEventListener("start", () => (touched = true));

    // Walking: where the eye is and where it looks.
    const eye = new THREE.Vector3();
    let yaw = 0, pitch = 0, at = -2;
    const near: Near = { line: -1, machine: -1, d: Infinity };
    const keys = new Set<string>();
    const clock = new THREE.Clock();

    const frameOverview = () => {
      const d = fitDistance(room, [middle.x, middle.y, middle.z], [FROM.x, FROM.y, FROM.z], over.fov, over.aspect) * 1.04;
      over.position.copy(middle).addScaledVector(FROM, d);
      controls.target.copy(middle);
      controls.minDistance = 3;
      controls.maxDistance = d * 1.5;
      controls.update();
    };
    const fit = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = `${w}px`;
      renderer.domElement.style.height = `${h}px`;
      over.aspect = walker.aspect = w / h;
      over.updateProjectionMatrix();
      walker.updateProjectionMatrix();
      // The plan: the whole hall with a margin, at the panel's shape.
      const scale = Math.max((L + 3) / w, (D + 3) / h);
      Object.assign(ortho, { left: (-w * scale) / 2, right: (w * scale) / 2, top: (h * scale) / 2, bottom: (-h * scale) / 2 });
      ortho.updateProjectionMatrix();
      if (view === "overview" && !touched) frameOverview();
    };
    const setMode = (m: FactoryMode) => {
      view = m;
      touched = false;
      keys.clear();
      camera = m === "overview" ? over : m === "plan" ? ortho : walker;
      controls.enabled = m !== "walk";
      tags.style.display = m === "walk" ? "none" : "";
      // The plan reads cleaner without cast shadows.
      factory.sun.castShadow = m !== "plan";
      renderer.shadowMap.needsUpdate = true;
      if (m === "walk") {
        eye.set(layout.start.x, EYE, layout.start.z);
        yaw = layout.start.yaw;
        pitch = -0.04;
        at = -2;
        fit();
        return;
      }
      controls.object = camera;
      if (m === "plan") {
        // Straight down onto the floor, the lines running left to right; a drag moves the plan.
        controls.enableRotate = false;
        controls.minPolarAngle = controls.maxPolarAngle = 0;
        controls.minAzimuthAngle = controls.maxAzimuthAngle = 0;
        controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
        controls.touches.ONE = THREE.TOUCH.PAN;
        ortho.zoom = 1;
        ortho.position.set(middle.x, 80, middle.z + 0.0001);
        controls.target.set(middle.x, 0, middle.z);
        ortho.lookAt(controls.target);
        controls.update();
      } else {
        controls.enableRotate = true;
        controls.minPolarAngle = 0.15;
        controls.maxPolarAngle = 1.45;
        controls.minAzimuthAngle = -Infinity;
        controls.maxAzimuthAngle = Infinity;
        controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
        controls.touches.ONE = THREE.TOUCH.ROTATE;
        frameOverview();
      }
      fit();
    };
    /** What the view turns round stays in the hall, however far it is dragged. */
    const holdTarget = () => {
      const t = controls.target;
      const dx = Math.max(hall.x0, Math.min(hall.x1, t.x)) - t.x, dy = Math.max(0, Math.min(3, t.y)) - t.y, dz = Math.max(hall.z0, Math.min(hall.z1, t.z)) - t.z;
      if (!dx && !dy && !dz) return;
      t.set(t.x + dx, t.y + dy, t.z + dz);
      camera.position.set(camera.position.x + dx, camera.position.y + dy, camera.position.z + dz);
    };

    const pick = (u: FactoryUnit): FactoryPick => ({ line: u.code, id: u.unit.id });
    const select = (p: FactoryPick | null) => {
      const u = p ? (units.find((x) => x.code === p.line && x.unit.id === p.id) ?? null) : null;
      factory.mark(u);
      for (const t of Array.from(tags.children) as HTMLElement[]) t.dataset.on = String(!!u && t.dataset.id === u.code);
    };
    api.current = { select, setMode, move: (k, on) => (on ? keys.add(k) : keys.delete(k)) };

    // A tag with each line's code and name follows it on screen (the hanging signs are too small to read from far).
    tags.replaceChildren(
      ...factory.lines.map((l) => {
        const t = document.createElement("span");
        t.dataset.id = l.code;
        t.className = "line-tag";
        t.style.whiteSpace = "nowrap";
        t.style.padding = "0 0.4rem";
        t.textContent = `${l.code} · ${l.name}`;
        return t;
      }),
    );
    const tagAt = new THREE.Vector3();
    const placeTags = () => {
      if (view === "walk") return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      factory.lines.forEach((l, i) => {
        const p = l.placed;
        // Over the line's sign in the overview; behind the line's head on the plan.
        if (view === "plan") tagAt.set(p.box.x0, 0, p.box.z0 - 1);
        else tagAt.set(p.sign.x, 4.25, p.sign.z);
        tagAt.project(camera);
        const t = tags.children[i] as HTMLElement;
        t.style.transform = `translate(${((tagAt.x + 1) / 2) * w}px, ${((1 - tagAt.y) / 2) * h}px) translate(${view === "plan" ? "0" : "-50%"}, -50%)`;
      });
    };

    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hitAt = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(factory.targets, true).find((h) => factory.owner.has(h.object));
      return hit ? factory.owner.get(hit.object)! : null;
    };
    let down: { x: number; y: number } | null = null;
    let last: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      down = last = { x: e.clientX, y: e.clientY };
      if (view !== "walk") return;
      renderer.domElement.setPointerCapture(e.pointerId);
      el.focus({ preventScroll: true });
    };
    const onUp = (e: PointerEvent) => {
      last = null;
      if (view === "walk" || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      const u = hitAt(e);
      if (u) cb.current.onSelect(pick(u));
    };
    const onMove = (e: PointerEvent) => {
      if (view === "walk") {
        if (!last) return;
        // Drag to look round, as if turning the room by hand.
        yaw += (e.clientX - last.x) * 0.004;
        pitch = Math.max(-0.7, Math.min(0.6, pitch + (e.clientY - last.y) * 0.003));
        last = { x: e.clientX, y: e.clientY };
        return;
      }
      if (e.buttons === 0) renderer.domElement.style.cursor = hitAt(e) ? "pointer" : "";
    };
    // Keys are heard on the view itself, so they are the page's own while the view does not have the focus.
    const onKey = (e: KeyboardEvent) => {
      const k = KEYS[e.key];
      if (!k || view !== "walk" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.type === "keydown") keys.add(k);
      else keys.delete(k);
      e.preventDefault();
    };
    const onLeave = (e: FocusEvent) => {
      if (!box.contains(e.relatedTarget as Node | null)) keys.clear();
    };
    const stop = () => keys.clear();
    box.addEventListener("keydown", onKey);
    box.addEventListener("keyup", onKey);
    box.addEventListener("focusout", onLeave);
    window.addEventListener("blur", stop);
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointercancel", onUp);
    renderer.domElement.addEventListener("pointermove", onMove);

    const walk = (dt: number) => {
      const f = (keys.has("up") ? 1 : 0) - (keys.has("down") ? 1 : 0), s = (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0);
      if (f || s) {
        const step = (PACE * dt) / (f && s ? Math.SQRT2 : 1);
        // Machines, conveyors and walls stop the feet; the eye never leaves the hall.
        walkStep(layout, eye, (-Math.sin(yaw) * f + Math.cos(yaw) * s) * step, (-Math.cos(yaw) * f - Math.sin(yaw) * s) * step);
      }
      walker.position.copy(eye);
      walker.rotation.set(pitch, yaw, 0);
      nearestMachine(layout, eye.x, eye.z, near);
      const now = near.d <= AT ? near.line * 1000 + near.machine : -1;
      if (now !== at) {
        at = now;
        cb.current.onNear(now < 0 ? null : pick(factory.lines[near.line].units[near.machine]));
      }
    };
    /**
     * Move the machines: while walking, those near the walker; in the other views all of them (measured: all twenty
     * machines of three lines take 0.04 ms a frame to move — drawing them is what costs).
     */
    const run = (t: number) => {
      const walking = view === "walk";
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (walking && (u.x - eye.x) ** 2 + (u.z - eye.z) ** 2 > MOVED_WITHIN ** 2) continue;
        const on = factory.lines[u.line].running;
        u.unit.update(on ? t : 0, on, t);
      }
      for (let i = 0; i < factory.lines.length; i++) {
        const l = factory.lines[i];
        if (walking && Math.abs(l.placed.dz - eye.z) > MOVED_WITHIN) continue;
        for (const m of l.scene.movers) m(l.running ? t : 0, l.running, t);
      }
    };

    setMode(mode);
    cb.current.onBuilt(factory.skipped);
    let raf = 0, before = 0, turn = 0, pace = 1 / 60, onScreen = true;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const t = clock.getElapsedTime();
      // A slow frame, or the first one after the tab was hidden, must not fling the walker.
      const dt = Math.max(0, Math.min(0.1, t - before));
      before = t;
      if (!onScreen) return;
      pace += (dt - pace) * 0.1;
      turn++;
      if (view === "walk") walk(dt);
      else {
        controls.update();
        holdTarget();
      }
      factory.show(camera.position, view);
      if (!still) run(t);
      // Shadows of what moves: four times in sixteen frames, once when frames come slowly.
      if (moving && view !== "plan" && turn % (pace > 0.04 ? 16 : 4) === 0) renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
      placeTags();
    };
    frame();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    // Nothing is drawn while the view is scrolled out of sight.
    const io = new IntersectionObserver(([e]) => (onScreen = e.isIntersecting));
    io.observe(el);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      controls.dispose();
      box.removeEventListener("keydown", onKey);
      box.removeEventListener("keyup", onKey);
      box.removeEventListener("focusout", onLeave);
      window.removeEventListener("blur", stop);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointercancel", onUp);
      renderer.domElement.removeEventListener("pointermove", onMove);
      factory.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      tags.replaceChildren();
      api.current = null;
    };
    // The hall is rebuilt only when the lines themselves change; mode and selection are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines]);

  // Walking is asked for with a button outside the view: the view takes the focus, so the keys walk at once.
  const first = useRef(true);
  useEffect(() => {
    api.current?.setMode(mode);
    if (!first.current && mode === "walk") host.current?.focus({ preventScroll: true });
    first.current = false;
  }, [mode, home]);
  useEffect(() => api.current?.select(selected), [selected, lines]);

  if (failed) return <div className="grid h-full place-items-center text-sm text-muted-foreground">{failed === "webgl" ? "3D needs WebGL, which this browser has turned off." : "The hall could not be drawn."}</div>;
  const hold = (k: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      api.current?.move(k, true);
    },
    onPointerUp: () => api.current?.move(k, false),
    onPointerCancel: () => api.current?.move(k, false),
    onLostPointerCapture: () => api.current?.move(k, false),
  });
  return (
    <div ref={wrap} className="relative h-full w-full">
      <div
        ref={host}
        tabIndex={0}
        role="application"
        aria-label={mode === "walk" ? "The factory hall in 3D. Arrow keys or W A S D walk; drag to look round." : "The factory hall in 3D. Click a machine to select it."}
        className={`absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${mode === "walk" ? "cursor-grab touch-none active:cursor-grabbing" : ""}`}
      />
      <div ref={labels} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden />
      {mode === "walk" ? (
        <div role="group" aria-label="Walk" className="absolute bottom-3 left-3 grid grid-cols-3 gap-1">
          {PAD.map(({ k, label, Icon, cls }) => (
            <button key={k} type="button" aria-label={label} title={label} {...hold(k)} className={`${cls} grid size-11 touch-none place-items-center rounded-md border bg-card text-foreground outline-none select-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring active:bg-foreground active:text-background`}>
              <Icon className="size-5" aria-hidden />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
