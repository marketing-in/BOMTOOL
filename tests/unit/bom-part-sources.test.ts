import { describe, expect, it } from "vitest";
import { partNumbersOfRow, readPartNumberCell, scrubRows } from "@/lib/bom/scrub";
import { nearPartNumber, samePartNumber } from "@/lib/bom/part-sources";
import { linePartNumber, lineMpnOptions } from "@/lib/bom/mpn-options";
import { findMismatches } from "@/lib/bom/mismatch";
import { readIssue } from "@/lib/bom/issues";
import { toJoins } from "@/lib/refdes";
import { bodyForLine } from "@/lib/board/bodies";
import { validate } from "@/lib/validation/checks";
import type { ColumnMapping } from "@/lib/bom/fields";
import type { FootprintMatch } from "@/lib/board/footprint-match";

/**
 * A made-up house BoM of the shape the accuracy report met (defects 4 – 6): "Maker / PART" in the MFG Part number
 * column, the maker of a second source in Make, its number in MPN. Nothing here is a customer's.
 */
const HEADER = ["Sl.No", "Description", "Circuit ID", "Qty", "MFG Part number", "Make", "MPN"];
const MAPPING = [null, "description", "refDes", "qty", "mpn", "manufacturer", "alternates"] as ColumnMapping;
const read = (...rows: string[][]) => scrubRows([HEADER, ...rows], 0, MAPPING, new Map());
const codes = (issues: string[]) => issues.map((i) => readIssue(i).code);
const detail = (issues: string[], code: string) => issues.map(readIssue).find((i) => i.code === code)?.detail ?? null;

