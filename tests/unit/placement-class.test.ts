import { describe, expect, it } from "vitest";
import { parseCentroid } from "@/lib/board/centroid";
import { buildFacts, classifyPlacement, classifyPlacements, fileMount, givesPins, jobLineOf, jobRole, lineIsForMarks, notFittedCounts, type JobLine } from "@/lib/board/placement-class";
import { resolveMount } from "@/lib/board/mount";
import { asmParts } from "@/lib/feasibility/parts";
import { countJoints } from "@/lib/feasibility/joints";
import { buildRoute, type RoutePart } from "@/lib/ops/route";
import { bodyFor } from "@/lib/board/bodies";
import { validate, type VLine } from "@/lib/validation/checks";

/**
 * Phase 85, RC-1: a placement is classified from its own data — pin count, SMD column, side — before the BoM is
 * looked at. A made-up board in the shape of a PADS placement report (RefDes, Pins, Layer, Orient., X, Y, SMD), with
 * a BoM that lists some of its test points and leaves out two real parts: the two faults of the Fix Workbook at once
 * (marks counted because the BoM lists them, parts dropped because it does not).
 */
const header = ["RefDes", "Pins", "Layer", "Orient.", "X", "Y", "SMD"];
const row = (ref: string, pins: number | "", layer: "Top" | "Bottom", smd: "Yes" | "No", i: number) => [ref, String(pins), layer, "0", String(1000 + 150 * i), String(1200 + 40 * i), smd];
const rows = [
  header,
  // Surface-mount parts on both sides, in the BoM.
  ...["R1", "R2", "R3", "R4", "C1", "C2", "U1"].map((r, i) => row(r, r === "U1" ? 8 : 2, "Top", "Yes", i)),
  ...["R5", "R6", "C3", "C4", "D1"].map((r, i) => row(r, 2, "Bottom", "Yes", 10 + i)),
  // Through-hole parts in the BoM.
  ...["J1", "K1", "T1"].map((r, i) => row(r, r === "J1" ? 6 : 4, "Top", "No", 20 + i)),
  // Do-not-populate: two SMD on top, one SMD on the bottom, two through-hole headers.
  row("R20", 2, "Top", "Yes", 30),
  row("R21", 2, "Top", "Yes", 31),
  row("C20", 2, "Bottom", "Yes", 32),
  row("P1", 3, "Top", "No", 33),
  row("P2", 3, "Top", "No", 34),
  // Real parts the BoM forgot: one SMD on the bottom, one through-hole.
  row("C9", 2, "Bottom", "Yes", 40),
  row("L9", 2, "Top", "No", 41),
  // Fiducials: no pins.
  row("F1", "", "Top", "Yes", 50),
  row("F2", "", "Top", "Yes", 51),
  row("F3", "", "Bottom", "Yes", 52),
  // Test points the BoM lists on a "TEST POINTS" line: three exposed pads, two drilled.
  row("TP1", 1, "Top", "Yes", 60),
  row("TP2", 1, "Top", "Yes", 61),
  row("TP3", 1, "Top", "Yes", 62),
  row("TP4", 1, "Top", "No", 63),
  row("TP5", 1, "Top", "No", 64),
  // Test points and holes no line lists.
  row("TP6", 1, "Top", "No", 65),
  row("H1", 1, "Top", "No", 66),
  row("H2", 1, "Top", "No", 67),
  // One-pin terminals that are bought parts.
  row("J8", 1, "Top", "No", 70),
  row("J9", 1, "Top", "No", 71),
];
const placements = parseCentroid(rows).placements;

const bom: { refs: string[]; line: JobLine }[] = [
  { refs: ["R1", "R2", "R3", "R4", "R5", "R6"], line: { dnp: false, mpn: "RES-0805-10K", description: "10K 1% 0805 RESISTOR" } },
  { refs: ["C1", "C2", "C3", "C4"], line: { dnp: false, mpn: "CAP-0603-100N", description: "0.1UF 50V 0603" } },
  { refs: ["U1"], line: { dnp: false, mpn: "OPAMP-SO8", description: "DUAL OP-AMP SOIC-8" } },
  { refs: ["D1"], line: { dnp: false, mpn: "DIODE-SOD123", description: "DIODE SOD-123" } },
  { refs: ["J1", "K1", "T1"], line: { dnp: false, mpn: "THT-PARTS", description: "CONNECTOR, RELAY, TRANSFORMER" } },
  { refs: ["TP1", "TP2", "TP3", "TP4", "TP5"], line: { dnp: false, mpn: null, description: "TEST POINTS" } },
  { refs: ["J8", "J9"], line: { dnp: false, mpn: "QF-TAB-2.8", description: "Faston tab 2.8 mm, upright, for PCB" } },
  { refs: ["R20", "R21", "C20", "P1", "P2"], line: { dnp: true, mpn: null, description: "PARTS LEFT OFF THIS BUILD" } },
];
const lineOf = (ref: string) => bom.find((b) => b.refs.includes(ref))?.line ?? null;

