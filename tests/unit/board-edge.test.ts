import { describe, expect, it } from "vitest";
import type { CfShape } from "@/vendor/circuitflow/gerber-entry";
import { writeExcellon, writeGerber } from "@/lib/board/gerber-write";
import { BOARD_EDGE, boardEdge, edgeFacts, edgeSaid, reframeFace } from "@/lib/board/board-edge";
import { normaliseBoardSet } from "@/lib/board/normalise";
import { edgeIsCurrent, onEdge, renderGerbers, type BoardArtwork } from "@/server/board";

// Accuracy report defect 3: the board's size is its closed outline, not the outermost thing any layer draws. Every
// board here is made up, drawn for the test in Gerber.

const rect = (x: number, y: number, w: number, h: number, width = 0.254): CfShape => ({ k: "stroke", w: width, pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]] });
const pad = (x: number, y: number, w = 1.2, h = 0.8): CfShape => ({ k: "poly", pts: [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]] });
const dot = (x: number, y: number, d: number): CfShape => ({ k: "circle", x, y, r: d / 2 });
/** Lettering: a row of zig-zag "letters" 2.5 mm tall from (x, y), as a CAD tool plots a note or a layer name. */
const words = (x: number, y: number, letters: number, width = 0.254): CfShape[] =>
  Array.from({ length: letters }, (_, i): CfShape => ({ k: "stroke", w: width, pts: [[x + i * 2.2, y], [x + i * 2.2 + 0.8, y + 2.5], [x + i * 2.2 + 1.6, y]] }));

/** Pads spread over a board at (x0, y0) of w × h, none nearer its edge than 2 mm. */
const padsOn = (x0: number, y0: number, w: number, h: number): CfShape[] => {
  const out: CfShape[] = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) out.push(pad(x0 + 3 + (i * (w - 6)) / 4, y0 + 3 + (j * (h - 6)) / 2));
  out.push(dot(x0 + 2.2, y0 + h - 2.2, 1.6), dot(x0 + w - 2.2, y0 + 2.2, 1.6));
  return out;
};

const file = (name: string, fileFunction: string, shapes: CfShape[]) => ({ name, text: writeGerber(shapes, { fileFunction }) });
const render = (files: { name: string; text: string }[]) => renderGerbers(files, { maskColor: "green", finish: "ENIG" });
const close = (a: { x: number; y: number; w: number; h: number } | null | undefined, b: { x: number; y: number; w: number; h: number }, tol = 0.02) => {
  expect(a).toBeTruthy();
  for (const k of ["x", "y", "w", "h"] as const) expect(Math.abs(a![k] - b[k])).toBeLessThanOrEqual(tol);
};

