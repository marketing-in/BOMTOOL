import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { copperPads, withPaste, type CopperPad, type CopperPads } from "@/lib/board/copper-pads";
import { findFootprints } from "@/lib/board/footprints";
import { designatorByGrammar, isUsualDesignator } from "@/lib/board/designator-grammar";
import { readSilk, type SilkLabel, type SilkOutline } from "@/lib/board/silk-read";
import { SILK_GLYPHS } from "@/lib/board/silk-font";
import { foundFromSilk, isMadeUpMarkName, madeUpMarkName, marksNote, placeFromLayers, placeFromSilk, readBoardOnSilk, type PlaceLine } from "@/lib/board/place-from-silk";
import { FOUND_BOM_MAPPING, FROM_GERBERS, bomRowsFromFound, isReaderMark, madeFromBoard, type FoundParts } from "@/lib/board/find-parts";
import { boardRefs, expandRefDes } from "@/lib/refdes";
import { SILK_READER, marksForBoard, ownReadingOf, rowsOfReading, type StoredPlacement } from "@/server/placement-silk";
import { classifyPlacements } from "@/lib/board/placement-class";
import { kindsLine, matchFootprints } from "@/lib/board/footprint-match";
import { scrubRows } from "@/lib/bom/scrub";
import { buildAliasIndex } from "@/lib/normalise";
import { fromDrawings, placementsOfFound, readByOlderReader, renderGerbers, wasGuessed } from "@/server/board";
import { findParts } from "@/lib/board/find-parts";

// Phase 85, the fix workbook's RC-4 and the reading side of RC-1: a board that comes with Gerbers only. Every board
// here is made up — pads, lettering and names drawn for the test, in the format the app stores a layer drawing in.

// ── Lettering, drawn from the reader's own letter shapes ──

type Way = "plain" | "mirrored" | "upside-down";
const shapeOf = (ch: string) => SILK_GLYPHS.find((g) => g.ch === ch)!.d.split("|").map((line) => line.split(" ").map((p) => p.split(",").map(Number) as [number, number]));

/**
 * One word's strokes as path data (1/1000 mm), its middle at (x, y). `mirrored`: as a CAD tool draws a bottom
 * legend — left and right swapped, so it reads rightly through the board. `upside-down`: top and bottom swapped,
 * which is the same lettering turned half round.
 */
function word(text: string, x: number, y: number, way: Way = "plain", height = 1): string {
  const lines: [number, number][][] = [];
  let run = 0;
  for (const ch of text) {
    const glyph = shapeOf(ch);
    const xs = glyph.flat().map((p) => p[0]);
    const left = Math.min(...xs);
    for (const line of glyph) lines.push(line.map(([gx, gy]) => [run + ((gx - left) * height) / 100, (gy * height) / 100]));
    run += ((Math.max(...xs) - left) * height) / 100 + 0.3 * height;
  }
  const length = run - 0.3 * height;
  const at = ([lx, ly]: [number, number]) => {
    const [px, py] = [lx - length / 2, ly - height / 2];
    return `${((x + (way === "mirrored" ? -px : px)) * 1000).toFixed(1)} ${((y + (way === "upside-down" ? -py : py)) * 1000).toFixed(1)}`;
  };
  return lines.map((line) => `M ${line.map(at).join(" ")}`).join(" ");
}

const sheet = (body: string, defs = "") =>
  `<svg version="1.1" xmlns="http://www.w3.org/2000/svg" stroke-linecap="round" stroke-width="0" width="80mm" height="60mm" viewBox="0 0 80000 60000"><defs>${defs}</defs><g transform="translate(0,60000) scale(1,-1)" fill="currentColor" stroke="currentColor">${body}</g></svg>`;
/** Flashes: one aperture a pad, as gerber-to-svg writes them. `id` keeps two sheets' apertures apart. */
const flashSheet = (pads: { x: number; y: number; w: number; h: number; shape?: CopperPad["shape"] }[]) =>
  sheet(
    pads.map((p, i) => `<use xlink:href="#p${i}" x="${p.x * 1000}" y="${p.y * 1000}"/>`).join(""),
    pads.map((p, i) => (p.shape === "round" ? `<circle cx="0" cy="0" r="${(p.w / 2) * 1000}" id="p${i}"/>` : `<rect x="${(-p.w / 2) * 1000}" y="${(-p.h / 2) * 1000}" width="${p.w * 1000}" height="${p.h * 1000}" id="p${i}"/>`)).join(""),
  );
const silkSheet = (words: string[]) => sheet(words.map((d) => `<path d="${d}" fill="none" stroke-width="150"/>`).join(""));

// ── Pads ──

const pad = (x: number, y: number, w: number, h: number, extra: Partial<CopperPad> = {}): CopperPad => ({ x, y, w, h, shape: "rect", hole: 0, ...extra });
const c0805 = (cx: number, cy: number) => [pad(cx - 0.95, cy, 1, 1.3), pad(cx + 0.95, cy, 1, 1.3)];
const c0603 = (cx: number, cy: number) => [pad(cx - 0.75, cy, 0.9, 0.95), pad(cx + 0.75, cy, 0.9, 0.95)];
const soic8 = (cx: number, cy: number): CopperPad[] => [-2.7, 2.7].flatMap((dy) => [0, 1, 2, 3].map((i) => pad(cx - 1.905 + i * 1.27, cy + dy, 0.6, 1.5)));

// ───────────────────────────── The bottom legend ─────────────────────────────

describe("a board with Gerbers only: the bottom legend", () => {
  // Top: three chips and an IC. Bottom: eight resistors in two rows and four capacitors, each with its name above it.
  const top = [...c0805(10, 50), ...c0805(18, 50), ...c0603(26, 50), ...soic8(40, 48)];
  const topNames: [string, number, number][] = [["R1", 10, 52.2], ["R2", 18, 52.2], ["C3", 26, 52.2], ["U4", 40, 53.2]];
  const bottomParts: [string, number, number, "R" | "C"][] = [
    ...[12, 13, 14, 15].map((n, i): [string, number, number, "R"] => [`R${n}`, 10 + i * 8, 20, "R"]),
    ...[16, 17, 18, 19].map((n, i): [string, number, number, "R"] => [`R${n}`, 10 + i * 8, 12, "R"]),
    ...[10, 11, 12, 13].map((n, i): [string, number, number, "C"] => [`C${n}`, 50 + i * 6, 20, "C"]),
  ];
  const bottom = bottomParts.flatMap(([, x, y, k]) => (k === "R" ? c0805(x, y) : c0603(x, y)));
  const layers = (way: Way) => [
    { type: "copper", side: "top", svg: flashSheet(top) },
    { type: "copper", side: "bottom", svg: flashSheet(bottom) },
    { type: "silkscreen", side: "top", svg: silkSheet(topNames.map(([t, x, y]) => word(t, x, y))) },
    { type: "silkscreen", side: "bottom", svg: silkSheet(bottomParts.map(([t, x, y]) => word(t, x, y + 2.2, way))) },
  ];
  const names = bottomParts.map(([t]) => t).sort();

  for (const way of ["mirrored", "plain", "upside-down"] as const)
    it(`reads every bottom part by its printed name when the legend is drawn ${way === "mirrored" ? "mirrored, as CAD tools draw it" : way === "plain" ? "to be read from above, not mirrored" : "mirrored top to bottom"}`, () => {
      const res = placeFromLayers(layers(way));
      const below = res.placements.filter((p) => p.side === "BOTTOM");
      expect(below.map((p) => p.refDes).sort()).toEqual(names);
      // Each name on its own land, and none of them a running number.
      for (const [ref, x, y] of bottomParts) expect(below.find((p) => p.refDes === ref)).toMatchObject({ x, y, how: "label" });
      expect(res.placements.filter((p) => p.how === "unlettered")).toEqual([]);
      expect(res.placements.filter((p) => p.side === "TOP").map((p) => p.refDes)).toEqual(["C3", "R1", "R2", "U4"]);
      // What the board's own BoM is made from: twelve named parts below, no "P1 … P12".
      const found = foundFromSilk(res);
      expect(found.source).toBe("silkscreen");
      expect(found.parts.filter((p) => /^P\d+$/.test(p.ref))).toEqual([]);
      expect(found.notes[0]).toMatch(/^16 of 16 parts/);
    });

  it("says which way the bottom legend was read, and where each word stands", () => {
    const mirrored = readBoardOnSilk(layers("mirrored")).bottom.labels;
    expect(mirrored).toHaveLength(12);
    expect(mirrored.every((l) => l.mirrored && l.rotation === 180)).toBe(true);
    const plain = readBoardOnSilk(layers("plain")).bottom.labels;
    expect(plain.every((l) => !l.mirrored && l.rotation === 0)).toBe(true);
    // Mirrored top to bottom is mirrored lettering half round: it runs left to right again.
    const flipped = readBoardOnSilk(layers("upside-down")).bottom.labels;
    expect(flipped.every((l) => l.mirrored && l.rotation === 0)).toBe(true);
    for (const list of [mirrored, plain, flipped]) expect(list.find((l) => l.text === "C10")).toMatchObject({ x: 50, y: 22.2, designator: true });
  });

  it("keeps to the way a side is usually drawn unless the lettering clearly reads the other way", () => {
    // Two names prove nothing: a bottom legend with so little on it is read mirrored, as bottoms are drawn.
    const few = silkSheet([word("R12", 10, 10), word("C10", 20, 10)]);
    expect(readSilk(few, { usual: true }).labels.filter((l) => l.designator)).toEqual([]);
    expect(readSilk(few, { usual: false }).labels.map((l) => l.text).sort()).toEqual(["C10", "R12"]);
    // Three or more read surely the other way, against none the usual way: the legend is read as it is drawn.
    const more = silkSheet([word("R12", 10, 10), word("C10", 20, 10), word("R15", 30, 10), word("C13", 40, 10)]);
    const labels = readSilk(more, { usual: true }).labels;
    expect(labels.map((l) => l.text).sort()).toEqual(["C10", "C13", "R12", "R15"]);
    expect(labels.every((l) => !l.mirrored)).toBe(true);
    // The same holds for a top legend that was drawn mirrored.
    const topMirrored = silkSheet([word("R12", 10, 10, "mirrored"), word("C10", 20, 10, "mirrored"), word("R15", 30, 10, "mirrored"), word("C13", 40, 10, "mirrored")]);
    expect(readSilk(topMirrored, { usual: false }).labels.map((l) => `${l.text}${l.mirrored ? " mirrored" : ""}`).sort()).toEqual(["C10 mirrored", "C13 mirrored", "R12 mirrored", "R15 mirrored"]);
    // Told outright, it is read as told.
    expect(readSilk(more, { mirrored: true }).labels.filter((l) => l.designator)).toEqual([]);
  });

  it("does not turn a legend round for names that read the same both ways", () => {
    // H, 8, 0, U, A, T, M and W are their own mirror images: such names say nothing about the side.
    const same = silkSheet([word("H8", 10, 10, "mirrored"), word("U8", 20, 10, "mirrored"), word("T8", 30, 10, "mirrored"), word("M8", 40, 10, "mirrored"), word("R12", 50, 10, "mirrored")]);
    const labels = readSilk(same, { usual: true }).labels;
    expect(labels.every((l) => l.mirrored)).toBe(true);
    expect(labels.map((l) => l.text).sort()).toEqual(["H8", "M8", "R12", "T8", "U8"]);
  });
});

