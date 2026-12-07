import { describe, expect, it } from "vitest";
import type { CopperPad } from "@/lib/board/copper-pads";
import { readCopper, turnToPins, type PinsAt, type SnapIn, type Snapped } from "@/lib/board/placement-snap";
import { drawnBody } from "@/lib/board/drawn-body";
import { pinsOf } from "@/lib/board/lands";

/**
 * Phase 80: a placement file's rotation is in its CAD library's frame. A part set on its land is turned until the
 * pins of the body the viewer draws stand on the land's pads. All made-up boards.
 */
const hole = (x: number, y: number, extra: Partial<CopperPad> = {}): CopperPad => ({ x, y, w: 1.8, h: 1.8, shape: "round", hole: 0.9, ...extra });
const smd = (x: number, y: number, w: number, h: number): CopperPad => ({ x, y, w, h, shape: "rect", hole: 0 });
const on = (refDes: string, x: number, y: number, rotation: number, land: CopperPad[]): Snapped => ({ refDes, x, y, rotation, how: "pads", moved: 0, turned: false, copper: readCopper(land, (rotation * Math.PI) / 180), land });
const filed = (refDes: string, x: number, y: number, rotation = 0, side: "TOP" | "BOTTOM" = "TOP"): SnapIn => ({ refDes, x, y, rotation, side });
/** Two leads a set pitch apart along the body, whatever the copper. */
const twoLeads = (pitch: number, key = "electrolytic"): PinsAt => () => ({ pins: [{ x: -pitch / 2, y: 0 }, { x: pitch / 2, y: 0 }], key });
/** Two leads bent to the holes, as an axial part's are: the pitch the land reads as along the part. */
const bentLeads: PinsAt = (_ref, copper) => {
  const pitch = Number(copper?.label.match(/^1×2 through-hole, (\d+(?:\.\d+)?) mm/)?.[1] ?? 10);
  return { pins: [{ x: -pitch / 2, y: 0 }, { x: pitch / 2, y: 0 }], key: "axial" };
};
/** Where a part's pins come to lie, as the viewer lays them (a bottom part seen through the board). */
const laid = (s: Snapped, pins: { x: number; y: number }[], side: "TOP" | "BOTTOM" = "TOP") =>
  pins.map((q) => {
    const [x, y, a] = side === "BOTTOM" ? [q.x, -q.y, (-s.rotation * Math.PI) / 180] : [q.x, q.y, (s.rotation * Math.PI) / 180];
    return { x: s.x + x * Math.cos(a) - y * Math.sin(a), y: s.y + x * Math.sin(a) + y * Math.cos(a) };
  });
const allOn = (pts: { x: number; y: number }[], land: CopperPad[]) => pts.every((p) => land.some((q) => Math.abs(p.x - q.x) <= q.w / 2 + 0.35 && Math.abs(p.y - q.y) <= q.h / 2 + 0.35));