describe("a part-number cell of words is no part number (defect 4)", () => {
  it("reads sizes, makers, remarks and 'no part number' as words, and the number where there is one", () => {
    expect(readPartNumberCell("Size: (OD)9 x (H)12mm. Pitch: 5mm.")).toMatchObject({ mpns: [], note: "Size: (OD)9 x (H)12mm. Pitch: 5mm." });
    expect(readPartNumberCell("Make: Acme/")).toMatchObject({ mpns: [], maker: "Acme" });
    expect(readPartNumberCell("2.00mm pitch (no specific part number)").mpns).toEqual([]);
    expect(readPartNumberCell("Parts reused from old PX200 boards /").mpns).toEqual([]);
    expect(readPartNumberCell("TRANSFORMER").mpns).toEqual([]);
    // A labelled number keeps the label's number; "custom" says no distributor sells it.
    expect(readPartNumberCell("Model: XFMR-0911, custom part")).toMatchObject({ mpns: ["XFMR-0911"], custom: true });
    expect(readPartNumberCell("MPN: CHK-220B (customised part no.)")).toMatchObject({ mpns: ["CHK-220B"], custom: true });
    // The maker in front, however it is written; a remark in brackets after the number.
    expect(readPartNumberCell("ACME: TVS5V0X")).toMatchObject({ mpns: ["TVS5V0X"], maker: "ACME", note: null });
    expect(readPartNumberCell("Big Maker / Sub Brand / RES0R05W3")).toMatchObject({ mpns: ["RES0R05W3"], maker: "Big Maker / Sub Brand" });
    expect(readPartNumberCell("AB / 33S1XYZ120P012M000000 (ABC CRYSTALS LIMITED)").mpns).toEqual(["33S1XYZ120P012M000000"]);
    expect(readPartNumberCell("Make: Acme(Old), MPN: AB12C3467XYZ")).toMatchObject({ mpns: ["AB12C3467XYZ"], maker: "Acme(Old)" });
    // A sentence keeps the one long number it carries.
    expect(readPartNumberCell("744771110 Wurth power inductor").mpns).toEqual(["744771110"]);
  });

  it("leaves a plain part-number cell as it was read before", () => {
    expect(readPartNumberCell("Acme / AC1V227M08012")).toEqual({ mpns: ["AC1V227M08012"], maker: "Acme", note: null, custom: false });
    expect(readPartNumberCell("RC0603FR-0710KL / ERJ-3EKF1002V").mpns).toEqual(["RC0603FR-0710KL", "ERJ-3EKF1002V"]);
    expect(readPartNumberCell("LM317T/NOPB").mpns).toEqual(["LM317T/NOPB"]);
    expect(readPartNumberCell("Rohm, MPN: BA10358F-E2")).toMatchObject({ mpns: ["BA10358F-E2"], maker: "Rohm" });
    expect(readPartNumberCell("MPN.: XY2950CDT- 3.3G").mpns).toEqual(["XY2950CDT-3.3G"]);
    expect(readPartNumberCell("ABC 100 ES").mpns).toEqual(["ABC 100 ES"]);
    expect(readPartNumberCell("SWX810 SJM 250 SMTR LFS").mpns).toEqual(["SWX810 SJM 250 SMTR LFS"]);
    expect(readPartNumberCell("LM358DR\nLM358DT").mpns).toEqual(["LM358DR", "LM358DT"]);
    expect(readPartNumberCell("JST / B12B-XH-A(LF)(SN)").mpns).toEqual(["B12B-XH-A(LF)(SN)"]);
  });

  it("takes the other part-number column's number when the cell is words, and keeps the words as the note", () => {
    const [l] = read(["1", "SCHOTTKY TVS 5V SOD-523", "D3,D4", "2", "ACME: TVS5V0X", "Acme", "TVS5V0X"]);
    expect(l.mpn).toBe("TVS5V0X");
    const [m] = read(["2", "RES 0.05E 3W AXIAL", "R9", "1", "Big Maker / Sub Brand / RES0R05W3", "Big Maker", "RES0R05W3"]);
    expect(m.mpn).toBe("RES0R05W3");
    expect(codes(m.issues)).not.toContain("GENERIC_MPN");
    const [n] = read(["3", "RADIAL ELKO 10UF/50V", "C9", "1", "Size: (OD)5 x (H)11mm.", "Acme", "QA1H106M05011"]);
    expect(n).toMatchObject({ mpn: "QA1H106M05011", note: "Size: (OD)5 x (H)11mm." });
    // The upload, the distributor lookup and the choice of part read the row the same way.
    expect(linePartNumber({ rawMpn: n.rawMpn, rawRow: n.rawRow }, MAPPING)).toEqual({ mpn: "QA1H106M05011", custom: false });
    expect(lineMpnOptions({ rawMpn: n.rawMpn, rawDescription: n.description, rawRow: n.rawRow }, MAPPING).map((o) => o.mpn)).toEqual(["QA1H106M05011"]);
  });

  it("says 'custom / no part number' plainly where no column holds one, and sources nothing by the words", () => {
    const [size, maker, none, custom] = read(
      ["1", "CHOKE DRUM 22UH 24SWG", "L1,L2", "2", "Size: (OD)9 x (H)12mm. Pitch: 5mm.", "0", "0"],
      ["2", "RES 4K7 1/4W MFR", "R7", "1", "Make: Acme/", "Acme", "(blank)"],
      ["3", "HEADER 1X6 STRAIGHT", "J5", "1", "2.54mm pitch (no specific part number)", "Any", "0"],
      ["4", "FLYBACK XFMR, made to drawing", "T2", "1", "Model: XFMR-0911, custom part", "Acme", "0"],
    );
    for (const l of [size, maker, none]) {
      expect(l.mpn).toBeNull();
      expect(detail(l.issues, "GENERIC_MPN")).toMatch(/custom \/ no part number, nothing to source/);
      expect(codes(l.issues)).not.toContain("MISSING_MPN");
      expect(linePartNumber({ rawMpn: l.rawMpn, rawRow: l.rawRow }, MAPPING).mpn).toBeNull();
    }
    expect(custom.mpn).toBe("XFMR-0911");
    expect(detail(custom.issues, "GENERIC_MPN")).toMatch(/custom part.*no distributor sells XFMR-0911/);
    expect(linePartNumber({ rawMpn: custom.rawMpn, rawRow: custom.rawRow }, MAPPING)).toEqual({ mpn: "XFMR-0911", custom: true });
    // The words stay the line's part-number cell as written, so the rule that reads a drum choke's written size still does.
    expect(size.rawMpn).toBe("Size: (OD)9 x (H)12mm. Pitch: 5mm.");
    expect(bodyForLine({ mpn: size.rawMpn, description: size.description, refDes: "L1" })).toMatchObject({ length: 9, height: 12, pitch: 5 });
  });

  it("reads a trimmer's number in the other column as a number, not as watts", () => {
    const [l] = read(["1", "TRIMMER 10K TOP ADJUST", "P4", "1", "Acme / 4410W-2-103LF", "Acme", "4410W-2-103LF"]);
    expect(l.mpn).toBe("4410W-2-103LF");
    expect(lineMpnOptions({ rawMpn: l.rawMpn, rawDescription: l.description, rawRow: ["", "", "", "", "Acme / 4410W-2-103LF", "Acme", "4410W-2-503LF"] }, MAPPING).map((o) => o.mpn)).toEqual([
      "4410W-2-103LF",
      "4410W-2-503LF",
    ]);
  });
});