// ───────────────────────────── Look-alikes, settled by how a designator is written ─────────────────────────────

describe("a designator is letters, then figures", () => {
  it("respells a bar that stands in the number: C followed by I0 can only be C10", () => {
    expect(designatorByGrammar("CI0")).toBe("C10");
    expect(designatorByGrammar("RI5")).toBe("R15");
    expect(designatorByGrammar("R2I")).toBe("R21");
    expect(designatorByGrammar("UI2")).toBe("U12");
    expect(designatorByGrammar("RI0I")).toBe("R101");
    // The letter O beside a bar is the board's 0.
    expect(designatorByGrammar("RIO2")).toBe("R102");
    // The longest letters a designator starts with are its letters: TP, LD, FID.
    expect(designatorByGrammar("TPI0")).toBe("TP10");
    expect(designatorByGrammar("LDI0")).toBe("LD10");
    expect(designatorByGrammar("FIDI2")).toBe("FID12");
  });

  it("leaves alone what is a usual designator, a word, a net or pin name, or a number that would start with 0", () => {
    for (const text of ["C10", "TP3", "FID2", "R101"]) {
      expect(isUsualDesignator(text)).toBe(true);
      expect(designatorByGrammar(text)).toBeNull();
    }
    // No bar in the number: the strokes read it, not this rule.
    expect(designatorByGrammar("RO5")).toBeNull();
    expect(designatorByGrammar("RS1")).toBeNull();
    // Letters no designator starts with.
    expect(designatorByGrammar("IO1")).toBeNull();
    expect(designatorByGrammar("I2C4")).toBeNull();
    expect(designatorByGrammar("GI0")).toBeNull();
    // Another letter in the number, a number starting with 0, a number too long.
    expect(designatorByGrammar("CIN1")).toBeNull();
    expect(designatorByGrammar("CO1I")).toBeNull();
    expect(designatorByGrammar("RI2345")).toBeNull();
    // No figure at all is a word ("DI", data in) unless the board has shown that its bar is a 1.
    expect(designatorByGrammar("RI")).toBeNull();
    expect(designatorByGrammar("DI")).toBeNull();
    expect(designatorByGrammar("RI", { bare: true })).toBe("R1");
    expect(designatorByGrammar("UII", { bare: true })).toBe("U11");
    expect(designatorByGrammar("CIO", { bare: true })).toBe("C10");
    expect(designatorByGrammar("DIN", { bare: true })).toBeNull();
    expect(isUsualDesignator("CI0")).toBe(false);
    expect(isUsualDesignator("PB1")).toBe(false);
  });

  // The reader's letter I is a plain bar: a word drawn with it where a 1 belongs is what a font draws whose 1 is a bar.
  const at = (words: string[]) => silkSheet(words.map((w, i) => word(w, 8 + (i % 6) * 11, 10 + Math.floor(i / 6) * 6)));
  // Ten designators with no 1 in them: on a board that has these, one that never draws a 1 draws it as the bar.
  const others = ["C2", "C3", "C4", "R2", "R3", "R4", "R5", "Q2", "U5", "D7"];
  const read = (words: string[], opts: { lexicon?: string[] } = {}) => readSilk(at([...words, ...others]), { ...opts, mirrored: false }).labels.filter((l) => !others.includes(l.text));

  it("reads the designators of a legend whose 1 is a plain bar", () => {
    // TP10 on a board that has a TP3: a word with no figure in it ("TPIO", "RI") is a designator only with letters the
    // board numbers its parts by.
    const labels = read(["CI0", "RI5", "R2I", "RI", "UII", "TPI0", "TP3"]);
    expect(labels.map((l) => l.text).sort()).toEqual(["C10", "R1", "R15", "R21", "TP10", "TP3", "U11"]);
    expect(labels.every((l) => l.designator)).toBe(true);
    // Settled by the rule, not by the strokes: said with less confidence than a plain reading.
    const all = readSilk(at(["CI0", ...others]), { mirrored: false }).labels;
    const [respelt, plain] = [all.find((l) => l.text === "C10")!, all.find((l) => l.text === "C3")!];
    expect(respelt.confidence).toBeLessThan(plain.confidence);
    expect(respelt.confidence).toBeGreaterThan(0.7);
  });

  it("with a BoM that lists them, they are its designators", () => {
    const labels = read(["CI0", "RI5"], { lexicon: ["C10", "R15", ...others] });
    expect(labels.map((l) => `${l.text}${l.designator ? "" : "?"}`).sort()).toEqual(["C10", "R15"]);
  });

  it("one such word is respelt; bare words wait for two to show that the bar is a 1", () => {
    expect(read(["CI0", "RI"]).map((l) => l.text).sort()).toEqual(["C10", "RI"]);
    expect(read(["CI0", "R2I", "RI"]).map((l) => l.text).sort()).toEqual(["C10", "R1", "R21"]);
  });

  it("leaves a legend that has a 1 of its own as it is drawn: there a bar is the letter I", () => {
    // Pin names beside real designators: DI0 … DI2 are not D10 … D12, SPI2 is not SP12.
    const labels = read(["DI0", "DI1", "DI2", "SPI2", "R1", "C12", "CI0"]);
    expect(labels.map((l) => l.text).sort()).toEqual(["C12", "CI0", "DI0", "DI1", "DI2", "R1", "SPI2"]);
  });

  it("leaves a legend too small to tell as it is drawn", () => {
    // Four names and no 1 among them: that proves nothing about the bar.
    const { labels } = readSilk(at(["CI0", "C3", "R4", "SPI2"]), { mirrored: false });
    expect(labels.map((l) => l.text).sort()).toEqual(["C3", "CI0", "R4", "SPI2"]);
  });

  it("never makes a name the board already prints", () => {
    expect(read(["R2I"]).map((l) => l.text)).toEqual(["R21"]);
    // Two rows that would both be R21: one of them is, the other keeps what the strokes say.
    const both = read(["R2I", "R2I"]);
    expect(both.filter((l) => l.text === "R21")).toHaveLength(1);
    expect(both.filter((l) => l.text === "R2I")).toHaveLength(1);
  });
});

