import { describe, expect, it } from "vitest";
import {
  BACK_CLEAR,
  blocked,
  EYE,
  fitDistance,
  FRONT_AISLE,
  layoutFactory,
  MIN_HALL,
  nearestMachine,
  WALKER,
  walkStep,
  type Box,
  type FactoryLayout,
  type LineFootprint,
  type Rect,
} from "@/lib/ops/factory-layout";

/**
 * The whole factory's hall: lines stood one behind the other with room to walk between and round them, and a walker
 * who is stopped by machines and walls. Made-up machines only.
 */

/** A made-up line: machines of the lengths given standing 8 cm apart, each `depth` deep with the conveyor a little back of the middle. */
function line(code: string, lengths: number[], depth = 1.8, opts: { links?: boolean } = {}): LineFootprint {
  let x = 0;
  const machines = lengths.map((w, i) => {
    const m = { id: `${code}-${i + 1}`, x0: x, x1: x + w, z0: -depth * 0.45, z1: depth * 0.55 };
    x += w + (opts.links ? 0.68 : 0.08);
    return m;
  });
  const links = opts.links ? machines.slice(0, -1).map((m) => ({ x0: m.x1 + 0.04, x1: m.x1 + 0.64, z0: -0.5, z1: 0.3 })) : [];
  return { code, machines, links };
}

const THREE_LINES = [line("A", [0.8, 1.2, 1, 1.8, 5, 1]), line("B", [1.2, 1, 1.4, 1.4, 5.9, 1.1], 2.8, { links: true }), line("C", [1.1, 0.9, 1.4, 5], 2.2)];

const overlap = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
const inside = (r: Rect, outer: Rect, by = 0) => r.x0 >= outer.x0 + by - 1e-9 && r.x1 <= outer.x1 - by + 1e-9 && r.z0 >= outer.z0 + by - 1e-9 && r.z1 <= outer.z1 - by + 1e-9;
const mid = (r: Rect) => ({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 });

/** Every point a walker can reach from the start, on a 0.25 m grid. */
function reachable(layout: FactoryLayout): (x: number, z: number) => boolean {
  const step = 0.25;
  const key = (i: number, j: number) => `${i},${j}`;
  const at = (v: number) => Math.round(v / step);
  const seen = new Set<string>();
  const queue: [number, number][] = [[at(layout.start.x), at(layout.start.z)]];
  seen.add(key(queue[0][0], queue[0][1]));
  while (queue.length) {
    const [i, j] = queue.pop()!;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = key(i + di, j + dj);
      if (seen.has(k) || blocked(layout, (i + di) * step, (j + dj) * step)) continue;
      seen.add(k);
      queue.push([i + di, j + dj]);
    }
  }
  return (x, z) => seen.has(key(at(x), at(z)));
}

