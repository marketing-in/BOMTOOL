import { describe, expect, it } from "vitest";
import { adjudicate, basisNote, copperCheck, describedCheck, kindsLine, matchFootprints, matchNote, packageOfNumber, waiveRefs, type FootprintMatch, type MatchLineIn, type MatchPlacementIn } from "@/lib/board/footprint-match";
import { packageByNumber } from "@/knowledge/part-bodies";
import { findMismatches, mismatchNote } from "@/lib/bom/mismatch";
import { placementFit, positionSaid } from "@/lib/board/placement-fit";
import { madeFromBoard, FROM_GERBERS } from "@/lib/board/find-parts";
import { sectionStates } from "@/lib/bom/workflow";

/**
 * Phase 85, the board against the BoM: the Fix Workbook's reporting faults, each as a general rule on made-up lines.
 * RC-2 the buckets of step 3 sum to the placements of step 2 · RC-5 no match claim without a BoM · RC-9 a remark in
 * the designator cell is no designator · RC-10 positions in the board's frame · RC-11 what a match compared, and the
 * part number's word on every package conflict.
 */
const line = (lineNo: number, refDes: string, over: Partial<MatchLineIn> = {}): MatchLineIn => ({ id: `l${lineNo}`, lineNo, refDes, pkg: "0603", mpn: `PART-${lineNo}`, dnp: false, ...over });
const at = (refDes: string, over: Partial<MatchPlacementIn> = {}): MatchPlacementIn => ({ refDes, footprint: "R_0603", x: 1, y: 1, side: "TOP", ...over });
const accounted = (m: FootprintMatch) => {
  const t = m.tally!;
  return t.match + t.check + t.mismatch + t.notInBom + t.excluded + t.marks + t.repeated;
};