describe("a bar for a 1 is settled for the board, not for one side of it", () => {
  // Words set out in rows, as a legend's drawing; `way`: how the side is drawn.
  const legend = (words: string[], way: Way = "plain") => silkSheet(words.map((w, i) => word(w, 8 + (i % 6) * 11, 10 + Math.floor(i / 6) * 6, way)));
  const board = (top: string[], bottom: string[]) => {
    const read = readBoardOnSilk([
      { type: "silkscreen", side: "top", svg: legend(top) },
      { type: "silkscreen", side: "bottom", svg: legend(bottom, "mirrored") },
    ]);
    return { top: read.top.labels.map((l) => l.text).sort(), bottom: read.bottom.labels.map((l) => l.text).sort() };
  };

  it("leaves pin and signal names on a side with no 1 as they are drawn when the other side draws a 1 of its own", () => {
    // The top prints its 1 with a flag: this font has a 1, so a bar is the letter I — on the bottom too, whose ten
    // designators happen to have no 1 in them.
    const top = ["R1", "R10", "C1", "C11", "U1", "D1", "Q1", "J1", "R12", "C15"];
    const bottom = ["C20", "C22", "C23", "C24", "R40", "R42", "R43", "R45", "Q2", "U5", "D7", "SPI2", "AI3", "DI", "RI"];
    const read = board(top, bottom);
    expect(read.top).toEqual([...top].sort());
    expect(read.bottom).toEqual([...bottom].sort());
  });

  it("reads a side whose every name has a 1 in it, the bar-drawn legend's other side having shown how the board writes", () => {
    // A legend whose 1 is a bar, as the strokes read it. Top: twelve names with no 1 and four with one. Bottom:
    // nothing but names with a 1 — R12 … R19, C10 … C13 — so that side alone has not one usual designator to go by.
    const top = ["R2", "R3", "R4", "R5", "R6", "R7", "C2", "C3", "C4", "C5", "U2", "D3", "RI", "RI0", "CI", "UI"];
    const bottom = ["RI2", "RI3", "RI4", "RI5", "RI6", "RI7", "RI8", "RI9", "CI0", "CII", "CI2", "CI3"];
    const read = board(top, bottom);
    expect(read.bottom).toEqual(["C10", "C11", "C12", "C13", "R12", "R13", "R14", "R15", "R16", "R17", "R18", "R19"]);
    expect(read.top).toEqual(["C1", "C2", "C3", "C4", "C5", "D3", "R1", "R10", "R2", "R3", "R4", "R5", "R6", "R7", "U1", "U2"]);
  });

  it("counts the board's designators over both sides: six and six are twelve", () => {
    const read = board(["C2", "C3", "C4", "R2", "R3", "R4", "CI0"], ["R5", "R6", "Q2", "U5", "D7", "D8", "RI5"]);
    expect(read.top).toContain("C10");
    expect(read.bottom).toContain("R15");
  });

  it("never makes on one side a name the other side prints", () => {
    // R15 stands on the top as drawn (a bar-1 legend: "RI5" is how it draws R15 — once). A second "RI5" below is not
    // a second R15.
    const read = board(["C2", "C3", "C4", "R2", "R3", "R4", "RI5", "CI0"], ["R5", "R6", "Q2", "U5", "D7", "D8", "RI5"]);
    expect(read.top).toContain("R15");
    expect(read.bottom).not.toContain("R15");
    expect(read.bottom).toContain("RI5");
  });

  it("makes a bare word a designator only with letters the board numbers its parts by", () => {
    // One side, a bar-1 legend: RI and DI are R1 and D1 beside R2 … and D7; HI and TI name no part — the board has no
    // H and no T — and stay the words they are.
    const side = readSilk(legend(["C2", "C3", "C4", "R2", "R3", "R4", "R5", "Q2", "U5", "D7", "CI0", "R2I", "RI", "DI", "HI", "TI"]), { mirrored: false }).labels.map((l) => l.text).sort();
    expect(side).toEqual(["C10", "C2", "C3", "C4", "D1", "D7", "HI", "Q2", "R1", "R2", "R21", "R3", "R4", "R5", "TI", "U5"]);
  });
});

// ───────────────────────────── Fiducials and test points ─────────────────────────────

const label = (text: string, x: number, y: number): SilkLabel => ({ text, x, y, rotation: 0, height: 1, mirrored: false, confidence: 1, designator: /^[A-Z]{1,3}[0-9]{1,4}$/.test(text) });
type Board = { top?: CopperPad[]; bottom?: CopperPad[]; labels?: SilkLabel[]; bottomLabels?: SilkLabel[]; outlines?: SilkOutline[]; lines?: PlaceLine[] };
const place = (b: Board) => {
  const pads: CopperPads = { top: b.top ?? [], bottom: b.bottom ?? [] };
  return placeFromSilk({
    footprints: findFootprints(pads, { outlines: { top: b.outlines ?? [] } }),
    top: { labels: b.labels ?? [], outlines: b.outlines ?? [] },
    bottom: { labels: (b.bottomLabels ?? []).map((l) => ({ ...l, mirrored: true })), outlines: [] },
    lines: b.lines,
  });
};

