/**
 * Solder paste for one board and for a lot. Paste = stencil aperture area × foil thickness × transfer × density.
 * The aperture area is measured from the Gerber paste layer when there is one (src/lib/board/fab-measure.ts);
 * otherwise each package's land pattern gives it. Pure.
 *
 * The density is the alloy's (Phase 85, fix workbook RC-12): a leaded job prints Sn63Pb37, which is heavier than the
 * lead-free paste the plant's figures are set for. The estimate carries its process, so the lot's paste, the bead on
 * the stencil, the jars and the cost all follow the same alloy (src/knowledge/solder-alloys.ts).
 */
import { ASSEMBLY, type AssemblyConfig } from "@/data/assembly";
import type { SolderProcessKey } from "@/knowledge/process-class";
import { SOLDER_ALLOYS, barWeightRatio, pasteWeightRatio } from "@/knowledge/solder-alloys";
import type { AsmPart } from "./joints";
import type { PanelFacts } from "@/lib/board/panel";
import type { EdgeFacts } from "@/lib/board/board-edge";
import { chipSizeOf } from "@/lib/ops/chip-size";

export type MeasuredSide = { apertures: number; areaMm2: number; source: "paste-layer" | "mask-openings" };

/** What was measured off the fabrication files at upload. */
export type FabMeasure = {
  paste: { top: MeasuredSide | null; bottom: MeasuredSide | null };
  holes: { plated: number; component: number; vias: number; nonPlated: number } | null;
  /** Set when the uploaded Gerbers were a panel; the measures above are then of one board. */
  panel?: PanelFacts | null;
  /** What the board's size was measured on: its closed outline, or the extent of the drawing (src/lib/board/board-edge.ts). */
  edge?: EdgeFacts | null;
};

export type PasteSource = MeasuredSide["source"] | "packages";

export const PASTE_SOURCE_LABEL: Record<PasteSource, string> = {
  "paste-layer": "measured from the Gerber paste layer",
  "mask-openings": "measured from the solder-mask openings",
  packages: "estimated from the packages' land patterns",
};

