import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import type { CfShape } from "@/vendor/circuitflow/gerber-entry";
import { writeGerber } from "@/lib/board/gerber-write";
import { classifyLayer, readLayerReport } from "@/lib/board/layers";
import { isCamReport, layerRoles, sortBoardFiles } from "@/lib/board/upload";
import { BOARD_EDGE, boardEdge, withEdgeRoles } from "@/lib/board/board-edge";
import { renderGerbers } from "@/server/board";

// Phase 87, P1·5: where a set has the board's profile, the profile alone is the board — a keep-out or mechanical layer
// beside it (the same edge, plus keep-out lines, dimensions, a frame) is not measured; the CAD tool's layer report says
// which file is which. Every board here is made up, drawn for the test in Gerber.

const rect = (x: number, y: number, w: number, h: number, width = 0.254): CfShape => ({ k: "stroke", w: width, pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]] });
const line = (x1: number, y1: number, x2: number, y2: number, width = 0.15): CfShape => ({ k: "stroke", w: width, pts: [[x1, y1], [x2, y2]] });
const pad = (x: number, y: number, w = 1.2, h = 0.8): CfShape => ({ k: "poly", pts: [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]] });
const padsOn = (x0: number, y0: number, w: number, h: number): CfShape[] => {
  const out: CfShape[] = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) out.push(pad(x0 + 4 + (i * (w - 8)) / 4, y0 + 4 + (j * (h - 8)) / 2));
  return out;
};
const plain = (shapes: CfShape[]) => writeGerber(shapes); // no X2: named by its extension only
const close = (a: { w: number; h: number } | null | undefined, w: number, h: number, tol = 0.05) => {
  expect(a).toBeTruthy();
  expect(Math.abs(a!.w - w)).toBeLessThanOrEqual(tol);
  expect(Math.abs(a!.h - h)).toBeLessThanOrEqual(tol);
};

/** Altium's layer report, as it writes it beside the Gerbers. */
const EXTREP = (rows: [string, string][]) =>
  [
    "------------------------------------------------------------------------------------------",
    "Gerber File Extension Report For: board.GBR   01-01-2026  10:00:00",
    "------------------------------------------------------------------------------------------",
    "",
    "Layer Extension     Layer Description                      ",
    "------------------------------------------------------------------------------------------",
    ...rows.map(([ext, what]) => `${ext.padEnd(20)}${what.padEnd(40)}`),
    "------------------------------------------------------------------------------------------",
  ].join("\r\n");

/** Altium's Gerber generation report: names the layers too ("Top Designator") — not a placement file. */
const REP = ["*************************************************************", "FileName = board.GBR", "AutoAperture = True", "*************************************************************", "Generating : Top Designator", "      File : board.GM3", "", "    Adding Layer      : Top Designator"].join("\r\n");

/**
 * A 100 × 60 mm board as Altium writes it: the profile (.GM) a hairline round the board with a routed slot in it; the
 * keep-out (.GKO) 1.5 mm outside it all round; mechanical 1 (.GM1) a frame 3 mm out with dimension lines; a designator
 * drawing on mechanical 3. The old reading measured the mechanical frame: 106 × 66.
 */
function altiumSet(opts: { report?: boolean; profile?: boolean } = {}) {
  const files: Record<string, string> = {
    "board.GTL": plain(padsOn(0, 0, 100, 60)),
    "board.GBL": plain(padsOn(0, 0, 100, 60)),
    "board.GTO": plain([line(10, 10, 30, 10), line(10, 12, 30, 12)]),
    "board.GKO": plain([rect(-1.5, -1.5, 103, 63), line(20, 20, 60, 20), line(20, 22, 60, 22)]),
    "board.GM1": plain([rect(-3, -3, 106, 66), line(-3, -6, 103, -6), line(106, -3, 109, 63)]),
    "board.GM3": plain([line(5, 5, 9, 5), line(5, 7, 9, 7)]),
    "board.REP": REP,
  };
  if (opts.profile !== false) files["board.GM"] = plain([rect(0, 0, 100, 60, 0.0254), { k: "poly", region: true, pts: [[40, 30], [70, 30], [70, 31.2], [40, 31.2]] } as CfShape]);
  if (opts.report !== false)
    files["board.EXTREP"] = EXTREP([
      [".GTL", "Top Layer"],
      [".GBL", "Bottom Layer"],
      [".GTO", "Top Overlay"],
      [".GM1", "Mechanical 1"],
      [".GM3", "Top Designator"],
      [".GKO", "Keep-Out Layer"],
      ...(opts.profile !== false ? ([[".GM", "Profile"]] as [string, string][]) : []),
    ]);
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]));
}