describe("a board with Gerbers only: fiducials and test points", () => {
  // Two chips; a square fiducial pad at each of two corners, named; four probe pads in a row 4 mm apart, named;
  // on the bottom a round fiducial nobody named.
  const parts = [...c0805(10, 40), ...c0603(20, 40)];
  const fiducials = [pad(5, 55, 1, 1), pad(75, 5, 1, 1)];
  const probes = [30, 34, 38, 42].map((x) => pad(x, 20, 1.5, 1.5));
  const names = [label("R1", 10, 42.2), label("C2", 20, 42.2), label("FID1", 5, 56.6), label("FID2", 75, 6.6), ...[30, 34, 38, 42].map((x, i) => label(`TP${i + 1}`, x, 21.8))];
  const res = place({ top: [...parts, ...fiducials, ...probes], bottom: [pad(40, 40, 1, 1, { shape: "round" })], labels: names });

  it("keeps them, by name, as what they are — and apart from the parts", () => {
    expect(res.placements.map((p) => p.refDes)).toEqual(["C2", "R1"]);
    expect(res.marks?.map((m) => [m.refDes, m.kind, m.x, m.y, m.side, m.how])).toEqual([
      ["FID1", "fiducial", 5, 55, "TOP", "label"],
      ["FID2", "fiducial", 75, 5, "TOP", "label"],
      // Nothing printed at it: a small round pad standing clear is a fiducial. Its name is made up — numbered after
      // the printed ones, the number in brackets, as no designator is written.
      ["FID(3)", "fiducial", 40, 40, "BOTTOM", "unlettered"],
      ["TP1", "test-point", 30, 20, "TOP", "label"],
      ["TP2", "test-point", 34, 20, "TOP", "label"],
      ["TP3", "test-point", 38, 20, "TOP", "label"],
      ["TP4", "test-point", 42, 20, "TOP", "label"],
    ]);
  });

  it("does not make a two-pad part of two test points that stand side by side", () => {
    // The copper alone pairs alike pads 4 mm apart; with a name at each pad they are two marks.
    const unnamed = place({ top: [...parts, ...probes], labels: names.filter((l) => !/^TP/.test(l.text)) });
    expect(unnamed.placements.filter((p) => p.how === "unlettered").map((p) => [p.refDes, p.pads])).toEqual([["P1", 2], ["P2", 2]]);
    expect(res.placements.filter((p) => p.how === "unlettered")).toEqual([]);
    expect(res.report.unlettered).toEqual([]);
  });

  it("comes out of the Gerbers-only reading as marks beside the parts, with a note", () => {
    const found = foundFromSilk(res);
    expect(found.parts.map((p) => p.ref)).toEqual(["C2", "R1"]);
    expect(found.marks.map((m) => [m.ref, m.kind, m.named])).toEqual([
      ["FID1", "fiducial", true],
      ["FID2", "fiducial", true],
      ["FID(3)", "fiducial", false],
      ["TP1", "test-point", true],
      ["TP2", "test-point", true],
      ["TP3", "test-point", true],
      ["TP4", "test-point", true],
    ]);
    expect(found.notes).toEqual(["2 of 2 parts carry the designator printed beside them; the rest are numbered by kind.", "Also on the board, and no parts to fit: 3 fiducials (FID1–FID2 and 1 with no name printed) and 4 test points (TP1–TP4)."]);
    // A board with none says nothing about them.
    expect(foundFromSilk(place({ top: parts, labels: names.slice(0, 2) })).notes).toHaveLength(1);
  });

  it("takes a test point's name to the probe pad beside it, not to a large lone pad whose outline takes the name in", () => {
    // A big lone pad (a part's tab left on its own) whose drawn outline reaches round the probe pad and its name.
    const tab = pad(50, 30, 10, 9);
    const probe = pad(43.5, 23, 1.5, 1.5);
    const out = place({ top: [...parts, tab, probe], labels: [...names.slice(0, 2), label("TP7", 43.5, 24.8)], outlines: [{ x0: 42, y0: 22, x1: 56, y1: 36, closed: true, round: false, strokes: 1 }] });
    expect(out.marks?.map((m) => [m.refDes, m.x, m.y, m.how])).toEqual([["TP7", 43.5, 23, "label"]]);
  });

  it("takes two alike pads apart when each stands in a drawn box or ring of its own", () => {
    const box = (x: number, y: number, half: number): SilkOutline => ({ x0: x - half, y0: y - half, x1: x + half, y1: y + half, closed: true, round: false, strokes: 1 });
    const two = [pad(30, 20, 1.5, 1.5), pad(34, 20, 1.5, 1.5)];
    // Nothing drawn: the copper's reading stands, one unnamed two-pad land.
    expect(place({ top: [...parts, ...two], labels: names.slice(0, 2) }).placements.map((p) => p.refDes)).toEqual(["C2", "P1", "R1"]);
    // A box round each pad: two pads the board draws each on its own, and no part. Nothing names them, so they are
    // bare pads — not test points — under made-up names.
    const apart = place({ top: [...parts, ...two], labels: names.slice(0, 2), outlines: [box(30, 20, 0.95), box(34, 20, 0.95)] });
    expect(apart.placements.map((p) => p.refDes)).toEqual(["C2", "R1"]);
    expect(apart.marks?.map((m) => [m.refDes, m.kind, m.x])).toEqual([["PAD(1)", "pad", 30], ["PAD(2)", "pad", 34]]);
    // One of the boxes has run into a neighbour's outline: it still takes in one pad and not the other.
    const merged: SilkOutline = { x0: 33.05, y0: 19.05, x1: 48, y1: 36, closed: true, round: false, strokes: 2 };
    expect(place({ top: [...parts, ...two], labels: names.slice(0, 2), outlines: [box(30, 20, 0.95), merged] }).marks).toHaveLength(2);
    // A part's own outline goes round both pads; a "+" box round one pad leaves the other in none: still one part.
    const whole: SilkOutline = { x0: 28.8, y0: 18.8, x1: 35.2, y1: 21.2, closed: true, round: false, strokes: 1 };
    expect(place({ top: [...parts, ...two], labels: names.slice(0, 2), outlines: [whole] }).placements.map((p) => p.refDes)).toEqual(["C2", "P1", "R1"]);
    expect(place({ top: [...parts, ...two], labels: names.slice(0, 2), outlines: [whole, box(30, 20, 0.95)] }).placements.map((p) => p.refDes)).toEqual(["C2", "P1", "R1"]);
    // Two big frames that happen to part the pads are no pad's own outline.
    const frames: SilkOutline[] = [{ x0: 5, y0: 5, x1: 32, y1: 30, closed: true, round: false, strokes: 1 }, { x0: 32.5, y0: 5, x1: 60, y1: 30, closed: true, round: false, strokes: 1 }];
    expect(place({ top: [...parts, ...two], labels: names.slice(0, 2), outlines: frames }).marks).toEqual([]);
    // Paste on the pads says a part is soldered there, whatever is drawn; so does a pad too large to be probed.
    const pasted = place({ top: [...parts, ...two.map((p) => ({ ...p, paste: true }))], labels: names.slice(0, 2), outlines: [box(30, 20, 0.95), box(34, 20, 0.95)] });
    expect(pasted.placements.map((p) => p.refDes)).toEqual(["C2", "P1", "R1"]);
    const large = [pad(30, 20, 3.4, 3.4), pad(36, 20, 3.4, 3.4)];
    expect(place({ top: [...parts, ...large], labels: names.slice(0, 2), outlines: [box(30, 20, 1.9), box(36, 20, 1.9)] }).marks).toEqual([]);
    // Some parts are drawn with a box round each pad: a land a designator names is that part, boxes or not —
    // read on its own or against a BoM.
    const diode = place({ top: [...parts, ...two], labels: [...names.slice(0, 2), label("D5", 32, 22)], outlines: [box(30, 20, 0.95), box(34, 20, 0.95)] });
    expect(diode.placements.map((p) => [p.refDes, p.x, p.pads])).toEqual([["C2", 20, 2], ["D5", 32, 2], ["R1", 10, 2]]);
    expect(diode.marks).toEqual([]);
    const listed = place({ top: [...parts, ...two], labels: [...names.slice(0, 2), label("D5", 32, 22)], outlines: [box(30, 20, 0.95), box(34, 20, 0.95)], lines: [{ refDes: "R1", description: "RES 10K 0805", pkg: "0805" }, { refDes: "C2", description: "CAP 100N 0603", pkg: "0603" }, { refDes: "D5", description: "LED RED 1206", pkg: "1206" }] });
    expect(listed.placements.map((p) => p.refDes)).toEqual(["C2", "D5", "R1"]);
  });

  it("names no lone pad a mark that cannot be one: a large pad, a drilled pad, a pad with paste on it", () => {
    const box = (x: number, y: number, half: number): SilkOutline => ({ x0: x - half, y0: y - half, x1: x + half, y1: y + half, closed: true, round: false, strokes: 1 });
    const big = pad(50, 30, 10, 9);
    const drilled = pad(60, 10, 1.8, 1.8, { shape: "round", hole: 1 });
    const pasted = pad(30, 10, 1.5, 1.5, { paste: true });
    const bare = pad(40, 10, 1.5, 1.5, { paste: false });
    // Each drawn on its own, a box round it: only the bare one of a probe pad's size is a pad of its own.
    const out = place({ top: [...parts.map((p) => ({ ...p, paste: true })), big, drilled, pasted, bare], labels: names.slice(0, 2), outlines: [box(50, 30, 5.6), box(60, 10, 1.4), box(30, 10, 1.2), box(40, 10, 1.2)] });
    expect(out.marks?.map((m) => [m.refDes, m.kind, m.x, m.how])).toEqual([["PAD(1)", "pad", 40, "unlettered"]]);
    expect(out.placements.map((p) => p.refDes)).toEqual(["C2", "R1"]);
    expect(out.lonePads).toBe(0);
  });

  it("where the paste layer is on file, a land nobody named with no paste on it is no part to fit", () => {
    const pasted = (list: CopperPad[], paste: boolean) => list.map((p) => ({ ...p, paste }));
    const out = place({ top: [...pasted(parts, true), ...pasted(c0805(30, 40), true), ...pasted(probes, false)], labels: names.slice(0, 2) });
    // The unnamed 0805 with paste is a part (P1). The four bare pads, paired by the copper, are no parts: nothing is
    // soldered there by the stencil. Nothing says they are test points either, so they are counted and not named.
    expect(out.placements.map((p) => [p.refDes, p.how])).toEqual([["C2", "label"], ["P1", "unlettered"], ["R1", "label"]]);
    expect(out.marks).toEqual([]);
    expect(out.lonePads).toBe(4);
    expect(foundFromSilk(out).notes.at(-1)).toBe("4 lone pads were left out: nothing on the board names them or draws them as items of their own.");
    // Drawn each in a ring of its own, they are four bare pads on the board.
    const ring = (x: number): SilkOutline => ({ x0: x - 1.1, y0: 18.9, x1: x + 1.1, y1: 21.1, closed: true, round: true, strokes: 1 });
    const drawn = place({ top: [...pasted(parts, true), ...pasted(probes, false)], labels: names.slice(0, 2), outlines: [30, 34, 38, 42].map(ring) });
    expect(drawn.marks?.map((m) => [m.refDes, m.kind, m.x, m.y])).toEqual([30, 34, 38, 42].map((x, i) => [`PAD(${i + 1})`, "pad", x, 20]));
    expect(drawn.lonePads).toBe(0);
    // With no paste layer on file nothing says so: the pairs stay two unnamed two-pad lands.
    const blind = place({ top: [...parts, ...probes], labels: names.slice(0, 2) });
    expect(blind.placements.filter((p) => p.how === "unlettered")).toHaveLength(2);
    expect(blind.marks).toEqual([]);
  });

  it("with a BoM, a mark the BoM lists is its placement, and the others are still marks", () => {
    const out = place({ top: [...parts, ...fiducials, ...probes], labels: names, lines: [{ refDes: "R1", description: "RES 10K 0805", pkg: "0805" }, { refDes: "C2", description: "CAP 100N 0603", pkg: "0603" }, { refDes: "TP1, TP2", description: "TEST POINT" }] });
    expect(out.placements.map((p) => p.refDes)).toEqual(["C2", "R1", "TP1", "TP2"]);
    expect(out.marks?.map((m) => m.refDes)).toEqual(["FID1", "FID2", "TP3", "TP4"]);
    expect(out.report.missing).toEqual([]);
    // A mark is no part the BoM forgot: only a part's name printed at a part's land is "on the board, not in the BoM".
    expect(out.report.extra).toEqual([]);
    const more = place({ top: [...parts, ...c0805(30, 40), ...fiducials], labels: [...names.slice(0, 4), label("R9", 30, 42.2)], lines: [{ refDes: "R1", description: "RES 10K 0805", pkg: "0805" }, { refDes: "C2", description: "CAP 100N 0603", pkg: "0603" }] });
    expect(more.report.extra.map((e) => e.refDes)).toEqual(["R9"]);
    expect(more.marks?.map((m) => m.refDes)).toEqual(["FID1", "FID2"]);
  });
});