describe("classifying a placement from its own data", () => {
  it("knows a file that gives pin counts from one that does not", () => {
    expect(givesPins(placements)).toBe(true);
    expect(givesPins([{ pins: null }, { pins: undefined }, { pins: 2 }])).toBe(false);
    expect(givesPins([])).toBe(false);
  });

  it("no pins is a fiducial, one exposed pad a test point, one drilled pad a bare pad, two pins or more a component", () => {
    const kinds = classifyPlacements(placements);
    expect(["F1", "F2", "F3"].map((r) => kinds.get(r))).toEqual(["fiducial", "fiducial", "fiducial"]);
    expect(["TP1", "TP2", "TP3"].map((r) => kinds.get(r))).toEqual(["test-point", "test-point", "test-point"]);
    // A drilled pad named a test point is one; a hole or a terminal's pad is a bare pad until a BoM line gives it a part.
    expect(["TP4", "TP6", "H1", "J8"].map((r) => kinds.get(r))).toEqual(["test-point", "test-point", "pad", "pad"]);
    expect(["R1", "U1", "J1", "C9", "P1"].map((r) => kinds.get(r))).toEqual(["component", "component", "component", "component", "component"]);
  });

  it("goes by the name only where the file gives no pin counts", () => {
    expect(classifyPlacement({ refDes: "FID2" }, false)).toBe("fiducial");
    expect(classifyPlacement({ refDes: "TP12" }, false)).toBe("test-point");
    expect(classifyPlacement({ refDes: "X1", footprint: "Fiducial_1mm_Mask2mm" }, false)).toBe("fiducial");
    expect(classifyPlacement({ refDes: "X2", footprint: "TestPoint_Pad_D1.5mm" }, false)).toBe("test-point");
    // A fuse and a transformer are not a fiducial and a test point for starting with the same letters.
    expect(classifyPlacement({ refDes: "F1" }, false)).toBe("component");
    expect(classifyPlacement({ refDes: "T1" }, false)).toBe("component");
    expect(classifyPlacement({ refDes: "TPS1" }, false)).toBe("component");
    // With pin counts the count decides, whatever the name.
    expect(classifyPlacement({ refDes: "F1", pins: 2, mount: "SMD" }, true)).toBe("component");
    expect(classifyPlacement({ refDes: "F1", pins: null, mount: "SMD" }, true)).toBe("fiducial");
  });

  it("reads the file's SMD column as the pass the part goes through", () => {
    expect(fileMount("SMD")).toBe("SMD");
    expect(fileMount("THT")).toBe("THT");
    expect(fileMount(null)).toBeNull();
    // The catalogue's default "SMD" and the line's words give way to the file; a mount that is no soldering pass stands.
    expect(resolveMount({ catalogue: "SMD", file: "THT" })).toBe("THT");
    expect(resolveMount({ catalogue: "THT", text: ["RADIAL CAPACITOR"], file: "SMD" })).toBe("SMD");
    expect(resolveMount({ catalogue: "PRESS_FIT", file: "THT" })).toBe("PRESS_FIT");
    expect(resolveMount({ catalogue: "CHASSIS", file: "SMD" })).toBe("CHASSIS");
    expect(resolveMount({ catalogue: "SMD", text: ["RADIAL CAPACITOR"] })).toBe("THT");
  });
});

