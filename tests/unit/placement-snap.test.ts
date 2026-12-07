import { describe, expect, it } from "vitest";
import { flashesFromSvg, padsOfSide, pathPoints, type CopperPad } from "@/lib/board/copper-pads";
import { onLandOfItsPins, onPrintedLand, readCopper, registerPlacements, snapPlacements, type PrintedLand, type SnapIn, type Snapped } from "@/lib/board/placement-snap";
import { findFootprints } from "@/lib/board/footprints";
import { copperCheck } from "@/lib/board/footprint-match";
import { bodyFromFootprint } from "@/lib/board/find-parts";
import { bodyFromCopper } from "@/lib/board/bodies";

const pad = (x: number, y: number, w: number, h: number, extra: Partial<CopperPad> = {}): CopperPad => ({ x, y, w, h, shape: "rect", hole: 0, ...extra });

/** An 0402's two pads (1.0 mm apart) round a centre, along x or along y. */
const chip0402 = (cx: number, cy: number, vertical = false): CopperPad[] =>
  vertical ? [pad(cx, cy - 0.5, 0.6, 0.55), pad(cx, cy + 0.5, 0.6, 0.55)] : [pad(cx - 0.5, cy, 0.55, 0.6), pad(cx + 0.5, cy, 0.55, 0.6)];

/** A SOT-23: pins 1 and 2 on one side 1.9 mm apart, pin 3 opposite. */
const sot23 = (cx: number, cy: number): CopperPad[] => [pad(cx - 0.95, cy - 1.1, 0.6, 0.8), pad(cx + 0.95, cy - 1.1, 0.6, 0.8), pad(cx, cy + 1.1, 0.6, 0.8)];

/** A QFN with `n` pads a side at 0.5 mm and an exposed pad in the middle. */
const qfn = (cx: number, cy: number, n: number, ep = true): CopperPad[] => {
  const out: CopperPad[] = [];
  const half = ((n - 1) * 0.5) / 2;
  const edge = half + 0.9;
  for (let i = 0; i < n; i++) {
    const t = -half + i * 0.5;
    out.push(pad(cx + t, cy - edge, 0.25, 0.8), pad(cx + t, cy + edge, 0.25, 0.8), pad(cx - edge, cy + t, 0.8, 0.25), pad(cx + edge, cy + t, 0.8, 0.25));
  }
  if (ep) out.push(pad(cx, cy, 2.6, 2.6));
  return out;
};

const body0402 = { kind: "chip", length: 1, width: 0.5, pins: 2 };
const near = (a: number, b: number, tol = 0.02) => Math.abs(a - b) <= tol;

