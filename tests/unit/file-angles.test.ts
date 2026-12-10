import { describe, expect, it } from "vitest";
import type { CopperPad } from "@/lib/board/copper-pads";
import { applyAngle, readCopper, readFileAngles, turnToPins, type PinsAt, type SnapIn, type Snapped } from "@/lib/board/placement-snap";
import { placedNotes } from "@/server/placement-align";
import { anglesNote, filedAt, readAngle } from "@/lib/board/placed-note";

/**
 * Phase 86: which way round a part is drawn, and where, against what its placement file says. A file's point is often
 * the footprint's origin (pin 1 of a leaded part), its angle is in its CAD library's frame, and a bottom side may be
 * mirrored about the other axis. The board's own signs decide; the file's angle keeps the half-turn when there are
 * none. All made-up boards.
 */
const hole = (x: number, y: number, extra: Partial<CopperPad> = {}): CopperPad => ({ x, y, w: 1.8, h: 1.8, shape: "round", hole: 0.9, ...extra });
const smd = (x: number, y: number, w = 1, h = 1.2): CopperPad => ({ x, y, w, h, shape: "rect", hole: 0 });
const on = (refDes: string, x: number, y: number, rotation: number, land: CopperPad[]): Snapped => ({ refDes, x, y, rotation, how: "pads", moved: 0, turned: false, copper: readCopper(land, (rotation * Math.PI) / 180), land });
const filed = (refDes: string, x: number, y: number, rotation = 0, side: "TOP" | "BOTTOM" = "TOP"): SnapIn => ({ refDes, x, y, rotation, side });
/** Two leads a set pitch apart, pin 1 at the body's −x end (as the viewer draws every two-pin body). */
const twoLeads = (pitch: number, key = "electrolytic"): PinsAt => () => ({ pins: [{ x: -pitch / 2, y: 0 }, { x: pitch / 2, y: 0 }], key });
/** Where the viewer puts a part's pin 1 (its first pin), seen from above. */
const pinOne = (s: Snapped, pins: { x: number; y: number }[], side: "TOP" | "BOTTOM" = "TOP") => {
  const q = pins[0];
  const [x, y, a] = side === "BOTTOM" ? [q.x, -q.y, (-s.rotation * Math.PI) / 180] : [q.x, q.y, (s.rotation * Math.PI) / 180];
  return { x: s.x + x * Math.cos(a) - y * Math.sin(a), y: s.y + x * Math.sin(a) + y * Math.cos(a) };
};
const near = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y) < 0.4;

describe("pin 1 where the board shows it, the half-turn kept where it shows nothing (Phase 86)", () => {
  it("turns a can that already seats when its square pad is at the other end", () => {
    // Both leads in holes at the file's angle — but pin 1 (the + lead) would sit on the round hole.
    const land = [hole(7.5, 10, { shape: "rect" }), hole(12.5, 10)];
    const [c] = turnToPins([on("C1", 10, 10, 180, land)], [filed("C1", 10, 10, 180)], twoLeads(5));
    expect(c).toMatchObject({ rotation: 0, by: "pin-1 pad", x: 10, y: 10 });
    expect(near(pinOne(c, twoLeads(5)("C1", null)!.pins), land[0])).toBe(true);
  });

  it("leaves a seated part alone when nothing on the board says which way round", () => {
    const land = [hole(7.5, 10), hole(12.5, 10)];
    const part = on("D1", 10, 10, 180, land);
    expect(turnToPins([part], [filed("D1", 10, 10, 180)], twoLeads(5, "axial"))[0]).toBe(part);
  });

  it("turns a seated part by a polarity mark the silkscreen reading read", () => {
    const land = [hole(7.5, 10), hole(12.5, 10)];
    const [d] = turnToPins([on("D2", 10, 10, 180, land)], [filed("D2", 10, 10, 180)], twoLeads(5, "axial"), new Map([["D2", 0]]));
    expect(d).toMatchObject({ rotation: 0, by: "silkscreen" });
  });

  it("puts pin 1 on the pad the file's own point stands on, when the file gives pin 1", () => {
    // A moulded diode on two equal pads, its file point on the right-hand pad: that pad is its origin, pin 1.
    const land = [smd(8.8, 10), smd(11.2, 10)];
    const pin1At = new Map([["D3", { x: 11.2, y: 10 }]]);
    const [d] = turnToPins([on("D3", 10, 10, 0, land)], [filed("D3", 11.2, 10, 0)], twoLeads(2.4, "molded"), new Map(), { pin1At });
    expect(d).toMatchObject({ rotation: 180, by: "file pin 1" });
    expect(near(pinOne(d, [{ x: -1.2, y: 0 }]), land[1])).toBe(true);
    // A point at the land's middle is a centroid, not pin 1: nothing to go by, the file's angle stands.
    const mid = new Map([["D4", { x: 10, y: 10 }]]);
    const part = on("D4", 10, 10, 0, land);
    expect(turnToPins([part], [filed("D4", 10, 10, 0)], twoLeads(2.4, "molded"), new Map(), { pin1At: mid })[0]).toBe(part);
  });

  it("lets the square pad outrank the file's point", () => {
    const land = [hole(7.5, 10, { shape: "rect" }), hole(12.5, 10)];
    const pin1At = new Map([["C2", { x: 12.5, y: 10 }]]);
    const [c] = turnToPins([on("C2", 10, 10, 180, land)], [filed("C2", 12.5, 10, 180)], twoLeads(5), new Map(), { pin1At });
    expect(c).toMatchObject({ rotation: 0, by: "pin-1 pad" });
  });
});