describe("marks: what the review of Phase 85 found", () => {
  const parts = [...c0805(10, 40), ...c0603(20, 40)];
  const names = [label("R1", 10, 42.2), label("C2", 20, 42.2)];
  const lines: PlaceLine[] = [{ refDes: "R1", description: "RES 10K 0805", pkg: "0805" }, { refDes: "C2", description: "CAP 100N 0603", pkg: "0603" }];

  it("reads a board whose unnamed land with no paste has pads too thin to stand alone (it threw)", () => {
    // Six fine-pitch pads in a row, 0.2 mm wide, the stencil leaving them bare: a connector's land nobody named. The
    // copper reader makes no lone land of so thin a pad, so they are no pads to probe — the land stays a land.
    const thin = [0, 1, 2, 3, 4, 5].map((i) => pad(40 + i * 0.5, 20, 0.2, 1.2, { paste: false }));
    const out = place({ top: [...parts.map((p) => ({ ...p, paste: true })), ...thin], labels: names });
    expect(out.placements.map((p) => [p.refDes, p.pads, p.how])).toEqual([["C2", 2, "label"], ["J1", 6, "unlettered"], ["R1", 2, "label"]]);
    expect(out.marks).toEqual([]);
    expect(out.lonePads).toBe(0);
    // The whole way, as an upload of Gerbers alone reads it: by the printed names, not by the old pad guesser.
    expect(foundFromSilk(out).parts.map((p) => p.ref)).toEqual(["C2", "J1", "R1"]);
  });

  describe("a test point's name at each end of a two-pad part", () => {
    // A resistor with its own name under it and a test point's name over each end — the test points themselves are
    // vias, which are no pads.
    const r5 = c0805(40, 20);
    const at = [label("R5", 40, 17.8), label("TP1", 38.6, 22.2), label("TP2", 41.4, 22.2)];
    const listed = [...lines, { refDes: "R5", description: "RES 0R1 0805", pkg: "0805" }];

    it("leaves the part whole: its own designator stands at it", () => {
      const withBom = place({ top: [...parts, ...r5], labels: [...names, ...at], lines: listed });
      expect(withBom.placements.map((p) => [p.refDes, p.x, p.pads])).toEqual([["C2", 20, 2], ["R1", 10, 2], ["R5", 40, 2]]);
      expect(withBom.report.missing).toEqual([]);
      expect(withBom.marks).toEqual([]);
      const alone = place({ top: [...parts, ...r5], labels: [...names, ...at] });
      expect(alone.placements.map((p) => [p.refDes, p.x, p.pads])).toEqual([["C2", 20, 2], ["R1", 10, 2], ["R5", 40, 2]]);
      expect(alone.marks).toEqual([]);
    });

    it("leaves it whole when paste is printed on its pads, whatever is printed near them", () => {
      const pasted = r5.map((p) => ({ ...p, paste: true }));
      const out = place({ top: [...parts, ...pasted], labels: [...names, label("TP1", 38.6, 22.2), label("TP2", 41.4, 22.2)], lines: listed });
      expect(out.placements.find((p) => p.refDes === "R5")).toMatchObject({ x: 40, pads: 2, how: "fit" });
      expect(out.marks).toEqual([]);
    });

    it("gives each name to its own probe pad when that stands beside the part", () => {
      // The probe pads are there, each a little further from its name than the resistor's end is.
      const probes = [pad(37.2, 23.6, 1.2, 1.2), pad(42.8, 23.6, 1.2, 1.2)];
      const out = place({ top: [...parts, ...r5, ...probes], labels: [...names, ...at], lines: listed });
      expect(out.report.missing).toEqual([]);
      expect(out.placements.find((p) => p.refDes === "R5")).toMatchObject({ x: 40, pads: 2 });
      expect(out.marks?.map((m) => [m.refDes, m.kind, m.x, m.y])).toEqual([["TP1", "test-point", 37.2, 23.6], ["TP2", "test-point", 42.8, 23.6]]);
    });
  });

  it("keeps a test point by name on a drilled pad, on the side its name is printed", () => {
    const drilled = pad(30, 20, 1.8, 1.8, { shape: "round", hole: 1 });
    const flat = pad(40, 20, 1.5, 1.5);
    const open = pad(62, 52, 1.4, 1.4, { shape: "round", hole: 0.7 });
    const at = [label("TP5", 30, 22.2), label("TP6", 40, 22)];
    const out = place({ top: [...parts, drilled, flat, open], labels: [...names, ...at] });
    expect(out.placements.map((p) => p.refDes)).toEqual(["C2", "R1"]);
    // The drilled pad nobody named is an open via or a wire pad: no mark.
    expect(out.marks?.map((m) => [m.refDes, m.kind, m.x, m.side, m.how])).toEqual([["TP5", "test-point", 30, "TOP", "label"], ["TP6", "test-point", 40, "TOP", "label"]]);
    // Its name on the bottom legend: it is probed from below.
    const below = place({ top: [...parts, drilled], labels: names, bottomLabels: [label("TP5", 30, 22.2)] });
    expect(below.marks?.map((m) => [m.refDes, m.side])).toEqual([["TP5", "BOTTOM"]]);
    // With a BoM that does not list it, it is still a mark and no part the BoM forgot.
    const withBom = place({ top: [...parts, drilled, flat], labels: [...names, ...at], lines });
    expect(withBom.report.extra).toEqual([]);
    expect(withBom.marks?.map((m) => m.refDes)).toEqual(["TP5", "TP6"]);
    // A fiducial is found by a camera on bare copper: its name at a drilled pad names no fiducial.
    expect(place({ top: [...parts, drilled], labels: [...names, label("FID1", 30, 22.2)] }).marks).toEqual([]);
  });
});

describe("a mark is called only what the board says it is", () => {
  const parts = [...c0805(10, 40), ...c0603(20, 40)];
  const names = [label("R1", 10, 42.2), label("C2", 20, 42.2)];
  const lines: PlaceLine[] = [{ refDes: "R1", description: "RES 10K 0805", pkg: "0805" }, { refDes: "C2", description: "CAP 100N 0603", pkg: "0603" }];
  const box = (x: number, y: number, half: number): SilkOutline => ({ x0: x - half, y0: y - half, x1: x + half, y1: y + half, closed: true, round: false, strokes: 1 });

  it("makes no test point of a lone pad nobody named: with no paste layer on file nothing was checked at all", () => {
    // Lone pads of several sizes with nothing printed and nothing drawn round them: the halves of a land the copper
    // could not pair, jumper pads, contacts. No paste layer is on file, so not even "the stencil leaves it bare" is known.
    const lone = [pad(30, 20, 1.5, 1.5), pad(40, 20, 2.4, 2.4, { shape: "round" }), pad(50, 20, 1.7, 0.83), pad(60, 20, 2.55, 2.5)];
    const out = place({ top: [...parts, ...lone], labels: names });
    expect(out.placements.map((p) => p.refDes)).toEqual(["C2", "R1"]);
    expect(out.marks).toEqual([]);
    expect(out.lonePads).toBe(4);
    const found = foundFromSilk(out);
    expect(found.marks).toEqual([]);
    expect(found.notes.at(-1)).toBe("4 lone pads were left out: nothing on the board names them or draws them as items of their own.");
    // Nothing of them is saved as a placement: the count of what was read is the two parts.
    expect(placementsOfFound(found.parts, { onPads: true, marks: found.marks })).toHaveLength(2);
    // The same with the BoM: no marks, the same count.
    const withBom = place({ top: [...parts, ...lone], labels: names, lines });
    expect([withBom.marks, withBom.lonePads]).toEqual([[], 4]);
  });

  it("leaves a lone pad with another part's name printed at it to that name", () => {
    // A wire pad named W1 and a battery contact named BT1, each in a drawn box: neither is a mark, and neither is
    // counted among the pads nobody named.
    const out = place({ top: [...parts, pad(30, 20, 2.5, 2.5), pad(44, 20, 3, 3)], labels: [...names, label("W1", 30, 22.6), label("BT1", 44, 22.8)], outlines: [box(30, 20, 1.6), box(44, 20, 1.9)] });
    expect(out.marks).toEqual([]);
    expect(out.lonePads).toBe(0);
    expect(out.placements.map((p) => p.refDes)).toEqual(["C2", "R1"]);
  });

  it("gives a pad whose printed name was not read no name out of the board's own run of test points", () => {
    // The board prints TP4 at one pad and TP8 at another; TP8's lettering was not read. The pad is drawn on its own,
    // so it is on the board — as a bare pad under a made-up name, never as "TP5".
    const out = place({ top: [...parts, pad(30, 20, 1.5, 1.5), pad(40, 20, 1.5, 1.5)], labels: [...names, label("TP4", 30, 21.8)], outlines: [box(30, 20, 1.2), box(40, 20, 1.2)] });
    expect(out.marks?.map((m) => [m.refDes, m.kind, m.x, m.how])).toEqual([["PAD(1)", "pad", 40, "unlettered"], ["TP4", "test-point", 30, "label"]]);
    expect(out.marks?.filter((m) => /^TP\d+$/.test(m.refDes)).map((m) => m.refDes)).toEqual(["TP4"]);
  });

  it("writes a made-up name as no designator is written, so it can meet none on the board or in a BoM", () => {
    expect([madeUpMarkName("fiducial", 3), madeUpMarkName("pad", 12)]).toEqual(["FID(3)", "PAD(12)"]);
    expect(["FID(3)", "PAD(12)"].every(isMadeUpMarkName)).toBe(true);
    expect(["FID3", "TP12", "PAD1", "R1"].some(isMadeUpMarkName)).toBe(false);
    // The legend's reader knows no bracket: no printed word can be one of these names.
    expect(SILK_GLYPHS.some((g) => g.ch === "(" || g.ch === ")")).toBe(false);
    // A BoM's designator cell drops what stands in brackets as a remark: no line can list one, however it is typed.
    for (const cell of ["FID(3)", "FID(3), PAD(12)", "R1,FID(3);PAD(12)", "PAD(12) & R2", "fid(3)"]) {
      expect(expandRefDes(cell).filter(isMadeUpMarkName)).toEqual([]);
      expect(boardRefs(cell).filter(isMadeUpMarkName)).toEqual([]);
    }
    // A board whose BoM lists FID1 … FID3, the third printed nowhere the reader found it, and a round pad standing
    // clear with nothing at it: the pad is not said to be the BoM's FID3.
    const fiducials = [pad(5, 55, 1, 1), pad(75, 5, 1, 1), pad(40, 10, 1, 1, { shape: "round" })];
    const out = place({ top: [...parts, ...fiducials], labels: [...names, label("FID1", 5, 56.6), label("FID2", 75, 6.6)], lines: [...lines, { refDes: "FID1-FID3", description: "FIDUCIAL" }] });
    expect(out.placements.map((p) => p.refDes)).toEqual(["C2", "FID1", "FID2", "R1"]);
    expect(out.report.missing).toEqual(["FID3"]);
    expect(out.marks?.map((m) => [m.refDes, m.kind, m.how])).toEqual([["FID(4)", "fiducial", "unlettered"]]);
    // Said to a person by count, not as if the board printed it.
    expect(marksNote([{ ref: "FID1", kind: "fiducial", named: true }, { ref: "FID(2)", kind: "fiducial", named: false }, { ref: "PAD(1)", kind: "pad", named: false }], 1)).toEqual([
      "Also on the board, and no parts to fit: 2 fiducials (FID1 and 1 with no name printed) and 1 bare pad (drawn on its own, no name printed).",
      "1 lone pad was left out: nothing on the board names it or draws it as an item of its own.",
    ]);
  });
});