describe("copper pads from the layer drawings", () => {
  const svg = `<svg width="20mm" height="20mm" viewBox="0 0 20000 20000"><defs>
    <rect x="-300" y="-250" width="600" height="500" id="p_pad-10"/><circle cx="0" cy="0" r="300" id="p_pad-11"/>
    <polygon points="-400,-200 400,-200 400,200 -400,200" id="p_pad-12"/>
    <mask id="clear"><use xlink:href="#p_pad-11" x="9000" y="9000"/></mask></defs>
    <g><use xlink:href="#p_pad-10" x="1000" y="2000"/><use xlink:href="#p_pad-11" x="5000" y="5000"/><use xlink:href="#p_pad-12" x="7000" y="3000"/>
    <path d="M 10000 10000 10600 10000 10600 11200 10000 11200 Z"/><path fill="none" stroke-width="200" d="M 0 0 5000 0"/></g></svg>`;

  it("reads flashes with their aperture's size, and small filled regions; not knock-outs or tracks", () => {
    const f = flashesFromSvg(svg);
    expect(f).toHaveLength(4);
    expect(f[0]).toMatchObject({ x: 1, y: 2, shape: "rect" });
    expect(f[0].w).toBeCloseTo(0.6);
    expect(f[0].h).toBeCloseTo(0.5);
    expect(f[1]).toMatchObject({ x: 5, y: 5, shape: "round" });
    expect(f[2].w).toBeCloseTo(0.8);
    // The region: a 0.6 × 1.2 mm pad drawn as an outline.
    expect(f[3].x).toBeCloseTo(10.3);
    expect(f[3].h).toBeCloseTo(1.2);
  });

  it("keeps the pads the mask opens over and drops via rings", () => {
    const copper = [pad(1, 1, 0.6, 0.5), { ...pad(3, 3, 0.6, 0.6), shape: "round" as const }, pad(6, 6, 1, 1)];
    const mask = [pad(1, 1, 0.7, 0.6), pad(6, 6, 1.1, 1.1)];
    const pads = padsOfSide(copper, mask, [{ x: 3, y: 3, d: 0.3 }, { x: 6, y: 6, d: 0.9 }]);
    expect(pads.map((p) => [p.x, p.hole])).toEqual([[1, 0], [6, 0.9]]);
  });

  it("reads an oblong pad drawn as a short thick stroke, when a lead's hole or a like-drawn opening says it is a pad", () => {
    const sheet = (body: string) => `<svg width="20mm" height="20mm" viewBox="0 0 20000 20000"><defs></defs><g>${body}</g></svg>`;
    // A 3 mm round aperture dragged 1.1 mm: a 3 × 4.1 mm pad, the way some CAD tools draw every pin 2.
    const pin = `<path d="M 5000 5000 5000 6100" fill="none" stroke-width="3000"/>`;
    // A track of the same width, a thin stub, and a filled outline are not such pads.
    const others = `<path d="M 9000 9000 15000 9000" fill="none" stroke-width="3000"/><path d="M 2000 2000 2000 2100" fill="none" stroke-width="300"/>`;
    const f = flashesFromSvg(sheet(pin + others));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ x: 5, shape: "round", drawn: true });
    expect([f[0].y, f[0].w, f[0].h].map((v) => Math.round(v * 100) / 100)).toEqual([5.55, 3, 4.1]);
    // A lead's hole through it: a through-hole pad, mask or no mask on file.
    expect(padsOfSide(f, [], [{ x: 5, y: 5.55, d: 1.95 }])).toMatchObject([{ hole: 1.95, shape: "round" }]);
    // No hole: a pad only when the mask is drawn open the same way at the same place.
    expect(padsOfSide(f, [], [])).toEqual([]);
    expect(padsOfSide(f, flashesFromSvg(sheet(`<path d="M 5000 5000 5000 6100" fill="none" stroke-width="3100"/>`)), [])).toHaveLength(1);
    // A stub that merely ends under another pad's flashed opening is not a pad.
    expect(padsOfSide(f, [pad(5, 5.55, 6, 6)], [])).toEqual([]);
  });

  it("keeps a big pad with a heat via in its middle a surface-mount pad", () => {
    const pads = padsOfSide([pad(10, 10, 5.6, 6.7), { ...pad(10, 10, 1.6, 1.6), shape: "round" as const }, { ...pad(20, 10, 2.4, 2.4), shape: "round" as const }], [], [{ x: 10, y: 10, d: 1.35 }, { x: 20, y: 10, d: 1.3 }]);
    // The tab stays surface-mount; the via's own ring and a real lead keep their holes.
    expect(pads.map((p) => [p.w, p.hole])).toEqual([[5.6, 0], [1.6, 1.35], [2.4, 1.3]]);
  });

  it("reads path points with implicit line-tos and arcs", () => {
    expect(pathPoints("M 0 0 10 0 10 5 A 2 2 0 0 1 12 7 Z M 20 20 L 21 21")).toEqual([[[0, 0], [10, 0], [10, 5], [12, 7]], [[20, 20], [21, 21]]]);
  });
});

describe("lining the file up with the copper", () => {
  const board: CopperPad[] = [];
  const parts: SnapIn[] = [];
  for (let i = 0; i < 12; i++) {
    const cx = 10 + (i % 4) * 8, cy = 10 + Math.floor(i / 4) * 7;
    board.push(...chip0402(cx, cy, i % 2 === 1));
    parts.push({ refDes: `C${i + 1}`, x: cx, y: cy, rotation: i % 2 ? 90 : 0, side: "TOP", body: body0402 });
  }

  it("leaves a file that already fits alone", () => {
    expect(registerPlacements(parts, { top: board, bottom: [] })).toMatchObject({ dx: 0, dy: 0 });
  });

  it("finds a panel offset to a hundredth of a millimetre", () => {
    const shifted = parts.map((p) => ({ ...p, x: p.x - 5, y: p.y - 12.5 }));
    const r = registerPlacements(shifted, { top: board, bottom: [] });
    expect(r.dx).toBeCloseTo(5, 2);
    expect(r.dy).toBeCloseTo(12.5, 2);
    expect(r.after).toBe(12);
    const s = snapPlacements(shifted, { top: board, bottom: [] });
    for (const [i, p] of s.parts.entries()) {
      expect(near(p.x, parts[i].x)).toBe(true);
      expect(near(p.y, parts[i].y)).toBe(true);
    }
  });
});