describe("a filed part turned until its own pins stand on its land (Phase 80)", () => {
  const upright = [hole(10, 7.5), hole(10, 12.5)];

  it("turns a radial can a quarter turn when its two holes lie across the file's angle", () => {
    const [c] = turnToPins([on("C1", 10, 10, 0, upright)], [filed("C1", 10, 10)], twoLeads(5));
    expect(c).toMatchObject({ x: 10, y: 10, rotation: 90, turned: true });
    // Its copper is read along its new length: the two holes are now along it, not across it.
    expect(c.copper).toMatchObject({ pads: 2, length: 6.8, width: 1.8 });
    expect(allOn(laid(c, [{ x: -2.5, y: 0 }, { x: 2.5, y: 0 }]), upright)).toBe(true);
  });

  it("turns an SOIC whose rows the file's zero lays across the pads", () => {
    const land = [-1.905, -0.635, 0.635, 1.905].flatMap((y) => [smd(-2.7, y, 1.5, 0.6), smd(2.7, y, 1.5, 0.6)]);
    const pins = [-1.905, -0.635, 0.635, 1.905].flatMap((x) => [{ x, y: -2.7 }, { x, y: 2.7 }]);
    const [u] = turnToPins([on("U1", 0, 0, 0, land)], [filed("U1", 0, 0)], () => ({ pins, key: "gullwing" }));
    expect(u.rotation % 180).toBe(90);
    expect(allOn(laid(u, pins), land)).toBe(true);
    // A part a bottom-side file places is seen through the board: the same land, the same answer.
    const [b] = turnToPins([on("U2", 0, 0, 0, land)], [filed("U2", 0, 0, 0, "BOTTOM")], () => ({ pins, key: "gullwing" }));
    expect(allOn(laid(b, pins, "BOTTOM"), land)).toBe(true);
  });

  it("leaves a part that stands on its pads, and one no turn would seat", () => {
    const level = [hole(7.5, 10), hole(12.5, 10)];
    const good = on("C2", 10, 10, 0, level);
    expect(turnToPins([good], [filed("C2", 10, 10)], twoLeads(5))[0]).toBe(good);
    // Leads 10 mm apart on holes 5 mm apart: the land is another part's, and stays a fault to see.
    const wrong = on("C3", 10, 10, 0, upright);
    expect(turnToPins([wrong], [filed("C3", 10, 10)], twoLeads(10))[0]).toBe(wrong);
    // On no land, or on one pad: nothing to turn to.
    const kept: Snapped = { refDes: "C4", x: 1, y: 1, rotation: 0, how: "kept", moved: 0, turned: false, copper: null };
    expect(turnToPins([kept], [filed("C4", 1, 1)], twoLeads(5))[0]).toBe(kept);
  });

  it("puts pin 1 on the one square pad among round ones", () => {
    // Either quarter turn seats two leads; the square pad is at the top, so the first pin goes there.
    const land = [hole(10, 7.5), hole(10, 12.5, { shape: "rect" })];
    expect(turnToPins([on("C5", 10, 10, 0, land)], [filed("C5", 10, 10)], twoLeads(5))[0].rotation).toBe(270);
    const other = [hole(10, 7.5, { shape: "rect" }), hole(10, 12.5)];
    expect(turnToPins([on("C6", 10, 10, 0, other)], [filed("C6", 10, 10)], twoLeads(5))[0].rotation).toBe(90);
  });

  it("takes the way round the silkscreen reading set the part when the pads do not say", () => {
    expect(turnToPins([on("C7", 10, 10, 0, upright)], [filed("C7", 10, 10)], twoLeads(5), new Map([["C7", 270]]))[0].rotation).toBe(270);
    // A hint no turn agrees with decides nothing: the turn nearest the file's angle, anticlockwise first.
    expect(turnToPins([on("C8", 10, 10, 0, upright)], [filed("C8", 10, 10)], twoLeads(5), new Map([["C8", 45]]))[0].rotation).toBe(90);
  });

  it("turns parts drawn alike the way the board's signs turned the others", () => {
    // One footprint, one library zero: the can with a square pad says a quarter turn clockwise for this body.
    const marked = [hole(30, 7.5), hole(30, 12.5, { shape: "rect" })];
    const out = turnToPins([on("C9", 10, 10, 0, upright), on("C10", 30, 10, 0, marked)], [filed("C9", 10, 10), filed("C10", 30, 10)], twoLeads(5));
    expect(out.map((s) => s.rotation)).toEqual([270, 270]);
    // Another body is not led by it.
    const mixed = turnToPins([on("R9", 10, 10, 0, upright), on("C10", 30, 10, 0, marked)], [filed("R9", 10, 10), filed("C10", 30, 10)], (ref, cu) => twoLeads(5, ref.startsWith("R") ? "axial" : "electrolytic")(ref, cu));
    expect(mixed.map((s) => s.rotation)).toEqual([90, 270]);
  });

  it("lays a two-lead part along two holes set at an angle", () => {
    const askew = [hole(10, 10), hole(13, 13)];
    const [r] = turnToPins([on("R1", 11.5, 11.5, 0, askew)], [filed("R1", 11.5, 11.5)], bentLeads);
    expect(r.rotation).toBe(45);
    // Read along the holes they are one row, and the row has a pitch the leads are bent to.
    expect(r.copper?.label).toBe("1×2 through-hole, 4.24 mm");
    expect(allOn(laid(r, [{ x: -2.12, y: 0 }, { x: 2.12, y: 0 }]), askew)).toBe(true);
    // Underneath, the part's frame turns the other way.
    const [b] = turnToPins([on("R2", 11.5, 11.5, 0, askew)], [filed("R2", 11.5, 11.5, 0, "BOTTOM")], bentLeads);
    expect(b.rotation).toBe(315);
    expect(allOn(laid(b, [{ x: -2.12, y: 0 }, { x: 2.12, y: 0 }], "BOTTOM"), askew)).toBe(true);
  });

  it("moves a part along a land drawn for two lead spacings until both leads are in holes", () => {
    const land = [hole(0, 0), hole(7.62, 0), hole(10.16, 0)];
    const [r] = turnToPins([on("R3", 5.08, 0, 0, land)], [filed("R3", 5.08, 0)], twoLeads(7.62, "axial"));
    expect(r).toMatchObject({ x: 3.81, y: 0, rotation: 0, turned: false });
  });
});