describe("a board uploaded with its BoM and no XY file keeps its marks too", () => {
  // The made-up board of the fiducials and test points above, as its layer drawings: two parts, FID1 and FID2 and
  // TP1 … TP4 printed at lone pads, a round fiducial with no name on the bottom. Paste is printed on the parts only.
  const parts = [...c0805(10, 40), ...c0603(20, 40)];
  const fiducials = [pad(5, 55, 1, 1), pad(75, 5, 1, 1)];
  const probes = [30, 34, 38, 42].map((x) => pad(x, 20, 1.5, 1.5));
  const layers = [
    { type: "copper", side: "top", svg: flashSheet([...parts, ...fiducials, ...probes]) },
    { type: "copper", side: "bottom", svg: flashSheet([pad(40, 40, 1, 1, { shape: "round" })]) },
    { type: "solderpaste", side: "top", svg: flashSheet(parts) },
    { type: "silkscreen", side: "top", svg: silkSheet([word("R1", 10, 42.2), word("C2", 20, 42.2), word("FID1", 5, 56.6), word("FID2", 75, 6.6), ...[30, 34, 38, 42].map((x, i) => word(`TP${i + 1}`, x, 21.8))]) },
  ];
  const lines: PlaceLine[] = [{ refDes: "R1", description: "RES 10K 0805", pkg: "0805" }, { refDes: "C2", description: "CAP 100N 0603", pkg: "0603" }];
  const lineOf = new Map([["R1", "line-1"], ["C2", "line-2"]]);

  it("saves the same placements with the BoM as without it: the parts on their lines, the marks on none", () => {
    const alone = fromDrawings({ source: "none", parts: [], notes: [] }, layers);
    const savedAlone = placementsOfFound(alone.parts, { onPads: true, marks: alone.marks });
    const rows = rowsOfReading(placeFromLayers(layers, lines), lineOf);
    expect(rows.map((r) => r.refDes)).toEqual(["C2", "R1", "FID1", "FID2", "FID(3)", "TP1", "TP2", "TP3", "TP4"]);
    expect(rows.map((r) => r.refDes).sort()).toEqual(savedAlone.map((r) => r.refDes).sort());
    expect(rows.filter((r) => r.bomLineId).map((r) => [r.refDes, r.bomLineId])).toEqual([["C2", "line-2"], ["R1", "line-1"]]);
    expect(rows.find((r) => r.refDes === "TP3")).toMatchObject({ x: 38, y: 20, side: "TOP", rotation: 0, footprint: "Test point", snap: "silk", padCount: 1, bomLineId: null });
    expect(rows.find((r) => r.refDes === "FID(3)")).toMatchObject({ x: 40, y: 40, side: "BOTTOM", footprint: "Fiducial", bomLineId: null });
    // Every mark row is one the reader may replace at its next reading, and no part row is.
    expect(rows.filter(isReaderMark).map((r) => r.refDes)).toEqual(["FID1", "FID2", "FID(3)", "TP1", "TP2", "TP3", "TP4"]);
    // Step 3 over those rows: seven marks that need no BoM line, nothing "on the board, not in the BoM".
    const match = matchFootprints(
      lines.map((l, i) => ({ id: `line-${i + 1}`, lineNo: i + 1, refDes: l.refDes!, pkg: l.pkg ?? null, ownPkg: l.pkg ?? null, mpn: null, dnp: false, value: null, description: l.description ?? null })),
      rows.map((r) => ({ refDes: r.refDes, footprint: r.footprint ?? null, x: r.x, y: r.y, side: r.side, value: null, copper: r.copper, padCount: r.padCount, onPads: true, fits: true })),
      null,
      null,
    );
    expect((match.marks ?? []).map((m) => m.ref).sort()).toEqual(["FID(3)", "FID1", "FID2", "TP1", "TP2", "TP3", "TP4"]);
    expect(match.counts["not-in-bom"]).toBe(0);
  });

  it("a mark the BoM lists is that line's placement, once", () => {
    const listed = [...lines, { refDes: "TP1, TP2", description: "TEST POINT" }];
    const rows = rowsOfReading(placeFromLayers(layers, listed), new Map([...lineOf, ["TP1", "line-3"], ["TP2", "line-3"]]));
    expect(rows.filter((r) => /^TP/.test(r.refDes)).map((r) => [r.refDes, r.bomLineId, r.footprint ?? null])).toEqual([["TP1", "line-3", null], ["TP2", "line-3", null], ["TP3", null, "Test point"], ["TP4", null, "Test point"]]);
    expect(new Set(rows.map((r) => r.refDes)).size).toBe(rows.length);
  });

  it("the paste layer is read on this path as well: a lone pad with paste on it is no mark", () => {
    // One more pad named TP5, with paste printed on it: something is soldered there (a test loop, a pin) — a part
    // the BoM does not list, not a mark.
    const loop = pad(60, 30, 1.5, 1.5);
    const pasted = layers.map((l) =>
      l.type === "solderpaste" ? { ...l, svg: flashSheet([...parts, loop]) } : l.type === "copper" && l.side === "top" ? { ...l, svg: flashSheet([...parts, ...fiducials, ...probes, loop]) } : l.type === "silkscreen" ? { ...l, svg: silkSheet([word("R1", 10, 42.2), word("C2", 20, 42.2), word("FID1", 5, 56.6), word("FID2", 75, 6.6), ...[30, 34, 38, 42].map((x, i) => word(`TP${i + 1}`, x, 21.8)), word("TP5", 60, 31.8)]) } : l,
    );
    const res = placeFromLayers(pasted, lines);
    expect(res.marks?.map((m) => m.refDes)).toEqual(["FID1", "FID2", "FID(3)", "TP1", "TP2", "TP3", "TP4"]);
    expect(res.report.extra.map((e) => e.refDes)).toEqual(["TP5"]);
  });
});