describe("a placement file that is another board's", () => {
  it("is not shifted onto a dense board's pads just because some offset puts its points near copper", () => {
    // Rows of header pins at 2.54 mm: seven points on a 5 mm grid come near pads at many offsets, on no chip land.
    const top: CopperPad[] = [];
    for (let i = 0; i < 40; i++) for (let j = 0; j < 12; j++) top.push(pad(40 + i * 2.54, 100 + j * 2.54, 1.7, 1.7, { shape: "round", hole: 1 }));
    const body0603 = { kind: "chip", length: 1.6, width: 0.8, pins: 2 };
    const parts: SnapIn[] = [];
    for (let i = 0; i < 6; i++) parts.push({ refDes: `R${i + 1}`, x: 10 + (i % 3) * 5, y: 10 + Math.floor(i / 3) * 5, rotation: 0, side: "TOP", body: body0603 });
    parts.push({ refDes: "U1", x: 25, y: 20, rotation: 0, side: "TOP", body: { kind: "power", length: 6.5, width: 3.5, pins: 4 } });
    const s = snapPlacements(parts, { top, bottom: [] });
    expect(s.registration).toMatchObject({ dx: 0, dy: 0 });
    expect(s.parts.filter((p) => p.how === "off-copper").length).toBe(7);
  });
});

describe("parts nobody sized", () => {
  it("centres a one-pin part on the large pad its point is on the edge of", () => {
    const top = [pad(14.8, 13.1, 3.5, 2)];
    const s = snapPlacements([{ refDes: "E1", x: 14.83, y: 14.3, rotation: 90, side: "TOP", body: { kind: "generic", length: 3, width: 3, pins: 1 } }], { top, bottom: [] });
    expect(s.parts[0]).toMatchObject({ how: "pads", x: 14.8, y: 13.1 });
  });

  it("puts a two-pad part placed on its pin 1 half-way to its other pad, however wide its land", () => {
    // A battery clip: two 3 × 4 mm pads 8 mm apart, the file's point on the upper one.
    const bottom = [pad(15.2, 9.5, 3, 4), pad(15.2, 1.5, 3, 4)];
    const clip: SnapIn = { refDes: "BT1", x: 15.2, y: 9.48, rotation: 90, side: "BOTTOM", body: { kind: "generic", length: 3, width: 3, pins: 2 } };
    const s = snapPlacements([clip], { top: [], bottom });
    expect(s.parts[0]).toMatchObject({ how: "pads", turned: false });
    expect(near(s.parts[0].x, 15.2) && near(s.parts[0].y, 5.5)).toBe(true);
    // A third alike pad in the row: which two are the part's cannot be told, so it stays where the file put it.
    const row = snapPlacements([clip], { top: [], bottom: [...bottom, pad(15.2, -6.5, 3, 4)] });
    expect(row.parts[0].how).toBe("kept");
  });
});

