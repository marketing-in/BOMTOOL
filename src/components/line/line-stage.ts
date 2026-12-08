import * as THREE from "three";
import { buildLine, PASS_HEIGHT, type LineScene, type Machine3D } from "@/components/ops/line-scene";
import type { ScreenInfo } from "@/components/ops/machine-3d/kit";
import { itemSpan, REAL_GAP } from "@/lib/ops/line-layout";
import type { SimMachine } from "@/lib/ops/sim-stations";
import { createLineModels, LINE_LAYOUT } from "@/vendor/circuitflow/factoryModels.js";

/**
 * What stands still in the BoM's SMT line view (src/vendor/circuitflow/FactoryLine.jsx): the machines of the line
 * with the conveyors between them, the OK / NG unloader at the end, the name over each station and the hall round
 * it. The view carries the boards through and says what each machine is doing.
 *
 * One of our lines is drawn as the Lines page draws it (buildLine in src/components/ops/line-scene.ts): every
 * machine we have a real model of as that machine at its real length, the rest as circuitflow's generic ones, link
 * conveyors between them. The line with no machines of ours (circuitflow's own seven stations) keeps the generic
 * line as it was.
 */

/** A station of the simulation: its id, its names, and our machines that do it (none: the generic machine). */
/** `before`: the line's own conveyors that stand just before the station (src/lib/ops/sim-stations.ts). */
export type StageInput = { id: string; short: string; label?: string; machines?: SimMachine[]; before?: SimMachine[] };

/** One machine of a station. */
export type StageUnit = {
  /** Where a board stands inside it (scene x). */
  x: number;
  /** [green, amber, red]: the view sets each one's emissiveIntensity. */
  lamps: THREE.Mesh[];
  screen: { draw: (info: ScreenInfo) => void };
  /** Every frame: t = running time, inside = a board of the view stands in it, clock = wall time. */
  run: (t: number, inside: boolean, clock: number) => void;
  /** The view's own notes, kept here so a frame allocates nothing: is a board in it, and what its screen shows. */
  inside: boolean;
  shown: number;
};

export type StageStation = {
  id: string;
  /** Its ends along the line (scene x), over all its machines. */
  left: number;
  right: number;
  /** Its machines in flow order: one, or every placer of a placement station. */
  units: StageUnit[];
  /** Highest point (m). */
  top: number;
  /** A generic loader shows how many boards are left in its magazine. */
  setRemaining: (n: number) => void;
};

export type LineStage = {
  /** Everything of the stage, in scene coordinates: the line runs along x, centred on the origin. */
  group: THREE.Group;
  /** Laid out from our machines (false: circuitflow's generic line). */
  ours: boolean;
  /** At least one machine is drawn as its real model: light it as the Lines page does, and keep boards between its rails. */
  real: boolean;
  /** Conveyor pass height: where a board's underside rides (m). */
  cy: number;
  /** The line's two ends (scene x), without the unloader. */
  x0: number;
  x1: number;
  stations: Record<string, StageStation>;
  /** Every machine, in flow order. */
  units: StageUnit[];
  /** Every conveyor drawn between machines and on to the unloader, as [from, to] in scene x. */
  conveyors: [number, number][];
  /** Where finished boards are stacked: x, and z of the OK and the NG magazine. */
  unload: { x: number; ok: number; ng: number };
  /** The largest board the conveyors take, and how thick to draw it (m): real rails are narrower than the generic belts. */
  board: { l: number; d: number; t: number };
  /** The station under a ray, or null. */
  pick: (ray: THREE.Raycaster) => string | null;
  dispose: () => void;
};

type GenericBuilt = { group: THREE.Group; hit: THREE.Mesh[]; lamps: THREE.Mesh[]; screen: { draw: (s: ScreenInfo) => void }; update: (t: number, busy: boolean, clock?: number) => void; setRemaining: (n: number) => void };
type Models = {
  machine: (id: string, o: { x: number; w: number; d: number; cy: number; roof?: boolean }) => GenericBuilt;
  link: (x0: number, x1: number, cy: number) => THREE.Group;
  unloader: (x: number, cy: number) => { group: THREE.Group; slots: { ok: number; ng: number } };
  environment: (x0: number, x1: number) => THREE.Group;
  dispose: () => void;
};

