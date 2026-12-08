import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildFactory, type FactoryLineIn } from "@/components/ops/factory-scene";
import { buildLine, type Machine3D } from "@/components/ops/line-scene";
import { blocked } from "@/lib/ops/factory-layout";
import { machineCard } from "@/lib/ops/machine-card";
import { LINES as PLANT } from "../../prisma/seed-data/factory";

/**
 * The whole factory's 3D scene: lines built as the Lines view builds them, stood in the hall the layout gives. No
 * canvas here, so signs are plain boards. Made-up machines (none we have a real model of).
 */

const machine = (line: string, position: number, type: string, short: string): Machine3D => ({ id: `${line}-${position}`, type, vendor: "Acme", short, model: `Model ${position}`, color: "#888888", position });
const made = (code: string, running: boolean, types: [string, string][]): FactoryLineIn => ({ code, name: `Made-up ${code}`, running, machines: types.map(([type, short], i) => machine(code, i + 1, type, short)) });

const LINES: FactoryLineIn[] = [
  made("X1", true, [["STENCIL_PRINTER", "Stencil printer"], ["SPI", "SPI"], ["PICK_AND_PLACE", "Pick & place"], ["REFLOW_OVEN", "Reflow oven"], ["AOI", "AOI"]]),
  made("X2", false, [["STENCIL_PRINTER", "Stencil printer"], ["PICK_AND_PLACE", "Pick & place"], ["REFLOW_OVEN", "Reflow oven"]]),
  made("X3", false, [["WAVE_SOLDER", "Wave solder"], ["ICT", "ICT"]]),
];

describe("the factory hall in 3D", () => {
  it("stands every line's machines in the hall, where the layout says", () => {
    const f = buildFactory(LINES);
    expect(f.skipped).toEqual([]);
    expect(f.lines.map((l) => l.code)).toEqual(["X1", "X2", "X3"]);
    expect(f.units).toHaveLength(10);
    const { hall } = f.layout;
    f.root.updateMatrixWorld(true);
    const at = new THREE.Vector3();
    for (const u of f.units) {
      // The drawn machine stands on its footprint, inside the walls, on the floor.
      u.unit.group.getWorldPosition(at);
      expect(at.x).toBeGreaterThan(u.rect.x0 - 0.01);
      expect(at.x).toBeLessThan(u.rect.x1 + 0.01);
      expect(at.x).toBeGreaterThan(hall.x0 + 1.5);
      expect(at.x).toBeLessThan(hall.x1 - 1.5);
      expect(at.z).toBeGreaterThan(hall.z0 + 1.5);
      expect(at.z).toBeLessThan(hall.z1 - 1.5);
      expect(at.y).toBeCloseTo(0);
      expect(blocked(f.layout, u.x, u.z)).toBe(true);
      expect(f.lines[u.line].code).toBe(u.code);
    }
    // Every click target belongs to a machine of the hall.
    expect(f.targets.length).toBeGreaterThanOrEqual(f.units.length);
    f.owner.forEach((u) => expect(f.units).toContain(u));
    f.dispose();
  });

  it("the lines stand one behind the other with their first machines on one line", () => {
    const f = buildFactory(LINES);
    const starts = f.lines.map((l) => Math.min(...l.units.map((u) => u.rect.x0)));
    for (const x of starts) expect(x).toBeCloseTo(0);
    const boxes = f.lines.map((l) => l.placed.box);
    expect(boxes[0].z1).toBeLessThan(boxes[1].z0);
    expect(boxes[1].z1).toBeLessThan(boxes[2].z0);
    f.dispose();
  });

  it("a line whose build throws is left out and named; the hall and the other lines still stand", () => {
    const f = buildFactory(LINES, (machines, running) => {
      if (machines[0].id.startsWith("X2")) throw new Error("made-up failure");
      return buildLine(machines, running);
    });
    expect(f.skipped).toEqual(["X2"]);
    expect(f.lines.map((l) => l.code)).toEqual(["X1", "X3"]);
    expect(f.units).toHaveLength(7);
    expect(f.root.children.length).toBeGreaterThan(6);
    f.dispose();
  });

  it("a line with no machines is not built; with no lines at all there is still a hall", () => {
    const one = buildFactory([{ code: "E", name: "Empty", running: false, machines: [] }, LINES[1]]);
    expect(one.lines.map((l) => l.code)).toEqual(["X2"]);
    one.dispose();
    const none = buildFactory([]);
    expect(none.lines).toEqual([]);
    expect(none.units).toEqual([]);
    expect(none.root.children.length).toBeGreaterThan(5);
    none.dispose();
  });

  it("hides what stands between the eye and the hall, and what a plan does not show", () => {
    const f = buildFactory(LINES);
    const { hall } = f.layout;
    const PARTS = ["wall-back", "wall-front", "wall-left", "wall-right", "roof", "trusses", "hanging"];
    const hidden = () => PARTS.filter((name) => !f.root.getObjectByName(name)!.visible);
    // Walking inside: everything is drawn.
    f.show(new THREE.Vector3(f.layout.start.x, 1.6, f.layout.start.z), "walk");
    expect(hidden()).toEqual([]);
    // From outside the front and the entry end: those two walls go.
    f.show(new THREE.Vector3(hall.x0 - 10, 20, hall.z1 + 20), "overview");
    expect(hidden()).toEqual(["wall-front", "wall-left", "roof"]);
    // From behind the far end: the other two.
    f.show(new THREE.Vector3(hall.x1 + 10, 20, hall.z0 - 20), "overview");
    expect(hidden()).toEqual(["wall-back", "wall-right", "roof"]);
    // Turned and zoomed in under the roof: it is there again.
    f.show(new THREE.Vector3((hall.x0 + hall.x1) / 2, 3, (hall.z0 + hall.z1) / 2), "overview");
    expect(hidden()).toEqual([]);
    // The plan: what hangs overhead goes, the four walls stay as the hall's outline.
    f.show(new THREE.Vector3((hall.x0 + hall.x1) / 2, 80, (hall.z0 + hall.z1) / 2), "plan");
    expect(hidden()).toEqual(["roof", "trusses", "hanging"]);
    f.dispose();
  });

  it("the hall is a handful of merged meshes, not one per part", () => {
    const f = buildFactory([]);
    let meshes = 0;
    f.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes++;
    });
    // Floor, four walls, the roof and what hangs: one mesh per material each, and the signs.
    expect(meshes).toBeLessThan(90);
    f.dispose();
  });

  it("marks the selected machine on the floor under it", () => {
    const f = buildFactory(LINES);
    const u = f.units[6];
    const mark = f.root.getObjectByName("mark")!;
    expect(mark.visible).toBe(false);
    f.mark(u);
    expect(mark.visible).toBe(true);
    expect(mark.position.x).toBeCloseTo(u.x);
    expect(mark.position.z).toBeCloseTo(u.z);
    // As wide as the machine, a little deeper, just off the floor.
    expect(mark.scale.x).toBeGreaterThanOrEqual(u.rect.x1 - u.rect.x0);
    expect(mark.scale.y).toBeGreaterThan(u.rect.z1 - u.rect.z0);
    expect(mark.position.y).toBeLessThan(0.05);
    f.mark(null);
    expect(mark.visible).toBe(false);
    f.dispose();
  });
});