describe("a placement file that gives each part's pin count (Phase 78)", () => {
  const drilled = (x: number, y: number, d = 2.03) => pad(x, y, d, d, { shape: "round", hole: 1.0 });

  it("puts a through-hole part whose point is the middle of its pads on the pads symmetric about it", () => {
    // A disc capacitor: two pads 8.13 mm apart, the point half-way, other parts' pads about.
    const top = [drilled(50, 46), drilled(50, 54.13), drilled(55.6, 49.5, 1.52), drilled(55.6, 52.04, 1.52)];
    const disc: SnapIn = { refDes: "C9", x: 50, y: 50.065, rotation: 0, side: "TOP", tht: true, exactPins: true, body: { kind: "generic", length: 0, width: 0, pins: 2 } };
    const s = snapPlacements([disc], { top, bottom: [] });
    expect(s.parts[0]).toMatchObject({ how: "pads", copper: { pads: 2 } });
    expect(near(s.parts[0].y, 50.065)).toBe(true);
    // A relay: its four pins far apart, two pairs about its middle; a pad of another part inside its span is not one.
    const relay = [drilled(100, 95), drilled(100, 105), drilled(74.6, 100, 2.8), drilled(125.4, 100, 2.8), drilled(100.25, 77.2, 2.79)];
    const r = snapPlacements([{ refDes: "K3", x: 100, y: 100, rotation: 0, side: "TOP", tht: true, exactPins: true, body: { kind: "generic", length: 0, width: 0, pins: 4 } }], { top: relay, bottom: [] });
    expect(r.parts[0]).toMatchObject({ how: "pads", copper: { pads: 4 } });
    // Without the file's pin count nothing is guessed.
    const plain = snapPlacements([{ ...disc, exactPins: false }], { top, bottom: [] });
    expect(plain.parts[0].how).not.toBe("pads");
  });

  it("takes as many pads as the file says the part has, not the neighbour's as well", () => {
    // A 5 W resistor standing on two holes 9.65 mm apart, the file's point on pin 1; two more holes in its window.
    const top = [drilled(10, 10, 2.29), drilled(9.49, 19.65, 2.29), drilled(3.59, -0.81, 2.8), drilled(16.4, -0.81, 2.8)];
    const r: SnapIn = { refDes: "R5", x: 10, y: 10, rotation: 0, side: "TOP", tht: true, exactPins: true, body: { kind: "can", length: 16.5, width: 7, pins: 2 } };
    const s = snapPlacements([r], { top, bottom: [] });
    expect(s.parts[0]).toMatchObject({ how: "pads", copper: { pads: 2 } });
  });
});

describe("a part the file gives the pin count of, on the land of that many pads", () => {
  const drilled = (x: number, y: number, d = 1.52) => pad(x, y, d, d, { shape: "round", hole: 0.9 });
  const smd = (x: number, y: number) => pad(x, y, 1.88, 0.61);
  const kept = (refDes: string, x: number, y: number): Snapped => ({ refDes, x, y, rotation: 0, how: "kept", moved: 0, turned: false, copper: null });
  const file = (refDes: string, x: number, y: number, pins: number, mount: "SMD" | "THT", side = "TOP") => ({ refDes, x, y, cadX: x, cadY: y, side, pins, mount });

  it("takes the one land of its pin count its point stands on, not one a part on the same side stands on", () => {
    // An SOIC-8 on the bottom, the point its middle; a top-side resistor stands over it.
    const bottom = [-1.905, -0.635, 0.635, 1.905].flatMap((y) => [smd(37.13, 40 + y), smd(42.87, 40 + y)]);
    const lands = findFootprints({ top: [], bottom });
    const parts = [kept("U4", 40, 40), { ...kept("R9", 40.5, 40.2), how: "pads" as const }];
    const files = [file("U4", 40, 40, 8, "SMD", "BOTTOM"), file("R9", 40.5, 40.2, 2, "SMD", "TOP")];
    const out = onLandOfItsPins(parts, files, lands, { dx: 0, dy: 0 });
    expect(out[0]).toMatchObject({ how: "pads", copper: { pads: 8 } });
    // The resistor on the bottom too: the land is its, and the chip stays where it was.
    const same = onLandOfItsPins(parts, [files[0], { ...files[1], side: "BOTTOM" }], lands, { dx: 0, dy: 0 });
    expect(same[0].how).toBe("kept");
  });

  it("joins a single-row part's two pin groups in line when together they are its pin count", () => {
    // A five-pin SIP converter: pins 1–2, a gap, pins 5–7; the point on pin 1.
    const top = [0, 2.54, 9.91, 12.45, 14.99].map((y) => drilled(20, 30 + y));
    const lands = findFootprints({ top, bottom: [] });
    const out = onLandOfItsPins([kept("U3", 20, 30)], [file("U3", 20, 30, 5, "THT")], lands, { dx: 0, dy: 0 });
    expect(out[0]).toMatchObject({ how: "pads", copper: { pads: 5 } });
    expect(Math.abs(out[0].y - 37.495) < 0.05).toBe(true);
    // No count from the file: nothing is joined.
    expect(onLandOfItsPins([kept("U3", 20, 30)], [{ ...file("U3", 20, 30, 5, "THT"), pins: null }], lands, { dx: 0, dy: 0 })[0].how).toBe("kept");
  });
});