const CY = PASS_HEIGHT;
/** The generic line: machine lengths, the conveyor between two machines, machine depth. */
const WIDTH: Record<string, number> = { marker: 1.4, ...(LINE_LAYOUT.width as Record<string, number>) };
const GAP = LINE_LAYOUT.gap as number;
const DEPTH = LINE_LAYOUT.depth as number;
/** The kind of machine a station is, for one that comes without its machine. */
const TYPE: Record<string, string> = { marker: "LASER_MARKER", loader: "BOARD_LOADER", printer: "STENCIL_PRINTER", spi: "SPI", pnp: "PICK_AND_PLACE", reflow: "REFLOW_OVEN", aoi: "AOI", xray: "XRAY" };
/** Boards on the generic belts are drawn large to be seen; between real rails (0.26 m apart) they are near life size. */
const BOARD_GENERIC = { l: 0.8, d: 0.8, t: 0.03 };
const BOARD_REAL = { l: 0.3, d: 0.24, t: 0.012 };

const noop = () => {};

/** The name over a station. null outside a browser. */
function nameTag(text: string, owned: { dispose: () => void }[]): THREE.Sprite | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 112;
  const x = c.getContext("2d")!;
  x.fillStyle = "rgba(28,27,24,.86)";
  x.beginPath();
  x.roundRect(4, 8, 504, 96, 12);
  x.fill();
  x.fillStyle = "#d9824a";
  x.fillRect(4, 8, 8, 96);
  x.fillStyle = "#ecebe5";
  x.font = '500 46px "IBM Plex Sans", system-ui, sans-serif';
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText(text, 262, 58, 470);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: t, depthTest: true });
  owned.push(t, material);
  const sp = new THREE.Sprite(material);
  sp.scale.set(1.5, 0.33, 1);
  return sp;
}

