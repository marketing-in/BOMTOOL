import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readPlacementFile, type PlacementRow } from "@/lib/board/centroid";
import { readJobPack } from "@/lib/bom/workbook";
import { autoMap } from "@/lib/bom/columns";
import { scrubRows, type ScrubbedLine } from "@/lib/bom/scrub";
import { buildAliasIndex } from "@/lib/normalise";
import { boardRefs } from "@/lib/refdes";
import { fromDrawings, placementsOfFound, renderGerbers, wasGuessed, type BoardArtwork } from "@/server/board";
import { copperPads, type CopperPads } from "@/lib/board/copper-pads";
import { findFootprints } from "@/lib/board/footprints";
import { onLandOfItsPins, snapPlacements, type SnapBody, type SnapIn } from "@/lib/board/placement-snap";
import { bodyForLine } from "@/lib/board/bodies";
import { FOUND_BOM_MAPPING, bomRowsFromFound, findParts, madeFromBoard, FROM_GERBERS } from "@/lib/board/find-parts";
import { marksNote, matchFootprints, matchNote, type FootprintMatch, type MatchLineIn, type MatchPlacementIn } from "@/lib/board/footprint-match";
import { placementFit, type BoardFit } from "@/lib/board/placement-fit";
import { buildFacts, classifyPlacements, fileMount, notFittedCounts, type JobLine } from "@/lib/board/placement-class";
import { asmParts } from "@/lib/feasibility/parts";
import { bodyFor } from "@/lib/board/bodies";
import { resolveMount } from "@/lib/board/mount";
import { buildRoute, type RoutePart } from "@/lib/ops/route";
import { findMismatches, mismatchNote } from "@/lib/bom/mismatch";

/**
 * The Fix Workbook's calibration kit (Phase 85): TS-CAL-01, a made-up four-layer board with planted faults — its
 * Gerbers, its XY file, its BoM and `_groundtruth.json` with every correct answer. The app's own readers and pure
 * rules run over the files, and what they say is held against the ground truth, root cause by root cause.
 *
 * Nothing here reads a database: the placements are put on their pads by the aligner's own pure steps
 * (src/lib/board/placement-snap.ts), as src/server/placement-align.ts does before it saves them.
 */
const DIR = path.resolve(__dirname, "../fixtures/ts-cal-01");
const TRUTH = JSON.parse(readFileSync(path.join(DIR, "_groundtruth.json"), "utf8")) as {
  placements: number;
  top: number;
  bottom: number;
  smd: number;
  tht: number;
  bom_lines: number;
  bom_designators: number;
  on_board_not_in_bom: string[];
  in_bom_not_on_board: string[];
  fiducials: string[];
  testpoints: string[];
  dnp: string[];
  true_placeable: number;
  true_placeable_top: number;
  true_placeable_bottom: number;
};
const sorted = (refs: string[]) => [...refs].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

type Kit = {
  placements: PlacementRow[];
  lines: ScrubbedLine[];
  artwork: BoardArtwork;
  pads: CopperPads;
  /** The placements on their pads, with what the copper under each reads as. */
  placed: MatchPlacementIn[];
  fit: BoardFit;
  matchLines: MatchLineIn[];
  match: FootprintMatch;
  lineOf: (ref: string) => JobLine | null;
};

const read = (name: string) => new Uint8Array(readFileSync(path.join(DIR, name)));
const gerberFiles = () =>
  readdirSync(DIR)
    .filter((n) => /\.(gbr|drl)$/i.test(n))
    .sort()
    .map((n) => ({ name: n, text: readFileSync(path.join(DIR, n), "utf8") }));

