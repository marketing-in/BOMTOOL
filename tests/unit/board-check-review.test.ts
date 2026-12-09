import { describe, expect, it } from "vitest";
import { adjudicate, basisNote, catalogueCheck, copperCheck, judgeRef, marksLabel, marksNote, matchFootprints, matchKind, matchNote, packageOfNumber, reconciled, waiveRefs, type FitIn, type MatchLineIn, type MatchPlacementIn } from "@/lib/board/footprint-match";
import { packageByNumber, powerPackageOf } from "@/knowledge/part-bodies";
import { buildFacts, classifyPlacement, classifyPlacements, jobRole, layoutRefs, type JobLine } from "@/lib/board/placement-class";
import { buildRoute, type RoutePart } from "@/lib/ops/route";
import { findMismatches } from "@/lib/bom/mismatch";

/**
 * The review of Phase 85's board check: each finding as a general rule on made-up lines and placements. What the
 * step says must be what was checked — a ruling only where the part number really names the package, "same
 * footprint" only where two footprints were compared, a mark only where the data says it is one.
 */
const line = (lineNo: number, refDes: string, over: Partial<MatchLineIn> = {}): MatchLineIn => ({ id: `l${lineNo}`, lineNo, refDes, pkg: "0603", mpn: `PART-${lineNo}`, dnp: false, ...over });
const at = (refDes: string, over: Partial<MatchPlacementIn> = {}): MatchPlacementIn => ({ refDes, footprint: "R_0603", x: 1, y: 1, side: "TOP", ...over });

describe("the part number's word: only where the number really names the package", () => {
  it("does not read a transistor's case off a number that is no transistor's", () => {
    // An LED driver numbered like ST's power MOSFETs (STP + figures + letters that are no channel letter).
    for (const mpn of ["STP16CP05MTR", "STP08DP05MTR", "STP1612PW05", "STP24DP05BTR"]) expect(packageByNumber(mpn), mpn).toBeNull();
    // Small-outline HEXFETs and the old metal-can numbers are not TO-220 parts; nor is the TO-262 version (…L).
    for (const mpn of ["IRF9310PBF", "IRF9410", "IRF5801", "IRF150", "IRF3205L", "IRF3205LPBF"]) expect(packageByNumber(mpn), mpn).toBeNull();
    // The through-hole version of a DPAK or D2PAK number ("-1") is another case.
    for (const mpn of ["STD12NF06L-1", "STB55NF06-1", "NTD20N06L-1G", "MJD122-1G"]) expect(packageByNumber(mpn), mpn).toBeNull();
    // The transistors themselves are still read.
    expect(["STP55NF06L", "STP10P6F6", "STW20NK50Z", "STN1HNK60", "STD17NF03LT4", "STB100NF04"].map((m) => powerPackageOf(m))).toEqual(["TO-220", "TO-220", "TO-247", "SOT-223", "DPAK", "D2PAK"]);
    expect(["IRF540N", "IRF3205PBF", "IRF9540NPBF", "IRF5305PBF", "IRFB4110", "IRF3205S", "IRF540NSTRLPBF", "IRL540N"].map((m) => powerPackageOf(m))).toEqual(["TO-220", "TO-220", "TO-220", "TO-220", "TO-220", "D2PAK", "D2PAK", "TO-220"]);
  });

  it("rules only when the number sides with one of the two in conflict", () => {
    // A number that names a third package settles nothing between the two: no ruling, not "neither".
    expect(adjudicate("IRF540NSTRLPBF", { who: "the BoM's package", pkg: "TO-220" }, "SOT-223")).toBeNull();
    expect(adjudicate("STP16CP05MTR", { who: "the BoM's package", pkg: "SO-24" }, "TSSOP-24")).toBeNull();
    const j = judgeRef("U7", line(1, "U7", { pkg: "SOIC-24", mpn: "STP16CP05MTR" }), { footprint: "TSSOP-24" });
    expect(j.status).toBe("mismatch");
    expect(j.why).toBe("BoM SOIC-24, board TSSOP-24");
  });

  it("reads a 1117 regulator's case letter only where the ordering code has one", () => {
    // The series name with no case letter names no package ("ADJ" is the voltage, not a case).
    for (const mpn of ["AZ1117-ADJ", "AZ1117-ADJTR", "AZ1117 ADJ", "AZ1117-3.3", "AZ1117C-ADJ", "LM1117-ADJ", "LM1117-3.3"]) expect(packageByNumber(mpn), mpn).toBeNull();
    expect(adjudicate("AZ1117-ADJ", { who: "the BoM's package", pkg: "SOT-223" }, "SOT-89")).toBeNull();
    expect(adjudicate("AZ1117-ADJ", { who: "the BoM's package", pkg: "SOT-223" }, "TO-252")).toBeNull();
    // Full ordering codes, typed with or without the hyphen.
    expect(["AZ1117CH-3.3TRG1", "AZ1117CH2-3.3TRG1", "AZ1117CH-2.5TRG1", "AZ1117IH-ADJTRG1", "AZ1117EH-3.3TRG1", "AZ1117H-ADJTRE1", "AZ1117CH"].map((m) => packageByNumber(m))).toEqual(Array(7).fill("SOT-223"));
    expect(["AZ1117CD-5.0TRG1", "AZ1117D-3.3TRE1", "AZ1117ID-3.3TRG1"].map((m) => packageByNumber(m))).toEqual(Array(3).fill("TO-252"));
    expect(["AZ1117CR-ADJTRG1", "AZ1117R-3.3TRE1", "AZ1117CR2-1.8TRG1"].map((m) => packageByNumber(m))).toEqual(Array(3).fill("SOT-89"));
    expect(packageByNumber("NCV1117ST50T3G")).toBe("SOT-223");
    expect(packageByNumber("NCP1117IDT33RKG")).toBe("TO-252");
  });
});