describe("RC-2 · every placement is in exactly one bucket", () => {
  // A made-up board: two fitted lines, a do-not-populate line, a stray part, marks, and a designator listed twice.
  const lines = [line(1, "R1, R2, R3"), line(2, "U1", { pkg: "SOIC-8" }), line(3, "R8, R9, C8", { dnp: true, mpn: null, pkg: null, description: "PARTS LEFT OFF THIS BUILD" }), line(4, "R40")];
  const placements = [
    at("R1"),
    at("R2"),
    at("R3", { footprint: "R_0805" }),
    at("U1", { footprint: "QFN-16" }),
    at("R8"),
    at("R9", { side: "BOTTOM" }),
    at("C8", { footprint: "C_0603" }),
    at("D5", { footprint: "D_SOD-123" }),
    at("FID1", { footprint: "Fiducial" }),
    at("FID2", { footprint: "Fiducial", side: "BOTTOM" }),
    at("TP1", { footprint: "TestPoint" }),
    at("R1"),
  ];
  const m = matchFootprints(lines, placements);

  it("D-08 / D-09: placements = match + check + do not match + not in the BoM + excluded + marks", () => {
    expect(m.tally).toEqual({ placements: 12, match: 2, check: 0, mismatch: 2, notInBom: 1, excluded: 3, marks: 3, repeated: 1, unaccounted: 0, notOnBoard: 1, printed: 0 });
    expect(accounted(m)).toBe(placements.length);
    // "Not on the board" is a BoM designator with no placement: beside the identity, not part of it.
    expect(m.counts["not-on-board"]).toBe(1);
  });

  it("D-11: lists what it leaves out, and why", () => {
    expect(m.excluded).toEqual([
      { ref: "R8", side: "TOP", x: 1, y: 1, footprint: "R_0603", lineNo: 3 },
      { ref: "R9", side: "BOTTOM", x: 1, y: 1, footprint: "R_0603", lineNo: 3 },
      { ref: "C8", side: "TOP", x: 1, y: 1, footprint: "C_0603", lineNo: 3 },
    ]);
    expect(m.marks!.map((x) => [x.ref, x.kind])).toEqual([["FID1", "fiducial"], ["FID2", "fiducial"], ["TP1", "test-point"]]);
    expect(m.repeated).toEqual(["R1"]);
    expect(m.summary).toContain("3 excluded — do not populate");
    // The marks by what they are (the bucket can hold bare pads and holes too, so it is not summed under two names).
    expect(m.summary).toContain("2 fiducials · 1 test point need no BoM line");
    // The marks are not "parts on the board not in the BoM"; the stray diode is.
    expect(m.refs.filter((r) => r.status === "not-in-bom").map((r) => r.ref)).toEqual(["D5"]);
  });

  it("holds whatever a reviewer waives, and with nothing set aside", () => {
    const w = waiveRefs(m, new Map([["placement:D5", "left empty"], ["footprint:U1", null]]));
    expect(w.tally).toEqual(m.tally);
    expect(w.excluded).toEqual(m.excluded);
    expect(accounted(w)).toBe(placements.length);
    const plain = matchFootprints([line(1, "R1, R2")], [at("R1"), at("R2")]);
    expect(plain.tally).toEqual({ placements: 2, match: 2, check: 0, mismatch: 0, notInBom: 0, excluded: 0, marks: 0, repeated: 0, unaccounted: 0, notOnBoard: 0, printed: 0 });
    expect(plain.summary).toBe("All 2 designators have the same footprint in the BoM and on the board.");
  });

  it("D-10: a name the board prints with no placement shows under not in the BoM, beside the sum and not in it", () => {
    // A board read off its silkscreen: three placements, and a fourth name printed at a land that no BoM line lists.
    const r = matchFootprints([line(1, "R1, R2, R3")], [at("R1"), at("R2"), at("R3")], null, [{ refDes: "Q9", x: 5, y: 5, side: "TOP", copper: "SOT-23" }, { refDes: "TP4", x: 8, y: 5, side: "TOP", copper: "1 pad" }]);
    expect(r.counts).toMatchObject({ match: 3, "not-in-bom": 1 });
    expect(r.tally).toMatchObject({ placements: 3, match: 3, notInBom: 0, marks: 0, unaccounted: 0, printed: 2 });
    expect(accounted(r)).toBe(3);
    // The printed test point is a mark, not a part missing from the BoM.
    expect(r.marks).toEqual([{ ref: "TP4", lineNo: null, side: "TOP", x: 8, y: 5, footprint: "1 pad", kind: "test-point", printed: true, by: "board" }]);
  });

  it("holds over boards of every mix (a sweep of made-up boards)", () => {
    // A small generator with a fixed seed: designators in and out of the BoM, fitted and not, marks, repeats.
    let seed = 20261208;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let board = 0; board < 60; board++) {
      const ls: MatchLineIn[] = [];
      const ps: MatchPlacementIn[] = [];
      const count = 3 + Math.floor(rnd() * 40);
      for (let i = 0; i < count; i++) {
        const kind = rnd();
        const ref = kind < 0.08 ? `FID${i}` : kind < 0.16 ? `TP${i}` : `${"RCUDLQ"[Math.floor(rnd() * 6)]}${i}`;
        const inBom = rnd() < 0.8;
        if (inBom) ls.push(line(ls.length + 1, ref, { dnp: rnd() < 0.15, pkg: rnd() < 0.5 ? "0603" : "SOT-23" }));
        if (rnd() < 0.9) ps.push(at(ref, { side: rnd() < 0.3 ? "BOTTOM" : "TOP", footprint: rnd() < 0.6 ? "R_0603" : null, pins: rnd() < 0.5 ? Math.floor(rnd() * 4) : null, mount: rnd() < 0.5 ? "SMD" : null }));
        if (rnd() < 0.05) ps.push(at(ref));
      }
      const r = matchFootprints(ls, ps);
      if (!ps.length) continue;
      expect(r.tally!.unaccounted, `board ${board}`).toBe(0);
      expect(accounted(r), `board ${board}`).toBe(ps.length);
      expect(r.board!.total + r.tally!.repeated, `board ${board}`).toBe(ps.length);
    }
  });
});