describe("how a file writes its bottom side's angles, from its own pin-1 points (Phase 86)", () => {
  // Top: leaded parts whose file point is pin 1 at the −x end of the body, at the file's own angle — as the viewer means it.
  const angles = [0, 90, 180, 270, 0, 90];
  const topParts = angles.map((a, i) => {
    const r = (a * Math.PI) / 180;
    const [cx, cy] = [20 * i + 10, 10];
    const pin1 = { x: cx - 2.5 * Math.cos(r), y: cy - 2.5 * Math.sin(r) };
    const pin2 = { x: cx + 2.5 * Math.cos(r), y: cy + 2.5 * Math.sin(r) };
    return { s: on(`C${i + 1}`, cx, cy, a, [hole(pin1.x, pin1.y), hole(pin2.x, pin2.y)]), f: filed(`C${i + 1}`, pin1.x, pin1.y, a) };
  });
  /** Bottom diodes whose file point is pin 1, the angle written by a tool that mirrors the other way (`shift` 180) or the viewer's way (0). */
  const bottom = (shift: number, list = angles) =>
    list.map((a, i) => {
      // The viewer's angle for the way the part really lies, and the number the file writes for it.
      const drawn = a, written = applyAngle("as-is", a + shift);
      const r = ((180 - drawn) * Math.PI) / 180; // where the viewer puts pin 1 of a bottom part drawn at `drawn`
      const [cx, cy] = [20 * i + 10, 60];
      const pin1 = { x: cx + 1.2 * Math.cos(r), y: cy + 1.2 * Math.sin(r) };
      const pin2 = { x: cx - 1.2 * Math.cos(r), y: cy - 1.2 * Math.sin(r) };
      return { s: on(`D${i + 1}`, cx, cy, written, [smd(pin1.x, pin1.y), smd(pin2.x, pin2.y)]), f: filed(`D${i + 1}`, pin1.x, pin1.y, written, "BOTTOM") };
    });
  const read = (list: { s: Snapped; f: SnapIn }[]) => readFileAngles(list.map((p) => p.s), list.map((p) => p.f), { dx: 0, dy: 0 });

  it("reads a bottom side mirrored about the other axis a half-turn round", () => {
    const r = read([...topParts, ...bottom(180)]);
    expect(r).toMatchObject({ pin1: true, BOTTOM: "half" });
    expect(r.counts.BOTTOM).toEqual([6, 6]);
    expect(applyAngle(r.BOTTOM, 90)).toBe(270);
    expect(readAngle(r.BOTTOM, "BOTTOM", 90)).toBe(270);
    expect(readAngle(r.BOTTOM, "TOP", 90)).toBe(90);
  });

  it("keeps a bottom side written the viewer's way as it is", () => {
    expect(read([...topParts, ...bottom(0)])).toMatchObject({ pin1: true, BOTTOM: "as-is" });
  });

  it("changes nothing without the top's word that the points are pin 1", () => {
    // Bottom evidence alone: a half-turn there could be the library's zero, not the mirror.
    expect(read(bottom(180))).toMatchObject({ pin1: false, BOTTOM: "as-is" });
    // A top whose points are centroids (between the pads) says nothing either.
    const centred = topParts.map(({ s, f }) => ({ s, f: { ...f, x: s.x, y: s.y } }));
    expect(read([...centred, ...bottom(180)])).toMatchObject({ pin1: false, BOTTOM: "as-is" });
  });

  it("does not guess between readings that the evidence cannot tell apart", () => {
    // Every bottom pin-1 point at 0° / 180°: "a half-turn" and "turning the other way" answer alike for them — but not
    // for the bottom part at 90°, which has no point on a pad to tell.
    const oneAxis = bottom(180, [0, 180, 0, 180, 0, 180]);
    const other = { s: on("Q9", 300, 60, 90, [smd(300, 59), smd(300, 61)]), f: filed("Q9", 300, 60, 90, "BOTTOM") };
    expect(read([...topParts, ...oneAxis]).BOTTOM).toBe("half");
    expect(read([...topParts, ...oneAxis, other]).BOTTOM).toBe("as-is");
  });
});

