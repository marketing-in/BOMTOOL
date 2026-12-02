import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseCentroid, parseEagleMount, placementsCsv, readPlacementFile, splitAlignedTable, splitPosFile } from "@/lib/board/centroid";
import { classifyLayer } from "@/lib/board/layers";
import { parseBomFile } from "@/lib/bom/parse";

describe("centroid parsing", () => {
  it("reads the Altium-style sample with mm suffixes", () => {
    const buf = readFileSync(path.resolve("samples/board/GW-200/GW200_PickPlace.csv"));
    const { rows } = parseBomFile(buf, "GW200_PickPlace.csv");
    const { placements, unit } = parseCentroid(rows);
    expect(unit).toBe("mm");
    expect(placements.length).toBe(76);
    expect(placements.find((p) => p.refDes === "U2")).toMatchObject({ x: 50, y: 40, side: "TOP", footprint: "QFN-48" });
  });

  it("reads a KiCad .pos file in mm with bottom-side parts and negative rotation", () => {
    const pos = `### Footprint positions
## Unit = mm, Angle = deg.
# Ref     Val       Package                 PosX       PosY       Rot  Side
C1        100n      C_0603_1608Metric      101.6000  -50.8000   -90.0  top
U1        RP2040    QFN-56                 120.0000  -60.0000   0.0    bottom
## End`;
    const { placements, unit } = parseCentroid(splitPosFile(pos));
    expect(unit).toBe("mm");
    expect(placements).toEqual([
      { refDes: "C1", x: 101.6, y: -50.8, rotation: 270, side: "TOP", footprint: "C_0603_1608Metric", value: "100n" },
      { refDes: "U1", x: 120, y: -60, rotation: 0, side: "BOTTOM", footprint: "QFN-56", value: "RP2040" },
    ]);
  });

  it("detects mil from magnitude and converts", () => {
    const rows = [["Ref", "X", "Y", "Rotation", "Side"], ["R1", "2000", "1000", "45", "B"]];
    const { placements, unit } = parseCentroid(rows);
    expect(unit).toBe("mil");
    expect(placements[0]).toMatchObject({ x: 50.8, y: 25.4, side: "BOTTOM", rotation: 45 });
  });

  it("fails clearly without X/Y columns", () => {
    expect(() => parseCentroid([["a", "b"]])).toThrow(/designator and X\/Y/);
  });
});