describe("a case letter that means another package at another maker", () => {
  // "LM1117S" is a TO-263 from Texas Instruments and a SOT-223 from other makers: the letter alone does not say.
  const said = { who: "the BoM's package", pkg: "SOT-223" };

  it("rules only when the line's maker is the one the letter is known for", () => {
    expect(packageByNumber("LM1117S-3.3")).toBeNull();
    expect(packageByNumber("LM1117S-3.3", "HTC Korea")).toBeNull();
    expect(packageByNumber("LM1117S-3.3", "Texas Instruments")).toBe("TO-263");
    expect(packageByNumber("LM1117SX-3.3/NOPB", "TI")).toBe("TO-263");
    expect(adjudicate("LM1117S-3.3", said, "TO-263", "Texas Instruments")?.text).toBe("the part number LM1117S-3.3 is a TO-263: the BoM's package is wrong, the board is right");
  });

  it("says it cannot tell, and blames neither side, when the maker is not known or is another", () => {
    const text = "cannot tell from the part number LM1117S-3.3: its letter S is a TO-263 from Texas Instruments and a SOT-223 from other makers";
    expect(adjudicate("LM1117S-3.3", said, "TO-263")).toEqual({ package: null, right: "unknown", text });
    expect(adjudicate("LM1117S-3.3", said, "TO-263", "HTC Korea")?.right).toBe("unknown");
    // With the sides swapped it still does not rule against the board.
    expect(adjudicate("LM1117S-3.3", { who: "the BoM's package", pkg: "TO-263" }, "SOT-223")?.right).toBe("unknown");
    const note = copperCheck({ pkg: "SOT-223", catalogPkg: null, mpn: "LM1117S-3.3", catalogConfirmed: true }, "TO-263");
    expect(note?.text).toBe(`the pads are TO-263, BoM says SOT-223 — ${text}`);
    // The letters with one meaning at every maker looked at still rule without a maker.
    expect(packageByNumber("LM1117MPX-3.3/NOPB")).toBe("SOT-223");
    expect(packageByNumber("LM1117T-5.0")).toBe("TO-220");
  });

  it("carries the maker from the line", () => {
    const j = judgeRef("U2", line(1, "U2", { pkg: "SOT-223", mpn: "LM1117S-3.3", maker: "Texas Instruments" }), { footprint: "TO-263-3" });
    expect(j.why).toBe("BoM SOT-223, board TO-263 — the part number LM1117S-3.3 is a TO-263: the BoM's package is wrong, the board is right");
  });
});