describe("the factory hall's layout", () => {
  const layout = layoutFactory(THREE_LINES);

  it("stands every line with machines in the hall, in the order given", () => {
    expect(layout.lines.map((l) => l.code)).toEqual(["A", "B", "C"]);
    expect(layout.empty).toEqual([]);
    // One behind the other: A at the back, C nearest the front wall.
    expect(layout.lines[0].box.z1).toBeLessThan(layout.lines[1].box.z0);
    expect(layout.lines[1].box.z1).toBeLessThan(layout.lines[2].box.z0);
  });

  it("lines do not overlap, and no machine or conveyor of one stands in another", () => {
    const { lines } = layout;
    for (let i = 0; i < lines.length; i++)
      for (let j = i + 1; j < lines.length; j++) {
        expect(overlap(lines[i].box, lines[j].box), `${lines[i].code} / ${lines[j].code}`).toBe(false);
        for (const a of [...lines[i].machines, ...lines[i].links]) for (const b of [...lines[j].machines, ...lines[j].links]) expect(overlap(a, b)).toBe(false);
      }
  });

  it("every machine keeps its size and its place in its line", () => {
    layout.lines.forEach((placed, i) => {
      const own = THREE_LINES[i];
      expect(placed.machines.map((m) => m.id)).toEqual(own.machines.map((m) => m.id));
      placed.machines.forEach((m, j) => {
        expect(m.x0 - placed.dx).toBeCloseTo(own.machines[j].x0);
        expect(m.x1 - placed.dx).toBeCloseTo(own.machines[j].x1);
        expect(m.z0 - placed.dz).toBeCloseTo(own.machines[j].z0);
        expect(m.z1 - placed.dz).toBeCloseTo(own.machines[j].z1);
        expect(inside(m, placed.box)).toBe(true);
      });
      for (const l of placed.links) expect(inside(l, placed.box)).toBe(true);
    });
  });

  it("the first machines of all lines start at the same x", () => {
    for (const l of layout.lines) expect(Math.min(...l.machines.map((m) => m.x0))).toBeCloseTo(0);
  });

  it("every line is inside the hall with its margins: room behind the first, an aisle in front of the last, the cross aisles at the ends", () => {
    const { hall, lines, mainAisle, endAisle } = layout;
    for (const l of lines) {
      expect(inside(l.box, hall, 1.5)).toBe(true);
      expect(inside(l.lane, hall)).toBe(true);
      // The cross aisles pass the ends of every line.
      expect(mainAisle.x1).toBeLessThan(l.lane.x0);
      expect(endAisle.x0).toBeGreaterThan(l.lane.x1);
    }
    expect(lines[0].box.z0 - hall.z0).toBeGreaterThanOrEqual(BACK_CLEAR);
    expect(hall.z1 - lines[lines.length - 1].box.z1).toBeGreaterThanOrEqual(FRONT_AISLE);
    // Still clear where the walker's middle may go.
    expect(layout.walk.z1 - lines[lines.length - 1].box.z1).toBeGreaterThanOrEqual(FRONT_AISLE - 0.1);
  });

  it("between two lines there is the front aisle of one and the room behind the next", () => {
    const { lines } = layout;
    for (let i = 1; i < lines.length; i++) expect(lines[i].box.z0 - lines[i - 1].box.z1).toBeGreaterThanOrEqual(FRONT_AISLE + BACK_CLEAR - 1e-9);
  });

  it("each line's walkway lies in its front aisle, clear of both lines, from the main aisle to the end aisle", () => {
    const { lines, mainAisle, endAisle, hall } = layout;
    lines.forEach((l, i) => {
      const w = l.walkway;
      expect(w.z0).toBeGreaterThan(l.lane.z1);
      expect(w.z1).toBeLessThanOrEqual(l.box.z1 + FRONT_AISLE);
      expect(w.z1).toBeLessThan(i + 1 < lines.length ? lines[i + 1].lane.z0 : hall.z1);
      expect(w.x0).toBeCloseTo(mainAisle.x1);
      expect(w.x1).toBeCloseTo(endAisle.x0);
      for (const s of layout.solids) expect(overlap(w, s)).toBe(false);
    });
    for (const s of layout.solids) {
      expect(overlap(mainAisle, s)).toBe(false);
      expect(overlap(endAisle, s)).toBe(false);
    }
  });

  it("the doors are on their walls, their floor kept clear of the lines", () => {
    const { doors, hall, lines, mainAisle } = layout;
    expect(doors.personnel.wall).toBe("front");
    expect(doors.rollup.wall).toBe("back");
    // Both at the ends of the main aisle.
    expect(doors.personnel.at).toBeCloseTo((mainAisle.x0 + mainAisle.x1) / 2);
    expect(doors.rollup.at).toBeCloseTo((mainAisle.x0 + mainAisle.x1) / 2);
    for (const d of Object.values(doors)) {
      expect(inside(d.keepClear, hall)).toBe(true);
      for (const l of lines) expect(overlap(d.keepClear, l.lane)).toBe(false);
    }
    // No column stands in a door.
    for (const x of layout.bays) for (const d of [doors.personnel, doors.rollup]) expect(Math.abs(x - d.at)).toBeGreaterThan(d.w / 2 + 0.3);
    for (const z of layout.posts) expect(Math.abs(z - doors.exit.at)).toBeGreaterThan(doors.exit.w / 2 + 0.3);
  });

  it("columns stand on a regular bay from wall to wall", () => {
    const { bays, posts, hall } = layout;
    expect(bays[0]).toBeCloseTo(hall.x0);
    expect(bays[bays.length - 1]).toBeCloseTo(hall.x1);
    expect(posts[0]).toBeCloseTo(hall.z0);
    expect(posts[posts.length - 1]).toBeCloseTo(hall.z1);
    // After the entry bay, equal bays of about six metres.
    const steps = bays.slice(2).map((x, i) => x - bays[i + 1]);
    for (const s of steps) {
      expect(s).toBeCloseTo(steps[0]);
      expect(s).toBeGreaterThan(4);
      expect(s).toBeLessThan(8.5);
    }
  });

  it("the walk starts inside the hall, in the main aisle, on free floor", () => {
    const { start, walk, mainAisle, hall } = layout;
    expect(start.x).toBeGreaterThan(walk.x0);
    expect(start.x).toBeLessThan(walk.x1);
    expect(start.z).toBeGreaterThan(walk.z0);
    expect(start.z).toBeLessThan(walk.z1);
    expect(start.x).toBeGreaterThan(mainAisle.x0);
    expect(start.x).toBeLessThan(mainAisle.x1);
    // Just inside the front wall, looking along −z down the aisle.
    expect(hall.z1 - start.z).toBeLessThan(2);
    expect(start.yaw).toBe(0);
    expect(blocked(layout, start.x, start.z)).toBe(false);
    expect(EYE).toBeCloseTo(1.6);
  });

  it("blocked: true inside a machine, on a link conveyor and outside the walls; false in an aisle", () => {
    for (const l of layout.lines) {
      for (const m of l.machines) {
        const c = mid(m);
        expect(blocked(layout, c.x, c.z), m.id).toBe(true);
        // Not a body's width from its face either.
        expect(blocked(layout, c.x, m.z1 + WALKER - 0.01)).toBe(true);
        expect(blocked(layout, c.x, m.z1 + WALKER + 0.01)).toBe(false);
      }
      for (const k of l.links) expect(blocked(layout, mid(k).x, mid(k).z)).toBe(true);
      const w = mid(l.walkway);
      expect(blocked(layout, w.x, w.z)).toBe(false);
      // Behind the line there is room too.
      expect(blocked(layout, mid(l.box).x, l.box.z0 - 0.8)).toBe(false);
    }
    const { hall, mainAisle, endAisle } = layout;
    expect(blocked(layout, mid(mainAisle).x, mid(mainAisle).z)).toBe(false);
    expect(blocked(layout, mid(endAisle).x, mid(endAisle).z)).toBe(false);
    expect(blocked(layout, hall.x0 - 1, mid(hall).z)).toBe(true);
    expect(blocked(layout, mid(hall).x, hall.z1 + 0.01)).toBe(true);
    // The wall itself, and the columns on it, are out of reach.
    expect(blocked(layout, hall.x0 + 0.3, mid(hall).z)).toBe(true);
    expect(blocked(layout, Number.NaN, 0)).toBe(true);
    for (const b of layout.bollards) expect(blocked(layout, mid(b).x, mid(b).z)).toBe(true);
  });

  it("a person can walk from the door to every aisle, behind every line and all the way round", () => {
    const can = reachable(layout);
    const { lines, mainAisle, endAisle } = layout;
    expect(can(mid(mainAisle).x, mid(mainAisle).z)).toBe(true);
    expect(can(mid(endAisle).x, mid(endAisle).z)).toBe(true);
    for (const l of lines) {
      expect(can(mid(l.walkway).x, mid(l.walkway).z), `front of ${l.code}`).toBe(true);
      expect(can(mid(l.box).x, l.box.z0 - 0.75), `behind ${l.code}`).toBe(true);
      expect(can(l.box.x1 + 1, mid(l.box).z), `past the end of ${l.code}`).toBe(true);
      // But never into it.
      for (const m of l.machines) expect(can(mid(m).x, mid(m).z)).toBe(false);
    }
  });

  it("the walker is stopped by a machine and by a wall, and slides along them", () => {
    const l = layout.lines[1];
    const m = l.machines[3];
    // From the walkway straight at the machine's front.
    const pos = { x: mid(m).x, z: mid(l.walkway).z };
    for (let i = 0; i < 200; i++) walkStep(layout, pos, 0, -0.1);
    expect(pos.z).toBeGreaterThanOrEqual(m.z1 + WALKER - 1e-9);
    expect(pos.z).toBeLessThan(m.z1 + WALKER + 0.11);
    // Pushing into it at a slant, the walker still moves along it.
    const x = pos.x;
    for (let i = 0; i < 5; i++) walkStep(layout, pos, 0.1, -0.1);
    expect(pos.x).toBeCloseTo(x + 0.5);
    expect(pos.z).toBeGreaterThanOrEqual(m.z1 + WALKER - 1e-9);
    // Out through the front wall: never.
    const out = { ...layout.start };
    for (let i = 0; i < 200; i++) walkStep(layout, out, -0.17, 0.17);
    expect(out.z).toBeCloseTo(layout.walk.z1);
    expect(out.x).toBeCloseTo(layout.walk.x0);
    // One huge step (a frame that took far too long) does not leave the hall or cross a line either.
    const far = { ...layout.start };
    walkStep(layout, far, 500, -500);
    expect(blocked(layout, far.x, far.z)).toBe(false);
    const stuck = { ...layout.start };
    walkStep(layout, stuck, Number.NaN, 1);
    expect(stuck).toEqual({ x: layout.start.x, z: layout.start.z, yaw: 0 });
  });

  it("names the machine nearest a point on the floor", () => {
    const l = layout.lines[2];
    const m = l.machines[1];
    const near = nearestMachine(layout, mid(m).x, m.z1 + 1);
    expect(layout.lines[near.line].code).toBe("C");
    expect(layout.lines[near.line].machines[near.machine].id).toBe(m.id);
    expect(near.d).toBeCloseTo(1);
    // At the door, no machine is near.
    expect(nearestMachine(layout, layout.start.x, layout.start.z).d).toBeGreaterThan(3);
    expect(nearestMachine(layoutFactory([]), 0, 0).line).toBe(-1);
  });

  it("a cable drop comes down to every machine, inside its line's own footprint", () => {
    for (const l of layout.lines) {
      expect(l.drops.length).toBe(l.machines.filter((m) => m.x1 - m.x0 >= 0.9).length);
      for (const d of l.drops) {
        expect(d.x).toBeGreaterThan(l.box.x0);
        expect(d.x).toBeLessThan(l.box.x1);
        expect(d.z).toBeGreaterThan(l.box.z0);
        expect(d.z).toBeLessThan(l.box.z1);
      }
    }
  });
});