describe("two part numbers of one maker on a line are a conflict, not a silent choice (defect 5)", () => {
  it("knows one part under two numbers: packing endings, a variant ending, a reel letter", () => {
    expect(samePartNumber("XYZ61200DBVT", "XYZ61200DBVR")).toBe(true);
    expect(samePartNumber("QC339DR2G", "QC339DG")).toBe(true);
    expect(samePartNumber("ABC123CSA+", "ABC123CSA")).toBe(true);
    expect(samePartNumber("XYZ84-C12,215", "XYZ84C12")).toBe(true);
    expect(samePartNumber("TCJB225K025RNJ", "TCJB225K025RN")).toBe(true);
    expect(samePartNumber("QA1J105M05011XY", "QA1J105M05011XY385")).toBe(true);
    // A different figure is another part.
    expect(samePartNumber("AB12C3457XYZ", "AB12C3467XYZ")).toBe(false);
    expect(samePartNumber("ABC232IDR", "ABC232DR")).toBe(false);
    expect(samePartNumber("TPS5430", "TPS54302")).toBe(false);
    expect(nearPartNumber("AB12C3457XYZ", "AB12C3467XYZ")).toBe(true);
    expect(nearPartNumber("QA1E107M05011XY380", "ZK1E107M6L011ZZ480")).toBe(false);
  });

  it("takes the number two sources agree on, keeps the odd one as the conflict's other side, and never tries it", () => {
    const [l] = read(["1", "MCU 100 PIN AB12C3457XYZ QFP", "U5", "1", "Make: Acme(Old), MPN: AB12C3467XYZ", "Acme", "AB12C3457XYZ"]);
    expect(l.mpn).toBe("AB12C3457XYZ");
    expect(l.altMpns).toEqual([]);
    expect(l.conflictMpns).toEqual(["AB12C3467XYZ"]);
    expect(detail(l.issues, "MPN_CONFLICT")).toBe(
      "the line names two part numbers: AB12C3467XYZ (MFG Part number column) and AB12C3457XYZ (MPN column and description) — ask the customer; AB12C3457XYZ is read as the part, as more of the line gives it",
    );
    expect(codes(l.issues)).not.toContain("MULTIPLE_MPN");
  });

  it("keeps the first when no two sources agree, and flags it", () => {
    const [l] = read(["1", "RES 240K 5% 0805", "R19", "1", "ACME / RX08X244JTL", "Acme", "RX08X2403FTL"]);
    expect(l.mpn).toBe("RX08X244JTL");
    expect(detail(l.issues, "MPN_CONFLICT")).toMatch(/RX08X244JTL \(MFG Part number column\) and RX08X2403FTL \(MPN column\).*the first, RX08X244JTL/);
  });

  it("reads another maker's number in the other column as a second source, and a packing ending or a far series as the same line", () => {
    const [second, packing, series] = read(
      ["1", "TVS DIODE 3V3 SOD-523", "D5,D6", "2", "MakerA / ESDX3.3T1G", "MakerB", "ESDX3V3"],
      ["2", "QUAD COMPARATOR SO14", "U3", "1", "Acme, MPN: QC339DR2G", "Acme", "QC339DG"],
      ["3", "RADIAL ELKO 100UF/25V", "C3", "1", "Acme / QA1E107M05011XY380", "Acme", "ZK1E107M6L011ZZ480"],
    );
    for (const l of [second, packing, series]) expect(codes(l.issues)).not.toContain("MPN_CONFLICT");
    expect(second.altMpns).toEqual(["ESDX3V3"]);
    expect(codes(second.issues)).toContain("MULTIPLE_MPN");
    expect(series.altMpns).toEqual(["ZK1E107M6L011ZZ480"]);
  });

  it("flags two makers for one part number where the BoM has no second part-number column", () => {
    const header = ["Description", "Designator", "Qty", "MPN", "Manufacturer"];
    const mapping = ["description", "refDes", "qty", "mpn", "manufacturer"] as ColumnMapping;
    const [l] = scrubRows([header, ["HEX INVERTER", "U2", "1", "MakerA / SN74X04D", "MakerC"]], 0, mapping, new Map());
    expect(detail(l.issues, "MAKER_CONFLICT")).toBe("the part-number cell names MakerA, the maker column MakerC — ask the customer which maker's part is meant");
    // With a second part-number column, the maker column is the second source's maker: no conflict.
    const [m] = read(["1", "HEX INVERTER", "U2", "1", "MakerA / SN74X04D", "MakerC", "74X04D"]);
    expect(codes(m.issues)).not.toContain("MAKER_CONFLICT");
  });

  it("is shown in step 3's mismatches and on the validation page, red", () => {
    const [l] = read(["1", "MCU 100 PIN AB12C3457XYZ QFP", "U5", "1", "Make: Acme(Old), MPN: AB12C3467XYZ", "Acme", "AB12C3457XYZ"]);
    const match = { refs: [], hasBoard: false, marks: [] } as unknown as FootprintMatch;
    const mm = findMismatches(match, [{ lineNo: 1, refDes: "U5", qtyPerBoard: 1, mpn: l.mpn, dnp: false, issues: l.issues }]);
    const g = mm.groups.find((x) => x.key === "conflict");
    expect(g).toMatchObject({ level: "red", title: "Two part numbers on one line" });
    expect(g?.items[0].detail).toMatch(/^the line names two part numbers/);
    const v = validate({ lines: [{ lineNo: 1, refs: ["U5"], mpn: l.rawMpn, manufacturer: "Acme", description: l.description, pkg: null, dnp: false, need: 1, part: null, offers: [], issues: l.issues }], placements: null, footprint: null, competitors: [], calls: [] });
    expect(v.flags.find((f) => f.key === "part:1-MPN_CONFLICT")).toMatchObject({ level: "red" });
  });
});