describe("what outweighs the land the silkscreen prints a designator at (Phase 79)", () => {
  const drilled = (x: number, y: number, d = 2.03) => pad(x, y, d, d, { shape: "round", hole: 1.0 });
  const kept = (refDes: string, x: number, y: number): Snapped => ({ refDes, x, y, rotation: 0, how: "kept", moved: 0, turned: false, copper: null });
  const input = (refDes: string, x: number, y: number, pins: number, extra: Partial<SnapIn> = {}): SnapIn => ({ refDes, x, y, rotation: 0, side: "TOP", exactPins: true, body: { kind: "generic", length: 0, width: 0, pins }, ...extra });
  const land = (x: number, y: number, pins: { x: number; y: number }[], extra: Partial<PrintedLand> = {}): PrintedLand => ({ x, y, length: 9.6, width: 2, pads: pins.length, tht: true, copper: "1×2 through-hole, 7.62 mm", pins, ...extra });

  it("takes a part onto the printed land where the file puts it", () => {
    const out = onPrintedLand([kept("G1", 20, 25.6)], [input("G1", 20, 25.6, 2)], new Map([["G1", land(20, 20, [{ x: 16.19, y: 20 }, { x: 23.81, y: 20 }])]]), { dx: 0, dy: 0 });
    expect(out[0]).toMatchObject({ how: "pads", x: 20, y: 20 });
  });

  it("leaves a land whose middle is another part's own point to that part", () => {
    const out = onPrintedLand([kept("G1", 20, 25.6), kept("C9", 20, 20)], [input("G1", 20, 25.6, 2), input("C9", 20, 20, 2)], new Map([["G1", land(20, 20, [{ x: 16.19, y: 20 }, { x: 23.81, y: 20 }])]]), { dx: 0, dy: 0 });
    expect(out[0].how).toBe("kept");
    // A part not fitted at that point is no claim on it.
    const dnp = onPrintedLand([kept("G1", 20, 25.6), kept("C9", 20, 20)], [input("G1", 20, 25.6, 2), input("C9", 20, 20, 2, { dnp: true })], new Map([["G1", land(20, 20, [{ x: 16.19, y: 20 }, { x: 23.81, y: 20 }])]]), { dx: 0, dy: 0 });
    expect(dnp[0].how).toBe("pads");
  });

  it("does not take a part off a land of exactly its pin count for one of another count", () => {
    // A five-pin regulator whose file point is its pin 1; the silkscreen's grouping joined only two of its pads.
    const on: Snapped = { refDes: "U7", x: 8.5, y: 10.95, rotation: 0, how: "pads", moved: 1.78, turned: false, copper: { pads: 5, length: 4.5, width: 2.5, pitch: 0.95, ep: false, tht: false, label: "5 pads", kind: "sot" } };
    const printed = new Map([["U7", land(8.5, 10, [{ x: 7, y: 10 }, { x: 10, y: 10 }], { tht: false, length: 4.5, width: 0.6, copper: "2 pads 4.5 × 0.6 mm" })]]);
    expect(onPrintedLand([on], [input("U7", 10, 10, 5, { smd: true })], printed, { dx: 0, dy: 0 })[0]).toMatchObject({ y: 10.95, copper: { pads: 5 } });
    // Without the file's count the silkscreen's word stands, as before.
    expect(onPrintedLand([on], [input("U7", 10, 10, 5, { exactPins: false })], printed, { dx: 0, dy: 0 })[0].y).toBe(10);
  });

  it("puts a part the file calls surface-mount on undrilled pads, not on a through-hole part's", () => {
    // Two drilled pads round the point and an 0805's two pads just beside them.
    const top = [drilled(9, 10, 1.5), drilled(11, 10, 1.5), pad(9.05, 10.9, 1.0, 1.25), pad(10.95, 10.9, 1.0, 1.25)];
    const chip: SnapIn = { refDes: "R4", x: 10, y: 10, rotation: 0, side: "TOP", exactPins: true, body: { kind: "chip", length: 2, width: 1.25, pins: 2 } };
    expect(snapPlacements([{ ...chip, smd: true }], { top, bottom: [] }).parts[0]).toMatchObject({ how: "pads", copper: { tht: false } });
    expect(near(snapPlacements([{ ...chip, smd: true }], { top, bottom: [] }).parts[0].y, 10.9)).toBe(true);
  });
});

