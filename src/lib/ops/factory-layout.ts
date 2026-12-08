/**
 * The whole factory as one production hall: where each line stands, how big the hall is, where its columns, doors and
 * aisles are, and where a person on foot may go. Pure: no three.js, no DOM. Metres.
 *
 * - x runs along the lines in flow order, z across them; the operator stands on the +z side of a line.
 * - A hall holds only lines. Their first machines stand on one line (x = 0), one line behind the other, each with a
 *   clear aisle in front and room behind, so a person can walk between any two lines and all the way round.
 * - It is a layout, not a survey of the building.
 */

export type Rect = { x0: number; x1: number; z0: number; z1: number };

/** A machine's footprint on the floor, with what sticks out of its body. */
export type Footprint = Rect & { id: string };

/** One line as it was built, in its own coordinates: x from the line's start, z = 0 the conveyor, +z the operator. */
export type LineFootprint = {
  code: string;
  machines: Footprint[];
  /** Link conveyors between machines. */
  links?: Rect[];
  /** Everything solid of the line, when it is larger than its footprints. */
  extent?: Rect;
};

/** Clear floor on the operator's side of every line. */
export const FRONT_AISLE = 2.5;
/** Clear floor behind every line. */
export const BACK_CLEAR = 1.5;
/** Between two lines: the front aisle of one and the room behind the next. */
export const LINE_GAP = FRONT_AISLE + BACK_CLEAR;
/** From the back wall to the first line, from the last line to the front wall. */
export const WALL_BACK = BACK_CLEAR + 0.5;
export const WALL_FRONT = FRONT_AISLE + 0.6;
/** From the left wall to the lines' first machines (the main cross aisle runs here), and past the longest line. */
export const ENTRY = 6.4;
export const END = 4.2;
export const MAIN_AISLE = 2.4;
export const END_AISLE = 1.2;
export const WALKWAY = 1.2;
/** A small plant must not look like a closet. */
export const MIN_HALL = { w: 24, d: 14 } as const;
/** Eaves height. */
export const HALL_HEIGHT = 6;
/** Column bay, about. */
export const BAY = 6;
/** How close the walker's middle comes to anything solid, and to a wall. */
export const WALKER = 0.35;
export const WALL_INSET = 0.6;
export const EYE = 1.6;

export type Door = {
  wall: "back" | "front" | "left" | "right";
  /** Its middle along the wall: x on the back and front walls, z on the left and right ones. */
  at: number;
  w: number;
  h: number;
  /** The hatched floor inside it. */
  keepClear: Rect;
};

export type PlacedLine = {
  code: string;
  /** Its place in the list given to layoutFactory. */
  source: number;
  /** Add to a line coordinate to get the hall's. */
  dx: number;
  dz: number;
  /** Everything of the line, in the hall. */
  box: Rect;
  machines: Footprint[];
  links: Rect[];
  /** The yellow lane line round it. */
  lane: Rect;
  /** The green walkway in its front aisle. */
  walkway: Rect;
  /** Where its sign hangs: over its start, above the conveyor. */
  sign: { x: number; z: number };
  /** Where its code is painted on the floor, at its head. */
  mark: { x: number; z: number };
  /** The cable tray over its back edge, and the drops from it. */
  trayZ: number;
  drops: { x: number; z: number }[];
};

export type FactoryLayout = {
  lines: PlacedLine[];
  /** Codes of the lines left out because they have no machines. */
  empty: string[];
  /** Inside faces of the walls. */
  hall: Rect;
  height: number;
  /** x of every column pair on the long walls (a truss spans each). */
  bays: number[];
  /** z of the corners and the posts on the end walls. */
  posts: number[];
  mainAisle: Rect;
  endAisle: Rect;
  doors: { rollup: Door; personnel: Door; exit: Door };
  bollards: Rect[];
  /** The main cable tray: along z at this x, from the back wall to the last line's tray. */
  trunk: { x: number; z0: number; z1: number };
  /** Where the electrical board and the fire point hang on the back wall (x of their middles). */
  board: number;
  firePoint: number;
  /** What a person cannot walk through. */
  solids: Rect[];
  /** Where the walker's middle may be. */
  walk: Rect;
  /** Just inside the personnel door, looking down the main aisle (yaw 0 looks along −z). */
  start: { x: number; z: number; yaw: number };
};

