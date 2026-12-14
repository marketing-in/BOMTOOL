import { describe, expect, it } from "vitest";
import type { CopperPad, CopperPads } from "@/lib/board/copper-pads";
import { findFootprints } from "@/lib/board/footprints";
import type { SilkLabel, SilkOutline } from "@/lib/board/silk-read";
import { ownWords, placeFromSilk, silkMarks, wordsOfAnother, type PlaceLine, type SilkMark } from "@/lib/board/place-from-silk";
import { matchFootprints, matchNote, type MatchLineIn, type MatchPlacementIn } from "@/lib/board/footprint-match";
import { findMismatches } from "@/lib/bom/mismatch";

/**
 * Phase 87 (P0·1, P2·12): "In the BoM, not on the board" said only where it is true, and the reader's own misses
 * found by general rules. Every board here is made up.
 */

// ── The check against the board: what a missing designator means depends on where the places came from ──

const line = (lineNo: number, refDes: string, over: Partial<MatchLineIn> = {}): MatchLineIn => ({ id: `l${lineNo}`, lineNo, refDes, pkg: "0603", mpn: `PART-${lineNo}`, dnp: false, ...over });
const at = (refDes: string, over: Partial<MatchPlacementIn> = {}): MatchPlacementIn => ({ refDes, footprint: "R_0603", x: 1, y: 1, side: "TOP", ...over });

describe("a BoM designator with no place, by where the places came from", () => {
  const lines = [line(1, "R1, R2, R3")];

  it("read off the silkscreen (Gerbers only): the reader's miss — amber, to check by eye, never 'nowhere to go'", () => {
    const silk = [at("R1", { footprint: null, copper: "0603", onPads: true, fits: true }), at("R2", { footprint: null, copper: "0603", onPads: true, fits: true })];
    const m = matchFootprints(lines, silk);
    const r3 = m.refs.find((r) => r.ref === "R3")!;
    expect(r3).toMatchObject({ status: "not-on-board", unread: true, why: "in the BoM, not found on the silkscreen" });
    expect(m.level).toBe("amber");
    expect(m.summary).toContain("1 BoM designator not found on the silkscreen — check by eye");
    expect(m.summary).not.toContain("not on the board");
    expect(matchNote(m)).toBe("1 to check by eye");
    const mm = findMismatches(m, []);
    expect(mm.groups.map((g) => g.key)).toEqual(["not-read"]);
    expect(mm.groups[0]).toMatchObject({ title: "In the BoM, not found on the silkscreen", level: "amber" });
    expect(mm.groups[0].ask).not.toContain("nowhere to go.");
    expect(mm.level).toBe("amber");
  });

  it("a placed designator is never in either list", () => {
    const silk = [at("R1", { footprint: null, copper: "0603", onPads: true, fits: true }), at("R2", { footprint: null, copper: "0603", onPads: true, fits: true }), at("R3", { footprint: null, copper: "0603", onPads: true, fits: true })];
    const m = matchFootprints(lines, silk);
    expect(m.refs.filter((r) => r.status === "not-on-board")).toEqual([]);
    expect(findMismatches(m, []).groups.filter((g) => g.key === "not-on-board" || g.key === "not-read")).toEqual([]);
  });

  it("from a pick-and-place file: the file has no place for it — red, as before", () => {
    const m = matchFootprints(lines, [at("R1"), at("R2")]);
    const r3 = m.refs.find((r) => r.ref === "R3")!;
    expect(r3.status).toBe("not-on-board");
    expect(r3.unread).toBeUndefined();
    expect(m.level).toBe("red");
    const mm = findMismatches(m, []);
    expect(mm.groups[0]).toMatchObject({ key: "not-on-board", title: "In the BoM, not on the board", level: "red" });
  });

  it("a part marked by hand among silkscreen places keeps the board a silkscreen reading", () => {
    const m = matchFootprints(lines, [at("R1", { footprint: null, copper: "0603", onPads: true, fits: true }), at("R2", { manual: true })]);
    expect(m.refs.find((r) => r.ref === "R3")?.unread).toBe(true);
  });
});

// ── The reader: designators it used to report "not on the board" while the board plainly carries them ──