describe("designators the BoM counts two ways are flagged (defect 6)", () => {
  it("knows a 'to' pair and the run it could also mean", () => {
    expect(toJoins("J3 to J5")).toEqual([{ from: "J3", to: "J5", run: ["J3", "J4", "J5"] }]);
    expect(toJoins("J4 to J5")).toEqual([{ from: "J4", to: "J5", run: ["J4", "J5"] }]);
    expect(toJoins("J5 to P3")).toEqual([]);
    expect(toJoins("R1, R2")).toEqual([]);
  });

  it("reads 'J3 to J5' as one part between its two ends, and says the other reading", () => {
    const [l] = read(["1", "HARNESS, COIL LEAD", "J3 to J5", "1", "", "", ""]);
    expect(detail(l.issues, "REFDES_TO_RANGE")).toBe("J3 to J5: read as one part between J3 and J5 (quantity 1). If it means J3, J4, J5, the quantity should be 3 — ask the customer");
    // One part between two places agrees with its quantity: not also a miscount.
    expect(codes(l.issues)).not.toContain("QTY_REFDES_MISMATCH");
    const [three] = read(["2", "QUICK FIT TAB", "J3 to J5", "3", "", "", ""]);
    expect(detail(three.issues, "REFDES_TO_RANGE")).toBe("J3 to J5: read as one part between J3 and J5, but the quantity 3 counts J3, J4, J5 — ask the customer");
  });

  it("flags a line of test points whose quantity is not their count, with the quantity as the BoM writes it", () => {
    const [whole, part] = read(["1", "TEST PINS", "TP3,TP4", "1", "", "", ""], ["2", "1 X 36 PIN STRIP 2.54MM", "TP7,TP8", "0.05", "", "", ""]);
    expect(codes(whole.issues)).toContain("QTY_REFDES_MISMATCH");
    expect(detail(part.issues, "QTY_REFDES_MISMATCH")).toBe("quantity 0.05 a board (bought as 1) · 2 designators");
    const match = { refs: [], hasBoard: false, marks: [] } as unknown as FootprintMatch;
    const mm = findMismatches(match, [
      { lineNo: 2, refDes: "TP7,TP8", qtyPerBoard: 1, mpn: null, dnp: false, issues: part.issues },
      { lineNo: 3, refDes: "J3 to J5", qtyPerBoard: 1, mpn: null, dnp: false, issues: read(["3", "CABLE", "J3 to J5", "1", "", "", ""])[0].issues },
    ]);
    expect(mm.groups.find((g) => g.key === "qty")?.items.map((i) => i.detail)).toEqual([
      "quantity 0.05 a board (bought as 1) · 2 designators",
      "J3 to J5: read as one part between J3 and J5 (quantity 1). If it means J3, J4, J5, the quantity should be 3 — ask the customer",
    ]);
    // The validation page lists them as well: a mark line is not bought, but the BoM contradicts itself.
    const v = validate({ lines: [{ lineNo: 2, refs: ["TP7", "TP8"], mpn: null, manufacturer: null, description: "1 X 36 PIN STRIP 2.54MM", pkg: null, dnp: false, need: 1, part: null, offers: [], issues: part.issues }], placements: null, footprint: null, competitors: [], calls: [] });
    expect(v.flags.find((f) => f.key === "part:2-QTY_REFDES_MISMATCH")).toMatchObject({ level: "amber", check: "quantity" });
  });
});

describe("the row reading is the same wherever it is asked", () => {
  it("gives the line's part, its second sources and the conflict from one row", () => {
    const row = ["1", "MCU 100 PIN AB12C3457XYZ QFP", "U5", "1", "Make: Acme(Old), MPN: AB12C3467XYZ", "Acme", "AB12C3457XYZ"];
    expect(partNumbersOfRow(row, MAPPING, { header: HEADER })).toMatchObject({ mpn: "AB12C3457XYZ", altMpns: [], conflict: { others: ["AB12C3467XYZ"] } });
    expect(linePartNumber({ rawMpn: "Make: Acme(Old), MPN: AB12C3467XYZ", rawRow: row }, MAPPING).mpn).toBe("AB12C3457XYZ");
  });
});