describe("what the viewer says of a part drawn other than its file has it (Phase 86)", () => {
  it("says the file gives pin 1 and the part is drawn on its land's middle", () => {
    const land = [hole(0, 0), hole(5.08, 0)];
    const s: Snapped = { refDes: "D5", x: 2.54, y: 0, rotation: 0, how: "pads", moved: 2.54, turned: false, copper: null, land };
    const notes = placedNotes([s], [filed("D5", 0 - 100, 0 - 50, 0)], { dx: 100, dy: 50 });
    expect(notes).toEqual({ D5: { point: "pin" } });
    const at = filedAt({ x: 2.54, y: 0, rotation: 0, side: "TOP", cadX: -100, cadY: -50, cadRotation: 0, snap: "pads" }, { registration: { dx: 100, dy: 50 }, note: notes.D5 });
    // Both in the file's own frame: what the file says, and where it is drawn.
    expect(at).toMatchObject({ fileX: -100, fileY: -50, x: -97.46, y: -50, rotation: 0, fileRotation: 0 });
    expect(at?.note).toMatch(/file gives pin 1 here .* drawn at the middle of its land, 2\.54 mm away/);
  });

  it("says when the copper turned a part from the file's angle, and when the point is the footprint's origin", () => {
    const land = [hole(0, 0, { shape: "rect" }), hole(2.54, 0), hole(5.08, 0)];
    const s: Snapped = { refDes: "P1", x: 2.54, y: 0, rotation: 180, how: "pads", moved: 5.7, turned: true, by: "pin-1 pad", copper: null, land };
    const notes = placedNotes([s], [filed("P1", 7.62, 2.54, 0)], { dx: 0, dy: 0 });
    expect(notes.P1).toEqual({ point: "origin", turn: "pin-1 pad" });
    const at = filedAt({ x: 2.54, y: 0, rotation: 180, side: "TOP", cadX: 7.62, cadY: 2.54, cadRotation: 0, snap: "pads" }, { registration: { dx: 0, dy: 0 }, note: notes.P1 });
    expect(at?.note).toMatch(/footprint's own origin/);
    expect(at?.note).toMatch(/Turned 180° from the file's angle: the square pad is pin 1 — the copper and the file disagree/);
    // Drawn where the file has it, the way the file has it: nothing to say.
    expect(placedNotes([{ ...s, x: 7.62, y: 2.54, rotation: 0, by: undefined }], [filed("P1", 7.62, 2.54, 0)], { dx: 0, dy: 0 })).toEqual({});
  });

  it("says a bottom side's angle is read the other way round, and that a file gave no angles", () => {
    const at = filedAt({ x: 10, y: 10, rotation: 270, side: "BOTTOM", cadX: 10, cadY: 10, cadRotation: 90, snap: "pads" }, { registration: { dx: 0, dy: 0 }, angles: { BOTTOM: "half", pin1: true, none: false } });
    expect(at?.note).toMatch(/bottom side mirrored the other way.* its 90° is 270° here — the same way round/);
    // Not "turned": 270° is the file's 90° as the side is read.
    expect(at?.note).not.toMatch(/Turned/);
    expect(anglesNote({ BOTTOM: "as-is", pin1: false, none: true })).toMatch(/gave no angles/);
    expect(anglesNote({ BOTTOM: "half", pin1: true, none: false, counts: { TOP: [9, 9], BOTTOM: [6, 6] } })).toMatch(/6 of 6 parts .* a half-turn round/);
    expect(anglesNote({ BOTTOM: "as-is", pin1: true, none: false })).toBeNull();
  });
});