describe("a BoM made from its board before the reader kept marks: only its marks are brought up to date", () => {
  // As it was saved by an older reader: two named parts, and two test points 4 mm apart taken for one two-pad part
  // "P1", which has a BoM line like any part. A screw marked by hand since.
  const stored: StoredPlacement[] = [
    { id: "a", refDes: "R1", x: 10, y: 40, side: "TOP", rotation: 0, snap: "silk", footprint: "0805", bomLineId: "l1", padLength: 2.9, padWidth: 1.3 },
    { id: "b", refDes: "C2", x: 20, y: 40, side: "TOP", rotation: 0, snap: "silk", footprint: "0603", bomLineId: "l2", padLength: 2.4, padWidth: 0.95 },
    { id: "c", refDes: "P1", x: 32, y: 20, side: "TOP", rotation: 0, snap: "silk", footprint: "2 pads", bomLineId: "l3", padLength: 5.5, padWidth: 1.5 },
    { id: "d", refDes: "MP1", x: 70, y: 50, side: "TOP", rotation: 0, snap: "manual", footprint: null, bomLineId: null },
  ];
  const mark = (refDes: string, kind: "fiducial" | "test-point" | "pad", x: number, y: number, side: "TOP" | "BOTTOM" = "TOP") => ({ refDes, kind, x, y, side, copper: "1 pad", how: (isMadeUpMarkName(refDes) ? "unlettered" : "label") as "label" | "unlettered", footprintId: `${side}:${x}:${y}` });
  const part = (refDes: string, x: number, y: number) => ({ refDes, x, y, side: "TOP" as const }) as ReturnType<typeof placeFromLayers>["placements"][number];
  // Today's reading of the same board: the two parts, the two test points by their printed names, two fiducials.
  const fresh = { placements: [part("R1", 10, 40), part("C2", 20, 40)], marks: [mark("FID1", "fiducial", 5, 55), mark("FID(2)", "fiducial", 75, 5, "BOTTOM"), mark("TP1", "test-point", 30, 20), mark("TP2", "test-point", 34, 20)] };

  it("adds the marks that stand on nothing the BoM already has, and touches no part, line or hand mark", () => {
    const { remove, add } = marksForBoard(stored, fresh);
    expect(remove).toEqual([]);
    // TP1 and TP2 stand on "P1", a part of this BoM that today's reader no longer finds: that land is spoken for.
    expect(add.map((r) => [r.refDes, r.footprint, r.side, r.bomLineId, r.snap])).toEqual([["FID1", "Fiducial", "TOP", null, "silk"], ["FID(2)", "Fiducial", "BOTTOM", null, "silk"]]);
  });

  it("replaces the marks an earlier reading made, and only those", () => {
    // Read once by a reader that called every lone pad a test point: its marks go, today's come.
    const before: StoredPlacement[] = [
      ...stored.filter((p) => p.id !== "c"),
      { id: "m1", refDes: "TP1", x: 5, y: 55, side: "TOP", snap: "silk", footprint: "Test point", bomLineId: null },
      { id: "m2", refDes: "TP2", x: 30, y: 20, side: "TOP", snap: "silk", footprint: "Test point", bomLineId: null },
      // A test point a BoM line has since taken, and one a placement file gave, are not the reader's to remove.
      { id: "m3", refDes: "TP9", x: 50, y: 20, side: "TOP", snap: "silk", footprint: "Test point", bomLineId: "l9" },
      { id: "m4", refDes: "TP7", x: 60, y: 20, side: "TOP", snap: "pads", footprint: "Test point", bomLineId: null },
    ];
    const { remove, add } = marksForBoard(before, { ...fresh, marks: [...fresh.marks, mark("TP7", "test-point", 60, 20), mark("TP9", "test-point", 50, 20)] });
    expect(remove).toEqual(["m1", "m2"]);
    expect(add.map((r) => r.refDes)).toEqual(["FID1", "FID(2)", "TP1", "TP2"]);
    // Run again over the result, nothing changes but the same marks being written again.
    const after: StoredPlacement[] = [...before.filter((p) => !remove.includes(p.id)), ...add.map((r, i) => ({ id: `n${i}`, ...r }))];
    const again = marksForBoard(after, { ...fresh, marks: [...fresh.marks, mark("TP7", "test-point", 60, 20), mark("TP9", "test-point", 50, 20)] });
    expect(again.add.map((r) => r.refDes)).toEqual(add.map((r) => r.refDes));
    expect(again.remove).toEqual(["n0", "n1", "n2", "n3"]);
  });
});

describe("the reader's note on a board-made BoM", () => {
  it("is read back from the board's alignment beside whatever else it holds, and is null where none was left", () => {
    const own = { version: SILK_READER, marks: 8, at: "2026-12-09T00:00:00.000Z" };
    expect(ownReadingOf({ version: 8, dx: 0, dy: 0, own })).toEqual(own);
    for (const none of [null, undefined, {}, { silk: { version: SILK_READER } }, { own: "12" }, { own: {} }, []]) expect(ownReadingOf(none)).toBeNull();
  });
});

describe("a stored quick look says which reader read it", () => {
  const pads = [...c0805(10, 40), pad(30, 20, 1.5, 1.5)];
  const layers = [
    { type: "copper", side: "top", svg: flashSheet(pads) },
    { type: "silkscreen", side: "top", svg: silkSheet([word("R1", 10, 42.2), word("TP1", 30, 21.8)]) },
  ];

  it("is read once more when its reader is older than today's, and its own old notes are not kept twice", () => {
    const first = fromDrawings({ source: "guessed", parts: [], notes: ["Parts inferred from the pads.", "The drill file has no header."] }, layers);
    expect(first).toMatchObject({ reader: "silk", readerVersion: SILK_READER, source: "silkscreen" });
    expect(readByOlderReader(first)).toBe(false);
    // As kept by a reader before the version was written down, with that reader's own words.
    const old: FoundParts = { ...first, readerVersion: undefined, marks: undefined, notes: ["The drill file has no header.", "1 of 1 parts carry the designator printed beside them; the rest are numbered by kind.", "Also on the board, and no parts to fit: 1 test point (TP1)."] };
    expect(readByOlderReader(old)).toBe(true);
    const again = fromDrawings(old, layers);
    expect(again.notes).toEqual(["The drill file has no header.", "1 of 1 parts carry the designator printed beside them; the rest are numbered by kind.", "Also on the board, and no parts to fit: 1 test point (TP1)."]);
    expect(again.marks?.map((m) => m.ref)).toEqual(["TP1"]);
    expect(readByOlderReader(again)).toBe(false);
    // Parts a file named were never the reader's: not read again.
    expect(readByOlderReader({ source: "placement", parts: [], notes: [] })).toBe(false);
    expect(readByOlderReader(null)).toBe(false);
  });
});

describe("a board with Gerbers only, the whole way: what was read is components, fiducials and test points", () => {
  // A made-up board as its layer drawings. Top: three named parts; two fiducials — a lone round 1 mm pad in a 2 mm
  // mask opening, no paste, no hole — with nothing printed at them; three probe pads, one exposed pad each, two of
  // them side by side and named, one alone, unnamed, in a drawn box of its own; and one more lone pad with nothing
  // drawn round it. Bottom: one named part and a third fiducial.
  const partsTop = [...c0805(10, 40), ...c0805(18, 40), ...soic8(32, 40)];
  const fiducialsTop = [pad(4, 56, 1, 1, { shape: "round" }), pad(76, 4, 1, 1, { shape: "round" })];
  const probes = [pad(50, 20, 1.5, 1.5), pad(54, 20, 1.5, 1.5), pad(66, 30, 1.5, 1.5), pad(60, 46, 1.2, 0.9)];
  const boxed = "M 64800 28800 67200 28800 67200 31200 64800 31200 64800 28800";
  const partsBottom = c0603(20, 20);
  const fiducialBottom = [pad(76, 56, 1, 1, { shape: "round" })];
  const opened = (pads: CopperPad[]) => pads.map((p) => ({ ...p, w: p.shape === "round" ? 2 : p.w + 0.1, h: p.shape === "round" ? 2 : p.h + 0.1 }));
  const layers = [
    { type: "copper", side: "top", svg: flashSheet([...partsTop, ...fiducialsTop, ...probes]) },
    { type: "copper", side: "bottom", svg: flashSheet([...partsBottom, ...fiducialBottom]) },
    { type: "soldermask", side: "top", svg: flashSheet(opened([...partsTop, ...fiducialsTop, ...probes])) },
    { type: "soldermask", side: "bottom", svg: flashSheet(opened([...partsBottom, ...fiducialBottom])) },
    { type: "solderpaste", side: "top", svg: flashSheet(partsTop) },
    { type: "solderpaste", side: "bottom", svg: flashSheet(partsBottom) },
    { type: "silkscreen", side: "top", svg: silkSheet([word("R1", 10, 42.2), word("R2", 18, 42.2), word("U3", 32, 45.2), word("TP1", 50, 21.8), word("TP2", 54, 21.8), boxed]) },
    { type: "silkscreen", side: "bottom", svg: silkSheet([word("C4", 20, 22, "mirrored")]) },
  ];
  // As the upload does with Gerbers alone: nothing in the files names the parts, so the drawings are read.
  const guess: FoundParts = { source: "none", parts: [], notes: [] };
  const found = fromDrawings(guess, layers);

  it("returns the fiducials, the test points and the bare pad, and none of them as a part", () => {
    expect(found.parts.map((p) => [p.ref, p.side, p.pads])).toEqual([["C4", "BOTTOM", 2], ["R1", "TOP", 2], ["R2", "TOP", 2], ["U3", "TOP", 8]]);
    expect(found.marks?.map((m) => [m.ref, m.kind, m.x, m.y, m.side, m.named])).toEqual([
      // Round pads standing clear, nothing printed: fiducials by the copper, under made-up names.
      ["FID(1)", "fiducial", 4, 56, "TOP", false],
      ["FID(2)", "fiducial", 76, 4, "TOP", false],
      ["FID(3)", "fiducial", 76, 56, "BOTTOM", false],
      // Drawn on its own and named nothing: a bare pad. Only a name says "test point".
      ["PAD(1)", "pad", 66, 30, "TOP", false],
      ["TP1", "test-point", 50, 20, "TOP", true],
      ["TP2", "test-point", 54, 20, "TOP", true],
    ]);
    expect(found.notes.slice(-2)).toEqual([
      "Also on the board, and no parts to fit: 3 fiducials (no name printed), 2 test points (TP1–TP2) and 1 bare pad (drawn on its own, no name printed).",
      "1 lone pad was left out: nothing on the board names it or draws it as an item of its own.",
    ]);
    // The BoM made from the board has a line for every part and none for a mark.
    const refs = bomRowsFromFound(found).slice(1).flatMap((r) => r[0].split(", "));
    expect(refs.sort()).toEqual(["C4", "R1", "R2", "U3"]);
  });

  it("is saved as placements that class as what they are: 4 components · 3 fiducials · 2 test points · 1 bare pad", () => {
    const saved = placementsOfFound(found.parts, { onPads: true, marks: found.marks });
    expect(saved).toHaveLength(10);
    expect(saved.find((p) => p.refDes === "FID(3)")).toMatchObject({ x: 76, y: 56, side: "BOTTOM", footprint: "Fiducial", snap: "silk", padCount: 1 });
    expect(saved.find((p) => p.refDes === "TP2")).toMatchObject({ x: 54, y: 20, side: "TOP", footprint: "Test point" });
    expect(saved.find((p) => p.refDes === "PAD(1)")).toMatchObject({ x: 66, y: 30, side: "TOP", footprint: "Bare pad" });
    // No pin count is written for a mark: one would say "this file gives pin counts", and the parts carry none.
    expect(saved.some((p) => "pins" in p)).toBe(false);
    // As the application classes stored placements (src/server/workflow.ts, board-view.ts): by their own data.
    const kinds = classifyPlacements(saved.map((p) => ({ refDes: p.refDes, footprint: p.footprint, value: p.value })));
    const count = { component: 0, fiducial: 0, "test-point": 0, pad: 0 };
    for (const k of kinds.values()) count[k]++;
    expect(count).toEqual({ component: 4, fiducial: 3, "test-point": 2, pad: 1 });
    expect(kindsLine(count)).toMatch(/^4 components · 3 fiducials · 2 test points · 1 bare pad/);
    // However many of a board's placements are bare pads, its parts stay components.
    const many = placementsOfFound(found.parts, { onPads: true, marks: Array.from({ length: 40 }, (_, i) => ({ ref: `PAD(${i + 1})`, kind: "pad" as const, x: i, y: 1, side: "TOP" as const, named: false })) });
    const classed = [...classifyPlacements(many.map((p) => ({ refDes: p.refDes, footprint: p.footprint, value: p.value }))).values()];
    expect([classed.filter((k) => k === "component").length, classed.filter((k) => k === "pad").length]).toEqual([4, 40]);
    // Without the marks nothing changes for the parts; a mark never takes a part's name.
    expect(placementsOfFound(found.parts, { onPads: true })).toEqual(saved.slice(0, 4));
    expect(placementsOfFound(found.parts, { marks: [{ ref: "R1", kind: "test-point", x: 1, y: 1, side: "TOP", named: true }] })).toHaveLength(4);
  });

  it("is presented at the footprint step as parts read, by kind, with nothing said to be missing from the BoM", () => {
    const lines = scrubRows(bomRowsFromFound(found), 0, FOUND_BOM_MAPPING, buildAliasIndex([]));
    const saved = placementsOfFound(found.parts, { onPads: true, marks: found.marks });
    const read = matchFootprints(
      lines.map((l, i) => ({ id: `l${i}`, lineNo: l.lineNo, refDes: l.refDes, pkg: l.package ?? null, ownPkg: l.package ?? null, mpn: l.mpn ?? null, dnp: l.dnp, value: l.value ?? null, description: l.description ?? null })),
      saved.map((p) => ({ refDes: p.refDes, footprint: p.footprint, x: p.x, y: p.y, side: p.side, value: p.value, copper: "copper" in p ? (p.copper as string | null) : null, padCount: "padCount" in p ? (p.padCount as number) : null, onPads: true, fits: true })),
      null,
      null,
      { ownBom: madeFromBoard(`A board — ${FROM_GERBERS}`) },
    );
    expect(read.board).toEqual({ total: 10, kinds: { component: 4, fiducial: 3, "test-point": 2, pad: 1 }, top: 8, bottom: 2 });
    // Said in the step's own words for the kinds (src/lib/board/footprint-match.ts `kindsLine`).
    expect(read.summary).toContain(`10 parts read: ${kindsLine(read.board!.kinds)} (8 top, 2 bottom).`);
    expect(read.counts["not-in-bom"]).toBe(0);
  });
});

