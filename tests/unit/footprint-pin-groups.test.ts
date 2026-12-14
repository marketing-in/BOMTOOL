import { describe, expect, it } from "vitest";
import type { CopperPad, CopperPads } from "@/lib/board/copper-pads";
import { findFootprints, type Footprint } from "@/lib/board/footprints";
import { judgeRef, landPinsCheck, signature, type MatchLineIn } from "@/lib/board/footprint-match";
import { placeFromSilk } from "@/lib/board/place-from-silk";
import type { SilkLabel } from "@/lib/board/silk-read";

/**
 * Parts of three or more pads that came out as two-pad parts (Phase 87): a SOT-23 whose lone pin's pad is drawn
 * longer than the pair's, a SOT-23-5 beside its twin, a crystal soldered down by its can, a flat-cable connector
 * with its two hold-downs — and the match step's guard against a land whose pad count is not the part's.
 * Made-up boards shaped like the cases met; no customer's numbers.
 */

const pad = (x: number, y: number, w: number, h: number, extra: Partial<CopperPad> = {}): CopperPad => ({ x, y, w, h, shape: "rect", hole: 0, ...extra });
const ring = (x: number, y: number, d: number, hole: number): CopperPad => ({ x, y, w: d, h: d, shape: "round", hole });
const top = (...pads: CopperPad[][]): CopperPads => ({ top: pads.flat(), bottom: [] });
/** Through-hole pads show on both sides. */
const both = (smd: CopperPad[], tht: CopperPad[]): CopperPads => ({ top: [...smd, ...tht], bottom: tht.map((p) => ({ ...p })) });
const at = (fps: Footprint[], x: number, y: number, r = 0.3) => fps.filter((f) => Math.abs(f.x - x) < r && Math.abs(f.y - y) < r);

/** An 0805 land as an older library draws it: 1.27 × 1.52 mm pads 2.29 mm apart, along x unless `v`. */
const c0805 = (cx: number, cy: number, v = false) => (v ? [pad(cx, cy - 1.143, 1.52, 1.27), pad(cx, cy + 1.143, 1.52, 1.27)] : [pad(cx - 1.143, cy, 1.27, 1.52), pad(cx + 1.143, cy, 1.27, 1.52)]);

/**
 * A SOT-23 whose pins 1 and 2 are 0.91 mm squares 1.9 mm apart (alone they read as an 0805) and whose pin 3 is
 * 1.27 mm long across the part, 2.03 mm away. `turn`: the pair along y instead of x.
 */
const sot23 = (cx: number, cy: number, turn = false): CopperPad[] =>
  turn
    ? [pad(cx + 1.016, cy - 0.9525, 0.914, 0.914), pad(cx + 1.016, cy + 0.9525, 0.914, 0.914), pad(cx - 1.016, cy, 1.27, 0.914)]
    : [pad(cx - 0.9525, cy - 1.016, 0.914, 0.914), pad(cx + 0.9525, cy - 1.016, 0.914, 0.914), pad(cx, cy + 1.016, 0.914, 1.27)];

/** A SOT-23-5 whose leads are long along x: three on the right at 0.95 mm, the outer two on the left. */
const sot235 = (cx: number, cy: number): CopperPad[] => [
  pad(cx - 1.5, cy - 0.95, 1.5, 0.61),
  pad(cx - 1.5, cy + 0.95, 1.5, 0.61),
  pad(cx + 1.5, cy - 0.95, 1.5, 0.61),
  pad(cx + 1.5, cy, 1.5, 0.61),
  pad(cx + 1.5, cy + 0.95, 1.5, 0.61),
];