describe("RC-5 · a BoM read off the board proves nothing by agreeing with it", () => {
  // As the upload makes it from Gerbers alone: the board's own parts are the lines.
  const refs = ["R1", "R2", "C1", "U1", "FID1", "TP1"];
  const lines = refs.map((r, i) => line(i + 1, r, { pkg: "0603", mpn: null }));
  const placements = refs.map((r, i) => at(r, { footprint: null, copper: "0603", onPads: true, fits: true, side: i % 3 ? "TOP" : "BOTTOM" }));

  it("D-14: no pass, no percentage: the part count and its breakdown", () => {
    const m = matchFootprints(lines, placements, null, null, { ownBom: true });
    expect(m.level).toBe("none");
    expect(m.title).toBe("Read from the board; no BoM supplied to check against");
    expect(m.summary).toBe("6 parts read: 4 components · 1 fiducial · 1 test point (4 top, 2 bottom). Upload the BoM to check it against this board.");
    expect(matchNote(m)).toBe("Read from the board; no BoM to check against");
    expect(basisNote(m)).toBe("Read from the board; no BoM supplied to check against.");
    expect(`${m.title} ${m.summary} ${matchNote(m)}`).not.toMatch(/%|\bmatch/i);
    // The same board with a BoM the customer supplied is a real check, and may pass.
    expect(matchFootprints(lines, placements).level).toBe("green");
  });

  it("still shows what is wrong with the reading itself, without calling the rest a match", () => {
    const m = matchFootprints(lines, [...placements.slice(1), at("R1", { footprint: null, copper: "SOT-23", onPads: true, fits: false })], null, null, { ownBom: true });
    expect(m.level).toBe("red");
    expect(m.title).toBe("Read from the board; no BoM supplied to check against");
    expect(m.summary).not.toMatch(/designators match/);
  });

  it("keeps the step neither done nor to do, and the mismatch list says the same", () => {
    const m = matchFootprints(lines, placements, null, null, { ownBom: true });
    const mm = findMismatches(m, []);
    expect(mm.ownBom).toBe(true);
    expect(mm.summary).toBe("Read from the board; no BoM supplied to check against. Nothing in the board's own parts list disagrees with itself.");
    expect(mismatchNote(mm)).toBe("Read from the board; no BoM to check against");
    // What the server passes to the step rail for such a BoM (src/server/workflow.ts): no state for either section.
    const states = sectionStates({ mapped: true, lines: 6, unmatched: 0, gerbers: true, placements: 6, match: null, mismatch: null, draft: null });
    expect(states.match).toBeNull();
    expect(states.mismatch).toBeNull();
    // A waived call must not turn the reading into a pass either.
    expect(waiveRefs(m, new Map([["footprint:R1", null]])).level).toBe("none");
  });

  it("knows such a BoM by the name the upload gives it", () => {
    expect(madeFromBoard(`Valve driver — ${FROM_GERBERS}`)).toBe(true);
    expect(madeFromBoard("Valve driver BOM rev B.xlsx")).toBe(false);
    expect(madeFromBoard(null)).toBe(false);
  });
});

describe("RC-9 · a remark in the designator cell is not a designator", () => {
  const m = matchFootprints([], []);
  const row = (lineNo: number, refDes: string) => ({ lineNo, refDes, qtyPerBoard: 1, mpn: `P${lineNo}`, dnp: false, issues: [] as string[] });

  it("D-22: two lines with the same remark do not claim the same place", () => {
    const mm = findMismatches(m, [row(1, "R20 - Extra"), row(2, "Q7 - Extra"), row(3, "C4, C5 - Extra")]);
    expect(mm.groups.find((g) => g.key === "refdes")).toBeUndefined();
    expect(JSON.stringify(mm)).not.toMatch(/EXTRA/i);
  });

  it("still reports a designator two lines really share", () => {
    const mm = findMismatches(m, [row(1, "R1, R5"), row(2, "R20 - Extra"), row(3, "R5 - Extra")]);
    expect(mm.groups.find((g) => g.key === "refdes")!.items).toEqual([{ ref: "R5", lineNo: 3, mpn: "P3", key: "refdes:R5", detail: "also on line 1" }]);
  });

  it("counts the designators of a line the same way for its quantity", () => {
    const mm = findMismatches(m, [{ ...row(1, "R20 - Extra"), qtyPerBoard: 2, issues: ["QTY_REFDES_MISMATCH"] }]);
    expect(mm.groups.find((g) => g.key === "qty")!.items[0].detail).toBe("quantity 2 · 1 designator");
  });
});