describe("a ruling rests on a number the customer wrote, or one a person confirmed", () => {
  const guess = { pkg: null, catalogPkg: "TO-263", mpn: "IRF540NSTRLPBF", catalogConfirmed: false } as const;

  it("does not rule against the board on our own unconfirmed catalogue match", () => {
    // A house number, fuzzy-matched to a catalogue part whose number names a D2PAK: the board may be right, the guess wrong.
    expect(catalogueCheck({ ...guess, rawMpn: "HV-FET-0042" }, "TO-220")?.text).toBe("the matched catalogue part IRF540NSTRLPBF is TO-263, board TO-220: confirm the match");
    expect(copperCheck({ ...guess, rawMpn: "HV-FET-0042" }, "TO-220")?.text).toBe("the pads are TO-220, part IRF540NSTRLPBF is TO-263: confirm the match");
    expect(copperCheck({ ...guess, rawMpn: null }, "TO-220")?.text).toBe("the pads are TO-220, part IRF540NSTRLPBF is TO-263: confirm the match");
  });

  it("rules on the customer's own number when that names the package", () => {
    expect(copperCheck({ ...guess, rawMpn: "IRF540NS" }, "TO-220")?.text).toBe("the pads are TO-220, part IRF540NSTRLPBF is TO-263: confirm the match — the part number IRF540NS is a D2PAK: the catalogue's package is right, the board's land is wrong for it");
  });

  it("keeps the ruling for a confirmed match", () => {
    expect(copperCheck({ ...guess, catalogConfirmed: true, rawMpn: "HV-FET-0042" }, "TO-220")?.text).toBe("the pads are TO-220, part IRF540NSTRLPBF is TO-263 — the part number IRF540NSTRLPBF is a D2PAK: the catalogue's package is right, the board's land is wrong for it");
  });

  it("does not rule on a cell of alternates unless every one of them names the same package", () => {
    expect(packageOfNumber("IRF540NS / STB55NF06")).toBe("D2PAK");
    expect(packageOfNumber("STP55NF06 / IRF540NS")).toBeNull();
    expect(packageOfNumber("IRF540NS / HV-FET-0042")).toBeNull();
    // A slash inside one number is no list.
    expect(packageOfNumber("LM1117MPX-3.3/NOPB")).toBe("SOT-223");
  });
});

describe("\"same footprint\" is said only of footprints that were compared", () => {
  // One line with a package cell, six headers without: the placement file names no footprints, so the six are
  // matched by their pin count and through-hole column.
  const header = (n: number): MatchLineIn => ({ id: `h${n}`, lineNo: n, refDes: `J${n}`, pkg: null, ownPkg: null, mpn: `HDR-${n}`, dnp: false, description: "PIN HEADER 1X4 2.54MM THROUGH HOLE", catalogPkg: null });
  const lines = [line(1, "U1", { pkg: "SOIC-8", ownPkg: "SOIC-8" }), ...[2, 3, 4, 5, 6, 7].map(header)];
  const placements = [at("U1", { footprint: "SOIC-8" }), ...[2, 3, 4, 5, 6, 7].map((n) => at(`J${n}`, { footprint: null, copper: "1×4 through-hole 2.54 mm", padCount: 4, pins: 4, mount: "THT" }))];

  it("a BoM with a sparsely filled package column does not claim a footprint match for the lines without one", () => {
    const m = matchFootprints(lines, placements);
    expect(m.basis).toMatchObject({ packages: true, byName: 1, byFile: 6 });
    expect(m.level).toBe("green");
    for (const text of [m.title, m.summary, matchNote(m)]) expect(text).not.toMatch(/All 7 designators have the same footprint|footprints match|BoM and board match/);
    expect(m.title).toBe("Every designator accounted for");
    expect(matchNote(m)).toBe("7 of 7 designators accounted for");
    // What was compared is said, with its counts.
    expect(m.summary).toContain("1 of 7 has the same footprint in the BoM and on the board");
    expect(m.summary).toContain("its pin count and SMD / through-hole (6)");
    expect(basisNote(m)).not.toBeNull();
  });

  it("still says match where every match compared the BoM's own package", () => {
    const m = matchFootprints([line(1, "R1, R2", { pkg: "0805", ownPkg: "0805" }), line(2, "U1", { pkg: null, ownPkg: null, mpn: "X" })], [at("R1", { footprint: "R_0805" }), at("R2", { footprint: "R_0805" }), at("U1", { footprint: "QFN-16" })]);
    // U1's line names no package: it is to check, not a match — the two matches both compared footprints.
    expect(m.counts).toMatchObject({ match: 2, check: 1 });
    expect(m.summary).toMatch(/^2 of 3 designators match\./);
  });
});