describe("three-pad and five-pad surface parts", () => {
  it("reads a SOT-23 whose lone pin's pad is longer than the pair's as one part of three pads, not an 0805 and a stray pad", () => {
    // Several of them, turned both ways, among 0805s of a slightly larger pad.
    const fps = findFootprints(top(sot23(10, 10), sot23(20, 10, true), sot23(30, 10), sot23(10, 20, true), c0805(15, 15), c0805(25, 15, true), c0805(15, 25)));
    for (const [x, y] of [[10, 10], [20, 10], [30, 10], [10, 20]]) {
      const [f] = at(fps, x, y, 0.6);
      expect(f, `SOT-23 at ${x}, ${y}`).toBeDefined();
      expect(f.pads).toHaveLength(3);
      expect(f.read.label).toBe("SOT-23");
    }
    expect(fps.filter((f) => f.read.label === "0805")).toHaveLength(3);
    expect(fps.filter((f) => f.pads.length === 1)).toHaveLength(0);
  });

  it("keeps two chips as chips when a pad of one stands where a SOT-23's third pin would be", () => {
    // The pair of squares, and a long pad on their middle line that has a partner of its own: two two-pad parts.
    const squares = [pad(9.0475, 8.984, 0.914, 0.914), pad(10.9525, 8.984, 0.914, 0.914)];
    const chip = [pad(10, 11.016, 0.914, 1.27), pad(10, 13.3, 0.914, 1.27)];
    const fps = findFootprints(top(squares, chip));
    expect(fps.map((f) => f.pads.length).sort()).toEqual([2, 2]);
  });

  it("does not take a round test point for a SOT-23's third pin", () => {
    const fps = findFootprints(top([pad(9.0475, 8.984, 0.914, 0.914), pad(10.9525, 8.984, 0.914, 0.914), { ...pad(10, 11.016, 1, 1), shape: "round" }]));
    expect(fps.some((f) => f.pads.length === 3)).toBe(false);
  });

  it("reads every SOT-23-5 of a board as five pads, though their outer pairs look like chips standing alone", () => {
    const fps = findFootprints(top(sot235(10, 10), sot235(20, 10), sot235(30, 20), c0805(15, 20)));
    for (const [x, y] of [[10, 10], [20, 10], [30, 20]]) {
      const [f] = at(fps, x, y);
      expect(f, `SOT-23-5 at ${x}, ${y}`).toBeDefined();
      expect(f.pads).toHaveLength(5);
      expect(f.read.label).toBe("SOT-23-5");
    }
  });

  it("makes no SOT-23-5 of a row of two and a row of three that are not level with each other", () => {
    // Pads alike and spaced as the SOT-23-5's, but the two are not level with the three's outer pads: no SOT-23-5.
    const fps = findFootprints(top([pad(8.5, 9, 1.5, 0.61), pad(8.5, 10.9, 1.5, 0.61), pad(11.5, 9.6, 1.5, 0.61), pad(11.5, 10.55, 1.5, 0.61), pad(11.5, 11.5, 1.5, 0.61)]));
    expect(fps.some((f) => f.pads.length === 5)).toBe(false);
  });
});