describe("the calibration kit on file (rev 1.0), Gerbers only", () => {
  // A made-up kit (tests/fixtures/ts-cal-01, generated for the fix workbook). Its rev 1.0 legend prints no names —
  // a box round every part and round every fiducial and test point — and it has no paste layers.
  const DIR = path.join(process.cwd(), "tests", "fixtures", "ts-cal-01");
  const TRUTH = JSON.parse(readFileSync(path.join(DIR, "_groundtruth.json"), "utf8")) as { placements: number; top: number; bottom: number; fiducials: string[]; testpoints: string[] };

  it("finds every placement of the ground truth, and tells its parts from its marks", async () => {
    const files = readdirSync(DIR).filter((n) => /\.(gbr|drl)$/i.test(n)).map((n) => ({ name: n, text: readFileSync(path.join(DIR, n), "utf8") }));
    const { artwork } = await renderGerbers(files, { maskColor: "green", finish: "ENIG" });
    // As the upload does with Gerbers alone (src/app/(app)/boms/actions.ts).
    let found = findParts(files, null);
    if (wasGuessed(found)) found = fromDrawings(found, artwork.layers);
    const saved = placementsOfFound(found.parts, { onPads: found.reader === "silk", marks: found.marks });
    const count = { component: 0, fiducial: 0, "test-point": 0, pad: 0 };
    for (const k of classifyPlacements(saved.map((p) => ({ refDes: p.refDes, footprint: p.footprint, value: p.value }))).values()) count[k]++;
    const marks = TRUTH.fiducials.length + TRUTH.testpoints.length;
    expect(saved).toHaveLength(TRUTH.placements);
    expect(saved.filter((p) => p.side === "TOP")).toHaveLength(TRUTH.top);
    expect(saved.filter((p) => p.side === "BOTTOM")).toHaveLength(TRUTH.bottom);
    expect(count.component).toBe(TRUTH.placements - marks);
    expect(count.fiducial + count["test-point"] + count.pad).toBe(marks);
    // Every mark where the kit has one: the four corners' fiducials and the row of four test points.
    const at = (found.marks ?? []).map((m) => `${m.x},${m.y},${m.side}`).sort();
    expect(at).toEqual(["5,5,BOTTOM", "5,55,TOP", "60,22,TOP", "64,22,TOP", "68,22,TOP", "72,22,TOP", "95,5,TOP", "95,55,BOTTOM"]);
    // What rev 1.0 cannot say: its fiducials are square pads like its test points, nothing is printed at any of the
    // eight and it has no paste layers. Each stands in a drawn box of its own, so all eight are on the board as bare
    // pads — and none is called a fiducial or a test point, which nothing on this board says. No name of theirs is a
    // designator: the kit's own XY file has a TP1 … TP4 and a FID1 … FID4, and no made-up name may pass for one.
    expect(count).toEqual({ component: 47, fiducial: 0, "test-point": 0, pad: 8 });
    expect(kindsLine(count)).toMatch(/^47 components · 8 bare pads/);
    expect((found.marks ?? []).map((m) => [m.ref, m.kind, m.named])).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`PAD(${n})`, "pad", false]));
    expect(found.notes.at(-1)).toBe("Also on the board, and no parts to fit: 8 bare pads (drawn on their own, no name printed).");
  });
});

describe("paste on the pads", () => {
  it("says for each pad whether the stencil opens over it, when the side has a paste layer", () => {
    const pads = [pad(10, 10, 1, 1.3), pad(20, 10, 8, 8), pad(30, 10, 1.5, 1.5)];
    // The large pad's paste is cut into four openings, none at its middle.
    const paste = [{ x: 10, y: 10 }, ...[-2, 2].flatMap((dx) => [-2, 2].map((dy) => ({ x: 20 + dx, y: 10 + dy })))];
    expect(withPaste(pads, paste).map((p) => p.paste)).toEqual([true, true, false]);
    // No paste layer, or an empty one: nothing is said.
    expect(withPaste(pads, []).map((p) => p.paste)).toEqual([undefined, undefined, undefined]);
  });

  it("is read from the stored paste drawing with the copper", () => {
    const pads = [...c0805(10, 40), pad(30, 20, 1.5, 1.5)];
    const layers = [
      { type: "copper", side: "top", svg: flashSheet(pads) },
      { type: "solderpaste", side: "top", svg: flashSheet(pads.slice(0, 2)) },
    ];
    expect(copperPads(layers).top.map((p) => p.paste)).toEqual([true, true, false]);
    expect(copperPads(layers.slice(0, 1)).top.map((p) => p.paste)).toEqual([undefined, undefined, undefined]);
    // The whole way: the pasted chip is a part; the bare pad is none, and with no name and no outline of its own it
    // is counted and not called anything.
    const res = placeFromLayers(layers);
    expect(res.placements.map((p) => p.pads)).toEqual([2]);
    expect(res.marks).toEqual([]);
    expect(res.lonePads).toBe(1);
    // With its name printed at it, it is that test point.
    const named = placeFromLayers([...layers, { type: "silkscreen", side: "top", svg: silkSheet([word("TP7", 30, 21.8), word("R1", 10, 42.2)]) }]);
    expect(named.marks?.map((m) => [m.refDes, m.kind, m.x, m.y, m.how])).toEqual([["TP7", "test-point", 30, 20, "label"]]);
  });
});