const union = (rs: Rect[]): Rect => ({
  x0: Math.min(...rs.map((r) => r.x0)),
  x1: Math.max(...rs.map((r) => r.x1)),
  z0: Math.min(...rs.map((r) => r.z0)),
  z1: Math.max(...rs.map((r) => r.z1)),
});
const moved = <T extends Rect>(r: T, dx: number, dz: number): T => ({ ...r, x0: r.x0 + dx, x1: r.x1 + dx, z0: r.z0 + dz, z1: r.z1 + dz });
const grown = (r: Rect, by: number): Rect => ({ x0: r.x0 - by, x1: r.x1 + by, z0: r.z0 - by, z1: r.z1 + by });
const around = (x: number, z: number, half: number): Rect => ({ x0: x - half, x1: x + half, z0: z - half, z1: z + half });
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Stand the lines in a hall, in the order given. A line with no machines is left out. */
export function layoutFactory(input: LineFootprint[]): FactoryLayout {
  const lines: PlacedLine[] = [];
  const empty: string[] = [];
  let z = 0;
  input.forEach((line, source) => {
    if (!line.machines.length) {
      empty.push(line.code);
      return;
    }
    const own = union([...line.machines, ...(line.links ?? []), ...(line.extent ? [line.extent] : [])]);
    // First machines on one line; a conveyor that leads into the first machine reaches back towards the aisle.
    const dx = -Math.min(...line.machines.map((m) => m.x0));
    const dz = z - own.z0;
    const box = moved(own, dx, dz);
    const trayZ = box.z0 + 0.12;
    lines.push({
      code: line.code,
      source,
      dx,
      dz,
      box,
      machines: line.machines.map((m) => moved(m, dx, dz)),
      links: (line.links ?? []).map((l) => moved(l, dx, dz)),
      lane: grown(box, 0.45),
      // Filled in below, when the aisles are known.
      walkway: { x0: 0, x1: 0, z0: box.z1 + 0.75, z1: box.z1 + 0.75 + WALKWAY },
      sign: { x: box.x0 + Math.min(1.8, (box.x1 - box.x0) / 2), z: dz },
      mark: { x: -1.25, z: dz },
      trayZ,
      // Power comes down to every machine long enough to be one (a 0.6 m link conveyor takes its from its neighbour).
      drops: line.machines.filter((m) => m.x1 - m.x0 >= 0.9).map((m) => ({ x: (m.x0 + m.x1) / 2 + dx, z: trayZ })),
    });
    z = box.z1 + LINE_GAP;
  });

  const all = lines.length ? union(lines.map((l) => l.box)) : { x0: 0, x1: 0, z0: 0, z1: 0 };
  const hall: Rect = { x0: Math.min(-ENTRY, all.x0 - 1.5 - MAIN_AISLE - 1.6), x1: all.x1 + END, z0: all.z0 - WALL_BACK, z1: all.z1 + WALL_FRONT };
  if (hall.x1 - hall.x0 < MIN_HALL.w) hall.x1 = hall.x0 + MIN_HALL.w;
  const short = MIN_HALL.d - (hall.z1 - hall.z0);
  if (short > 0) {
    hall.z0 -= short / 2;
    hall.z1 += short / 2;
  }
  const depth = hall.z1 - hall.z0;

  // Columns: one where the lines start, then equal bays to the far wall; posts on the end walls on the same rhythm.
  const nx = Math.max(1, Math.round(hall.x1 / BAY));
  const bays = [hall.x0, ...Array.from({ length: nx + 1 }, (_, i) => (hall.x1 * i) / nx)];
  const nz = Math.max(1, Math.round(depth / BAY));
  const posts = Array.from({ length: nz + 1 }, (_, i) => hall.z0 + (depth * i) / nz);

  const aisleX = hall.x0 + 1.4 + MAIN_AISLE / 2;
  const rollup: Door = { wall: "back", at: aisleX, w: 3.2, h: 3.6, keepClear: { x0: aisleX - 1.8, x1: aisleX + 1.8, z0: hall.z0 + 0.1, z1: hall.z0 + 2.3 } };
  const personnel: Door = { wall: "front", at: aisleX, w: 1, h: 2.1, keepClear: { x0: aisleX - 0.9, x1: aisleX + 0.9, z0: hall.z1 - 1.5, z1: hall.z1 - 0.1 } };
  // The emergency exit: in the middle of the end wall's bay nearest the front, at the end of the end aisle.
  const exitZ = (posts[nz - 1] + posts[nz]) / 2;
  const exit: Door = { wall: "right", at: exitZ, w: 1, h: 2.1, keepClear: { x0: hall.x1 - 1.3, x1: hall.x1 - 0.1, z0: exitZ - 0.9, z1: exitZ + 0.9 } };

  const mainAisle: Rect = { x0: aisleX - MAIN_AISLE / 2, x1: aisleX + MAIN_AISLE / 2, z0: rollup.keepClear.z1, z1: personnel.keepClear.z0 };
  const endAisle: Rect = { x0: hall.x1 - 1.3 - END_AISLE, x1: hall.x1 - 1.3, z0: hall.z0 + 1, z1: hall.z1 - 1 };
  for (const l of lines) {
    l.walkway.x0 = mainAisle.x1;
    l.walkway.x1 = endAisle.x0;
  }

  // A bollard either side of the roll-up door, a metre into the hall.
  const bollards = [-1, 1].map((k) => around(aisleX + k * (rollup.w / 2 + 0.45), hall.z0 + 1, 0.1));
  const trunkX = -0.7;
  const trunk = { x: trunkX, z0: hall.z0, z1: lines.length ? lines[lines.length - 1].trayZ : hall.z0 + 2 };

  return {
    lines,
    empty,
    hall,
    height: HALL_HEIGHT,
    bays,
    posts,
    mainAisle,
    endAisle,
    doors: { rollup, personnel, exit },
    bollards,
    trunk,
    board: trunkX,
    firePoint: 1.3,
    solids: [...lines.flatMap((l) => [...l.machines, ...l.links, ...l.drops.map((d) => around(d.x, d.z, 0.03))]), ...bollards],
    walk: grown(hall, -WALL_INSET),
    start: { x: aisleX, z: hall.z1 - 1.4, yaw: 0 },
  };
}