describe("the factory hall for other plants", () => {
  it("a line with no machines is left out and named", () => {
    const layout = layoutFactory([THREE_LINES[0], { code: "EMPTY", machines: [] }, THREE_LINES[2]]);
    expect(layout.lines.map((l) => l.code)).toEqual(["A", "C"]);
    expect(layout.empty).toEqual(["EMPTY"]);
    // Each placed line still knows which line of the list it is.
    expect(layout.lines.map((l) => l.source)).toEqual([0, 2]);
  });

  it("one short line stands in a hall that is not a closet", () => {
    const layout = layoutFactory([line("ONE", [1.2, 1, 1.4])]);
    const { hall } = layout;
    expect(hall.x1 - hall.x0).toBeGreaterThanOrEqual(MIN_HALL.w);
    expect(hall.z1 - hall.z0).toBeGreaterThanOrEqual(MIN_HALL.d);
    expect(inside(layout.lines[0].box, hall, 1.5)).toBe(true);
    expect(blocked(layout, layout.start.x, layout.start.z)).toBe(false);
    const can = reachable(layout);
    expect(can(mid(layout.lines[0].walkway).x, mid(layout.lines[0].walkway).z)).toBe(true);
    expect(can(mid(layout.lines[0].box).x, layout.lines[0].box.z0 - 0.75)).toBe(true);
  });

  it("five lines of different lengths lay out, the hall growing with them", () => {
    const five = [line("L1", [1, 2, 6]), line("L2", [1.2, 1.2, 1.2, 1.2, 6, 1.2, 4], 2.6, { links: true }), line("L3", [3]), line("L4", [1, 1, 1, 1, 1, 1, 1, 1], 1.4), line("L5", [1.5, 5.5, 1], 3)];
    const layout = layoutFactory(five);
    const three = layoutFactory(THREE_LINES);
    expect(layout.lines).toHaveLength(5);
    expect(layout.hall.z1 - layout.hall.z0).toBeGreaterThan(three.hall.z1 - three.hall.z0);
    for (let i = 0; i < 5; i++) {
      expect(inside(layout.lines[i].box, layout.hall, 1.5)).toBe(true);
      for (let j = i + 1; j < 5; j++) expect(overlap(layout.lines[i].lane, layout.lines[j].lane)).toBe(false);
      if (i) expect(layout.lines[i].box.z0 - layout.lines[i - 1].box.z1).toBeGreaterThanOrEqual(FRONT_AISLE + BACK_CLEAR - 1e-9);
      expect(Math.min(...layout.lines[i].machines.map((m) => m.x0))).toBeCloseTo(0);
    }
    // The longest line still has the end aisle past it.
    expect(layout.endAisle.x0).toBeGreaterThan(Math.max(...layout.lines.map((l) => l.lane.x1)));
    const can = reachable(layout);
    for (const l of layout.lines) expect(can(mid(l.walkway).x, mid(l.walkway).z), l.code).toBe(true);
  });

  it("a conveyor leading into the first machine reaches back, and the hall makes room for it", () => {
    const lead: LineFootprint = { code: "LEAD", machines: [{ id: "m", x0: 1.3, x1: 3, z0: -0.8, z1: 0.9 }], links: [{ x0: 0, x1: 1.2, z0: -0.5, z1: 0.3 }] };
    const layout = layoutFactory([lead, THREE_LINES[0]]);
    expect(layout.lines[0].machines[0].x0).toBeCloseTo(0);
    expect(layout.lines[0].links[0].x0).toBeCloseTo(-1.3);
    expect(layout.mainAisle.x1).toBeLessThan(layout.lines[0].lane.x0);
  });

  it("no lines at all: still a hall of the least size to stand in", () => {
    const layout = layoutFactory([]);
    expect(layout.lines).toEqual([]);
    expect(layout.hall.x1 - layout.hall.x0).toBeGreaterThanOrEqual(MIN_HALL.w);
    expect(blocked(layout, layout.start.x, layout.start.z)).toBe(false);
  });
});