describe("the body the viewer draws, and what the aligner turns (Phase 80)", () => {
  const packages = [{ name: "0805", family: "CHIP", lengthMm: 2, widthMm: 1.25, heightMm: 0.5, pinCount: 2, pitchMm: null }];
  const line = (rawMpn: string, rawDescription: string) => ({ rawMpn, rawDescription, rawPackage: null, part: null });
  const copper = (label: string, length: number, width: number, pads: number) => ({ label, length, width, pads });
  const draw = (ref: string, l: ReturnType<typeof line> | null, cu: ReturnType<typeof copper> | null, file: { pins?: number; mount?: string } | null = null) => drawnBody({ ref, pkg: null, line: l, footprint: null, copper: cu, packages, file });

  it("draws the described part on a land that can be its own", () => {
    const b = draw("Q1", line("ABC530", "ABC 530N N-CHANNEL MOSFET TO 220"), copper("1×3 through-hole, 2.54 mm", 6.9, 1.8, 3), { pins: 3, mount: "THT" });
    expect([b.shape, b.pins, b.pitch]).toEqual(["to220", 3, 2.54]);
    expect(pinsOf(b).map((q) => q.x)).toEqual([-2.54, 0, 2.54]);
  });

  it("draws the land when the file's pin count or mounting contradicts the line's words", () => {
    // A resistor's line whose description slipped a row: "MOSFET TO220" on two surface pads.
    const chip = draw("R7", line("ABC0805X1003", "ABC 123 P-CHANNEL MOSFET TO220"), copper("0805", 3.2, 1.3, 2), { pins: 2, mount: "SMD" });
    expect([chip.kind, chip.length, chip.width]).toEqual(["chip", 2, 1.25]);
    // No word from the file, no contradiction: the line stands.
    expect(draw("R7", line("ABC0805X1003", "ABC 123 P-CHANNEL MOSFET TO220"), copper("0805", 3.2, 1.3, 2)).shape).toBe("to220");
    // A nine-pin strip described, eight small surface pads filed: a chip array's land, drawn its own size.
    const array = draw("RP1", line("", "4K7 9PIN SIP RESISTOR NETWORK"), copper("TSSOP-8 0.5 mm", 1.8, 1.6, 8), { pins: 8, mount: "SMD" });
    expect(array).toMatchObject({ noPins: true, length: 1.8, width: 1.6, pins: 8 });
    expect(pinsOf(array)).toEqual([]);
  });

  it("draws a part nothing describes the size of its land, with no pins invented", () => {
    const coil = draw("L9", line("WOUND-123", "CHOKE 3.3 mH (wound to drawing)"), copper("4 through-hole pads", 22.5, 8.5, 4), { pins: 4, mount: "THT" });
    expect(coil).toMatchObject({ noPins: true, length: 22.5, width: 8.5, pins: 4 });
    // A leaded part stands tall.
    expect(coil.height).toBeGreaterThanOrEqual(5);
    expect(pinsOf(coil)).toEqual([]);
    // On no land at all: a small block where the file puts it, still without pins.
    const lost = draw("X9", null, null, { pins: 2, mount: "SMD" });
    expect(lost).toMatchObject({ noPins: true, length: 3, width: 3 });
    expect(pinsOf(lost)).toEqual([]);
  });

  it("bends a TO-92's middle lead out where the holes are a triangle", () => {
    const words = line("ABC336", "ABC336 2.5V REFERENCE DIODE TO 92");
    // Read along its outer two leads: 5.08 mm apart, the middle one 2.54 mm out of the row, 1.65 mm pads.
    const bent = draw("D7", words, copper("3 through-hole pads, 5.08 mm", 6.73, 4.19, 3), { pins: 3, mount: "THT" });
    expect(bent).toMatchObject({ shape: "to92", pitch: 2.54, bend: 2.54 });
    expect(pinsOf(bent)).toEqual([{ x: -2.54, y: 0 }, { x: 0, y: 2.54 }, { x: 2.54, y: 0 }]);
    // In a row it stands as it is formed: 2.54 mm apart.
    expect(pinsOf(draw("D8", words, copper("1×3 through-hole, 2.54 mm", 6.73, 1.65, 3))).map((q) => q.x)).toEqual([-2.54, 0, 2.54]);
    // And on a triangle the aligner turns it the one way that seats all three.
    const land = [hole(0, -2.54), hole(2.54, 0), hole(0, 2.54)];
    const pinsAt: PinsAt = (ref, cu) => {
      const b = draw(ref, words, cu ? copper(cu.label, cu.length, cu.width, cu.pads) : null, { pins: 3, mount: "THT" });
      return { pins: pinsOf(b), key: b.shape ?? b.kind };
    };
    const [d] = turnToPins([on("D7", 1.27, 0, 0, land)], [filed("D7", 1.27, 0)], pinsAt);
    expect(d.rotation).toBe(270);
    expect(allOn(laid(d, pinsAt("D7", d.copper)!.pins), land)).toBe(true);
  });

  it("stands a two-lead TO-220 on its outer leads and widens a TO-247", () => {
    const words = line("ABC530", "ABC 530N N-CHANNEL MOSFET TO 220");
    const two = draw("D3", words, copper("1×2 through-hole, 5.08 mm", 6.9, 1.8, 2), { pins: 2, mount: "THT" });
    expect([two.shape, two.pins, two.pitch]).toEqual(["to220", 2, 5.08]);
    expect(pinsOf(two).map((q) => q.x)).toEqual([-2.54, 2.54]);
    const big = draw("Q3", words, copper("1×3 through-hole, 5.45 mm", 13.7, 2.8, 3), { pins: 3, mount: "THT" });
    expect([big.shape, big.pitch, big.length]).toEqual(["to220", 5.45, 15.9]);
  });

  it("forms a radial part's leads to holes they can reach, and no further", () => {
    const can = draw("C1", line("", "ELECT. CAP (R) 22MFD/35V"), copper("1×2 through-hole, 2 mm", 3.8, 1.8, 2));
    expect(can.shape).toBe("electrolytic");
    const reach = Math.max(can.length, can.width) + 2.5;
    const near = Math.round((reach - 0.5) * 100) / 100;
    expect(draw("C1", line("", "ELECT. CAP (R) 22MFD/35V"), copper(`1×2 through-hole, ${near} mm`, near + 1.8, 1.8, 2)).pitch).toBe(near);
    // Holes further apart than its leads can be formed to are another part's land: the can keeps its own pitch.
    expect(draw("C1", line("", "ELECT. CAP (R) 22MFD/35V"), copper("1×2 through-hole, 15 mm", 16.8, 1.8, 2)).pitch).toBe(can.pitch);
  });

  it("does not take a connector's few mounting pads for a contradiction", () => {
    const words = line("", "CONNECTOR HEADER 2.54MM 8 PIN");
    const plain = draw("J1", words, copper("8 pads", 20, 4, 8));
    const withTabs = draw("J1", words, copper("10 pads", 24, 4, 10), { pins: 10 });
    if (plain.kind === "connector") expect(withTabs.noPins).toBeUndefined();
  });
});