describe("each part onto its own pads", () => {
  it("moves a pin-1 point to the middle of its pads, learning which way pin 2 lies", () => {
    const top: CopperPad[] = [];
    const parts: SnapIn[] = [];
    // Pin 1 on the left at rotation 0, on the right at 180, below at 90: the centre is always along the part's +x.
    const cases: [number, number, number][] = [[10, 10, 0], [20, 10, 180], [30, 10, 90], [10, 20, 0], [20, 20, 270]];
    for (const [i, [cx, cy, rot]] of cases.entries()) {
      top.push(...chip0402(cx, cy, rot % 180 !== 0));
      const a = (rot * Math.PI) / 180;
      parts.push({ refDes: `R${i}`, x: cx - 0.5 * Math.cos(a), y: cy - 0.5 * Math.sin(a), rotation: rot, side: "TOP", body: body0402 });
    }
    const s = snapPlacements(parts, { top, bottom: [] });
    expect(s.prior.TOP).toEqual({ dir: 0, mirrored: false });
    for (const [i, [cx, cy]] of cases.entries()) {
      expect(s.parts[i]).toMatchObject({ how: "pads", turned: false });
      expect(near(s.parts[i].x, cx) && near(s.parts[i].y, cy)).toBe(true);
      expect(s.parts[i].copper?.label).toBe("0402");
    }
  });

  it("does not pair pin 1 with the next part's pad end to end", () => {
    // C1 (pin 1 at 10.5) and its neighbour L2 in line, 0.74 mm apart; a third part below.
    const top = [...chip0402(10, 10), ...chip0402(11.74 + 0.5, 10), ...chip0402(10.5, 8.95, true), ...chip0402(14, 14), ...chip0402(16, 14)];
    const parts: SnapIn[] = [
      { refDes: "C1", x: 10.5, y: 10, rotation: 180, side: "TOP", body: body0402 },
      { refDes: "L2", x: 12.74, y: 10, rotation: 180, side: "TOP", body: body0402 },
      { refDes: "C2", x: 10.5, y: 8.45, rotation: 90, side: "TOP", body: body0402 },
      { refDes: "C3", x: 14.5, y: 14, rotation: 180, side: "TOP", body: body0402 },
      { refDes: "C4", x: 16.5, y: 14, rotation: 180, side: "TOP", body: body0402 },
    ];
    const s = snapPlacements(parts, { top, bottom: [] });
    expect(near(s.parts[0].x, 10)).toBe(true);
    expect(near(s.parts[1].x, 12.24)).toBe(true);
    expect(s.parts[0].turned).toBe(false);
  });

  it("leaves a part placed at its centre where it is, and turns one whose pads lie across it", () => {
    const top = [...sot23(5, 5), ...qfn(15, 15, 6), ...chip0402(25, 5, true)];
    const parts: SnapIn[] = [
      { refDes: "Q1", x: 5, y: 5, rotation: 0, side: "TOP", body: { kind: "gullwing", length: 2.9, width: 1.3, pins: 3 } },
      { refDes: "U1", x: 15, y: 15, rotation: 0, side: "TOP", body: { kind: "leadless", length: 4, width: 4, pins: 24 } },
      { refDes: "C9", x: 25, y: 5, rotation: 0, side: "TOP", body: body0402 },
    ];
    const s = snapPlacements(parts, { top, bottom: [] });
    expect(s.parts[0]).toMatchObject({ how: "pads", x: 5, y: 5 });
    expect(s.parts[0].copper?.label).toBe("SOT-23");
    expect(s.parts[1]).toMatchObject({ how: "pads", x: 15, y: 15 });
    expect(s.parts[1].copper?.label).toBe("QFN-24 + EP 0.5 mm");
    expect(s.parts[2]).toMatchObject({ how: "pads", turned: true, rotation: 90 });
  });

  it("gives a one-pin part its own pad, the fitted part the pads two footprints share, and says when there is no copper", () => {
    const top = [pad(3, 3, 1.2, 1.2), ...chip0402(10, 10)];
    const parts: SnapIn[] = [
      { refDes: "TP1", x: 3.2, y: 3.1, rotation: 0, side: "TOP", body: { kind: "generic", length: 3, width: 3, pins: 1 } },
      { refDes: "L5", x: 10, y: 10, rotation: 0, side: "TOP", body: body0402, dnp: true },
      { refDes: "L4", x: 9.5, y: 10, rotation: 0, side: "TOP", body: body0402 },
      { refDes: "C7", x: 30, y: 30, rotation: 0, side: "TOP", body: body0402 },
    ];
    const s = snapPlacements(parts, { top, bottom: [] });
    expect(s.parts[0]).toMatchObject({ how: "pads", x: 3, y: 3 });
    expect(s.parts[2]).toMatchObject({ how: "pads", x: 10 });
    expect(s.parts[1].how).toBe("kept");
    expect(s.parts[3].how).toBe("off-copper");
  });
});