async function loadKit(): Promise<Kit> {
  const xy = "XY-TSCAL01-REV1.0.xlsx";
  const bom = "TS-CAL-01 BOM.xlsx";
  const placements = readPlacementFile(read(xy), xy).placements;
  const pack = readJobPack(read(bom), bom);
  const mapping = autoMap(pack.rows[pack.headerRow] ?? [], pack.rows.slice(pack.headerRow + 1, pack.headerRow + 21)).mapping;
  const lines = scrubRows(pack.rows, pack.headerRow, mapping, buildAliasIndex([]));
  const { artwork } = await renderGerbers(gerberFiles(), { maskColor: "green", finish: "ENIG" });
  const pads = copperPads(artwork.layers.filter((l) => ((l.type === "copper" || l.type === "soldermask") && (l.side === "top" || l.side === "bottom")) || l.type === "drill"));

  const byRef = new Map(lines.flatMap((l) => boardRefs(l.refDes).map((r) => [r, l] as const)));
  const input: SnapIn[] = placements.map((p) => {
    const line = byRef.get(p.refDes) ?? null;
    const said = line ? bodyForLine({ mpn: line.mpn, description: line.description, refDes: p.refDes }) : null;
    const body: SnapBody | null = p.pins && p.pins >= 1 ? (said ? { ...said, pins: p.pins } : { kind: "generic", length: 0, width: 0, pins: p.pins }) : said;
    return {
      refDes: p.refDes,
      x: p.x,
      y: p.y,
      rotation: p.rotation,
      side: p.side,
      body: body ? { kind: body.kind, length: body.length, width: body.width, pins: body.pins, pitch: body.pitch, land: body.land ?? null } : null,
      tht: p.mount === "THT",
      smd: p.mount === "SMD",
      exactPins: !!p.pins && p.pins >= 1,
      dnp: line?.dnp ?? false,
      unlisted: !line,
    };
  });
  const snapped = snapPlacements(input, pads);
  const parts = onLandOfItsPins(
    snapped.parts,
    placements.map((p) => ({ refDes: p.refDes, x: p.x, y: p.y, cadX: p.x, cadY: p.y, side: p.side, pins: p.pins ?? null, mount: p.mount ?? null })),
    findFootprints(pads),
    snapped.registration,
  );
  const at = new Map(parts.map((s) => [s.refDes, s]));
  const placed: MatchPlacementIn[] = placements.map((p) => {
    const s = at.get(p.refDes)!;
    return { refDes: p.refDes, footprint: p.footprint, x: s.x, y: s.y, side: p.side, value: p.value, copper: s.copper?.label ?? null, padCount: s.copper?.pads ?? null, pins: p.pins ?? null, mount: p.mount ?? null };
  });
  const fit = placementFit({
    box: artwork.box,
    pads: { top: pads.top, bottom: pads.bottom },
    placements: placed.map((p, i) => ({ refDes: p.refDes, x: p.x, y: p.y, fileX: placements[i].x, fileY: placements[i].y, side: p.side, reach: 4, tht: p.mount === "THT" })),
  });
  const matchLines: MatchLineIn[] = lines.map((l, i) => ({ id: `l${i}`, lineNo: l.lineNo, refDes: l.refDes, pkg: l.package ?? null, ownPkg: l.package ?? null, mpn: l.mpn ?? null, rawMpn: l.mpn ?? null, dnp: l.dnp, value: l.value ?? null, description: l.description ?? null, catalogPkg: null }));
  const match = matchFootprints(matchLines, placed, fit);
  const jobLines = new Map(lines.flatMap((l) => boardRefs(l.refDes).map((r) => [r, { dnp: l.dnp, mpn: l.mpn, description: l.description }] as const)));
  return { placements, lines, artwork, pads, placed, fit, matchLines, match, lineOf: (ref) => jobLines.get(ref) ?? null };
}

let kit: Kit;
beforeAll(async () => {
  kit = await loadKit();
}, 120_000);