const pad = (x: number, y: number, w: number, h: number): CopperPad => ({ x, y, w, h, shape: "rect", hole: 0 });
const ring = (x: number, y: number, d = 1.6, hole = 0.9): CopperPad => ({ x, y, w: d, h: d, shape: "round", hole });
const c0805 = (cx: number, cy: number): CopperPad[] => [pad(cx - 0.95, cy, 1, 1.3), pad(cx + 0.95, cy, 1, 1.3)];
const soic8 = (cx: number, cy: number): CopperPad[] => [0, 1, 2, 3].flatMap((i) => [pad(cx - 1.905 + i * 1.27, cy - 2.7, 0.6, 1.5), pad(cx - 1.905 + i * 1.27, cy + 2.7, 0.6, 1.5)]);
/** A row of through-hole pins along x. */
const row = (x0: number, y: number, n: number, pitch = 2.54): CopperPad[] => Array.from({ length: n }, (_, i) => ring(x0 + i * pitch, y));
const label = (text: string, x: number, y: number, rotation: SilkLabel["rotation"] = 0, height = 1): SilkLabel => ({ text, x, y, rotation, height, mirrored: false, confidence: 1, designator: /^[A-Z]{1,3}[0-9]{1,4}$/.test(text) });
const outline = (x0: number, y0: number, x1: number, y1: number): SilkOutline => ({ x0, y0, x1, y1, closed: true, round: false, strokes: 1 });

const place = (b: { top: CopperPad[]; labels: SilkLabel[]; outlines?: SilkOutline[]; marks?: SilkMark[]; lines: PlaceLine[] }) => {
  const pads: CopperPads = { top: b.top, bottom: [] };
  const footprints = findFootprints(pads, { outlines: { top: b.outlines ?? [] } });
  return placeFromSilk({ footprints, top: { labels: b.labels, outlines: b.outlines ?? [], marks: b.marks ?? [] }, bottom: { labels: [], outlines: [] }, lines: b.lines });
};
/** An 0805's two pads one above the other. */
const v0805 = (cx: number, cy: number): CopperPad[] => [pad(cx, cy - 0.95, 1.3, 1), pad(cx, cy + 0.95, 1.3, 1)];

describe("names printed in a block with a leader arrow to the parts they name", () => {
  const lines: PlaceLine[] = [
    { refDes: "R1,R2", mpn: "RC0805FR-0710KL", description: "10K 1/8W 0805 RESISTOR" },
    { refDes: "C1", mpn: "CC0805KRX7R9BB104", description: "CAP CER 100NF 50V X7R 0805" },
    { refDes: "D1", mpn: "LED-R", description: "LED RED 0805" },
    { refDes: "R11-R14", mpn: "RC0805FR-074K7L", description: "4.7K 1/8W 0805 RESISTOR" },
  ];

  it("a row of names along the arrow's shaft: each to the part in the same place of the row ahead of its tip", () => {
    // Four upright names side by side under a shaft running over them; the parts a row of four, past the tip.
    const top = [20, 22.5, 25, 27.5].flatMap((x) => v0805(x, 10));
    const labels = ["R1", "R2", "C1", "D1"].map((t, i) => label(t, 5 + 1.2 * i, 6, 90));
    const arrow: SilkMark = { kind: "arrow", x: 16, y: 8, dx: 1, dy: 0, len: 11.5 };
    const res = place({ top, labels, marks: [arrow], lines });
    expect(["R1", "R2", "C1", "D1"].map((r) => res.placements.find((p) => p.refDes === r)?.x)).toEqual([20, 22.5, 25, 27.5]);
    expect(res.report.missing.filter((r) => /^(R[12]|C1|D1)$/.test(r))).toEqual([]);
    // Without the arrow the names are too far from their parts to be tied at all.
    expect(place({ top, labels, lines }).report.missing).toEqual(expect.arrayContaining(["R1", "R2", "C1", "D1"]));
  });

  it("a small table of names in a box: the top row to the top row, the left column to the left column", () => {
    const top = [...c0805(14, 21.5), ...c0805(18, 21.5), ...c0805(14, 18.5), ...c0805(18, 18.5)];
    const labels = [label("R11", 4, 21), label("R12", 6.8, 21), label("R13", 4, 19.6), label("R14", 6.8, 19.6)];
    const arrow: SilkMark = { kind: "arrow", x: 11, y: 20.4, dx: 1, dy: 0, len: 1.8 };
    const res = place({ top, labels, marks: [arrow], lines });
    const at = (r: string) => res.placements.find((p) => p.refDes === r);
    expect([at("R11"), at("R12"), at("R13"), at("R14")].map((p) => p && [p.x, p.y])).toEqual([[14, 21.5], [18, 21.5], [14, 18.5], [18, 18.5]]);
  });

  it("names printed by their own parts keep them; the block takes what is left ahead of its tip", () => {
    // R2 printed beside its own part, which also stands ahead of the arrow: it stays R2's.
    const top = [20, 22.5, 25].flatMap((x) => v0805(x, 10));
    const labels = [label("R1", 5, 6, 90), label("C1", 6.2, 6, 90), label("R2", 22.5, 12.4)];
    const res = place({ top, labels, marks: [{ kind: "arrow", x: 16, y: 8, dx: 1, dy: 0, len: 11.5 }], lines });
    expect(["R1", "R2", "C1"].map((r) => res.placements.find((p) => p.refDes === r)?.x)).toEqual([20, 22.5, 25]);
  });
});