describe("what the build does with a placement", () => {
  it("fits a component with or without a BoM line, and leaves a mark alone unless a line gives it a part", () => {
    expect(jobRole("component", { dnp: false })).toBe("fit");
    expect(jobRole("component", null)).toBe("no-line");
    expect(jobRole("component", { dnp: true })).toBe("dnp");
    expect(jobRole("fiducial", null)).toBe("mark");
    expect(jobRole("test-point", null)).toBe("mark");
    expect(jobRole("test-point", { dnp: false, mpn: null, description: "TEST POINTS" })).toBe("mark");
    expect(jobRole("test-point", { dnp: false, mpn: "5015", description: "TEST POINT SMD" })).toBe("fit");
    expect(jobRole("pad", { dnp: false, mpn: null, description: "1 X 36 PIN STRIP (2MM)" })).toBe("fit");
    expect(jobRole("pad", { dnp: false, mpn: null, description: "THROUGH HOLE WIRE PAD" })).toBe("mark");
  });

  it("knows a line written for marks from a line for a part", () => {
    expect(lineIsForMarks({ dnp: false, description: "TEST POINTS" })).toBe(true);
    expect(lineIsForMarks({ dnp: false, description: "FIDUCIAL" })).toBe(true);
    expect(lineIsForMarks({ dnp: false, description: "TEST POINTS", mpn: "5015" })).toBe(false);
    // "Through hole" is how a part is mounted, not a hole.
    expect(lineIsForMarks({ dnp: false, description: "TERMINAL 6.3MM THROUGH HOLE" })).toBe(false);
  });

  // The job as the screens get it (src/server/board-view.ts): each placement's facts, the route built from them, and
  // the paste and joint counts built from both. There is no other count: these are the figures the app shows.
  const kinds = classifyPlacements(placements);
  const viewer = placements.map((p) => {
    const facts = buildFacts(kinds.get(p.refDes)!, lineOf(p.refDes), { fromFile: true, bomNamesTheFile: true });
    return { refDes: p.refDes, side: p.side, body: bodyFor(null), pkg: null, ...facts, mount: resolveMount({ catalogue: "SMD", file: fileMount(p.mount) }) };
  });
  const parts: RoutePart[] = viewer.map((v) => ({ refDes: v.refDes, side: v.side, mount: v.mount, pkg: null, family: null, pitchMm: null, category: null, msl: null, dnp: v.dnp, noLine: v.noLine }));
  const route = buildRoute({ parts, board: { layers: 2, finish: "HASL", widthMm: 120, heightMm: 80 }, stage: "PROTOTYPE", buildQty: 50 });
  const step = (key: string) => route.find((s) => s.key === key)!;
  const asm = asmParts(viewer, route);

  it("D-02 / D-04: counts what the mounter places per side, and takes each do-not-populate part out of its own pool", () => {
    // Top: R1–R4, C1, C2, U1. Bottom: R5, R6, C3, C4, D1 and C9, which no line lists.
    expect(step("place-top").refs).toHaveLength(7);
    expect(step("place-bottom").refs).toHaveLength(6);
    // J1, K1, T1, the two one-pin terminals, and L9 with no line.
    expect(step("insert").refs).toHaveLength(6);
    // Do-not-populate parts, each in its pool: a through-hole header left off is not a surface-mount pad left empty.
    expect(asm.dnp.map((p) => `${p.refDes} ${p.mount} ${p.side}`).sort()).toEqual(["C20 SMT BOTTOM", "P1 THT TOP", "P2 THT TOP", "R20 SMT TOP", "R21 SMT TOP"]);
    const dashed = notFittedCounts(viewer);
    expect(dashed).toEqual({ dnp: 5, marks: { fiducial: 3, "test-point": 6, pad: 2, total: 11 } });
    expect(viewer.filter((v) => v.noLine).map((v) => v.refDes)).toEqual(["C9", "L9"]);
    // Every placement is in exactly one of them: placed, inserted, left off by its line, or a mark of the board.
    expect(step("place-top").refs.length + step("place-bottom").refs.length + step("insert").refs.length + dashed.dnp + dashed.marks.total).toBe(placements.length);
    // The old rule — "board parts with a BoM line, less through-hole", with do-not-populate parts taken off by name —
    // gave another figure in both directions: test points the BoM lists counted as placements, C9 dropped.
    const old = placements.filter((p) => lineOf(p.refDes) && !lineOf(p.refDes)!.dnp && p.mount === "SMD").length;
    expect(old).toBe(15);
  });

  it("carries the same facts to the 3D view, the route and the paste and joint counts", () => {
    expect(step("place-bottom").watch).toBe("C9 is on the board with no BoM line: counted here, but nothing to load until the BoM lists it.");
    expect(step("place-top").watch).toBeNull();
    expect(step("insert").watch).toMatch(/^L9 is on the board with no BoM line/);
    const joints = countJoints(asm.parts);
    expect(joints.smt.TOP.placements).toBe(7);
    expect(joints.smt.BOTTOM.placements).toBe(6);
    expect(joints.tht.parts).toBe(6);
    // Fiducials and test points are not do-not-populate parts.
    expect(asm.dnp.some((p) => /^(?:F|TP|H)\d/.test(p.refDes))).toBe(false);
  });

  it("the legend's two counts are different things: do-not-populate parts, and marks of the board", () => {
    // Three parts left off by their line and eight marks are not "11 not fitted (DNP)".
    const drawn = [
      ...["R30", "R31", "C30"].map((refDes) => ({ refDes, dnp: true })),
      ...["FID1", "FID2", "FID3", "FID4"].map((refDes) => ({ refDes, dnp: true, mark: "fiducial" as const })),
      ...["TP1", "TP2", "TP3", "TP4"].map((refDes) => ({ refDes, dnp: true, mark: "test-point" as const })),
      { refDes: "R1", dnp: false },
    ];
    expect(notFittedCounts(drawn)).toEqual({ dnp: 3, marks: { fiducial: 4, "test-point": 4, pad: 0, total: 8 } });
    // A designator the check judged with a fitted line is drawn fitted: in neither count.
    expect(notFittedCounts(drawn, new Set(["R30", "TP1"]))).toMatchObject({ dnp: 2, marks: { "test-point": 3, total: 7 } });
  });

  it("a marks line a person gave a part to is a line for a bought part", () => {
    const stored = { dnp: false, rawMpn: null, rawDescription: "TEST POINT, SMD" };
    // No part number of the customer's and no confirmed part: the line lists marks.
    expect(jobRole("test-point", jobLineOf(stored))).toBe("mark");
    // Our own unconfirmed catalogue guess does not make it a part.
    expect(jobRole("test-point", jobLineOf({ ...stored, partId: "p1", needsReview: true, part: { mpn: "TP-SMD-1" } }))).toBe("mark");
    // A buyer chose a part for it: its test points are placed.
    expect(jobRole("test-point", jobLineOf({ ...stored, partId: "p1", needsReview: false, part: { mpn: "TP-SMD-1" } }))).toBe("fit");
    expect(buildFacts("test-point", jobLineOf({ ...stored, partId: "p1", needsReview: false, part: { mpn: "TP-SMD-1" } }), { fromFile: true, bomNamesTheFile: true })).toEqual({ dnp: false });
    // A designator that is also on a fitted line is not taken out by its do-not-populate line.
    expect(jobLineOf({ dnp: true, rawMpn: "X-1" }, true).dnp).toBe(false);
    expect(jobLineOf({ dnp: true, rawMpn: "X-1" }).dnp).toBe(true);
  });

  it("does not call a part missing where the BoM names no designators of the file at all", () => {
    expect(buildFacts("component", null, { fromFile: true, bomNamesTheFile: false })).toEqual({ dnp: false });
    expect(buildFacts("component", null, { fromFile: true, bomNamesTheFile: true })).toEqual({ dnp: false, noLine: true });
    expect(buildFacts("component", null, { fromFile: true, bomNamesTheFile: true, hardware: true })).toEqual({ dnp: false });
    expect(buildFacts("fiducial", null, { fromFile: true, bomNamesTheFile: true })).toEqual({ dnp: true, mark: "fiducial" });
  });
});

describe("the validation page", () => {
  it("D-05 / D-06: does not flag a fiducial or a test point as a part missing from the BoM", () => {
    const line = (lineNo: number, refs: string[]): VLine => ({ lineNo, refs, mpn: "X", manufacturer: null, description: null, pkg: null, dnp: false, need: 1, part: null, offers: [], issues: [], supplierPn: null, supplier: null });
    const v = validate({
      lines: [line(1, ["R1"])],
      placements: [
        { refDes: "R1", footprint: null, copper: "0805", padCount: 2, snap: "pads", pins: 2, mount: "SMD" },
        { refDes: "C9", footprint: null, copper: "0603", padCount: 2, snap: "pads", pins: 2, mount: "SMD" },
        { refDes: "F1", footprint: null, copper: null, padCount: null, snap: "kept", pins: null, mount: "SMD" },
        { refDes: "TP1", footprint: null, copper: "1 pad", padCount: 1, snap: "pads", pins: 1, mount: "SMD" },
      ],
      footprint: null,
      competitors: [],
      calls: [],
    });
    expect(v.flags.filter((f) => f.check === "placement").map((f) => f.key)).toEqual(["placement:C9"]);
  });
});