describe("TS-CAL-01 · what the files are read as", () => {
  it("reads every placement of the XY file, with its side, pin count and SMD column", () => {
    expect(kit.placements).toHaveLength(TRUTH.placements);
    expect(kit.placements.filter((p) => p.side === "TOP")).toHaveLength(TRUTH.top);
    expect(kit.placements.filter((p) => p.side === "BOTTOM")).toHaveLength(TRUTH.bottom);
    expect(kit.placements.filter((p) => p.mount === "SMD")).toHaveLength(TRUTH.smd);
    expect(kit.placements.filter((p) => p.mount === "THT")).toHaveLength(TRUTH.tht);
  });

  it("D-31: reads every row of the BoM, the bare-board line included", () => {
    expect(kit.lines).toHaveLength(TRUTH.bom_lines);
    // One designator stands on two lines (a planted duplicate): 47 places on the board.
    expect(new Set(kit.lines.flatMap((l) => boardRefs(l.refDes))).size).toBe(TRUTH.bom_designators);
    expect(sorted(kit.lines.filter((l) => l.dnp).flatMap((l) => boardRefs(l.refDes)))).toEqual(sorted(TRUTH.dnp));
  });

  it("reads the board's size off the Gerbers", () => {
    expect(kit.artwork.box).toMatchObject({ w: 100, h: 60 });
  });
});

describe("TS-CAL-01 · RC-1 placements classified from their own data", () => {
  it("tells fiducials (no pins) and test points (one pin on an exposed pad) from components, before the BoM is looked at", () => {
    const kinds = classifyPlacements(kit.placements);
    const of = (k: string) => sorted([...kinds].filter(([, v]) => v === k).map(([r]) => r));
    expect(of("fiducial")).toEqual(sorted(TRUTH.fiducials));
    expect(of("test-point")).toEqual(sorted(TRUTH.testpoints));
    expect(of("component")).toHaveLength(TRUTH.placements - TRUTH.fiducials.length - TRUTH.testpoints.length);
  });

  // The job as the screens get it (src/server/board-view.ts): each placement's facts, the process route built from
  // them, and the paste and joint parts built from both. These are the figures the app shows; there is no other count.
  const job = () => {
    const kinds = classifyPlacements(kit.placements);
    const viewer = kit.placements.map((p) => {
      const facts = buildFacts(kinds.get(p.refDes)!, kit.lineOf(p.refDes), { fromFile: true, bomNamesTheFile: true });
      return { refDes: p.refDes, side: p.side, body: bodyFor(null), pkg: null, ...facts, mount: resolveMount({ file: fileMount(p.mount) }) };
    });
    const parts: RoutePart[] = viewer.map((v) => ({ refDes: v.refDes, side: v.side, mount: v.mount, pkg: null, family: null, pitchMm: null, category: null, msl: null, dnp: v.dnp, noLine: v.noLine }));
    const route = buildRoute({ parts, board: { layers: 4, finish: "ENIG", widthMm: 100, heightMm: 60 }, stage: "PROTOTYPE", buildQty: 100 });
    return { viewer, route, step: (key: string) => route.find((s) => s.key === key)!, asm: asmParts(viewer, route) };
  };

  it("D-03 / D-04: counts 41 machine-placed parts, 29 on the top and 12 on the bottom", () => {
    const { viewer, step, asm } = job();
    expect(step("place-top").refs).toHaveLength(TRUTH.true_placeable_top);
    expect(step("place-bottom").refs).toHaveLength(TRUTH.true_placeable_bottom);
    expect(step("place-top").refs.length + step("place-bottom").refs.length).toBe(TRUTH.true_placeable);
    expect(step("insert").refs).toHaveLength(TRUTH.tht);
    // The do-not-populate parts come out of the pool they were in: all three are surface-mount parts of the top side.
    expect(sorted(asm.dnp.map((p) => p.refDes))).toEqual(sorted(TRUTH.dnp));
    expect(asm.dnp.map((p) => `${p.mount} ${p.side}`)).toEqual(["SMT TOP", "SMT TOP", "SMT TOP"]);
    // What the board picture draws as not fitted, in its two counts: 3 do-not-populate parts, 8 marks — never "11".
    const dashed = notFittedCounts(viewer);
    expect(dashed).toEqual({ dnp: TRUTH.dnp.length, marks: { fiducial: TRUTH.fiducials.length, "test-point": TRUTH.testpoints.length, pad: 0, total: 8 } });
    // The same two figures as step 3's tiles.
    expect(dashed.dnp).toBe(kit.match.excluded!.length);
    expect(dashed.marks.total).toBe(kit.match.marks!.length);
    // Every placement is in exactly one count.
    expect(TRUTH.true_placeable + TRUTH.tht + dashed.dnp + dashed.marks.total).toBe(TRUTH.placements);
  });

  it("D-03: keeps a board part with no BoM line in the job, flagged as a shortage", () => {
    const { viewer, route, step } = job();
    expect(sorted(viewer.filter((v) => v.noLine).map((v) => v.refDes))).toEqual(["C9", "R11"]);
    expect(step("place-top").refs).toEqual(expect.arrayContaining(["R11", "C9"]));
    expect(step("place-top").watch).toMatch(/C9, R11 are on the board with no BoM line/);
    expect(sorted(step("insert").refs)).toEqual(["C20", "C21", "J1"]);
    // No fiducial, test point or do-not-populate part reaches any step of the route.
    const routed = new Set(route.flatMap((s) => s.refs));
    for (const ref of [...TRUTH.fiducials, ...TRUTH.testpoints, ...TRUTH.dnp]) expect(routed.has(ref), ref).toBe(false);
  });

  it("D-05 / D-06: does not list fiducials and test points as parts missing from the BoM", () => {
    const missing = kit.match.refs.filter((r) => r.status === "not-in-bom").map((r) => r.ref);
    // The ground truth's "on the board, not in the BoM" less its fiducials and test points: the two real components.
    const marks = new Set([...TRUTH.fiducials, ...TRUTH.testpoints]);
    expect(sorted(missing)).toEqual(sorted(TRUTH.on_board_not_in_bom.filter((r) => !marks.has(r))));
    expect(sorted((kit.match.marks ?? []).map((m) => m.ref))).toEqual(sorted([...marks]));
    const groups = findMismatches(kit.match, []).groups;
    expect(sorted(groups.find((g) => g.key === "not-in-bom")!.items.map((i) => i.ref!))).toEqual(["C9", "R11"]);
  });
});

