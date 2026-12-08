import { describe, expect, it } from "vitest";
import type * as THREE from "three";
import { LINES } from "../../prisma/seed-data/factory";
import { buildStage, type LineStage, type StageInput } from "@/components/line/line-stage";
import { buildLine, type Machine3D } from "@/components/ops/line-scene";
import { findLook, lookFrame } from "@/knowledge/machine-looks";
import { REAL_GAP } from "@/lib/ops/line-layout";
import { simLine, type SimLine } from "@/lib/ops/sim-stations";
import { lineStations as stationsImpl } from "@/vendor/circuitflow/factoryLine.js";
import { LINE_LAYOUT } from "@/vendor/circuitflow/factoryModels.js";

/**
 * The stage of the BoM's SMT line view: our lines stand as their real machines at their real lengths, the line with
 * no machines of ours keeps circuitflow's generic ones, and a board always has a machine or a conveyor under it.
 */

const lineStations = stationsImpl as unknown as (line: SimLine | null) => StageInput[];
const ours = (code: string): SimLine => {
  const l = LINES.find((x) => x.code === code)!;
  return simLine({ code, name: l.name, machines: l.machines.map((m, i) => ({ ...m, position: i + 1, specs: m.specs ?? null })) })!;
};
const WIDTH = LINE_LAYOUT.width as Record<string, number>;

/** Everything a board rides over, in order: the stations and the conveyors outside them. */
function path(stage: LineStage): [number, number][] {
  const stations = Object.values(stage.stations).map((s): [number, number] => [s.left, s.right]);
  const between = stage.conveyors.filter(([a, b]) => !stations.some(([l, r]) => a >= l - 1e-6 && b <= r + 1e-6));
  return [...stations, ...between].sort((a, b) => a[0] - b[0]);
}

/** No two things overlap, and nothing is further from the next than two real machines stand apart. */
function unbroken(stage: LineStage, note: string) {
  const spans = path(stage);
  for (let i = 1; i < spans.length; i++) {
    const gap = spans[i][0] - spans[i - 1][1];
    expect(gap, `${note}: overlap after ${i - 1}`).toBeGreaterThanOrEqual(-1e-6);
    expect(gap, `${note}: gap after ${i - 1}`).toBeLessThanOrEqual(REAL_GAP + 1e-6);
  }
  // The last conveyor carries the board on to the unloader.
  expect(spans[spans.length - 1][1]).toBeGreaterThan(stage.x1);
  expect(stage.unload.x).toBeGreaterThan(spans[spans.length - 1][1]);
}

const shown = (o: THREE.Object3D) => {
  let n = 0;
  const visit = (c: THREE.Object3D) => {
    if (!c.visible) return;
    if ((c as THREE.Mesh).isMesh) n++;
    c.children.forEach(visit);
  };
  visit(o);
  return n;
};