describe("a crystal soldered down by its can", () => {
  /** Two leads 5.08 mm apart along y and, between them, the surface pad the can lies on. */
  const crystal = (cx: number, cy: number) => ({ leads: [ring(cx, cy - 2.54, 1.651, 0.813), ring(cx, cy + 2.54, 1.651, 0.813)], can: pad(cx, cy, 5.08, 2.54) });

  it("reads the two leads and the can's pad as one part of three pads", () => {
    const a = crystal(20, 20);
    const fps = findFootprints(both([a.can], a.leads));
    const [f] = at(fps, 20, 20);
    expect(f.pads).toHaveLength(3);
    expect(f.tht).toBe(true);
    expect(fps).toHaveLength(1);
    // Named by its leads and the pad, not as a row of three pins 2.54 mm apart.
    expect(f.read.label).toBe("1×2 through-hole, 5.08 mm + case pad");
    expect(f.read.pitch).toBe(5.08);
  });

  it("places a leaded crystal on that land and matches it", () => {
    const a = crystal(20, 20);
    const footprints = findFootprints(both([a.can], a.leads));
    const label: SilkLabel = { text: "Y901", x: 23.5, y: 20, rotation: 90, height: 1, mirrored: false, confidence: 1, designator: true };
    const res = placeFromSilk({ footprints, top: { labels: [label], outlines: [] }, lines: [{ refDes: "Y901", description: "CRYSTAL 8 MHZ HC-49S LOW PROFILE" }] });
    const p = res.placements.find((q) => q.refDes === "Y901")!;
    expect(p.pads).toBe(3);
    expect(res.report.mismatches).toHaveLength(0);
    const j = judgeRef("Y901", { id: "1", lineNo: 1, refDes: "Y901", pkg: null, ownPkg: null, mpn: null, dnp: false, description: "CRYSTAL 8 MHZ HC-49S LOW PROFILE" }, { footprint: null, value: null, copper: p.copper, onPads: true, fits: true, padCount: p.pads });
    expect(j.status).toBe("match");
  });

  it("leaves a two-lead part alone when nothing lies between its leads, and a chip between two leads its own part", () => {
    const leads = [ring(40, 17.46, 1.651, 0.813), ring(40, 22.54, 1.651, 0.813)];
    // An 0805 standing between another pair of leads, across them: a part of its own.
    const others = [ring(60, 17.46, 1.651, 0.813), ring(60, 22.54, 1.651, 0.813)];
    const fps = findFootprints(both(c0805(60, 20), [...leads, ...others]));
    expect(at(fps, 40, 20)[0].pads).toHaveLength(2);
    expect(fps.filter((f) => !f.tht)).toHaveLength(1);
    expect(fps.find((f) => !f.tht)!.read.label).toBe("0805");
  });

  it("does not take a pad off the leads' middle", () => {
    const a = crystal(20, 20);
    const fps = findFootprints(both([{ ...a.can, x: 21.2 }], a.leads));
    expect(fps.find((f) => f.tht)!.pads).toHaveLength(2);
  });
});

describe("a connector's hold-down pads", () => {
  /** `n` leads at `pitch` along x on y = 0, and two alike hold-downs past the ends, `drop` below the row. */
  const ffc = (n: number, pitch: number, lead: [number, number], tab: [number, number], beyond: number, drop: number) => {
    const leads = Array.from({ length: n }, (_, i) => pad(100 + i * pitch, 50, lead[0], lead[1]));
    const last = 100 + (n - 1) * pitch;
    return { leads, tabs: [pad(100 - beyond, 50 + drop, tab[0], tab[1]), pad(last + beyond, 50 + drop, tab[0], tab[1])], mid: (100 + last) / 2 };
  };

  it("reads a flat-cable connector's leads and its two hold-downs as one part, named by its pads", () => {
    const c = ffc(20, 1, [0.55, 1.05], [1.15, 2.55], 2.3, 4.3);
    const fps = findFootprints(top(c.leads, c.tabs));
    expect(fps).toHaveLength(1);
    expect(fps[0].pads).toHaveLength(22);
    // Not a "SOIC-22": the hold-downs on a line of their own are no second row of leads.
    expect(fps[0].read.label).toBe("22 pads");
    expect(signature(fps[0].read.label)).toBeNull();
  });

  it("takes the large hold-downs of a fine-pitch board-to-board connector", () => {
    const c = ffc(30, 0.5, [0.25, 3.05], [5.08, 4.06], 3.17, 1.9);
    const fps = findFootprints(top(c.leads, c.tabs));
    expect(fps).toHaveLength(1);
    expect(fps[0].pads).toHaveLength(32);
  });

  it("leaves pads alone that are not mirror images about the row's middle", () => {
    const c = ffc(20, 1, [0.55, 1.05], [1.15, 2.55], 2.3, 4.3);
    const fps = findFootprints(top(c.leads, [c.tabs[0], { ...c.tabs[1], x: c.tabs[1].x + 1.5 }]));
    expect(fps.find((f) => f.pads.length >= 20)!.pads).toHaveLength(20);
  });
});

