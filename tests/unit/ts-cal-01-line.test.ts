import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readPlacementFile } from "@/lib/board/centroid";
import { readJobPack } from "@/lib/bom/workbook";
import { autoMap } from "@/lib/bom/columns";
import { scrubRows } from "@/lib/bom/scrub";
import { buildAliasIndex } from "@/lib/normalise";
import { boardRefs } from "@/lib/refdes";
import { renderGerbers } from "@/server/board";
import { copperPads } from "@/lib/board/copper-pads";
import { findFootprints } from "@/lib/board/footprints";
import { onLandOfItsPins, snapPlacements, type SnapIn } from "@/lib/board/placement-snap";
import { measureFab } from "@/lib/board/fab-measure";
import { drawnBody } from "@/lib/board/drawn-body";
import { buildFacts, classifyPlacements, fileMount } from "@/lib/board/placement-class";
import { resolveMount } from "@/lib/board/mount";
import { buildRoute, type RoutePart } from "@/lib/ops/route";
import { asmParts } from "@/lib/feasibility/parts";
import type { AsmPart } from "@/lib/feasibility/joints";
import { estimatePaste, pasteForLot, allowanceNote, type FabMeasure } from "@/lib/feasibility/paste";
import { consumablesForLot, PASTE_ALLOWANCE_KEY } from "@/lib/feasibility/consumables";
import { consumableNeeds } from "@/lib/validation/consumables";
import { buildNeeds } from "@/lib/ops/machines";
import { chipSizeOf, smallestChip } from "@/lib/ops/chip-size";
import { ASSEMBLY } from "@/data/assembly";

/**
 * The Fix Workbook's calibration kit, the line and the process (Phase 85): TS-CAL-01 through the rules of step 4 —
 * the paste for a lot (RC-13, D-30) and the smallest chip (RC-14, D-32). The kit is made-up; this is its rev 1.0, which
 * has no paste layers, so paste is measured from the solder-mask openings as the app does for such a board.
 *
 * Nothing here reads a database. The catalogue is stood in for by the one part of the kit the seeded catalogue knows.
 */
const DIR = path.resolve(__dirname, "../fixtures/ts-cal-01");
const TRUTH = JSON.parse(readFileSync(path.join(DIR, "_groundtruth.json"), "utf8")) as { true_placeable: number; true_placeable_top: number; true_placeable_bottom: number; dnp: string[] };
const read = (name: string) => new Uint8Array(readFileSync(path.join(DIR, name)));
const gerberFiles = () =>
  readdirSync(DIR)
    .filter((n) => /\.(gbr|drl)$/i.test(n))
    .sort()
    .map((n) => ({ name: n, text: readFileSync(path.join(DIR, n), "utf8") }));

/** The seeded catalogue knows this one part of the kit, with its package; the kit's other part numbers are not in it. */
const CATALOGUE: Record<string, string> = { "RC0805FR-0710KL": "0805" };
/** Chip packages a land may read as, as the Package table holds them. */
const PACKAGES = [
  { name: "0603", family: "CHIP", lengthMm: 1.6, widthMm: 0.8, heightMm: 0.45, pinCount: 2 },
  { name: "0805", family: "CHIP", lengthMm: 2.0, widthMm: 1.25, heightMm: 0.5, pinCount: 2 },
  { name: "1206", family: "CHIP", lengthMm: 3.2, widthMm: 1.6, heightMm: 0.55, pinCount: 2 },
];

type Kit = { parts: AsmPart[]; dnp: AsmPart[]; route: (withChip: boolean) => ReturnType<typeof buildRoute>; fab: FabMeasure | null; land: Map<string, string | null> };