describe("pick-and-place files of every tool", () => {
  const enc = (t: string) => new TextEncoder().encode(t);
  /** UTF-16 little-endian with its byte-order mark, as some tools save their exports. */
  const utf16 = (t: string) => {
    const out = new Uint8Array(2 + t.length * 2);
    out.set([0xff, 0xfe]);
    for (let i = 0; i < t.length; i++) out.set([t.charCodeAt(i) & 255, t.charCodeAt(i) >> 8], 2 + i * 2);
    return out;
  };

  it("reads a UTF-16, tab-separated list with quoted values and a unit on every number", () => {
    const text = 'Designator\tFootprint\tMid X\tMid Y\tRef X\tRef Y\tPad X\tPad Y\tLayer\tRotation\tComment\n"C1"\t"C0805"\t"56mm"\t"-37.25mm"\t"56mm"\t"-37.25mm"\t"56mm"\t"-36.25mm"\t"T"\t"270"\t"4.7uF"\n"U2"\t"SOIC-8"\t"12.5mm"\t"-8mm"\t"12.5mm"\t"-8mm"\t"10mm"\t"-6mm"\t"B"\t"90"\t"OPA"\n';
    const { placements, unit } = readPlacementFile(utf16(text), "PickAndPlace_PCB.csv");
    expect(unit).toBe("mm");
    expect(placements).toEqual([
      { refDes: "C1", x: 56, y: -37.25, rotation: 270, side: "TOP", footprint: "C0805", value: "4.7uF" },
      { refDes: "U2", x: 12.5, y: -8, rotation: 90, side: "BOTTOM", footprint: "SOIC-8", value: "OPA" },
    ]);
    // The same without a byte-order mark: told by the zero byte in every other place.
    expect(readPlacementFile(utf16(text).subarray(2), "PickAndPlace_PCB.csv").placements).toHaveLength(2);
  });

  it("reads a table lined up with spaces: two-word headers, and a comment with spaces in it", () => {
    const text = `Designator Footprint               Mid X         Mid Y         Ref X         Ref Y         Pad X         Pad Y TB      Rotation Comment

FB2        RES0805                24.4mm        50.5mm        24.4mm        50.5mm        24.4mm        51.5mm  T        270.00 600R, 2A
R50        RES0402                8.05mm        7.35mm        8.05mm        7.35mm        7.55mm        7.35mm  B        360.00 10k, 1%
J4         HDR 2X5                  40mm          12mm          40mm          12mm          38mm          10mm  T          0.00
`;
    const { placements } = readPlacementFile(enc(text), "Pick Place for Board.txt");
    expect(placements).toEqual([
      { refDes: "FB2", x: 24.4, y: 50.5, rotation: 270, side: "TOP", footprint: "RES0805", value: "600R, 2A" },
      { refDes: "R50", x: 8.05, y: 7.35, rotation: 0, side: "BOTTOM", footprint: "RES0402", value: "10k, 1%" },
      { refDes: "J4", x: 40, y: 12, rotation: 0, side: "TOP", footprint: "HDR 2X5", value: null },
    ]);
  });

  it("gives a value with spaces back to its column in a .pos file", () => {
    const pos = `## Unit = mm, Angle = deg.
# Ref     Val                       Package        PosX       PosY       Rot  Side
C1        1uF, 10V, X5R, 0402       C_0402       2.8750     1.7000   90.0000  bottom
R1        10k                       R_0402       4.0000     1.7000    0.0000  bottom
R2        100 Ohm, 1%, 1/16W, 0402  R_0402       6.0000     1.7000    0.0000  bottom`;
    expect(parseCentroid(splitAlignedTable(pos)).placements.map((p) => [p.refDes, p.value, p.footprint, p.x, p.side])).toEqual([
      ["C1", "1uF, 10V, X5R, 0402", "C_0402", 2.875, "BOTTOM"],
      ["R1", "10k", "R_0402", 4, "BOTTOM"],
      ["R2", "100 Ohm, 1%, 1/16W, 0402", "R_0402", 6, "BOTTOM"],
    ]);
  });

  it("reads a unit written in brackets in the column name", () => {
    const { placements, unit } = readPlacementFile(enc('"RefDes","Name","Pattern","X (in)","Y (in)","Side","Rotate","Value"\n"C1","CAP","CAP_0805","0.5","1.25","Top","90.0","1uF"\n'), "placement.csv");
    expect(unit).toBe("in");
    expect(placements[0]).toMatchObject({ refDes: "C1", x: 12.7, y: 31.75, rotation: 90, side: "TOP", value: "1uF" });
  });

  it("reads a list whose header sits under note lines, and leaves out what is no part", () => {
    const text = "*Pick And Place List\n*Company=\n*Coordinates in mm, always center of component\n*\n*No;Value;Package;X;Y;Rotation;Side;Name\n1;;;34.2;-3.0;0;Bottom;Copper Fill78\n2;;;24.7;-1.0;0;Bottom;Via37\n3;;;2.2;-34.1;90;Top;+\n5;2.4k;0402 [SMD];27.9;-1.1;180;Top;R3\n";
    expect(readPlacementFile(enc(text), "board_pnp.txt").placements).toEqual([{ refDes: "R3", x: 27.9, y: -1.1, rotation: 180, side: "TOP", footprint: "0402 [SMD]", value: "2.4k" }]);
  });

  it("reads mount files with no header, one a side, and a one-side file by its name", () => {
    expect(parseEagleMount("C1 12.70 5.08 90 100n 0603\nU1 20.00 8.00 0 MCU TQFP32\n\n", "TOP")).toEqual([
      { refDes: "C1", x: 12.7, y: 5.08, rotation: 90, side: "TOP", value: "100n", footprint: "0603" },
      { refDes: "U1", x: 20, y: 8, rotation: 0, side: "TOP", value: "MCU", footprint: "TQFP32" },
    ]);
    expect(readPlacementFile(enc("R9 3.00 4.00 180 1k 0402\n"), "board.mnb").placements[0]).toMatchObject({ refDes: "R9", side: "BOTTOM" });
    // No side column: the file's name says which side it is for.
    expect(readPlacementFile(enc("Ref,Val,Package,PosX,PosY,Rot\nR1,1k,R_0402,1,2,0\n"), "board-bottom-pos.csv").placements[0].side).toBe("BOTTOM");
    expect(readPlacementFile(enc("Ref,Val,Package,PosX,PosY,Rot\nR1,1k,R_0402,1,2,0\n"), "board-top-pos.csv").placements[0].side).toBe("TOP");
    expect(() => readPlacementFile(enc("nothing here\n"), "notes.txt")).toThrow(/designator and X\/Y/);
  });

  it("writes placements back as one plain table that reads the same", () => {
    const rows = [
      { refDes: "C1", x: 12.7, y: -5.08, rotation: 90, side: "TOP" as const, footprint: 'CAP "0603"', value: "100n, 50V" },
      { refDes: "U1", x: 20, y: 8, rotation: 0, side: "BOTTOM" as const, footprint: null, value: null },
    ];
    expect(readPlacementFile(enc(placementsCsv(rows)), "placements.csv").placements).toEqual(rows);
  });
});

describe("Gerber layer classification", () => {
  it.each([
    ["board.GTL", "copper", "top"],
    ["board.GBS", "soldermask", "bottom"],
    ["board.G2", "copper", "inner"],
    ["board-F_Cu.gbr", "copper", "top"],
    ["board-In1_Cu.gbr", "copper", "inner"],
    ["board-Edge_Cuts.gm1", "outline", "all"],
    ["board.XLN", "drill", "all"],
    ["readme.pdf", "unknown", "all"],
  ])("%s → %s/%s", (name, type, side) => {
    expect(classifyLayer(name)).toMatchObject({ type, side });
  });
  it("prefers the X2 file function", () => {
    expect(classifyLayer("weird.gbr", "%TF.FileFunction,Copper,L3,Inr*%")).toEqual({ type: "copper", side: "inner", index: 3 });
  });
});