describe("what a match is called follows what the matches rest on", () => {
  it("footprint, accounted for, or read from the board", () => {
    const named = matchFootprints([line(1, "R1", { pkg: "0805", ownPkg: "0805" })], [at("R1", { footprint: "R_0805" })]);
    expect(matchKind(named)).toBe("footprint");
    expect(named.summary).toBe("The 1 designator has the same footprint in the BoM and on the board.");
    // A part a person marked on the board was compared with nothing: the board as a whole is not a footprint match.
    const hand = matchFootprints([line(1, "R1", { pkg: "0805", ownPkg: "0805" }), line(2, "M1", { pkg: "MODULE", ownPkg: "MODULE" })], [at("R1", { footprint: "R_0805" }), at("M1", { footprint: null, manual: true })]);
    expect(matchKind(hand)).toBe("accounted");
    expect(hand.basis).toMatchObject({ ownPkg: 1, other: { part: 0, pads: 0, file: 0, hand: 1 } });
    expect(hand.summary).toBe("All 2 designators are on the board and accounted for. 1 of 2 has the same footprint in the BoM and on the board. 1 part marked on the board by hand was not compared.");
    expect(matchKind(matchFootprints([line(1, "R1")], [at("R1")], null, null, { ownBom: true }))).toBe("read");
  });
});

describe("a catalogue package is not shown as the BoM's", () => {
  const cat = (refDes: string, over: Partial<MatchLineIn> = {}) => line(1, refDes, { pkg: "0805", ownPkg: null, catalogPkg: "0805", catalogConfirmed: true, ...over });

  it("says whose package was compared when the BoM names none", () => {
    const m = matchFootprints([cat("R1, R2")], [at("R1", { footprint: "R_0805" }), at("R2", { footprint: "R_0805" })]);
    expect(m.refs.map((r) => [r.bomPkg, r.partPkg])).toEqual([[null, "0805"], [null, "0805"]]);
    expect(m.refs[0].why).toBe("footprint 0805, as the matched part's package");
    expect(m.summary).toContain("No package data in this BoM");
    // A name was compared (the catalogue's): the summary does not say none was, nor claim a pad check that was not made.
    expect(m.summary).not.toMatch(/not compared by name|pads that fit/);
    expect(m.summary).toContain("the matched catalogue part's package (2)");
  });

  it("words a disagreement as the matched part's, not the BoM's", () => {
    const m = matchFootprints([cat("R1, R2")], [at("R1", { footprint: "R_0603" }), at("R2", { footprint: "R_0805" })]);
    const r1 = m.refs.find((r) => r.ref === "R1")!;
    expect(r1.status).toBe("mismatch");
    expect(r1.why).toBe("matched part 0805, board 0603");
    expect(findMismatches(m, []).groups[0].items[0].detail).toBe("matched part 0805 · board R_0603");
    expect(JSON.stringify(m.refs)).not.toMatch(/BoM 0805/);
  });

  it("only asks to confirm when the catalogue match is our own guess", () => {
    const m = matchFootprints([cat("C1", { catalogConfirmed: false, rawMpn: null, mpn: "CC0805KRX7R9BB104" })], [at("C1", { footprint: "C_0603" })]);
    expect(m.refs[0].status).toBe("check");
    expect(m.refs[0].why).toBe("matched part 0805 (match not confirmed), board 0603: confirm the match");
    expect(m.level).toBe("amber");
  });

  it("on the pads too", () => {
    const j = judgeRef("R1", cat("R1"), { footprint: null, copper: "0805", padCount: 2 });
    expect(j).toMatchObject({ status: "match", why: "the pads are 0805, as the matched part's package says", how: "pads" });
  });
});