export function buildStage(stations: StageInput[]): LineStage {
  const models = createLineModels(THREE) as unknown as Models;
  const group = new THREE.Group();
  const owned: { dispose: () => void }[] = [];
  const out: Record<string, StageStation> = {};
  const units: StageUnit[] = [];
  const conveyors: [number, number][] = [];
  const link = (a: number, b: number) => {
    group.add(models.link(a, b, CY));
    conveyors.push([a, b]);
  };
  const ours = stations.some((s) => s.machines?.length);
  let line: LineScene | null = null;
  let x0: number, x1: number;
  let pick: LineStage["pick"];

  if (ours) {
    // Our line, machine by machine, laid out and built as on the Lines page.
    const flat: Machine3D[] = [];
    const stationOf = new Map<string, string>();
    for (const st of stations) {
      // The line's own conveyors that stand before this station: built as they are, and no station's.
      for (const c of st.before ?? []) flat.push({ id: `handling:${flat.length}`, type: c.type, vendor: c.vendor, model: c.model, short: c.label, color: "", position: flat.length + 1 });
      const ms = st.machines?.length ? st.machines : [{ type: TYPE[st.id] ?? "OTHER", vendor: "", model: "", label: st.short }];
      ms.forEach((m, i) => {
        const id = `${st.id}:${i}`;
        stationOf.set(id, st.id);
        flat.push({ id, type: m.type, vendor: m.vendor, model: m.model, short: m.label, color: "", position: flat.length + 1 });
      });
    }
    const built = (line = buildLine(flat, true));
    const dx = built.root.position.x;
    group.add(built.root);
    x0 = dx;
    x1 = dx + built.length;
    for (const u of built.units) {
      const id = stationOf.get(u.id);
      if (!id) {
        // A conveyor of the line's own: boards ride over it like any other conveyor, and it runs with the line.
        conveyors.push([u.x - u.w / 2 + dx, u.x + u.w / 2 + dx]);
        units.push({ x: u.x + dx, lamps: u.lamps, screen: u.screen, run: u.run, inside: false, shown: -1 });
        continue;
      }
      const s = (out[id] ??= { id, left: Infinity, right: -Infinity, units: [], top: 0, setRemaining: noop });
      s.left = Math.min(s.left, u.x - u.w / 2 + dx);
      s.right = Math.max(s.right, u.x + u.w / 2 + dx);
      s.top = Math.max(s.top, u.top);
      const unit: StageUnit = { x: u.x + dx, lamps: u.lamps, screen: u.screen, run: u.run, inside: false, shown: -1 };
      s.units.push(unit);
      units.push(unit);
    }
    // The conveyors the layout stood between machines; where it left two machines apart with none (a stand-alone
    // machine has its gap round it), a link, so a board never rides on air.
    let end: number | null = null, afterMachine = false;
    for (const it of built.items) {
      const [a, b] = itemSpan(it);
      const machine = it.kind === "real" || it.kind === "generic";
      if (!machine) conveyors.push([a + dx, b + dx]);
      else if (afterMachine && end !== null && a - end > REAL_GAP + 0.01) link(end + dx, a + dx);
      end = b;
      afterMachine = machine;
    }
    const hits: THREE.Intersection[] = [];
    pick = (ray) => {
      hits.length = 0;
      ray.intersectObjects(built.targets, true, hits);
      for (const h of hits) {
        const id = built.owner.get(h.object);
        if (id) return stationOf.get(id) ?? null;
      }
      return null;
    };
  } else {
    // circuitflow's own line: its generic machines, a link conveyor between every two.
    const length = stations.reduce((s, st) => s + (WIDTH[st.id] ?? 1.6), 0) + GAP * (stations.length - 1);
    x0 = -length / 2;
    let cx = x0;
    const targets: THREE.Mesh[] = [];
    stations.forEach((st, j) => {
      const w = WIDTH[st.id] ?? 1.6;
      if (j) link(cx - GAP, cx);
      const m = models.machine(st.id, { x: cx + w / 2, w: w - 0.08, d: DEPTH, cy: CY });
      group.add(m.group);
      for (const h of m.hit) {
        h.userData.station = st.id;
        targets.push(h);
      }
      const unit: StageUnit = { x: cx + w / 2, lamps: m.lamps, screen: m.screen, run: m.update, inside: false, shown: -1 };
      out[st.id] = { id: st.id, left: cx, right: cx + w, units: [unit], top: new THREE.Box3().setFromObject(m.group).max.y, setRemaining: m.setRemaining };
      units.push(unit);
      cx += w + GAP;
    });
    x1 = cx - GAP;
    pick = (ray) => (ray.intersectObjects(targets, false)[0]?.object.userData.station as string | undefined) ?? null;
  }

  for (const st of stations) {
    const s = out[st.id];
    const tag = s ? nameTag(st.label || st.short, owned) : null;
    if (!tag) continue;
    tag.position.set((s.left + s.right) / 2, s.top + 0.32, 0);
    group.add(tag);
  }

  const real = !!line?.units.some((u) => u.real);

  // On from the last machine to the unloader, and the hall round it all.
  const endX = x1 + GAP + 0.25;
  link(x1, endX);
  const unloader = models.unloader(endX + 0.55, CY);
  group.add(unloader.group);
  group.add(models.environment(x0, endX + 1.1));

  return {
    group,
    ours,
    real,
    cy: CY,
    x0,
    x1,
    stations: out,
    units,
    conveyors,
    unload: { x: endX + 0.55, ok: unloader.slots.ok, ng: unloader.slots.ng },
    board: real ? BOARD_REAL : BOARD_GENERIC,
    pick,
    dispose: () => {
      group.removeFromParent();
      // Our line disposes what it built itself; the rest is the generic models' and the name tags'.
      line?.root.removeFromParent();
      line?.dispose();
      group.traverse((o) => {
        if ((o as THREE.Mesh).geometry && !(o as unknown as THREE.Sprite).isSprite) (o as THREE.Mesh).geometry.dispose();
      });
      models.dispose();
      owned.forEach((x) => x.dispose());
    },
  };
}