describe("TS-CAL-01 · RC-2 the step-3 buckets sum to the step-2 placements", () => {
  it("D-09: every one of the 55 placements is in exactly one bucket", () => {
    const t = kit.match.tally!;
    expect(t.placements).toBe(TRUTH.placements);
    expect(t.match + t.check + t.mismatch + t.notInBom + t.excluded + t.marks + t.repeated).toBe(TRUTH.placements);
    expect(t.unaccounted).toBe(0);
    // 42 designators are in the BoM and on the board; two more on the board alone; three excluded; eight marks.
    expect(t.match + t.check + t.mismatch).toBe(42);
    expect(t).toMatchObject({ notInBom: 2, excluded: 3, marks: 8, repeated: 0 });
    expect(sorted(kit.match.refs.filter((r) => r.status === "not-on-board").map((r) => r.ref))).toEqual(sorted(TRUTH.in_bom_not_on_board));
  });

  it("D-11: shows the do-not-populate parts as an excluded bucket with their designators, and says so in the summary", () => {
    expect(sorted((kit.match.excluded ?? []).map((e) => e.ref))).toEqual(sorted(TRUTH.dnp));
    expect(new Set((kit.match.excluded ?? []).map((e) => e.lineNo))).toEqual(new Set([15]));
    expect(kit.match.summary).toContain("3 excluded — do not populate");
  });
});