describe("RC-10 · a position is said in the board's own frame", () => {
  // Gerbers whose origin lies far from the board: the outline starts at (250, 120). The placement file's own origin
  // is near the board's corner, so the file's numbers are the ones a person can look up.
  const box = { x: 250, y: 120, w: 160, h: 90 };

  it("D-23: gives the placement file's own coordinates, not the Gerbers'", () => {
    const p = { x: 262.9, y: 197.6, fileX: 12.4, fileY: 71.3 };
    expect(positionSaid(p, box)).toBe("12.4, 71.3 mm in the placement file");
    const fit = placementFit({ box, pads: { top: [{ x: 300, y: 150 }], bottom: [] }, placements: [{ refDes: "H3", ...p, side: "TOP", reach: 2 }, { refDes: "R1", x: 300, y: 150, fileX: 49.5, fileY: 23.7, side: "TOP", reach: 2 }] });
    expect(fit.offPad).toEqual(["H3"]);
    expect(fit.why.H3).toBe("no copper pad on the top of the Gerbers where it is placed (12.4, 71.3 mm in the placement file)");
    expect(fit.why.H3).not.toMatch(/262|263|197|198/);
  });

  it("measures from the board's bottom-left corner when the file's own numbers are not within the board's size", () => {
    // A file whose origin is somewhere else (the panel's corner): its numbers would point off the board.
    expect(positionSaid({ x: 262.9, y: 197.6, fileX: 512.4, fileY: 371.3 }, box)).toBe("12.9, 77.6 mm from the board's bottom-left corner");
    // No file coordinates kept (a part read off the silkscreen).
    expect(positionSaid({ x: 262.9, y: 197.6 }, box)).toBe("12.9, 77.6 mm from the board's bottom-left corner");
  });

  it("never gives a coordinate outside the outline", () => {
    expect(positionSaid({ x: 3, y: 3 }, box)).toBeNull();
    const fit = placementFit({ box, pads: null, placements: [{ refDes: "C1", x: 420.5, y: 100, side: "TOP", reach: 2 }, { refDes: "C2", x: 300, y: 150, side: "TOP", reach: 2 }, { refDes: "C3", x: 310, y: 150, side: "TOP", reach: 2 }, { refDes: "C4", x: 320, y: 150, side: "TOP", reach: 2 }] });
    expect(fit.outside).toEqual(["C1"]);
    expect(fit.why.C1).toBe("placed outside the Gerber board outline (10.5 mm beyond the right edge, 20 mm beyond the bottom edge; the board is 160 × 90 mm)");
    // Every coordinate any message gives lies within the board's size.
    for (const why of Object.values(fit.why)) for (const m of why.matchAll(/\((-?[\d.]+), (-?[\d.]+) mm (?:in|from)/g)) expect(Number(m[1]) >= 0 && Number(m[1]) <= box.w && Number(m[2]) >= 0 && Number(m[2]) <= box.h).toBe(true);
  });

  it("carries the miss to a placement the check sets aside (a mounting hole is no part, and still has no copper)", () => {
    const m = matchFootprints([line(1, "R1")], [at("R1"), at("H3", { footprint: null, pins: 1, mount: "THT" })], { level: "amber", note: "1 placement does not sit on the Gerbers: H3", foreign: false, why: { H3: "no copper pad on the top of the Gerbers where it is placed (12.4, 71.3 mm in the placement file)" } });
    expect(m.marks).toEqual([{ ref: "H3", side: "TOP", x: 1, y: 1, footprint: null, lineNo: null, kind: "pad", by: "pins", note: "no copper pad on the top of the Gerbers where it is placed (12.4, 71.3 mm in the placement file)" }]);
    // A hole has no copper to find: the note is kept, and it is no finding against the board.
    expect(m.level).toBe("green");
  });
});

describe("RC-11 · what a match compared", () => {
  // A made-up BoM with no package and no value column: descriptions and part numbers only. The placement file names
  // no footprints either: it gives each part's pin count and whether it is surface-mount.
  const noPkg = (lineNo: number, refDes: string, description: string, mpn: string): MatchLineIn => ({ id: `l${lineNo}`, lineNo, refDes, pkg: null, ownPkg: null, mpn, dnp: false, description, catalogPkg: null });
  const lines = [noPkg(1, "R1, R2", "10K 1% 0805 RESISTOR", "RC0805FR-0710KL"), noPkg(2, "C1", "0.1UF 50V 0603 X7R", "CAP-100N"), noPkg(3, "U1", "DUAL OP-AMP SOIC-8", "OPAMP-8")];
  const on = (refDes: string, copper: string, pins: number): MatchPlacementIn => ({ refDes, footprint: null, x: 1, y: 1, side: "TOP", copper, padCount: pins, pins, mount: "SMD" });
  const placements = [on("R1", "0805", 2), on("R2", "0805", 2), on("C1", "0603", 2), on("U1", "SOIC-8 1.27 mm", 8)];

  it("D-24: detects a BoM with no package data, says so, and calls the figure designators accounted for", () => {
    const m = matchFootprints(lines, placements);
    expect(m.basis).toEqual({ ownBom: false, packages: false, values: false, byName: 0, byPads: 4, byFile: 0, byHand: 0, ownPkg: 0, other: { part: 0, pads: 4, file: 0, hand: 0 } });
    expect(m.level).toBe("green");
    expect(m.title).toBe("Every designator accounted for");
    expect(m.summary).toBe("All 4 designators are on the board, each on pads that fit what its line describes. No package data in this BoM and no values: footprints were not compared by name. Each part was checked against the pads under it (4).");
    expect(matchNote(m)).toBe("4 of 4 designators accounted for");
    expect(basisNote(m)).toMatch(/^No package data in this BoM and no values: footprints were not compared by name\./);
    expect(`${m.title} ${m.summary} ${matchNote(m)}`).not.toMatch(/footprints? match|same footprint/);
    // Each match says what it rests on, for the row that would otherwise show a dash on both sides.
    expect(m.refs.map((r) => [r.ref, r.how, r.why])).toEqual([
      ["R1", "pads", "the pads are 0805, as the line describes"],
      ["R2", "pads", "the pads are 0805, as the line describes"],
      ["C1", "pads", "the pads are 0603, as the line describes"],
      ["U1", "pads", "the pads are SOIC-8, as the line describes"],
    ]);
  });

  it("says the same when something is wrong", () => {
    const m = matchFootprints(lines, [...placements.slice(0, 3), on("U1", "SOIC-14 1.27 mm", 14)]);
    expect(m.level).toBe("red");
    expect(m.summary).toMatch(/^3 of 4 designators accounted for\. 1 footprint does not match\./);
    expect(m.summary).toContain("No package data in this BoM");
  });

  it("keeps the word match where the BoM does name packages", () => {
    const m = matchFootprints([line(1, "R1, R2", { pkg: "0805", ownPkg: "0805" })], [at("R1", { footprint: "R_0805" }), at("R2", { footprint: "R_0805" })]);
    expect(m.basis).toMatchObject({ packages: true, byName: 2, byPads: 0 });
    expect(m.title).toBe("BoM and board match");
    expect(matchNote(m)).toBe("2 of 2 footprints match");
    expect(basisNote(m)).toBeNull();
    // A catalogue package filled in for an empty cell is not the BoM's own package data.
    expect(matchFootprints([line(1, "R1", { pkg: "0805", ownPkg: null })], [at("R1", { footprint: "R_0805" })]).basis!.packages).toBe(false);
    // A caller that does not keep the two apart: the package it gives is taken as the BoM's.
    expect(matchFootprints([line(1, "R1", { pkg: "0805" })], [at("R1", { footprint: "R_0805" })]).basis!.packages).toBe(true);
  });

  it("names the kinds of a board's parts in one line", () => {
    expect(kindsLine({ component: 47, fiducial: 4, "test-point": 4, pad: 0 })).toBe("47 components · 4 fiducials · 4 test points");
    expect(kindsLine({ component: 1, pad: 2 })).toBe("1 component · 2 bare pads and holes");
  });
});

describe("RC-11 · the part number's word on a package conflict", () => {
  it("reads the package a part number itself names", () => {
    expect(packageOfNumber("IRF540NSTRLPBF")).toBe("D2PAK");
    expect(packageOfNumber("STP55NF06")).toBe("TO-220");
    // A 1117 regulator's case letter.
    expect(packageByNumber("AZ1117CH-3.3TRG1")).toBe("SOT-223");
    expect(packageByNumber("AZ1117CD-5.0TRG1")).toBe("TO-252");
    expect(packageByNumber("LM1117MPX-3.3/NOPB")).toBe("SOT-223");
    expect(packageByNumber("LM1117DTX-ADJ")).toBe("TO-252");
    expect(packageByNumber("LM1117T-5.0")).toBe("TO-220");
    expect(packageByNumber("NCP1117ST33T3G")).toBe("SOT-223");
    // A chip passive's size.
    expect(packageOfNumber("RC0805FR-0710KL")).toBe("0805");
    // A number that says nothing.
    expect(packageOfNumber("LM358DR")).toBeNull();
    expect(packageOfNumber("HOUSE-0042")).toBeNull();
    expect(packageOfNumber(null)).toBeNull();
  });

  it("says which side is wrong, the BoM or the board, and nothing when the number sides with neither", () => {
    expect(adjudicate("IRF540NSTRLPBF", { who: "the BoM's package", pkg: "TO-220" }, "TO-263")).toEqual({ package: "D2PAK", right: "board", text: "the part number IRF540NSTRLPBF is a D2PAK: the BoM's package is wrong, the board is right" });
    expect(adjudicate("IRF540NSTRLPBF", { who: "the BoM's package", pkg: "D2PAK" }, "TO-220")).toMatchObject({ right: "bom", text: "the part number IRF540NSTRLPBF is a D2PAK: the BoM's package is right, the board's land is wrong for it" });
    // A number that names a third package settles nothing between the two that disagree: no ruling.
    expect(adjudicate("IRF540NSTRLPBF", { who: "the BoM's package", pkg: "TO-220" }, "SOT-223")).toBeNull();
    expect(adjudicate("RC0805FR-0710KL", { who: "the description", pkg: "0603" }, "0805")?.text).toBe("the part number RC0805FR-0710KL is an 0805: the description is wrong, the board is right");
    // No conflict, an unread side, or a number that names no package: nothing to rule on.
    expect(adjudicate("IRF540NSTRLPBF", { who: "the BoM's package", pkg: "TO-263" }, "D2PAK")).toBeNull();
    expect(adjudicate("IRF540NSTRLPBF", { who: "the BoM's package", pkg: null }, "TO-263")).toBeNull();
    expect(adjudicate("HOUSE-0042", { who: "the BoM's package", pkg: "TO-220" }, "TO-263")).toBeNull();
  });

  it("D-25: rules on every kind of package conflict, not only the BoM's package column against the pads", () => {
    const mpn = "IRF540NSTRLPBF";
    const ruled = "the part number IRF540NSTRLPBF is a D2PAK";
    // 1. The BoM's package column against the pads (as before).
    expect(copperCheck({ pkg: "TO-220", catalogPkg: null, mpn, catalogConfirmed: true }, "TO-263")?.text).toBe(`the pads are TO-263, BoM says TO-220 — ${ruled}: the BoM's package is wrong, the board is right`);
    // 2. The package the description names against the pads (a BoM with no package column).
    expect(describedCheck({ pkg: null, catalogPkg: null, description: "N-CH MOSFET 100V 33A TO-220", mpn }, "TO-263")?.text).toBe(`the pads are TO-263, the description says TO-220 — ${ruled}: the description is wrong, the board is right`);
    // 3. The BoM's package against the footprint the placement file names.
    const named = matchFootprints([line(1, "Q1", { pkg: "TO-220", mpn })], [at("Q1", { footprint: "TO-263-2" })]);
    expect(named.refs[0]).toMatchObject({ status: "mismatch", why: `BoM TO-220, board TO-263 — ${ruled}: the BoM's package is wrong, the board is right` });
    expect(findMismatches(named, []).groups[0].items[0].detail).toBe(`BoM TO-220 · board TO-263-2 — ${ruled}: the BoM's package is wrong, the board is right`);
    // 4. The catalogue's package against the footprint.
    const cat = matchFootprints([line(1, "Q1", { pkg: "TO-263", mpn, catalogPkg: "TO-220" })], [at("Q1", { footprint: "TO-263-2" })]);
    expect(cat.refs[0].why).toBe(`footprint TO-263, catalogue part ${mpn} is TO-220 — ${ruled}: the catalogue's package is wrong, the board is right`);
    // 5. The part number sides with the BoM: the board's land is the wrong one.
    expect(copperCheck({ pkg: "D2PAK", catalogPkg: null, mpn, catalogConfirmed: true }, "TO-252")?.text).toBe(`the pads are TO-252, BoM says D2PAK — ${ruled}: the BoM's package is right, the board's land is wrong for it`);
    // A part number that names no package rules on nothing: the conflict is reported as it was.
    expect(describedCheck({ pkg: null, catalogPkg: null, description: "N-CH MOSFET 100V 33A TO-220", mpn: "HOUSE-0042" }, "TO-263")?.text).toBe("the pads are TO-263, the description says TO-220");
  });
});