/** Paste per terminal of a chip part, mm² of pad. */
const CHIP_PAD: Record<string, number> = { "01005": 0.04, "0201": 0.09, "0402": 0.28, "0603": 0.68, "0805": 1.3, "1206": 1.87, "1210": 2.86, "1812": 4.6, "2010": 3.1, "2512": 4.6 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Wet density of the paste a process prints, g/cm³: the plant's lead-free figure, scaled to the alloy. */
export const pasteDensity = (process: SolderProcessKey = "ROHS", cfg: AssemblyConfig = ASSEMBLY) => cfg.paste.densityGPerCm3 * pasteWeightRatio(process);

/** The bead on one stencil for one shift, grams: the same roll of paste along the blade, heavier in a heavier alloy. */
export const beadGrams = (process: SolderProcessKey = "ROHS", cfg: AssemblyConfig = ASSEMBLY) => cfg.paste.beadGPerSidePerShift * pasteWeightRatio(process);

/**
 * The price of a kilogram of a process's paste, and what to say beside a cost worked out with it. One paste rate is on
 * file (`Rates.pastePerKg`, set for lead-free). No leaded price is known, so none is assumed: a leaded job is costed
 * at the rate on file and `note` says so. The one place to change when the rates get a leaded paste rate.
 */
export function pasteRate(process: SolderProcessKey, rates: { pastePerKg: number }): { inrPerKg: number; note: string | null } {
  return { inrPerKg: rates.pastePerKg, note: SOLDER_ALLOYS[process].priceNote };
}

/** Pads that take paste on one SMT part: how many, and their total area in mm². */
export function padsOf(p: AsmPart): { apertures: number; areaMm2: number } {
  if (p.mount !== "SMT") return { apertures: 0, areaMm2: 0 };
  const L = p.lengthMm || 2;
  const W = p.widthMm || 1.2;
  const pitch = p.pitchMm > 0 ? p.pitchMm : 1.27;
  const pins = Math.max(0, Math.round(p.pins));
  // The chip's size by its package name, else by its body (a chip sized from its BoM line or its land has no name).
  const chip = chipSizeOf(p);
  switch (p.kind) {
    case "chip":
      return { apertures: 2, areaMm2: 2 * (chip ? CHIP_PAD[chip] : clamp(0.3 * L * 0.9 * W, 0.04, 6)) };
    case "molded":
    case "crystal":
    case "can":
      return { apertures: Math.max(2, pins), areaMm2: Math.max(2, pins) * clamp(0.28 * L * 0.8 * W, 0.2, 12) };
    case "gullwing":
    case "quad": {
      const lead = clamp(0.55 * pitch, 0.2, 0.7) * (pitch >= 1 ? 1.55 : pitch >= 0.65 ? 1.3 : 1.1);
      return { apertures: pins, areaMm2: pins * lead };
    }
    case "leadless": {
      const lead = clamp(0.5 * pitch, 0.18, 0.45) * 0.8;
      // The exposed pad is printed as window panes: about 60 % of a pad a third of the body.
      const ep = pins >= 6 ? 0.36 * L * W * 0.6 : 0;
      return { apertures: pins + (ep ? 1 : 0), areaMm2: pins * lead + ep };
    }
    case "array":
      return { apertures: pins, areaMm2: pins * Math.PI * (0.25 * pitch) ** 2 };
    case "power":
      return { apertures: Math.max(2, pins), areaMm2: 0.45 * L * W + Math.max(1, pins - 1) * 1.6 };
    case "connector":
    case "module":
      return { apertures: pins, areaMm2: pins * clamp(0.5 * pitch, 0.2, 1.2) * 1.4 };
    default:
      return { apertures: pins, areaMm2: pins * 1.0 };
  }
}

/** How much paste a part takes against its plain land pattern: double for the classes the plant prints heavy. */
export const pasteFactor = (p: AsmPart, cfg: AssemblyConfig = ASSEMBLY) => (p.cls && (cfg.heavyPaste.classes as readonly string[]).includes(p.cls) ? cfg.heavyPaste.factor : 1);

/** Foil thickness for a side: the finest feature decides, µm. */
export function stencilFor(parts: AsmPart[], cfg: AssemblyConfig = ASSEMBLY): number {
  const smt = parts.filter((p) => p.mount === "SMT");
  const pitchOf = (kinds: AsmPart["kind"][]) => Math.min(Infinity, ...smt.filter((p) => kinds.includes(p.kind) && p.pins > 2 && p.pitchMm > 0).map((p) => p.pitchMm));
  const lead = pitchOf(["gullwing", "quad", "leadless", "connector", "module"]);
  const ball = pitchOf(["array"]);
  const chip = (names: string[]) => smt.some((p) => names.includes(chipSizeOf(p) ?? ""));
  if (lead <= 0.4 || ball <= 0.5 || chip(["01005", "0201"])) return cfg.stencilUm.fine;
  if (lead <= 0.5 || ball < Infinity || chip(["0402"])) return cfg.stencilUm.standard;
  return cfg.stencilUm.coarse;
}

export type PasteSide = {
  side: "TOP" | "BOTTOM";
  placements: number;
  /** Do-not-populate parts whose pads are printed on this side (counted in the paste, not placed). */
  dnpParts: number;
  /** Parts printed with double paste (inductors, connectors) and the grams that adds. */
  heavyParts: number;
  heavyExtraG: number;
  apertures: number;
  areaMm2: number;
  stencilUm: number;
  volumeMm3: number;
  grams: number;
  source: PasteSource;
};

export type PasteEstimate = {
  sides: PasteSide[];
  gramsPerBoard: number;
  source: PasteSource | null;
  /** The soldering process the paste was weighed for, its alloy and the wet density used, g/cm³. */
  process: SolderProcessKey;
  alloy: string;
  densityGPerCm3: number;
};

const RANK: PasteSource[] = ["paste-layer", "mask-openings", "packages"];

export function estimatePaste(parts: AsmPart[], measured: FabMeasure | null, cfg: AssemblyConfig = ASSEMBLY, dnp: AsmPart[] = [], process: SolderProcessKey = "ROHS"): PasteEstimate {
  const density = pasteDensity(process, cfg);
  const sides: PasteSide[] = [];
  const knownParts = parts.length > 0 || dnp.length > 0;
  for (const side of ["TOP", "BOTTOM"] as const) {
    const placed = parts.filter((p) => p.side === side && p.mount === "SMT");
    // The stencil prints the pads of do-not-populate parts too. A measured paste layer already has them in its area.
    const unplaced = cfg.dnp.inPaste ? dnp.filter((p) => p.side === side && p.mount === "SMT") : [];
    const here = [...placed, ...unplaced];
    const m = measured?.paste[side === "TOP" ? "top" : "bottom"] ?? null;
    // Where the board's parts are known, a side is printed when parts are placed on it — the route has a print step
    // for it then, and only then. A side with only do-not-populate pads (or only paste apertures in its Gerbers) is
    // not printed: no paste, no stencil and no bead for it (review finding 70). Where no part is known at all, the
    // paste layer alone says a side is printed.
    if (knownParts ? !placed.length : !(m && m.apertures > 0)) continue;
    const fromParts = here.map(padsOf).reduce((s, x) => ({ apertures: s.apertures + x.apertures, areaMm2: s.areaMm2 + x.areaMm2 }), { apertures: 0, areaMm2: 0 });
    // Heavy parts take their pad area again in paste: a share of the side, whether the area was measured or estimated.
    const heavy = here.filter((p) => pasteFactor(p, cfg) > 1);
    const heavyArea = heavy.reduce((s, p) => s + padsOf(p).areaMm2 * (pasteFactor(p, cfg) - 1), 0);
    const boost = fromParts.areaMm2 > 0 ? heavyArea / fromParts.areaMm2 : 0;
    const useMeasured = !!m && m.apertures > 0;
    const source: PasteSource = useMeasured ? m!.source : "packages";
    const area = useMeasured ? m!.areaMm2 : fromParts.areaMm2;
    const stencilUm = stencilFor(here, cfg);
    // The paste layer already is the aperture; pads and mask openings are a little larger than it.
    const aperture = area * (source === "paste-layer" ? 1 : cfg.paste.apertureReduction);
    const plain = aperture * (stencilUm / 1000) * cfg.paste.transfer;
    const volume = plain * (1 + boost);
    sides.push({
      side,
      placements: placed.length,
      dnpParts: unplaced.length,
      heavyParts: heavy.length,
      heavyExtraG: (plain * boost * density) / 1000,
      apertures: useMeasured ? m!.apertures : fromParts.apertures,
      areaMm2: Math.round(aperture * 10) / 10,
      stencilUm,
      volumeMm3: Math.round(volume * 100) / 100,
      grams: (volume * density) / 1000,
      source,
    });
  }
  const worst = sides.map((s) => s.source).sort((a, b) => RANK.indexOf(b) - RANK.indexOf(a))[0] ?? null;
  return { sides, gramsPerBoard: sides.reduce((s, x) => s + x.grams, 0), source: worst, process, alloy: SOLDER_ALLOYS[process].alloy, densityGPerCm3: density };
}

export type PastePackageRow = { pkg: string; parts: number; apertures: number; gramsEach: number; grams: number; sharePct: number; refs: string[] };

/**
 * Where the paste of one board goes, package by package. Each side's paste is shared out by the parts' pad area, so
 * the rows add up to the board's figure whether that was measured from the Gerbers or estimated.
 */
export function pasteByPackage(parts: AsmPart[], est: PasteEstimate): PastePackageRow[] {
  const rows = new Map<string, PastePackageRow>();
  for (const side of est.sides) {
    const here = parts.filter((p) => p.side === side.side && p.mount === "SMT").map((p) => ({ p, pads: { apertures: padsOf(p).apertures, areaMm2: padsOf(p).areaMm2 * pasteFactor(p) } }));
    const area = here.reduce((s, x) => s + x.pads.areaMm2, 0);
    if (area <= 0) continue;
    for (const { p, pads } of here) {
      const name = p.pkg ?? `${p.kind}, ${Math.max(2, Math.round(p.pins))} pins`;
      const row = rows.get(name) ?? { pkg: name, parts: 0, apertures: 0, gramsEach: 0, grams: 0, sharePct: 0, refs: [] };
      row.parts++;
      row.apertures += pads.apertures;
      row.grams += (side.grams * pads.areaMm2) / area;
      row.refs.push(p.refDes);
      rows.set(name, row);
    }
  }
  const total = [...rows.values()].reduce((s, r) => s + r.grams, 0);
  return [...rows.values()]
    .map((r) => ({ ...r, gramsEach: r.grams / r.parts, sharePct: total > 0 ? (r.grams / total) * 100 : 0 }))
    .sort((a, b) => b.grams - a.grams || a.pkg.localeCompare(b.pkg));
}

/** Paste the pads of do-not-populate parts would take if the stencil prints them — it usually does. Estimated from the packages. */
export function dnpPasteGrams(dnp: AsmPart[], cfg: AssemblyConfig = ASSEMBLY, process: SolderProcessKey = "ROHS"): number {
  const smt = dnp.filter((p) => p.mount === "SMT");
  if (!smt.length) return 0;
  const area = smt.reduce((s, p) => s + padsOf(p).areaMm2, 0) * cfg.paste.apertureReduction;
  return (area * (stencilFor(smt, cfg) / 1000) * cfg.paste.transfer * pasteDensity(process, cfg)) / 1000;
}

/**
 * Paste for the BoM designators the board's placements do not give (Phase 87, P1·8). A board read off its Gerbers
 * alone misses some of its parts, and a deposit estimated from the packages is of the placed parts only: ordered from,
 * it ran short. Until every designator is placed, the shortfall is an allowance of its own — the placed designators'
 * average paste for each one not placed. A side measured off the paste layer or the mask openings has every aperture
 * already, whatever was placed, so it needs none.
 */
export type UnplacedPaste = {
  /** Grams a board for the designators not placed. */
  gramsPerBoard: number;
  /** BoM designators with no placement. */
  designators: number;
  /** "packages": worked out from the placed parts' share; "measured": every side was measured, no allowance needed; "none": nothing missing, or nothing to go by. */
  basis: "packages" | "measured" | "none";
};

export function unplacedPaste(est: Pick<PasteEstimate, "sides">, placed: { placed: number; notPlaced: number } | null | undefined): UnplacedPaste {
  const missing = placed?.notPlaced ?? 0;
  if (!placed || missing <= 0 || !est.sides.length) return { gramsPerBoard: 0, designators: Math.max(0, missing), basis: "none" };
  const estimated = est.sides.filter((s) => s.source === "packages").reduce((s, x) => s + x.grams, 0);
  if (estimated <= 0) return { gramsPerBoard: 0, designators: missing, basis: "measured" };
  if (placed.placed <= 0) return { gramsPerBoard: 0, designators: missing, basis: "none" };
  return { gramsPerBoard: (estimated * missing) / placed.placed, designators: missing, basis: "packages" };
}

export type PasteLot = {
  /** Paste that ends up on the boards: the deposit of one board × the boards of the lot. */
  printedG: number;
  /** Paste for the BoM designators no placement gives (`unplacedPaste`) × the boards: on the boards too, an estimate. */
  unplacedG: number;
  /** Under-stencil wipes and misprints: a share of what is printed. */
  wipeG: number;
  /** The bead left on the stencils and scrapped: per stencil, per shift it is on the printer. */
  beadG: number;
  /** The stencil-and-squeegee allowance: wipes + bead. Paste the lot uses that no board carries. */
  allowanceG: number;
  /** Each printed side's stencil: the shifts it is on the printer (whole shifts, at least one) and the bead it costs. */
  stencils: { side: "TOP" | "BOTTOM"; shifts: number; beadG: number }[];
  /** To issue from stores: printed + not placed + allowance. */
  issueG: number;
  jars: number;
  cost: number;
  costPerBoard: number;
  /** The process the lot's paste is of, and its alloy: the estimate's. */
  process: SolderProcessKey;
  alloy: string;
};

/**
 * Paste for a lot (fix workbook D-30): what the boards carry — the deposit of one board × the boards — plus a named
 * stencil-and-squeegee allowance, then whole jars. The allowance is paste no board carries: what the under-stencil
 * wipes take, and the bead rolling on each stencil, scrapped when the stencil comes off (src/data/assembly.ts). On a
 * small lot the allowance is most of the issue, so it is its own figure wherever the lot's paste is shown.
 *
 * `shifts`: the shifts each side's stencil is on the printer — by side, or one number for every side. A side is
 * printed during its own pass only, so the top stencil is not charged for the bottom side's shifts.
 *
 * The alloy is the estimate's: the bead is the same roll of paste, so it weighs more on a leaded job, as the boards'
 * paste does. `inrPerKg` is that alloy's rate (`pasteRate`).
 *
 * `unplacedGPerBoard`: paste a board for the BoM designators no placement gives (`unplacedPaste`), its own figure in
 * the lot — printed on the boards like the rest, so the wipes take their share of it too.
 */
export function pasteForLot(est: PasteEstimate, qty: number, shifts: number | Partial<Record<"TOP" | "BOTTOM", number>>, inrPerKg: number, cfg: AssemblyConfig = ASSEMBLY, unplacedGPerBoard = 0): PasteLot {
  const printedG = est.gramsPerBoard * qty;
  const unplacedG = est.sides.length ? Math.max(0, unplacedGPerBoard) * qty : 0;
  const wipeG = est.sides.length ? ((printedG + unplacedG) * cfg.paste.wipeLossPct) / 100 : 0;
  const bead = beadGrams(est.process, cfg);
  const stencils = est.sides.map((s) => {
    const n = Math.max(1, Math.ceil((typeof shifts === "number" ? shifts : (shifts[s.side] ?? 0)) - 1e-9));
    return { side: s.side, shifts: n, beadG: bead * n };
  });
  const beadG = stencils.reduce((a, x) => a + x.beadG, 0);
  const allowanceG = wipeG + beadG;
  const issueG = est.sides.length ? printedG + unplacedG + allowanceG : 0;
  const cost = (issueG / 1000) * inrPerKg;
  return { printedG, unplacedG, wipeG, beadG, allowanceG, stencils, issueG, jars: Math.ceil(issueG / cfg.paste.jarG), cost, costPerBoard: qty > 0 ? cost / qty : 0, process: est.process, alloy: est.alloy };
}

/** The allowance in a few words: "150 g bead × 2 stencils + 8 % wipes". The bead is the lot's own: heavier on a leaded job. */
export function allowanceNote(lot: Pick<PasteLot, "stencils">, cfg: AssemblyConfig = ASSEMBLY): string {
  const n = lot.stencils.length;
  const shifts = lot.stencils.reduce((a, x) => a + x.shifts, 0);
  const each = Math.round(shifts > 0 ? lot.stencils.reduce((a, x) => a + x.beadG, 0) / shifts : cfg.paste.beadGPerSidePerShift);
  const bead = shifts > n ? `${each} g bead × ${shifts} stencil-shifts` : `${each} g bead × ${n} stencil${n === 1 ? "" : "s"}`;
  return `${bead} + ${cfg.paste.wipeLossPct} % wipes`;
}

/**
 * Bar solder for wave or selective soldering of a lot, grams and INR. A joint fills the same hole whatever the alloy,
 * so its grams follow the alloy's density: the plant's lead-free grams a joint, scaled for a leaded job. One bar price
 * is on file (lead-free); a leaded lot is costed at it and `priceNote` says so.
 */
export function solderForLot(thtJoints: number, qty: number, cfg: AssemblyConfig = ASSEMBLY, process: SolderProcessKey = "ROHS") {
  const perBoardG = thtJoints * cfg.solder.gPerThtJoint * barWeightRatio(process);
  const lotG = perBoardG * qty * (1 + cfg.solder.drossPct / 100);
  return { perBoardG, lotG, cost: (lotG / 1000) * cfg.solder.barInrPerKg, process, priceNote: SOLDER_ALLOYS[process].priceNote };
}

/** Paste cost the quote carries on a printing step: per board with wipe loss, and one stencil load a lot. `grams` and the stencil load are of the process's alloy. */
export function pasteCostForSide(grams: number, inrPerKg: number, cfg: AssemblyConfig = ASSEMBLY, process: SolderProcessKey = "ROHS") {
  return { perBoard: ((grams * (1 + cfg.paste.wipeLossPct / 100)) / 1000) * inrPerKg, perLot: (beadGrams(process, cfg) / 1000) * inrPerKg };
}