describe("the board's size is its closed outline (accuracy report defect 3)", () => {
  // A 60 × 40 mm board from a CAD tool that writes no outline layer and plots the board's edge on every layer, with
  // the layer's name and a fab note lettered in a band under the board — 6 mm of lettering that is not board.
  const everyLayer = () => {
    const edge = rect(0, 0, 60, 40);
    const notes = [...words(2, -6, 12), ...words(2, -3.2, 8)];
    return [
      file("b.GTL", "Copper,L1,Top", [edge, ...padsOn(0, 0, 60, 40), ...notes]),
      file("b.GBL", "Copper,L2,Bot", [edge, ...padsOn(0, 0, 60, 40), ...notes]),
      file("b.GTS", "Soldermask,Top", [edge, ...padsOn(0, 0, 60, 40), ...notes]),
      file("b.GTO", "Legend,Top", [edge, ...words(10, 20, 4), ...notes]),
    ];
  };

  it("measures a set with no outline layer on the edge every layer draws, not on the lettering under it", async () => {
    const { artwork, edge } = await render(everyLayer());
    close(artwork.box, { x: 0, y: 0, w: 60, h: 40 });
    expect(edge?.from).toBe("every-layer");
    expect(edge?.layers).toBe(4);
    // What was left out is said: the drawing reached 6 mm further down.
    expect(edge?.drawn?.h).toBeGreaterThan(45);
    expect(edgeSaid(edgeFacts(edge!))).toMatchObject({ warn: false });
    expect(edgeSaid(edgeFacts(edge!))!.text).toMatch(/4 layers.*not counted/);
  });

  it("measures an outline layer on its closed contour, not on the dimension text and notes drawn beside it", async () => {
    const outline = [rect(0, 0, 50, 30, 0.1), { k: "stroke", w: 0.1, pts: [[0, 34], [50, 34]] } as CfShape, ...words(18, 35, 6, 0.15), ...words(56, 5, 8, 0.15), ...words(56, 10, 8, 0.15)];
    const { artwork, edge } = await render([file("b.GTL", "Copper,L1,Top", padsOn(0, 0, 50, 30)), file("b.GKO", "Profile,NP", outline)]);
    close(artwork.box, { x: 0, y: 0, w: 50, h: 30 });
    expect(edge?.from).toBe("outline");
    expect(edge?.drawn?.w).toBeGreaterThan(70);
  });

  it("closes an outline drawn piece by piece, a little apart, or with a pen of no width", async () => {
    // Four sides drawn as separate lines whose ends miss by 0.2 mm, as some CAD tools write them; notes beside it.
    const sides: CfShape[] = [
      { k: "stroke", w: 0.15, pts: [[0, 0], [49.8, 0]] },
      { k: "stroke", w: 0.15, pts: [[50, 0.2], [50, 29.8]] },
      { k: "stroke", w: 0.15, pts: [[50, 30], [0.2, 30]] },
      { k: "stroke", w: 0.15, pts: [[0, 29.8], [0, 0.2]] },
    ];
    const apart = await render([file("b.GTL", "Copper,L1,Top", padsOn(0, 0, 50, 30)), file("b.GKO", "Profile,NP", [...sides, ...words(5, 33, 10, 0.15)])]);
    expect(apart.edge?.from).toBe("outline");
    close(apart.artwork.box, { x: 0, y: 0, w: 50, h: 30 });
    // Where two ends a little apart are joined, both still count: the corner at 30.09 is the board's, not 30.
    const corner: CfShape[] = [
      { k: "stroke", w: 0.15, pts: [[0, 0], [50, 0], [50, 30]] },
      { k: "stroke", w: 0.15, pts: [[50, 30.09], [0, 30]] },
      { k: "stroke", w: 0.15, pts: [[0, 30], [0, 0]] },
    ];
    const joined = await render([file("b.GTL", "Copper,L1,Top", padsOn(0, 0, 50, 30)), file("b.GKO", "Profile,NP", [...corner, ...words(5, 33, 10, 0.15)])]);
    close(joined.artwork.box, { x: 0, y: 0, w: 50, h: 30.09 });
    // A board edge drawn with a zero-size aperture ("%ADD10C,0.0000*%"), as some exports do: drawn as hairlines.
    const zero = file("b.GKO", "Profile,NP", [rect(0, 0, 50, 30, 0), ...words(5, 33, 10, 0)]);
    const hairline = await render([file("b.GTL", "Copper,L1,Top", padsOn(0, 0, 50, 30)), { ...zero, text: zero.text.replace(/C,0\.0010\*/g, "C,0.0000*") }]);
    expect(hairline.edge?.from).toBe("outline");
    close(hairline.artwork.box, { x: 0, y: 0, w: 50, h: 30 });
  });

  it("takes the board inside its rails when both are drawn closed, and keeps a line just inside the edge out of it", async () => {
    // 5 mm rails all round a 60 × 30 board, a fiducial and a tooling hole on the rail.
    const railed = await render([
      file("b.GTL", "Copper,L1,Top", [...padsOn(5, 5, 60, 30), dot(2.5, 20, 1)]),
      file("b.GKO", "Profile,NP", [rect(0, 0, 70, 40, 0.1), rect(5, 5, 60, 30, 0.1)]),
      { name: "b.drl", text: writeExcellon([{ x: 2.5, y: 2.5, d: 2 }, { x: 10, y: 10, d: 0.8 }]) },
    ]);
    close(railed.artwork.box, { x: 5, y: 5, w: 60, h: 30 });
    // A closed contour well inside the edge round all the pads, with tracks running out past it to the edge (a can, an
    // area of parts drawn on the outline layer): not rails, the board is the edge.
    const tracks: CfShape[] = [0, 1, 2, 3].map((i): CfShape => ({ k: "stroke", w: 0.3, pts: [[10 + i * 10, 20], [10 + i * 10, 39]] }));
    const can = await render([file("b.GTL", "Copper,L1,Top", [...padsOn(5, 5, 50, 30), ...tracks]), file("b.GKO", "Profile,NP", [rect(0, 0, 60, 40, 0.1), rect(4, 4, 52, 32, 0.1)])]);
    close(can.artwork.box, { x: 0, y: 0, w: 60, h: 40 });
    // A keep-in drawn half a millimetre inside the edge is not the board.
    const keepIn = await render([file("b.GTL", "Copper,L1,Top", padsOn(0, 0, 50, 30)), file("b.GKO", "Profile,NP", [rect(0, 0, 50, 30, 0.1), rect(0.5, 0.5, 49, 29, 0.1)])]);
    close(keepIn.artwork.box, { x: 0, y: 0, w: 50, h: 30 });
  });

  it("says the size is the drawing's extent when no closed contour holds the board", async () => {
    // No outline, no edge on any layer — and a ring of copper on both sides inside the edge, which is not the board.
    const ring = rect(1, 1, 58, 38, 0.5);
    const { artwork, edge } = await render([
      file("b.GTL", "Copper,L1,Top", [ring, ...padsOn(0, 0, 60, 40)]),
      file("b.GBL", "Copper,L2,Bot", [ring, ...padsOn(0, 0, 60, 40)]),
      file("b.GTO", "Legend,Top", [...words(-2, 41, 28)]),
    ]);
    expect(edge?.from).toBe("extent");
    expect(artwork.box!.h).toBeGreaterThan(41);
    const said = edgeSaid(edgeFacts(edge!))!;
    expect(said.warn).toBe(true);
    expect(said.text).toMatch(/copper, mask and legend.*may include rails/);
  });

  it("still measures one board of a panel cut down at upload", async () => {
    // Four 20 × 10 mm boards, two by two, 2 mm apart, with 5 mm rails top and bottom.
    const boards: [number, number][] = [[0, 7], [22, 7], [0, 19], [22, 19]];
    const outline = [...boards.map(([x, y]) => rect(x, y, 20, 10, 0.1)), rect(0, 0, 42, 5, 0.3), rect(0, 31, 42, 5, 0.3)];
    const copper = boards.flatMap(([x, y]) => [pad(x + 4, y + 3), pad(x + 5.2, y + 3), pad(x + 10, y + 6), pad(x + 11.2, y + 6), dot(x + 15, y + 2, 0.8)]);
    const set = normaliseBoardSet([file("p.GKO", "Profile,NP", outline), file("p.GTL", "Copper,L1,Top", copper)]);
    expect(set.panel?.count).toBe(4);
    const { artwork, edge } = await render(set.gerbers);
    expect(edge?.from).toBe("outline");
    close(artwork.box, { x: 0, y: 0, w: 20, h: 10 }, 0.05);
  });

  it("frames the two faces on the board, keeping the flip they were drawn with", () => {
    // A face drawn in the frame x 0…60, y −6…40 mm (mm units, thousandths): Y flips about 2·(−6000) + 46000.
    const face = '<svg version="1.1" viewBox="0 -6000 60000 46000" width="60mm" height="46mm"><g transform="translate(0,34000) scale(1,-1)"></g></svg>';
    const top = reframeFace(face, { x: 0, y: -6, w: 60, h: 46 }, { x: 0, y: 0, w: 60, h: 40 }, "top")!;
    // The board's top edge (y = 40) lands at the drawing's y = 34000 − 40000 = −6000.
    expect(top).toContain('viewBox="0 -6000 60000 40000"');
    expect(top).toContain('width="60mm" height="40mm"');
    // The bottom face is mirrored in x about 2·0 + 60000: a board at x 5…55 sits at 5000…55000 there too.
    const bottom = reframeFace(face, { x: 0, y: -6, w: 60, h: 46 }, { x: 5, y: 0, w: 50, h: 40 }, "bottom")!;
    expect(bottom).toContain('viewBox="5000 -6000 50000 40000"');
    // Framed back on the whole drawing: as it was.
    expect(reframeFace(top, { x: 0, y: -6, w: 60, h: 46 }, { x: 0, y: -6, w: 60, h: 46 }, "top")).toBe(face);
  });

  it("brings a board saved by the old measure to the size a new upload gets, once", async () => {
    const fresh = await render(everyLayer());
    const frame = fresh.artwork.drawn!;
    // As the board was kept before this rule: framed on everything drawn.
    const saved: BoardArtwork = { top: reframeFace(fresh.artwork.top, frame, frame, "top"), bottom: reframeFace(fresh.artwork.bottom, frame, frame, "bottom"), layers: fresh.artwork.layers, box: frame };
    expect(saved.box!.h).toBeGreaterThan(45);
    const edge = boardEdge(saved.layers, saved.drawn ?? saved.box)!;
    const next = onEdge(saved, edge);
    expect(next.box).toEqual(fresh.artwork.box);
    expect(next.top).toBe(fresh.artwork.top);
    expect(next.bottom).toBe(fresh.artwork.bottom);
    // Measured again by the same rule: nothing to do.
    expect(onEdge(next, boardEdge(next.layers, next.drawn ?? next.box)!)).toBe(next);
    expect(edgeIsCurrent({ paste: { top: null, bottom: null }, holes: null, edge: edgeFacts(edge) })).toBe(true);
    expect(edgeIsCurrent({ paste: { top: null, bottom: null }, holes: null, edge: { ...edgeFacts(edge), version: BOARD_EDGE - 1 } })).toBe(false);
    expect(edgeIsCurrent({ paste: { top: null, bottom: null }, holes: null })).toBe(false);
  });
});