describe("what the copper reads as", () => {
  it("names chips, SOT-23s, SOICs, QFNs and QFPs from their pads", () => {
    expect(readCopper([pad(0, 0, 0.9, 0.95), pad(1.6, 0, 0.9, 0.95)])?.label).toBe("0603");
    expect(readCopper([pad(0, 0, 1.2, 2.6), pad(2.9, 0, 1.2, 2.6)])?.label).toBe("1210");
    const soic = [0, 1, 2, 3].flatMap((i) => [pad(-1.905 + i * 1.27, -2.7, 0.6, 1.5), pad(-1.905 + i * 1.27, 2.7, 0.6, 1.5)]);
    expect(readCopper(soic)?.label).toBe("SOIC-8 1.27 mm");
    const qfp: CopperPad[] = [];
    for (let i = 0; i < 12; i++) {
      const t = -2.75 + i * 0.5;
      qfp.push(pad(t, -4.2, 0.3, 1.5), pad(t, 4.2, 0.3, 1.5), pad(-4.2, t, 1.5, 0.3), pad(4.2, t, 1.5, 0.3));
    }
    expect(readCopper(qfp)?.label).toBe("QFP-48 0.5 mm");
  });
});

describe("the part against its copper", () => {
  it("stops on a chip of another size or another pin count, asks when the part is only our guess", () => {
    expect(copperCheck({ pkg: "0603", catalogPkg: null, mpn: null }, "0402")).toMatchObject({ on: "copper", level: "mismatch" });
    expect(copperCheck({ pkg: null, catalogPkg: "SOIC-14", mpn: "LM324DR", catalogConfirmed: false }, "SOIC-8 1.27 mm")).toMatchObject({ level: "check" });
    expect(copperCheck({ pkg: "SOT-23-3", catalogPkg: null, mpn: null }, "SOT-23")).toBeNull();
    expect(copperCheck({ pkg: "0402", catalogPkg: null, mpn: null }, "0402")).toBeNull();
    expect(copperCheck({ pkg: "Module", catalogPkg: null, mpn: null }, "12 pads")).toBeNull();
  });
});

describe("bodies from names and from copper", () => {
  it("reads EasyEDA footprint names: body size, pitch, pin count", () => {
    expect(bodyFromFootprint("SOIC-8_L4.9-W3.9-P1.27-LS6.0-BL")).toMatchObject({ kind: "gullwing", length: 4.9, width: 3.9, pins: 8, pitch: 1.27 });
    expect(bodyFromFootprint("LQFP-176_L24.0-W24.0-P0.50-LS26.0-BL")).toMatchObject({ kind: "quad", length: 24, pins: 176, pitch: 0.5 });
    expect(bodyFromFootprint("SOT-23-3").pins).toBe(3);
    expect(bodyFromFootprint("CRYSTAL-SMD_4P-L3.2-W2.5-BL")).toMatchObject({ kind: "crystal", length: 3.2, width: 2.5, pins: 4 });
    expect(bodyFromFootprint("HDR-TH_4P-P2.54-V-M")).toMatchObject({ kind: "connector", shape: "header", pins: 4 });
    expect(bodyFromFootprint("SR_1PIN").pins).toBe(1);
    expect(bodyFromFootprint("IND_7MH2-1").pins).toBe(2);
  });

  it("sizes a body no package describes from its land pattern", () => {
    expect(bodyFromCopper({ label: "QFN-32 + EP 0.5 mm", length: 5.6, width: 5.6, pads: 33 }, [])).toMatchObject({ kind: "leadless", pins: 32, pitch: 0.5 });
    expect(bodyFromCopper({ label: "0402", length: 1.6, width: 0.6, pads: 2 }, [{ name: "0402", family: "CHIP", lengthMm: 1, widthMm: 0.5, heightMm: 0.35 }])).toMatchObject({ kind: "chip", length: 1 });
    expect(bodyFromCopper({ label: "12 through-hole pads, 2.54 mm", length: 15, width: 5, pads: 12 }, [])).toBeNull();
  });
});