describe("the match step's guard: a land whose pad count is not the part's", () => {
  const line = (over: Partial<MatchLineIn>): MatchLineIn => ({ id: "1", lineNo: 1, refDes: "Q901", pkg: null, ownPkg: null, mpn: null, rawMpn: null, dnp: false, description: null, ...over });

  it("does not account a three-pin transistor as matched on a land read as two pads", () => {
    // The line names no package; the matched catalogue part is a SOT-23 transistor. The land under it was read as two
    // pads that no package name fits (the copper check cannot compare them).
    const l = line({ mpn: "NPN-XT-901", rawMpn: "NPN-XT-901", description: "NPN TRANSISTOR 45V 100MA", pkg: "SOT-23", catalogPkg: "SOT-23", catalogConfirmed: true });
    const j = judgeRef("Q901", l, { footprint: null, value: null, copper: "2 pads 2.8 × 0.9 mm", onPads: true, fits: true, padCount: 2 });
    expect(j.status).not.toBe("match");
    expect(j.status).toBe("check");
    expect(j.why).toContain("the land has 2 pads");
    expect(j.why).toContain("3 pins");
    // On pads read as an 0805, the copper check stops it: a SOT-23 part on an 0805 land.
    expect(judgeRef("Q901", l, { footprint: null, value: null, copper: "0805", onPads: true, fits: true, padCount: 2 }).status).toBe("mismatch");
    // On its own three pads it is matched.
    expect(judgeRef("Q901", l, { footprint: null, value: null, copper: "SOT-23", onPads: true, fits: true, padCount: 3 }).status).toBe("match");
  });

  it("does not account a SOT-23 diode the part rules know by its number as an 0805 when its line names no package", () => {
    // A small-signal diode family whose part number fixes the case; the description says nothing of it.
    const l = line({ refDes: "D901", mpn: "BAS16-XT", rawMpn: "BAS16-XT", description: "SWITCHING DIODE 100V" });
    const j = judgeRef("D901", l, { footprint: null, value: null, copper: "0805", onPads: true, fits: true, padCount: 2 });
    expect(j.status).toBe("check");
    expect(j.notes.some((n) => n.on === "copper" && n.text.includes("3 pins"))).toBe(true);
    expect(judgeRef("D901", l, { footprint: null, value: null, copper: "SOT-23", onPads: true, fits: true, padCount: 3 }).status).toBe("match");
  });

  it("says nothing of a two-pin part on two pads, a part of unknown pins, or a connector on more pads than its pins", () => {
    expect(landPinsCheck(line({ mpn: "RC0805-XT", description: "RES 10K 5% 0805", pkg: null }), { padCount: 2, copper: "0805" })).toBeNull();
    expect(landPinsCheck(line({ mpn: "MYSTERY-1", description: "SPECIAL PART" }), { padCount: 2, copper: "0805" })).toBeNull();
    expect(landPinsCheck(line({ mpn: "BAS16-XT", description: "SWITCHING DIODE" }), { padCount: null, copper: "0805" })).toBeNull();
    // The matched part's package is read before the line's words, which may be another line's.
    expect(landPinsCheck(line({ description: "LDO REGULATOR 3.3V SOT-223" }), { padCount: 3, copper: "SOT-23" })).not.toBeNull();
    expect(landPinsCheck(line({ description: "LDO REGULATOR 3.3V SOT-223", catalogPkg: "SOT-23" }), { padCount: 3, copper: "SOT-23" })).toBeNull();
    // A placement file whose own pin count disagrees with the line is pinsCheck's to say, as a stop.
    expect(landPinsCheck(line({ mpn: "BAS16-XT", description: "SWITCHING DIODE" }), { padCount: 2, copper: "0805", pins: 2 })).toBeNull();
  });

  it("reads a SOT name written with a space", () => {
    expect(signature("NPN TRANSISTOR SOT 23")).toEqual({ kind: "named", name: "SOT-23" });
    expect(signature("SOT 223")).toEqual({ kind: "named", name: "SOT-223" });
    expect(signature("SOT 323")).toEqual({ kind: "named", name: "SOT-323" });
  });
});