describe("leader arrows read off the silkscreen strokes", () => {
  it("a shaft with a triangle head closed on its tip, and a shaft meeting the back of an open triangle", () => {
    const closed = silkMarks([{ pts: [[0, 0], [5, 0], [4.6, 0.4], [4.6, -0.4], [5, 0]], width: 0.15 }]).filter((m) => m.kind === "arrow");
    expect(closed).toEqual([{ kind: "arrow", x: 5, y: 0, dx: 1, dy: 0, len: 5 }]);
    const open = silkMarks([
      { pts: [[10, 4.6], [10, 0]], width: 0.15 },
      { pts: [[10, 5], [10.4, 4.6], [9.6, 4.6], [10, 5]], width: 0.15 },
    ]).filter((m) => m.kind === "arrow");
    expect(open).toEqual([{ kind: "arrow", x: 10, y: 5, dx: 0, dy: 1, len: 5 }]);
    // Two barbs and no shaft (a chevron, a letter V), or a shaft with one barb, point at nothing.
    expect(silkMarks([{ pts: [[0.4, 0.4], [0, 0], [0.4, -0.4]], width: 0.15 }]).filter((m) => m.kind === "arrow")).toEqual([]);
    expect(silkMarks([{ pts: [[0, 0], [5, 0], [4.6, 0.4]], width: 0.15 }]).filter((m) => m.kind === "arrow")).toEqual([]);
  });
});

describe("a through-hole socket whose pins come off the copper as several groups", () => {
  // A PLCC socket for through-hole mounting: eleven pins a side, each side its own row, the body drawn round them.
  const pins = [...row(4.5, 18, 11, 1.27), ...row(4.5, 2, 11, 1.27), ...Array.from({ length: 11 }, (_, i) => ring(2, 3.65 + i * 1.27, 0.9, 0.5)), ...Array.from({ length: 11 }, (_, i) => ring(18, 3.65 + i * 1.27, 0.9, 0.5))].map((p) => ({ ...p, w: 0.9, h: 0.9, hole: 0.5 }));
  const lines: PlaceLine[] = [{ refDes: "U1", mpn: "SOCKET-44", description: "PLCC-44 SOCKET, THROUGH HOLE" }];

  it("is one land when its drawn body holds exactly its pin count, and the line's own words say through-hole", () => {
    const res = place({ top: pins, labels: [label("U1", 10, 21)], outlines: [outline(0.5, 0.5, 19.5, 19.5)], lines });
    const u1 = res.placements.find((p) => p.refDes === "U1");
    expect(u1).toMatchObject({ pads: 44, tht: true, x: 10, y: 10 });
    expect(res.report.missing).toEqual([]);
  });

  it("but not when the outline holds another count: no land is made up", () => {
    const res = place({ top: pins.slice(0, 33), labels: [label("U1", 10, 21)], outlines: [outline(0.5, 0.5, 19.5, 19.5)], lines });
    expect(res.placements.find((p) => p.refDes === "U1" && p.pads !== 44 && p.pads > 11)).toBeUndefined();
  });
});

describe("a run of BoM rows whose descriptions slipped against their part numbers, told by the values", () => {
  // Each description gives the value of the line above's part number (a row out of step); the network's own words
  // ("9 PIN SIP") stand one row down, and its printed words describe the resistor above it.
  const lines: PlaceLine[] = [
    { refDes: "R1", mpn: "RC0805FR-0710KL", description: "1K 1/8W 0805 RESISTOR" },
    { refDes: "R2", mpn: "RC0805FR-076K8L", description: "10K 1/8W 0805 RESISTOR" },
    { refDes: "R3", mpn: "RC0805FR-0720KL", description: "6.8K 1/8W 0805 RESISTOR" },
    { refDes: "RP1", mpn: "XYZ09-103", description: "20K 1/8W 0805 RESISTOR" },
    { refDes: "R4", mpn: "RC0805FR-0733KL", description: "10K 9 PIN SIP RESISTOR NETWORK" },
    { refDes: "R5", mpn: "RC0805FR-074K7L", description: "33K 1/8W 0805 RESISTOR" },
    { refDes: "R6", mpn: "RC0805FR-071KL", description: "4.7K 1/8W 0805 RESISTOR" },
  ];

  it("knows the run and gives each line its own words back", () => {
    const off = wordsOfAnother(lines);
    expect(lines.filter((l) => off.has(l)).map((l) => l.refDes)).toEqual(["R2", "R3", "RP1", "R4", "R5", "R6"]);
    const own = ownWords(lines);
    expect(own.get(lines[3])).toBe("10K 9 PIN SIP RESISTOR NETWORK");
    // The last of the run: whose words are its own is not on the BoM.
    expect(own.get(lines[6])).toBeNull();
  });

  it("one value a neighbour's by chance is a typing slip, not a run", () => {
    const one = [lines[0], lines[1], { refDes: "R3", mpn: "RC0805FR-0720KL", description: "20K 1/8W 0805 RESISTOR" }];
    expect(wordsOfAnother(one).size).toBe(0);
  });

  it("places the network on its 9-pin land by its own words, and reports the printed ones", () => {
    const res = place({ top: [...row(10, 10, 9), ...c0805(10, 20)], labels: [label("RP1", 20, 12.2), label("R5", 10, 21.6)], lines });
    expect(res.placements.find((p) => p.refDes === "RP1")).toMatchObject({ pads: 9, tht: true });
    expect(res.report.missing).not.toContain("RP1");
    expect(res.report.mismatches).toContainEqual({ refDes: "RP1", bom: "0805 (the description is another line's)", copper: "1×9 through-hole, 2.54 mm" });
    // R5's printed words (33K 0805) fit its 0805 land: not a footprint finding.
    expect(res.report.mismatches.map((m) => m.refDes)).not.toContain("R5");
  });
});