const render = (files: { name: string; text: string }[]) => renderGerbers(files, { maskColor: "green", finish: "ENIG" });

describe("the board's edge is its profile, not a keep-out or mechanical layer beside it (P1·5)", () => {
  it("measures an Altium-shaped set (profile, larger keep-out, larger mechanical frame, layer report) on the profile", async () => {
    const r = sortBoardFiles([{ name: "board.zip", bytes: zipSync(altiumSet()) }]);
    // The reports are neither placements nor layers, though one names a "Top Designator".
    expect(r.centroid).toBeNull();
    expect(r.skipped).toEqual(expect.arrayContaining(["board.EXTREP", "board.REP"]));
    const kinds = Object.fromEntries(r.gerbers.map((g) => [g.name, classifyLayer(g.name, g.text)]));
    expect(kinds["board.GM"]).toMatchObject({ type: "outline", edge: "profile" });
    expect(kinds["board.GKO"]).toMatchObject({ type: "drawing", label: "Keep-out layer" });
    expect(kinds["board.GM1"]).toMatchObject({ type: "drawing", label: "Mechanical layer" });
    expect(kinds["board.GM3"]).toMatchObject({ type: "drawing", label: "Top Designator" });
    expect(r.notes.join(" ")).toMatch(/profile layer.*board\.GKO.*board\.GM1/);
    const { edge, artwork } = await render(r.gerbers);
    expect(edge?.from).toBe("outline");
    close(edge?.box, 100, 60);
    close(artwork.box, 100, 60);
  });

  it("knows Altium's .GM as the profile without the report", async () => {
    const r = sortBoardFiles([{ name: "board.zip", bytes: zipSync(altiumSet({ report: false })) }]);
    expect(classifyLayer("board.GM")).toMatchObject({ type: "outline", edge: "profile" });
    close((await render(r.gerbers)).edge?.box, 100, 60);
  });

  it("takes the layer report's word over the extension: mechanical 1 named the board outline is the profile", async () => {
    const files = altiumSet({ profile: false, report: false });
    files["board.EXTREP"] = strToU8(EXTREP([[".GM1", "Board Outline"], [".GKO", "Keep-Out Layer"]]));
    // Mechanical 1 drawn as the board's own edge here, the keep-out outside it.
    files["board.GM1"] = strToU8(plain([rect(0, 0, 100, 60, 0.1)]));
    const r = sortBoardFiles([{ name: "board.zip", bytes: zipSync(files) }]);
    expect(classifyLayer("board.GM1", r.gerbers.find((g) => g.name === "board.GM1")!.text)).toMatchObject({ type: "outline", edge: "profile" });
    expect(classifyLayer("board.GKO", r.gerbers.find((g) => g.name === "board.GKO")!.text).type).toBe("drawing");
    close((await render(r.gerbers)).edge?.box, 100, 60);
  });

  it("honours a Gerber X2 Profile over a keep-out layer named by its extension", async () => {
    const files = [
      { name: "board.GTL", text: plain(padsOn(0, 0, 80, 50)) },
      { name: "edge.gbr", text: writeGerber([rect(0, 0, 80, 50, 0.05)], { fileFunction: "Profile,NP" }) },
      { name: "board.GKO", text: plain([rect(-3, -3, 86, 56)]) },
    ];
    const set = layerRoles(files, null);
    expect(classifyLayer("board.GKO", set.files[2].text).type).toBe("drawing");
    close((await render(set.files)).edge?.box, 80, 50);
  });

  it("leaves a set with no profile as it was: the keep-out and mechanical layers still give the edge", async () => {
    const r = sortBoardFiles([{ name: "board.zip", bytes: zipSync(altiumSet({ profile: false, report: false })) }]);
    expect(classifyLayer("board.GKO", r.gerbers.find((g) => g.name === "board.GKO")!.text).type).toBe("outline");
    expect(r.notes.join(" ")).not.toMatch(/profile layer/);
    expect((await render(r.gerbers)).edge?.from).toBe("outline");
  });

  it("measures a saved board again with the profile alone, its layers' roles read off its kept file names", async () => {
    // A board saved before roles were kept: its outline drawings carry no role; its file list has their names. The
    // keep-out and the frame lie less than a rail's width outside the board, so no contour is stepped into.
    const raw = [
      { name: "board.GTL", text: plain(padsOn(0, 0, 100, 60)) },
      { name: "board.GKO", text: plain([rect(-0.5, -0.5, 101, 61)]) },
      { name: "board.GM1", text: plain([rect(-1.5, -1.5, 103, 63)]) },
      { name: "board.GM", text: plain([rect(0, 0, 100, 60, 0.0254)]) },
    ];
    const { artwork, files } = await render(raw);
    const legacy = artwork.layers.map(({ edge: _e, ...l }) => (void _e, l));
    const keptFiles = files.map(({ edge: _e, ...f }) => (void _e, f));
    expect(legacy.filter((l) => l.type === "outline")).toHaveLength(3);
    // Without roles every outline is weighed: the mechanical frame, not the board.
    expect(boardEdge(legacy, null)?.box.w).toBeGreaterThan(101);
    const again = boardEdge(withEdgeRoles(legacy, keptFiles), null);
    expect(again?.version).toBe(BOARD_EDGE);
    close(again?.box, 100, 60);
  });

  it("reads Altium's layer report and tells CAD reports from placement files", () => {
    const report = readLayerReport("board.EXTREP", EXTREP([[".GTO", "Top Overlay"], [".GM", "Profile"], [".GM13", "Mechanical 13"]]));
    expect(report && Object.fromEntries(report)).toEqual({ gto: "Top Overlay", gm: "Profile", gm13: "Mechanical 13" });
    expect(classifyLayer("board.GM13", plain([line(0, 0, 5, 5)]), report!)).toMatchObject({ type: "drawing", label: "Mechanical 13" });
    expect(isCamReport("board.EXTREP", EXTREP([[".GM3", "Top Designator"]]))).toBe(true);
    expect(isCamReport("board.REP", REP)).toBe(true);
    expect(isCamReport("Status Report.Txt", "Output: NC Drill Files\nType  : NC Drill\n   Generated File[board.TXT]\n\nFiles Generated   : 3\n")).toBe(true);
    expect(isCamReport("board.LDP", "Layer Pairs Export File for PCB: board.PcbDoc\n")).toBe(true);
    // A drill file and a placement file are not reports.
    expect(isCamReport("board.TXT", "M48\n;FILE_FORMAT=4:4\nMETRIC,LZ\nT1C0.3\n%\n")).toBe(false);
    expect(isCamReport("pick-place.csv", "Designator,Mid X,Mid Y,Rotation,Layer\nU1,10,20,90,T\n")).toBe(false);
  });

  it("an assembly layer the report calls 'ASM TOP' is a drawing, not a second solder mask over the pads", () => {
    const report = readLayerReport("board.EXTREP", EXTREP([[".GTS", "TopSolder"], [".GM15", "ASM TOP"], [".GM14", "ASSY BOT"]]));
    expect(classifyLayer("board.GM15", plain([line(0, 0, 5, 5)]), report!)).toMatchObject({ type: "drawing", label: "ASM TOP" });
    expect(classifyLayer("board.GM14", plain([line(0, 0, 5, 5)]), report!)).toMatchObject({ type: "drawing", label: "ASSY BOT" });
    expect(classifyLayer("board.GTS", plain([line(0, 0, 5, 5)]), report!)).toMatchObject({ type: "soldermask", side: "top" });
  });
});
