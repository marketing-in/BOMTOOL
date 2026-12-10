import { describe, expect, it } from "vitest";
import { mountOf, parseCentroid, placementsCsv, readPlacementFile } from "@/lib/board/centroid";
import { autoMap } from "@/lib/bom/columns";
import { scrubRows } from "@/lib/bom/scrub";
import { buildAliasIndex } from "@/lib/normalise";
import { sameBoardSize } from "@/lib/board/upload";

/** Phase 78: what a placement file says of each part beyond where it is. Made-up rows in the shape of a PADS report. */
describe("a placement file's pin count and SMD column", () => {
  const rows = [
    ["RefDes", "Pins", "Layer", "Orient.", "X", "Y", "SMD"],
    ["U3", "5", "Top", "0", "15250", "14700", "No"],
    ["C2", "2", "Bottom", "90", "15400", "14000", "Yes"],
    ["H1", "", "Top", "0", "1000", "1000", ""],
  ];

  it("reads how many pins each part has and whether it is surface-mount", () => {
    const { placements, unit } = parseCentroid(rows);
    expect(unit).toBe("mil");
    expect(placements[0]).toMatchObject({ refDes: "U3", pins: 5, mount: "THT", side: "TOP" });
    expect(placements[1]).toMatchObject({ refDes: "C2", pins: 2, mount: "SMD", side: "BOTTOM" });
    // "Orient." is the angle: read as 0 it lost which way round every part sits.
    expect(placements.map((p) => p.rotation)).toEqual([0, 90, 0]);
    expect(parseCentroid([["RefDes", "Layer", "Orient.", "X", "Y"], ["D1", "Top", "270", "1000", "1000"]]).placements[0].rotation).toBe(270);
    // Nothing said: nothing kept.
    expect(placements[2].pins).toBeUndefined();
    expect(placements[2].mount).toBeUndefined();
  });

  it("reads the mount as a word, or as yes / no under a column named for one of them", () => {
    expect(mountOf("smd", "Yes")).toBe("SMD");
    expect(mountOf("smd", "No")).toBe("THT");
    expect(mountOf("tht", "y")).toBe("THT");
    expect(mountOf("mount", "Through Hole")).toBe("THT");
    expect(mountOf("technology", "SMT")).toBe("SMD");
    expect(mountOf("mount", "maybe")).toBeNull();
  });

  it("keeps both through a merged placement table", () => {
    const merged = placementsCsv(parseCentroid(rows).placements);
    const again = readPlacementFile(new TextEncoder().encode(merged), "merged.csv").placements;
    expect(again[0]).toMatchObject({ refDes: "U3", pins: 5, mount: "THT" });
    expect(again[1]).toMatchObject({ refDes: "C2", pins: 2, mount: "SMD" });
  });
});

describe("a BoM line that says nothing is fitted", () => {
  it("reads 'not installed' and 'open jumpers' as not fitted", () => {
    const aliases = buildAliasIndex([]);
    const rows = [["Ref", "Qty", "Description"], ["Q4 C17", "2", "PARTS NOT INSTALLED"], ["JP22", "1", "OPEN JUMPERS"], ["R2", "1", "10K 0805 RESISTOR"]];
    const lines = scrubRows(rows, 0, autoMap(rows[0]).mapping, aliases);
    expect(lines.map((l) => l.dnp)).toEqual([true, true, false]);
  });
});

describe("Gerbers sent again with a BoM already on file", () => {
  it("are the same board when they come out the same size", () => {
    expect(sameBoardSize({ widthMm: 275.2, heightMm: 164.7 }, { width: 275.21, height: 164.66 })).toBe(true);
    // Another board's Gerbers (a revision kept a wrong board): replaced.
    expect(sameBoardSize({ widthMm: 82.0, heightMm: 81.0 }, { width: 275.2, height: 164.7 })).toBe(false);
  });
});

describe("the placement file's pin count against the line", () => {
  it("flags a line describing another pin count than the footprint has, and leaves strips cut to length alone", async () => {
    const { pinsCheck } = await import("@/lib/board/footprint-match");
    const line = (description: string, mpn = "") => ({ mpn, rawMpn: mpn, description });
    expect(pinsCheck(line("RMC HEADER 3 WAY, STRAIGHT"), 4)?.text).toBe("the placement file gives 4 pins; the line describes a 3-pin part");
    // A description that slipped a row: an 8-pin chip's words on a 144-pin part.
    expect(pinsCheck(line("CURRENT SENSE AMPLIFIER 8 PIN SOIC"), 144)?.level).toBe("mismatch");
    expect(pinsCheck(line("IC OPAMP SO14"), 14)).toBeNull();
    // An exposed pad may add one; a strip sold long is cut to the board; words that say no count are not compared.
    expect(pinsCheck(line("IC BUCK QFN-16 3X3"), 17)).toBeNull();
    expect(pinsCheck(line("1 X 36 BERG STRIP (2MM)"), 2)).toBeNull();
    expect(pinsCheck(line("CUSTOM TRANSFORMER"), 6)).toBeNull();
  });
});