describe("the SMT line view's stage", () => {
  // Building a whole line with its hall takes a second or two outside a browser.
  it.each(["L1", "L2", "L3"])("stands %s as its real machines, at their real lengths", { timeout: 30_000 }, (code) => {
    {
      const line = ours(code);
      const stage = buildStage(lineStations(line));
      expect(stage.ours, code).toBe(true);
      expect(Object.keys(stage.stations), code).toEqual(line.stations.map((s) => s.id));
      for (const st of line.stations) {
        const s = stage.stations[st.id];
        expect(s.units, `${code} ${st.id}`).toHaveLength(st.machines.length);
        const looks = st.machines.map((m) => findLook(m.type, m.vendor, m.model));
        expect(looks.every(Boolean), `${code} ${st.id} has a real model`).toBe(true);
        // One machine: the station is as long as its body, and a board stands in its middle.
        if (looks.length === 1) {
          expect(s.right - s.left, `${code} ${st.id}`).toBeCloseTo(lookFrame(looks[0]!).l, 6);
          expect(s.units[0].x).toBeCloseTo((s.left + s.right) / 2, 6);
        }
        for (const u of s.units) {
          expect(u.x).toBeGreaterThan(s.left);
          expect(u.x).toBeLessThan(s.right);
          expect(u.lamps).toHaveLength(3);
        }
      }
      // In flow order along the line, centred on the origin, between real rails.
      const xs = stage.units.map((u) => u.x);
      expect([...xs].sort((a, b) => a - b), code).toEqual(xs);
      expect(stage.x0, code).toBeCloseTo(-stage.x1, 6);
      expect(stage.board.d, code).toBeLessThan(0.26);
      unbroken(stage, code);
      stage.dispose();
    }
  });

  it.each(["L1", "L2", "L3"])("draws %s's own conveyors, each at its own length, and not as stations", { timeout: 30_000 }, (code) => {
    const line = ours(code);
    // The sheet's conveyors go with the station they stand before.
    const before = (id: string) => (line.stations.find((s) => s.id === id)?.before ?? []).map((m) => m.model);
    expect(before("spi")).toEqual(["0.6 m link conveyor"]);
    expect(before("reflow")).toEqual(["1 m link conveyor (inspection)"]);
    expect(before("aoi")).toEqual(["1 m cooling conveyor"]);
    const stage = buildStage(lineStations(line));
    try {
      const lengths = stage.conveyors.map(([a, b]) => Math.round((b - a) * 10) / 10);
      // Two conveyors a metre long (inspection, cooling) and the 0.6 m link after the printer.
      expect(lengths.filter((l) => l === 1)).toHaveLength(2);
      expect(lengths.filter((l) => l === 0.6).length).toBeGreaterThanOrEqual(1);
      expect(Object.keys(stage.stations).some((id) => id.startsWith("handling"))).toBe(false);
      unbroken(stage, code);
    } finally {
      stage.dispose();
    }
  });

  it("stands Line 2's two placers side by side as one station", { timeout: 30_000 }, () => {
    const stage = buildStage(lineStations(ours("L2")));
    const pnp = stage.stations.pnp;
    const body = lookFrame(findLook("PICK_AND_PLACE", "Yamaha", "YSM20R Z:LEX #1")!).l;
    expect(pnp.units).toHaveLength(2);
    expect(pnp.units[1].x - pnp.units[0].x).toBeGreaterThan(body);
    expect(pnp.right - pnp.left).toBeGreaterThan(2 * body);
    // A conveyor joins the two inside the station.
    expect(stage.conveyors.some(([a, b]) => a > pnp.units[0].x && b < pnp.units[1].x)).toBe(true);
    stage.dispose();
  });

  it("keeps the generic machine for a station we have no real model of, with a conveyor to it", { timeout: 30_000 }, () => {
    const line = ours("L2");
    const made = (id: "spi" | "xray", type: string) => ({ ...line.stations[1], id, short: id, machines: [{ type, vendor: "Acme", model: "Nine", label: "Nine" }] });
    const stations = line.stations.map((s) => (s.id === "spi" ? made("spi", "SPI") : s)).concat(made("xray", "XRAY"));
    const stage = buildStage(lineStations({ ...line, stations }));
    expect(stage.stations.spi.right - stage.stations.spi.left).toBeCloseTo(WIDTH.spi, 6);
    expect(stage.stations.xray.right - stage.stations.xray.left).toBeCloseTo(WIDTH.xray, 6);
    expect(stage.stations.printer.right - stage.stations.printer.left).toBeCloseTo(lookFrame(findLook("STENCIL_PRINTER", "MPM", "Momentum II 100")!).l, 6);
    unbroken(stage, "mixed");
    stage.dispose();
  });

  it("keeps circuitflow's generic line when no line of ours is given", { timeout: 30_000 }, () => {
    const stations = lineStations(null);
    const stage = buildStage(stations);
    expect(stage.ours).toBe(false);
    expect(stage.board).toEqual({ l: 0.8, d: 0.8, t: 0.03 });
    expect(stations.map((s) => s.id)).toEqual(["loader", "printer", "spi", "pnp", "reflow", "aoi", "xray"]);
    let x = stage.x0;
    for (const st of stations) {
      const s = stage.stations[st.id];
      expect(s.left, st.id).toBeCloseTo(x, 6);
      expect(s.right - s.left, st.id).toBeCloseTo(WIDTH[st.id], 6);
      expect(s.units).toHaveLength(1);
      expect(s.units[0].x, st.id).toBeCloseTo(s.left + WIDTH[st.id] / 2, 6);
      x = s.right + (LINE_LAYOUT.gap as number);
    }
    // A link between every two machines, and one on to the unloader.
    expect(stage.conveyors).toHaveLength(stations.length);
    for (const [a, b] of stage.conveyors.slice(0, -1)) expect(b - a).toBeCloseTo(LINE_LAYOUT.gap as number, 6);
    expect(stage.x0).toBeCloseTo(-stage.x1, 6);
    stage.dispose();
  });

  it("runs a real machine without a board of its own: the view carries its boards through", { timeout: 30_000 }, () => {
    for (const l of LINES) {
      const machines: Machine3D[] = l.machines.map((m, i) => ({ id: `${l.code}-${i}`, type: m.type, vendor: m.vendor, model: m.model, short: m.model, color: "", position: i + 1 }));
      const line = buildLine(machines, true);
      for (const u of line.units.filter((x) => x.real)) {
        // Three seconds into a board: it stands in the machine, being worked on.
        u.update(3, true, 3);
        const withBoard = shown(u.group);
        u.run(3, true, 3);
        expect(shown(u.group), `${l.code} ${u.m.vendor} ${u.m.model}`).toBeLessThan(withBoard);
      }
      line.dispose();
    }
  });
});