/** Can the walker's middle not be here: outside the hall, or inside (or too close to) a machine, a conveyor, a bollard? */
export function blocked(layout: FactoryLayout, x: number, z: number, r = WALKER): boolean {
  const w = layout.walk;
  if (!(x >= w.x0 && x <= w.x1 && z >= w.z0 && z <= w.z1)) return true;
  const solids = layout.solids;
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (x > s.x0 - r && x < s.x1 + r && z > s.z0 - r && z < s.z1 + r) return true;
  }
  return false;
}

/**
 * One step on foot: pos moves by (dx, dz) where the way is free, slides along what is in the way, and never leaves
 * the hall. A step that is not a number moves nothing.
 */
export function walkStep(layout: FactoryLayout, pos: { x: number; z: number }, dx: number, dz: number): void {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return;
  const w = layout.walk;
  const x = clamp(pos.x + dx, w.x0, w.x1);
  if (!blocked(layout, x, pos.z)) pos.x = x;
  const z = clamp(pos.z + dz, w.z0, w.z1);
  if (!blocked(layout, pos.x, z)) pos.z = z;
}

/** The machine nearest a point on the floor: which line (index in layout.lines), which machine of it, how far to its footprint. */
export type Near = { line: number; machine: number; d: number };

export function nearestMachine(layout: FactoryLayout, x: number, z: number, out: Near = { line: -1, machine: -1, d: Infinity }): Near {
  out.line = out.machine = -1;
  out.d = Infinity;
  for (let i = 0; i < layout.lines.length; i++) {
    const ms = layout.lines[i].machines;
    for (let j = 0; j < ms.length; j++) {
      const m = ms[j];
      const ex = Math.max(m.x0 - x, 0, x - m.x1), ez = Math.max(m.z0 - z, 0, z - m.z1);
      const d = Math.hypot(ex, ez);
      if (d < out.d) {
        out.line = i;
        out.machine = j;
        out.d = d;
      }
    }
  }
  return out;
}

export type Box = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
type V3 = readonly [number, number, number];

/**
 * How far from `target` a camera must stand, along the unit vector `dir` (from the target towards the camera) and
 * looking back at the target, for the whole box to be inside its view. vfov in degrees, aspect = width / height.
 */
export function fitDistance(box: Box, target: V3, dir: V3, vfov: number, aspect: number): number {
  const tv = Math.tan((vfov * Math.PI) / 360);
  const th = tv * Math.max(aspect, 1e-3);
  // The camera's right and up for a level horizon (dir is never straight up or down here).
  const rl = Math.hypot(dir[2], dir[0]) || 1;
  const right: V3 = [dir[2] / rl, 0, -dir[0] / rl];
  const up: V3 = [dir[1] * right[2] - dir[2] * right[1], dir[2] * right[0] - dir[0] * right[2], dir[0] * right[1] - dir[1] * right[0]];
  let d = 0;
  for (let i = 0; i < 8; i++) {
    const p: V3 = [(i & 1 ? box.x1 : box.x0) - target[0], (i & 2 ? box.y1 : box.y0) - target[1], (i & 4 ? box.z1 : box.z0) - target[2]];
    const along = p[0] * dir[0] + p[1] * dir[1] + p[2] * dir[2];
    const h = Math.abs(p[0] * right[0] + p[1] * right[1] + p[2] * right[2]);
    const v = Math.abs(p[0] * up[0] + p[1] * up[1] + p[2] * up[2]);
    d = Math.max(d, h / th + along, v / tv + along);
  }
  return d;
}