describe("what is no part, in a placement file with no pin counts", () => {
  const rows = [
    { refDes: "R1", side: "TOP", footprint: "R_0603_1608Metric" },
    { refDes: "C9", side: "TOP", footprint: "C_0603_1608Metric" },
    { refDes: "MH1", side: "TOP", footprint: "MountingHole_3.2mm_M3" },
    { refDes: "H2", side: "TOP", footprint: "HOLE" },
    { refDes: "JP1", side: "TOP", footprint: "SolderJumper-2_P1.3mm_Open_RoundedPad1.0x1.5mm" },
    { refDes: "NT1", side: "TOP", footprint: "NetTie-2_SMD_Pad0.5mm" },
    { refDes: "G1", side: "TOP", footprint: "LOGO_CE" },
    { refDes: "LOGO2", side: "BOTTOM", footprint: null, value: "LOGO" },
    { refDes: "U5", side: "TOP", footprint: "RF_Module_12x16mm_WithMountingHoles" },
    { refDes: "FID1", side: "TOP", footprint: "Fiducial_1mm_Mask2mm" },
  ];
  const lineOf = (ref: string): JobLine | null => (ref === "R1" || ref === "U5" ? { dnp: false, mpn: "X-1" } : null);
  // The route as the app builds it from each placement's facts (src/server/board-view.ts).
  const routeFor = (of: (ref: string) => JobLine | null) => {
    const kinds = classifyPlacements(rows);
    const parts: RoutePart[] = rows.map((p) => {
      const facts = buildFacts(kinds.get(p.refDes)!, of(p.refDes), { fromFile: true, bomNamesTheFile: true });
      return { refDes: p.refDes, side: p.side as "TOP" | "BOTTOM", mount: null, pkg: null, family: null, pitchMm: null, category: null, msl: null, dnp: facts.dnp, noLine: facts.noLine };
    });
    return buildRoute({ parts, board: { layers: 2, finish: "HASL", widthMm: 80, heightMm: 50 }, stage: "PROTOTYPE", buildQty: 10 });
  };

  it("a mounting hole, a solder jumper, a net tie and a logo are marks of the board, by their footprint's name", () => {
    const kinds = classifyPlacements(rows);
    expect(["MH1", "H2", "JP1", "NT1", "G1", "LOGO2"].map((r) => kinds.get(r))).toEqual(Array(6).fill("pad"));
    expect(kinds.get("FID1")).toBe("fiducial");
    // A real part no line lists stays a part; so does a module whose footprint name only mentions mounting holes.
    expect(["R1", "C9", "U5"].map((r) => kinds.get(r))).toEqual(["component", "component", "component"]);
    // With pin counts too: a net tie of two pads is no two-pin part.
    expect(classifyPlacement({ refDes: "NT2", pins: 2, mount: "SMD", footprint: "NetTie-2_SMD_Pad0.5mm" }, true)).toBe("pad");
    expect(classifyPlacement({ refDes: "MH3", pins: 0, footprint: "Lib:MountingHole_3.2mm_M3" }, true)).toBe("pad");
  });

  it("they are not machine placements, and a real part with no line still is", () => {
    const place = routeFor(lineOf).find((s) => s.key === "place-top")!;
    expect([...place.refs].sort()).toEqual(["C9", "R1", "U5"]);
    expect(place.watch).toMatch(/^C9 is on the board with no BoM line/);
    expect(routeFor(lineOf).flatMap((s) => s.refs).some((r) => /^(?:MH|H|JP|NT|G|LOGO|FID)\d/.test(r))).toBe(false);
  });

  it("a BoM line that gives a solder jumper a part still fits it", () => {
    const of = (ref: string) => (ref === "JP1" ? { dnp: false, mpn: "RC0603JR-070RL", description: "0R LINK 0603" } : lineOf(ref));
    expect(jobRole("pad", of("JP1"))).toBe("fit");
    expect([...routeFor(of).find((s) => s.key === "place-top")!.refs].sort()).toEqual(["C9", "JP1", "R1", "U5"]);
  });
});

describe("a name the placement gives itself, inside the one-pin kinds", () => {
  it("a one-pad surface-mount fiducial is a fiducial, not a test point", () => {
    expect(classifyPlacement({ refDes: "FID1", pins: 1, mount: "SMD" }, true)).toBe("fiducial");
    expect(classifyPlacement({ refDes: "X1", pins: 1, mount: "SMD", footprint: "Fiducial_1mm_Mask2mm" }, true)).toBe("fiducial");
    // Unnamed, the SMD column still decides; and two pins is a component whatever the name.
    expect(classifyPlacement({ refDes: "X2", pins: 1, mount: "SMD" }, true)).toBe("test-point");
    expect(classifyPlacement({ refDes: "X3", pins: 1, mount: "THT" }, true)).toBe("pad");
    expect(classifyPlacement({ refDes: "FID9", pins: 2, mount: "SMD" }, true)).toBe("component");
  });
});