describe("fitting a camera to the hall", () => {
  const box: Box = { x0: -6.4, x1: 20, y0: 0, y1: 8, z0: -2, z1: 19 };
  const target = [6.8, 1, 8.5] as const;
  const len = Math.hypot(-0.4, 0.62, 0.8);
  const dir = [-0.4 / len, 0.62 / len, 0.8 / len] as const;

  /** Where a corner lands on screen (−1 … 1 each way) for a camera d from the target along dir. */
  function onScreen(d: number, vfov: number, aspect: number) {
    const rl = Math.hypot(dir[2], dir[0]);
    const right = [dir[2] / rl, 0, -dir[0] / rl];
    const up = [dir[1] * right[2] - dir[2] * right[1], dir[2] * right[0] - dir[0] * right[2], dir[0] * right[1] - dir[1] * right[0]];
    const tv = Math.tan((vfov * Math.PI) / 360);
    const out: [number, number][] = [];
    for (let i = 0; i < 8; i++) {
      const p = [(i & 1 ? box.x1 : box.x0) - target[0] - dir[0] * d, (i & 2 ? box.y1 : box.y0) - target[1] - dir[1] * d, (i & 4 ? box.z1 : box.z0) - target[2] - dir[2] * d];
      const depth = -(p[0] * dir[0] + p[1] * dir[1] + p[2] * dir[2]);
      expect(depth).toBeGreaterThan(0);
      out.push([(p[0] * right[0] + p[1] * right[1] + p[2] * right[2]) / (depth * tv * aspect), (p[0] * up[0] + p[1] * up[1] + p[2] * up[2]) / (depth * tv)]);
    }
    return out;
  }

  it.each([
    ["a wide panel", 2.2],
    ["a square one", 1],
    ["a phone held upright", 0.5],
  ])("every corner of the hall is in view on %s, and the view is filled", (_name, aspect) => {
    const d = fitDistance(box, target, dir, 36, aspect);
    const pts = onScreen(d, 36, aspect);
    for (const [x, y] of pts) {
      expect(Math.abs(x)).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.abs(y)).toBeLessThanOrEqual(1 + 1e-9);
    }
    // Fitted, not merely far away: one corner touches an edge.
    expect(Math.max(...pts.flatMap(([x, y]) => [Math.abs(x), Math.abs(y)]))).toBeCloseTo(1);
  });

  it("a narrower panel needs the camera further back", () => {
    expect(fitDistance(box, target, dir, 36, 0.5)).toBeGreaterThan(fitDistance(box, target, dir, 36, 2.2));
  });
});