/** Our own lines, as real machines: the kit seals each machine, and the hall merges a line's still parts across its machines. */
describe("the factory hall with our real machines", () => {
  const ours: FactoryLineIn[] = PLANT.map((l) => ({
    code: l.code,
    name: l.name,
    running: true,
    machines: l.machines.map((m, i) => machineCard({ id: `${l.code}-${i + 1}`, type: m.type, vendor: m.vendor, model: m.model, position: i + 1, specs: m.specs ?? null })).map((c) => ({ id: c.id, type: c.type, vendor: c.vendor, short: c.short, model: c.model, color: c.color, position: c.position })),
  }));
  /** Meshes and triangles that would be drawn. */
  const drawn = (o: THREE.Object3D) => {
    let meshes = 0, triangles = 0;
    o.updateWorldMatrix(true, true);
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh) return;
      for (let p: THREE.Object3D | null = c; p; p = p.parent) if (!p.visible) return;
      meshes++;
      triangles += (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute("position").count) / 3;
    });
    return { meshes, triangles };
  };

  it("draws every triangle of every line with far fewer meshes, and keeps what moves with its machine", () => {
    const apart = ours.map((l) => buildLine(l.machines, l.running));
    const f = buildFactory(ours);
    expect(f.skipped).toEqual([]);
    f.lines.forEach((l, i) => {
      const before = drawn(apart[i].root), after = drawn(l.scene.root);
      expect(after.triangles, l.code).toBe(before.triangles);
      expect(after.meshes, l.code).toBeLessThan(before.meshes * 0.65);
      for (const u of l.units) {
        // The lamps and whatever a machine moves are still its own, and still shown.
        for (const lamp of u.unit.lamps) expect(lamp.visible).toBe(true);
        let moving = 0;
        u.unit.group.traverse((c) => {
          if (c.userData.moving) {
            moving++;
            expect(c.parent).not.toBe(l.scene.root);
          }
        });
        if (u.unit.m.type === "PICK_AND_PLACE") expect(moving).toBeGreaterThan(0);
        // Running it still works.
        u.unit.update(1.5, true, 1.5);
      }
    });
    // The link conveyors between machines were measured before their parts were merged: a walker cannot pass through them.
    for (const l of f.layout.lines) {
      expect(l.links.length, l.code).toBeGreaterThan(0);
      for (const k of l.links) expect(blocked(f.layout, (k.x0 + k.x1) / 2, (k.z0 + k.z1) / 2)).toBe(true);
    }
    apart.forEach((a) => a.dispose());
    f.dispose();
    // Six lines of real machines are built here: slow on a busy machine.
  }, 60_000);
});