describe("TS-CAL-01 · RC-5 Gerbers only: no match claim without a BoM", () => {
  it("D-14: says the parts were read from the board, with no percentage and no pass", async () => {
    // As the upload does with Gerbers alone (src/app/(app)/boms/actions.ts): the parts found on the board become the BoM.
    let found = findParts(gerberFiles(), null);
    if (wasGuessed(found)) found = fromDrawings(found, kit.artwork.layers);
    // What the upload saves (src/server/board.ts): the parts, and after them the board's marks.
    const saved = placementsOfFound(found.parts, { onPads: true, marks: found.marks });
    const rows = bomRowsFromFound(found);
    const lines = scrubRows(rows, 0, FOUND_BOM_MAPPING, buildAliasIndex([]));
    const copperOf = new Map(found.parts.map((p) => [p.ref, p.tht ? null : p.package || null]));
    const own = matchFootprints(
      lines.map((l, i) => ({ id: `l${i}`, lineNo: l.lineNo, refDes: l.refDes, pkg: l.package ?? null, ownPkg: l.package ?? null, mpn: l.mpn ?? null, dnp: l.dnp, value: l.value ?? null, description: l.description ?? null })),
      saved.map((p) => ({ refDes: p.refDes, footprint: p.footprint, x: p.x, y: p.y, side: p.side, value: p.value, copper: copperOf.get(p.refDes) ?? null, padCount: "padCount" in p ? (p.padCount as number) : null, onPads: true, fits: true })),
      null,
      null,
      { ownBom: madeFromBoard(`TS-CAL-01 — ${FROM_GERBERS}`) },
    );
    expect(own.basis?.ownBom).toBe(true);
    // D-07: every placement of the board is found — its 47 components, and 8 marks beside them (CAL-C: 55).
    expect(saved).toHaveLength(TRUTH.placements);
    const marks = TRUTH.fiducials.length + TRUTH.testpoints.length;
    expect(own.board).toMatchObject({ total: TRUTH.placements, top: TRUTH.top, bottom: TRUTH.bottom });
    expect(own.board!.kinds.component).toBe(TRUTH.placements - marks);
    expect(own.tally).toMatchObject({ placements: TRUTH.placements, marks, notInBom: 0, unaccounted: 0 });
    // The rev 1.0 kit prints no names, so nothing says which lone pad is a fiducial and which a test point. No kind
    // is stated that was not read: never more fiducials or test points than the board has, and the rest are bare pads.
    const k = own.board!.kinds;
    expect(k.fiducial + k["test-point"] + k.pad).toBe(marks);
    expect(k.fiducial).toBeLessThanOrEqual(TRUTH.fiducials.length);
    expect(k["test-point"]).toBeLessThanOrEqual(TRUTH.testpoints.length);
    for (const m of found.marks ?? []) if (!m.named) expect(m.ref, "a name the reader made up is written as no designator is").not.toMatch(/^(?:TP|FID)\d+$/);
    // How the marks were told is worded from the reading itself: no pin-count rule, no placement file.
    expect(marksNote(own.marks!)).toMatch(/^Lone bare pads read off the board's copper/);
    expect(marksNote(own.marks!)).not.toMatch(/pin count|placement file/);
    // Nothing was found wrong with the reading — and that is no pass: there was nothing to check against.
    expect(own.counts).toMatchObject({ mismatch: 0, check: 0, "not-in-bom": 0, "not-on-board": 0 });
    expect(own.level).toBe("none");
    expect(own.level).not.toBe("green");
    expect(own.title).toBe("Read from the board; no BoM supplied to check against");
    expect(own.summary).toContain("55 parts read: 47 components · ");
    expect(own.board!.top + own.board!.bottom).toBe(own.board!.total);
    for (const text of [own.title, own.summary, matchNote(own)]) {
      expect(text).not.toMatch(/%/);
      expect(text).not.toMatch(/\bmatch(?:es)?\b/i);
      expect(text).not.toMatch(/same footprint/i);
    }
    const mm = findMismatches(own, []);
    expect(mm.ownBom).toBe(true);
    expect(mm.summary).toMatch(/^Read from the board; no BoM supplied to check against/);
    expect(mismatchNote(mm)).toBe("Read from the board; no BoM to check against");
  });
});

describe("TS-CAL-01 · RC-10 positions are given in the board's own frame", () => {
  it("D-23: never reports a coordinate outside the 100 × 60 mm outline", () => {
    // On the kit as given every placement sits on copper, so nothing is reported at all.
    expect(kit.fit.outside).toEqual([]);
    expect(kit.fit.why).toEqual({});
    // So a placement is moved, on the kit's own Gerbers: to the first spot of the board with no pad within reach,
    // and another beyond the outline. What is said of them must be a position a person can find on a 100 × 60 mm board.
    const box = kit.artwork.box!;
    const all = [...kit.pads.top, ...kit.pads.bottom];
    const clear = (x: number, y: number) => all.every((p) => Math.hypot(p.x - x, p.y - y) > 6);
    let spot: { x: number; y: number } | null = null;
    for (let y = box.y + 3; y < box.y + box.h - 3 && !spot; y += 1) for (let x = box.x + 3; x < box.x + box.w - 3 && !spot; x += 1) if (clear(x, y)) spot = { x, y };
    expect(spot, "a spot on the kit's board with no copper pad within 6 mm").not.toBeNull();
    const moved = kit.placed.slice(0, 6).map((p, i) => ({ refDes: p.refDes, x: p.x, y: p.y, fileX: kit.placements[i].x, fileY: kit.placements[i].y, side: p.side, reach: 4 }));
    moved[0] = { ...moved[0], x: spot!.x, y: spot!.y, fileX: spot!.x - box.x, fileY: spot!.y - box.y };
    moved[1] = { ...moved[1], x: box.x + box.w + 25, y: box.y + 10, fileX: box.w + 25, fileY: 10 };
    const fit = placementFit({ box, pads: { top: kit.pads.top, bottom: kit.pads.bottom }, placements: moved });
    expect(fit.offPad).toEqual([moved[0].refDes]);
    expect(fit.outside).toEqual([moved[1].refDes]);
    const coords = Object.values(fit.why).flatMap((why) => [...why.matchAll(/\((-?[\d.]+), (-?[\d.]+) mm (?:in the placement file|from the board's bottom-left corner)\)/g)]);
    // The part off its pad is given with its position; the one outside the outline with how far beyond which edge.
    expect(coords).toHaveLength(1);
    for (const at of coords) {
      expect(Number(at[1])).toBeGreaterThanOrEqual(0);
      expect(Number(at[1])).toBeLessThanOrEqual(100);
      expect(Number(at[2])).toBeGreaterThanOrEqual(0);
      expect(Number(at[2])).toBeLessThanOrEqual(60);
    }
    expect(fit.why[moved[1].refDes.toUpperCase()]).toMatch(/25 mm beyond the right edge; the board is 100 × 60 mm/);
  });
});

describe("TS-CAL-01 · RC-11 what a match compared, and who is right in a package conflict", () => {
  it("D-24: says the BoM has no package data and does not call the figure a footprint match", () => {
    expect(kit.match.basis).toMatchObject({ ownBom: false, packages: false, values: false, byName: 0 });
    expect(kit.match.summary).toContain("No package data in this BoM");
    expect(kit.match.summary).toMatch(/designators accounted for/);
    expect(kit.match.summary).not.toMatch(/designators match/);
    expect(matchNote(kit.match)).not.toMatch(/footprints match/);
    // Every match rests on something that was compared: the pads under the part, or its pin count and mounting.
    const b = kit.match.basis!;
    expect(b.byPads + b.byFile).toBe(kit.match.counts.match);
    for (const r of kit.match.refs.filter((x) => x.status === "match")) expect(r.why, r.ref).toMatch(/pads|pins?,/);
  });

  it("D-25: names the BoM as wrong on U3, by its part number (a D2PAK)", () => {
    const u3 = kit.match.refs.find((r) => r.ref === "U3")!;
    expect(u3.status).toBe("mismatch");
    expect(u3.why).toContain("the pads are TO-263, the description says TO-220");
    expect(u3.why).toContain("the part number IRF3205STRLPBF is a D2PAK: the description is wrong, the board is right");
    // The same ruling reaches the mismatch list.
    const item = findMismatches(kit.match, []).groups.find((g) => g.key === "footprint")!.items.find((i) => i.ref === "U3")!;
    expect(item.detail).toContain("the part number IRF3205STRLPBF is a D2PAK");
  });

  it("D-25: rules on the second planted conflict too (Q1, a SOT-223 regulator described as SOT-23)", () => {
    const q1 = kit.match.refs.find((r) => r.ref === "Q1")!;
    expect(q1.status).toBe("mismatch");
    expect(q1.why).toContain("the part number AZ1117CH-3.3TRG1 is a SOT-223: the description is wrong, the board is right");
  });
});