async function loadKit(): Promise<Kit> {
  const xy = "XY-TSCAL01-REV1.0.xlsx";
  const bom = "TS-CAL-01 BOM.xlsx";
  const placements = readPlacementFile(read(xy), xy).placements;
  const pack = readJobPack(read(bom), bom);
  const mapping = autoMap(pack.rows[pack.headerRow] ?? [], pack.rows.slice(pack.headerRow + 1, pack.headerRow + 21)).mapping;
  const lines = scrubRows(pack.rows, pack.headerRow, mapping, buildAliasIndex([]));
  const lineOf = new Map(lines.flatMap((l) => boardRefs(l.refDes).map((r) => [r, l] as const)));
  const files = gerberFiles();
  const { artwork } = await renderGerbers(files, { maskColor: "green", finish: "ENIG" });
  const pads = copperPads(artwork.layers.filter((l) => ((l.type === "copper" || l.type === "soldermask") && (l.side === "top" || l.side === "bottom")) || l.type === "drill"));

  // Each placement on its land, as the aligner puts it (src/lib/board/placement-snap.ts), for what the copper reads as.
  const input: SnapIn[] = placements.map((p) => ({ refDes: p.refDes, x: p.x, y: p.y, rotation: p.rotation, side: p.side, body: p.pins && p.pins >= 1 ? { kind: "generic", length: 0, width: 0, pins: p.pins } : null, tht: p.mount === "THT", smd: p.mount === "SMD", exactPins: !!p.pins && p.pins >= 1, dnp: false, unlisted: !lineOf.has(p.refDes) }));
  const snapped = snapPlacements(input, pads);
  const onLand = onLandOfItsPins(snapped.parts, placements.map((p) => ({ refDes: p.refDes, x: p.x, y: p.y, cadX: p.x, cadY: p.y, side: p.side, pins: p.pins ?? null, mount: p.mount ?? null })), findFootprints(pads), snapped.registration);
  const copperOf = new Map(onLand.map((s) => [s.refDes, s.copper ?? null]));

  // The viewer's parts (src/server/board-view.ts): what each placement is, its line, its body, the catalogue's package.
  const kinds = classifyPlacements(placements);
  const view = placements.map((p) => {
    const line = lineOf.get(p.refDes) ?? null;
    const kind = kinds.get(p.refDes)!;
    const facts = buildFacts(kind, line ? { dnp: line.dnp, mpn: line.mpn, description: line.description } : null, { fromFile: true, bomNamesTheFile: true });
    const c = copperOf.get(p.refDes) ?? null;
    const copper = c ? { label: c.label, length: c.length, width: c.width, pads: c.pads } : null;
    const body = drawnBody({ ref: p.refDes, pkg: null, line: line ? { rawMpn: line.mpn, rawDescription: line.description } : null, footprint: null, copper, packages: PACKAGES, file: { pins: p.pins ?? null, mount: p.mount ?? null } });
    const pkg = line?.mpn ? (CATALOGUE[line.mpn] ?? null) : null;
    return { refDes: p.refDes, side: p.side, body, pkg, dnp: facts.dnp, mark: facts.mark, noLine: facts.noLine, description: line?.description ?? null, mount: resolveMount({ file: fileMount(p.mount) }) };
  });
  const route = (withChip: boolean) =>
    buildRoute({
      parts: view.map((v): RoutePart => ({ refDes: v.refDes, side: v.side, mount: v.mount, pkg: v.pkg, chip: withChip ? chipSizeOf({ pkg: v.pkg, kind: v.body.kind, pins: v.body.pins, lengthMm: v.body.length, widthMm: v.body.width }) : null, family: null, pitchMm: null, category: null, msl: null, dnp: v.dnp, noLine: v.noLine })),
      board: { layers: 4, finish: "ENIG", widthMm: 100, heightMm: 60 },
      stage: "PROTOTYPE",
      buildQty: 100,
    });
  const asm = asmParts(view, route(true));
  return { parts: asm.parts, dnp: asm.dnp, route, fab: measureFab(files), land: new Map([...copperOf].map(([ref, c]) => [ref, c?.label ?? null])) };
}

let kit: Kit;
beforeAll(async () => {
  kit = await loadKit();
}, 120_000);

const smt = () => kit.parts.filter((p) => p.mount === "SMT");

