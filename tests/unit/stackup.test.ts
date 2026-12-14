import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { classifyLayer } from "@/lib/board/layers";
import { sortBoardFiles } from "@/lib/board/upload";
import { buildSheets } from "@/lib/board/layer-place";
import { readFabNote, saidGroups, saidWords, stackupOf, USUAL_STACK } from "@/lib/board/stackup";

// Phase 87, P0·4: the bare board's thickness, finish and copper are printed with where they came from — a fab note
// among the files, the BoM, the Gerbers, or assumed. A default is never shown as read. Every note here is made up.

const NOTE = ["PCB Name: TEST BOARD REV 1", "Board size: 120.5 X 80mm", "PCB Material: FR-4", "Number of layers: 4", "PCB Thickness: 1.2mm", "Mask color: Black", "Silk screen color: White (Top and Bottom)", "Finish : HASL lead free", "Start copper; 17.5 Microns", "Finished copper: 70 Micrones", "Electrical testing : Yes"].join("\r\n");
const gerber = "%FSLAX26Y26*%\n%MOMM*%\nG04 top copper*\nM02*\n";
const drill = "M48\nMETRIC\n%\nT01C0.300\nM30\n";

describe("a fab note among the board files (P0·4)", () => {
  it("reads the board's build from a plain-text note, the finished copper over the start copper", () => {
    expect(readFabNote(NOTE)).toEqual({ sizeMm: [120.5, 80], material: "FR-4", layers: 4, thicknessMm: 1.2, mask: "black", silk: "white", finish: "LF-HASL", copperOz: 2 });
    // Thickness in mils, copper in ounces, an equals sign.
    expect(readFabNote("Board thickness = 62 mil\nCopper weight = 1 oz\n")).toMatchObject({ thicknessMm: 1.57, copperOz: 1 });
  });

  it("is no fab note with fewer than two statements of the build, nor a drill or report file", () => {
    expect(readFabNote("Thickness: 1.6 mm\nPlease call before starting.\n")).toBeNull();
    expect(readFabNote("# fab notes")).toBeNull();
    expect(readFabNote("Layer Extension     Layer Description\n.GTL                Top Layer\n.GM1                Mechanical 1\n")).toBeNull();
    expect(classifyLayer("board.txt", drill).type).toBe("drill");
  });

  it("is kept with the layers as a fab note, listed but never drawn — and left out when there are no layers", () => {
    expect(classifyLayer("Read me.txt", NOTE)).toMatchObject({ type: "drawing", label: "Fab note", stack: { thicknessMm: 1.2 } });
    const withLayers = sortBoardFiles([{ name: "b.zip", bytes: zipSync({ "gerbers/board.GTL": strToU8(gerber), "gerbers/board.DRL": strToU8(drill), "Read me.txt": strToU8(NOTE) }) }]);
    expect(withLayers.gerbers.map((g) => g.name)).toContain("Read me.txt");
    // A note at the top of the archive and the layers in a folder are still one set: nothing is "left out".
    expect(withLayers.notes.join(" ")).not.toMatch(/more than one set/);
    const alone = sortBoardFiles([{ name: "Read me.txt", bytes: strToU8(NOTE) }]);
    expect(alone.gerbers).toEqual([]);
    expect(alone.skipped).toEqual(["Read me.txt"]);
  });
});

describe("where each figure of the board's build came from (P0·4)", () => {
  const files = (note: boolean) => [
    { name: "board.GTL", type: "copper", side: "top" },
    { name: "board.GBL", type: "copper", side: "bottom" },
    ...(note ? [{ name: "Read me.txt", type: "drawing", side: "all", label: "Fab note", stack: readFabNote(NOTE)! }] : []),
  ];
  // What the upload keeps when nobody said: the usual values.
  const kept = { source: "gerber", layerCount: 2, thicknessMm: 1.6, finish: "ENIG", maskColor: "green", silkColor: "white" };

  it("calls every figure the files and the BoM do not give assumed, and the copper layers counted", () => {
    const s = stackupOf({ spec: {}, board: kept, files: files(false) });
    expect(s.values).toEqual({ ...USUAL_STACK, layers: 2 });
    expect(s.said.layers).toEqual({ by: "gerbers" });
    for (const k of ["thicknessMm", "finish", "copperOz", "mask", "silk"] as const) expect(s.said[k]).toEqual({ by: "assumed" });
    expect(saidWords(s.said.thicknessMm)).toBe("assumed");
  });

  it("takes a fab note's figures, named by the file they came from", () => {
    const s = stackupOf({ spec: {}, board: kept, files: files(true) });
    expect(s.values).toMatchObject({ thicknessMm: 1.2, finish: "LF-HASL", copperOz: 2, mask: "black", silk: "white" });
    expect(s.said.thicknessMm).toEqual({ by: "file", file: "Read me.txt" });
    expect(saidGroups(s.said).map((g) => g.words)).toEqual(["counted in the Gerbers", "read from Read me.txt"]);
  });

  it("puts what the BoM says before the fab note, and a figure kept from an earlier upload before assuming", () => {
    const s = stackupOf({ spec: { thicknessMm: 1.6, finish: "ENIG" }, board: kept, files: files(true) });
    expect(s.values).toMatchObject({ thicknessMm: 1.6, finish: "ENIG", copperOz: 2 });
    expect(s.said.thicknessMm).toEqual({ by: "spec" });
    expect(s.said.copperOz).toEqual({ by: "file", file: "Read me.txt" });
    const quickLook = stackupOf({ spec: null, board: { ...kept, thicknessMm: 0.8 }, files: [] });
    expect(quickLook.said.thicknessMm).toEqual({ by: "spec" });
    expect(quickLook.values.thicknessMm).toBe(0.8);
  });

  it("marks an assumed stack in the drawn layers, and keeps the notes as they were when nothing is assumed", () => {
    const layers = [{ key: "cu-t", type: "copper", side: "top", index: 1 }];
    const sure = buildSheets({ layerCount: 2, thicknessMm: 1.6, maskColor: "green", finish: "ENIG", layers });
    expect(sure.find((s) => s.key === "mask-top")?.note).toBe("green, ENIG pads");
    expect(sure.find((s) => s.key === "cu-top")?.note).toBe("35 µm foil");
    const guessed = buildSheets({ layerCount: 2, thicknessMm: 1.6, maskColor: "green", finish: "ENIG", layers, copperOz: 2, assumed: { thickness: true, finish: true, copper: false } });
    expect(guessed.find((s) => s.key === "mask-top")?.note).toBe("green, ENIG pads · assumed");
    expect(guessed.find((s) => s.key === "cu-top")?.note).toBe("70 µm foil");
    expect(guessed.find((s) => s.kind === "dielectric")?.note).toMatch(/assumed$/);
  });
});