describe("a BoM with no placement file: only designators the board can carry are laid out", () => {
  it("a remark or a hardware word in the designator cell becomes no part, in the layout or the route", () => {
    const lines = [{ refDes: "R20 - reworked" }, { refDes: "15mm (see drawing) - reworked" }, { refDes: "WASHERS" }, { refDes: "C1, C2" }, { refDes: null }];
    const refs = layoutRefs(lines);
    expect(refs.map((r) => r.ref)).toEqual(["R20", "C1", "C2"]);
    expect(refs[0].line).toBe(lines[0]);
    const parts: RoutePart[] = refs.map(({ ref }) => ({ refDes: ref, side: "TOP", mount: null, pkg: null, family: null, pitchMm: null, category: null, msl: null, dnp: false }));
    const route = buildRoute({ parts, board: { layers: 2, finish: "HASL", widthMm: 80, heightMm: 50 }, stage: "PROTOTYPE", buildQty: 10 });
    expect(route.find((s) => s.key === "place-top")!.refs).toHaveLength(3);
    expect(route.flatMap((s) => s.refs).join(" ")).not.toMatch(/REWORKED|15MM|WASHERS|DRAWING/);
  });
});

describe("the marks bucket says what it holds, and how each was told", () => {
  const off = "no copper pad on the top of the Gerbers where it is placed (20, 12 mm in the placement file)";
  // A placement file with pin counts: parts, a fiducial (no pins), a test point (one SMD pin), drilled one-pin pads.
  const placements = [at("R1", { pins: 2, mount: "SMD" }), at("R2", { pins: 2, mount: "SMD" }), at("R3", { pins: 2, mount: "SMD" }), at("FID1", { footprint: null, pins: 0 }), at("TP1", { footprint: null, pins: 1, mount: "SMD" }), at("H1", { footprint: null, pins: 1, mount: "THT" }), at("H2", { footprint: null, pins: 1, mount: "THT" })];
  const lines = [line(1, "R1, R2, R3")];

  it("is not called fiducials and test points when it holds bare pads and holes too", () => {
    const m = matchFootprints(lines, placements);
    expect(m.marks!.map((x) => [x.ref, x.kind, x.by])).toEqual([["FID1", "fiducial", "pins"], ["TP1", "test-point", "pins"], ["H1", "pad", "pins"], ["H2", "pad", "pins"]]);
    expect(marksLabel(m.marks!)).toBe("Fiducials, test points, bare pads and holes");
    expect(m.summary).toContain("1 fiducial · 1 test point · 2 bare pads and holes need no BoM line");
    expect(m.summary).not.toMatch(/4 fiducials and test points/);
    expect(marksLabel(m.marks!.slice(0, 2))).toBe("Fiducials & test points");
    expect(marksLabel(m.marks!.slice(2))).toBe("Bare pads and holes");
  });

  it("words how the marks were told from what was really used", () => {
    const byPins = marksNote(matchFootprints(lines, placements).marks!);
    expect(byPins).toMatch(/^Told by the placement file's pin counts/);
    expect(byPins).not.toMatch(/read off the board|gives no pin count/);
    // A file with no pin counts: only the name told them.
    const byName = matchFootprints(lines, [at("R1"), at("R2"), at("R3"), at("FID1", { footprint: "Fiducial_1mm" }), at("MH1", { footprint: "MountingHole_3.2mm_M3" })]);
    expect(byName.marks!.map((x) => [x.ref, x.kind, x.what, x.by])).toEqual([["FID1", "fiducial", undefined, "name"], ["MH1", "pad", "mounting hole", "name"]]);
    expect(marksNote(byName.marks!)).toMatch(/^Told by name/);
    expect(marksNote(byName.marks!)).not.toMatch(/no pins is a fiducial/);
    // A board read off its own copper, with no placement data at all: no pin-count rule is claimed.
    const read = matchFootprints([line(1, "R1")], [at("R1", { footprint: null, copper: "0603", onPads: true, fits: true }), at("TP1", { footprint: "Test point", padCount: 1, onPads: true }), at("TP2", { footprint: "Test point", padCount: 1, onPads: true })], null, null, { ownBom: true });
    expect(read.marks!.every((x) => x.by === "board")).toBe(true);
    expect(marksNote(read.marks!)).toBe("Lone bare pads read off the board's copper, named as the board prints them. Where it prints no name the pad is numbered here, and a fiducial cannot always be told from a test point. Nothing to fit, so no BoM line is needed.");
    expect(marksNote(read.marks!)).not.toMatch(/placement|pin count/);
  });

  it("a lone pad the board reader could not name is a bare pad, not a test point", () => {
    expect(classifyPlacement({ refDes: "PAD3", footprint: "Bare pad" }, false)).toBe("pad");
  });

  it("a fiducial or a test point that misses the Gerbers is a finding: the step is not green, and the list has it", () => {
    const fit: FitIn = { level: "amber", note: "2 placements do not sit on the Gerbers: FID1, H1", foreign: false, why: { FID1: off, H1: off } };
    const m = matchFootprints(lines, placements, fit);
    expect(m.level).toBe("amber");
    expect(m.title).toBe("Almost — a few to check by eye");
    expect(m.summary).toContain("1 fiducial or test point not on the Gerbers");
    expect(matchNote(m)).toBe("1 to check by eye");
    // Still a mark: the buckets add up as before.
    expect(m.tally).toMatchObject({ placements: 7, match: 3, marks: 4, unaccounted: 0 });
    const mm = findMismatches(m, []);
    expect(mm.level).toBe("amber");
    expect(mm.groups.map((g) => [g.key, g.level, g.items.map((i) => [i.ref, i.detail, i.key])])).toEqual([["board", "amber", [["FID1", `fiducial: ${off}`, "placement:FID1"]]]]);
    // A drilled bare pad or hole is exempt (a mounting hole has no copper to find): H1 is in neither.
    expect(JSON.stringify(mm.groups)).not.toMatch(/H1/);
    // A reviewer's "not a problem" clears it, here and in the list.
    const w = waiveRefs(m, new Map([["placement:FID1", "removed in this revision"]]));
    expect(w.level).toBe("green");
    expect(w.marks!.find((x) => x.ref === "FID1")!.waived).toBe("removed in this revision");
    const wm = findMismatches(w, [], new Map([["placement:FID1", "removed in this revision"]]));
    expect(wm.total).toBe(0);
    expect(wm.waived.map((x) => x.ref)).toEqual(["FID1"]);
  });
});

describe("the sum under the tiles uses the tiles' own figures", () => {
  // R1 matches, R2 is on another footprint, D5 has no line; a do-not-populate part and a fiducial are set aside.
  const m = matchFootprints([line(1, "R1, R2"), line(2, "R9", { dnp: true })], [at("R1"), at("R2", { footprint: "R_0805" }), at("D5", { footprint: "D_SOD-123" }), at("R9"), at("FID1", { footprint: "Fiducial" })]);
  const sum = (x: typeof m) => Object.fromEntries(reconciled(x)!.terms.map((t) => [t.key, t.count]));

  it("with nothing waived, each term is its tile", () => {
    expect(sum(m)).toEqual({ match: 1, check: 0, mismatch: 1, notInBom: 1, waived: 0, excluded: 1, marks: 1, repeated: 0 });
    expect(sum(m).mismatch).toBe(m.counts.mismatch);
    expect(reconciled(m)).toMatchObject({ placements: 5, unaccounted: 0 });
  });

  it("a designator marked not a problem leaves its bucket in the sum as it does in the tile, and is a term of its own", () => {
    const w = waiveRefs(m, new Map([["footprint:R2", null], ["placement:D5", "left empty"]]));
    expect(w.counts).toMatchObject({ match: 1, mismatch: 0, "not-in-bom": 0 });
    expect(sum(w)).toEqual({ match: 1, check: 0, mismatch: 0, notInBom: 0, waived: 2, excluded: 1, marks: 1, repeated: 0 });
    expect(sum(w).mismatch).toBe(w.counts.mismatch);
    expect(sum(w).notInBom).toBe(w.counts["not-in-bom"]);
    // The terms still add up to the placements.
    expect(reconciled(w)).toMatchObject({ placements: 5, unaccounted: 0 });
  });

  it("a waived BoM designator that nothing places is beside the sum, not in it", () => {
    const n = matchFootprints([line(1, "R1, R50")], [at("R1")]);
    const w = waiveRefs(n, new Map([["placement:R50", null]]));
    expect(sum(w)).toMatchObject({ match: 1, waived: 0 });
    expect(reconciled(w)!.unaccounted).toBe(0);
  });
});