describe("TS-CAL-01 · RC-13 the lot's paste is a board's paste × the boards, plus a named allowance", () => {
  const QTY = 100;
  const lot = () => {
    const paste = estimatePaste(kit.parts, kit.fab, undefined, kit.dnp);
    // 100 small boards: each side is printed inside one shift.
    return { paste, lot: pasteForLot(paste, QTY, { TOP: 0.3, BOTTOM: 0.3 }, 6500) };
  };

  it("has the 41 machine-placed parts to print for, 29 on the top and 12 on the bottom", () => {
    expect(smt()).toHaveLength(TRUTH.true_placeable);
    expect(smt().filter((p) => p.side === "TOP")).toHaveLength(TRUTH.true_placeable_top);
    expect(smt().filter((p) => p.side === "BOTTOM")).toHaveLength(TRUTH.true_placeable_bottom);
    expect(kit.dnp.map((p) => p.refDes).sort()).toEqual([...TRUTH.dnp].sort());
  });

  it("D-30: prints about a tenth of a gram on a board, and 100 times that on 100 boards", () => {
    const { paste, lot: l } = lot();
    // The workbook measured 0.12 g on the rev 1.1 kit's paste layers; from this kit's mask openings it is the same order.
    expect(paste.gramsPerBoard).toBeGreaterThan(0.08);
    expect(paste.gramsPerBoard).toBeLessThan(0.25);
    expect(l.printedG).toBeCloseTo(paste.gramsPerBoard * QTY, 9);
    expect(l.printedG).toBeLessThan(25);
  });

  it("D-30: names the stencil allowance, and the issue is the two added — then whole jars", () => {
    const { lot: l } = lot();
    // One bead on each of the two stencils for one shift, and the wipes: no board carries it.
    expect(l.stencils).toEqual([
      { side: "TOP", shifts: 1, beadG: ASSEMBLY.paste.beadGPerSidePerShift },
      { side: "BOTTOM", shifts: 1, beadG: ASSEMBLY.paste.beadGPerSidePerShift },
    ]);
    expect(l.beadG).toBe(2 * ASSEMBLY.paste.beadGPerSidePerShift);
    expect(l.wipeG).toBeCloseTo((l.printedG * ASSEMBLY.paste.wipeLossPct) / 100, 9);
    expect(l.allowanceG).toBeCloseTo(l.wipeG + l.beadG, 9);
    expect(l.issueG).toBeCloseTo(l.printedG + l.allowanceG, 9);
    expect(l.jars).toBe(1);
    expect(allowanceNote(l)).toBe(`${ASSEMBLY.paste.beadGPerSidePerShift} g bead × 2 stencils + ${ASSEMBLY.paste.wipeLossPct} % wipes`);
  });

  it("D-30: shows two rows that each add up — a board × the boards, and the allowance with no share a board", () => {
    const { paste, lot: l } = lot();
    const rows = consumablesForLot({ qty: QTY, boardAreaCm2: 60, paste: { perBoardG: paste.gramsPerBoard, lot: l }, solder: null, wave: false, sides: 2, boardsPerPanel: 6, coating: false, masked: 0, boxed: false });
    const onBoards = rows.find((r) => r.key === "paste")!;
    const allowance = rows.find((r) => r.key === PASTE_ALLOWANCE_KEY)!;
    // The row the workbook read: a board's figure × 100 is the lot's figure on the same row.
    expect(onBoards.lot).toBeCloseTo(onBoards.perBoard! * QTY, 9);
    expect(allowance.perBoard).toBeNull();
    expect(allowance.label).toMatch(/stencil allowance/);
    expect(onBoards.lot + allowance.lot).toBeCloseTo(l.issueG, 9);
    expect(onBoards.cost! + allowance.cost!).toBeCloseTo(l.cost, 6);
    // Stores still issue the whole of it.
    const need = consumableNeeds({ revisionId: "r", sides: paste.sides.map((s) => ({ side: s.side, stencilUm: s.stencilUm })), lot: rows }, []).find((n) => n.key === "paste")!;
    expect(need.need).toBeCloseTo(l.issueG, 0);
    expect(need.note).toMatch(/on the boards \+ .* stencil allowance/);
  });
});

describe("TS-CAL-01 · RC-14 the smallest chip is the board's, whether or not the catalogue names it", () => {
  it("reads the kit's 0603 lands as 0603 and its 0805 lands as 0805 — the banding is not the fault", () => {
    for (const ref of ["C1", "C8", "C9", "C10", "C13", "C30"]) expect(kit.land.get(ref), ref).toBe("0603");
    for (const ref of ["R1", "R2", "R11", "R12", "R19", "R20"]) expect(kit.land.get(ref), ref).toBe("0805");
  });

  it("sizes each chip from its package name, else from its body", () => {
    const of = (ref: string) => chipSizeOf(kit.parts.find((p) => p.refDes === ref)!);
    // R1: the catalogue's package. C1: no catalogue part — its BoM line says 0603. C9: no BoM line — its land reads 0603.
    expect(kit.parts.find((p) => p.refDes === "R1")!.pkg).toBe("0805");
    expect(kit.parts.find((p) => p.refDes === "C1")!.pkg).toBeNull();
    expect(of("R1")).toBe("0805");
    expect(of("C1")).toBe("0603");
    expect(of("C9")).toBe("0603");
    expect(of("R11")).toBe("0805");
    // A diode on two pads and an IC are no chips, whatever their size.
    expect(of("D1")).toBeNull();
    expect(of("U1")).toBeNull();
  });

  it("D-32: reports 0603 as the smallest chip, not the smallest chip the catalogue happens to name", () => {
    expect(smallestChip(smt())).toBe("0603");
    expect(buildNeeds(kit.parts, { widthMm: 100, heightMm: 60, thicknessMm: 1.6 }).smt.smallestChip).toBe("0603");
    // What it was: package names alone — only the catalogue's 0805 resistors carry one.
    expect(smallestChip(smt().map((p) => ({ pkg: p.pkg, kind: p.kind })))).toBe("0805");
  });

  it("D-32: the process route says chips down to 0603 once it is given each chip's size", () => {
    expect(kit.route(true).find((s) => s.key === "place-top")!.why).toMatch(/chips down to 0603/);
    expect(kit.route(true).find((s) => s.key === "place-bottom")!.why).toMatch(/chips down to 0603/);
    // Given package names alone, as the viewer passes them today, it still says 0805.
    expect(kit.route(false).find((s) => s.key === "place-top")!.why).toMatch(/chips down to 0805/);
  });
});