describe("a connector whose line counts one pin more than its land has", () => {
  it("is tied to its land and the difference reported, not lost", () => {
    const res = place({ top: row(10, 10, 4), labels: [label("J1", 13.8, 12.2)], lines: [{ refDes: "J1", mpn: "HDR-5", description: "5 PIN MALE HEADER STRAIGHT" }] });
    expect(res.placements.find((p) => p.refDes === "J1")).toMatchObject({ pads: 4 });
    expect(res.report.missing).toEqual([]);
    expect(res.report.mismatches).toContainEqual({ refDes: "J1", bom: "header, 5 pins", copper: "1×4 through-hole, 2.54 mm" });
  });
});

describe("a resistor network's name between its array and a 2 mm header", () => {
  it("takes the array: a network is never on a 2-pad land nor on a 2 mm grid", () => {
    const array = [0, 1, 2, 3].flatMap((i) => [pad(9.25 + i * 0.5, 9.3, 0.3, 0.6), pad(9.25 + i * 0.5, 10.7, 0.3, 0.6)]);
    const header = Array.from({ length: 4 }, (_, i) => ring(14, 7 + i * 2, 1.2, 0.7));
    const res = place({ top: [...array, ...header], labels: [label("RP1", 10, 12.4, 90)], outlines: [outline(12.6, 5.6, 15.4, 13.4)], lines: [{ refDes: "RP1", mpn: "ARRAY-4X100R" }] });
    expect(res.placements.find((p) => p.refDes === "RP1")).toMatchObject({ pads: 8, tht: false });
  });
});

describe("names the board prints that the BoM's own numbering rules out", () => {
  const lines: PlaceLine[] = [
    { refDes: "D1-D3", mpn: "LED-R", description: "LED RED 0805" },
    { refDes: "J1", mpn: "HDR-4", description: "4 PIN HEADER 2.54MM" },
    { refDes: "U1-U18", mpn: "NE5532DR", description: "IC OPAMP DUAL 8-SOIC" },
    { refDes: "R1-R10", mpn: "RC0805FR-0710KL", description: "10K 1/8W 0805 RESISTOR" },
  ];

  it("R0 (no part numbered 0) and TP03 (a leading zero) are lettering: no land, no 'add a BoM line'", () => {
    const res = place({
      top: [...c0805(10, 10), ...c0805(20, 10), ...row(30, 10, 4)],
      labels: [label("D1", 10, 11.6), label("R0", 20, 11.6), label("J1", 33.8, 12.2), label("TP03", 33.8, 7.8)],
      lines,
    });
    expect(res.report.extra.map((e) => e.refDes)).toEqual([]);
    expect(res.placements.find((p) => p.refDes === "J1")).toMatchObject({ pads: 4 });
    expect(res.placements.map((p) => p.refDes)).not.toContain("R0");
    expect((res.marks ?? []).map((m) => m.refDes)).not.toContain("TP03");
  });

  it("a pin-1 mark run on into a name (U18 and a 1 read as U181) is that designator", () => {
    const res = place({ top: soic8(10, 10), labels: [label("U181", 10, 14.4)], lines });
    expect(res.placements.find((p) => p.refDes === "U18")).toMatchObject({ copper: "SOIC-8 1.27 mm" });
    expect(res.report.extra).toEqual([]);
    expect(res.report.missing).not.toContain("U18");
  });

  it("a block of names numbered apart from the BoM's is a sheet of the design, and is still reported", () => {
    const res = place({ top: [...c0805(10, 10), ...c0805(20, 10), ...c0805(30, 10)], labels: [label("R1", 10, 11.6), label("R101", 20, 11.6), label("R102", 30, 11.6)], lines });
    expect(res.report.extra.map((e) => e.refDes)).toEqual(["R101", "R102"]);
  });
});
