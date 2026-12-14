/**
 * The placement counts of one board, each under one name (Phase 87, P2·10). A board had four "placements" in one
 * session — every row of its placement list in step 2, the surface-mount parts in step 4, the parts on each side in the
 * 3D view, and the footprint check's sum — and names printed on the board that nothing places shown beside them. Each
 * is a different quantity, so each has its own term here, as data, and every page that shows one of them says which.
 * Pure.
 */
import { boardRefs } from "@/lib/refdes";
import { PLACEMENT_KIND_LABEL, notFittedCounts, type MarkKind } from "./placement-class";

export type PlacementTerm = "placements" | "parts" | "smt" | "tht" | "marks" | "withLine" | "bomPlaced" | "printedOnly" | "bomParts";

/** `label`: the term as a heading. `one` / `many`: after a number. `means`: the definition, for a tooltip or the assistant. */
export type TermText = { label: string; one: string; many: string; means: string };

export const PLACEMENT_TERMS: Record<PlacementTerm, TermText> = {
  placements: {
    label: "Placements",
    one: "placement",
    many: "placements",
    means: "Every place the board's files put a designator — a part, a fiducial, a test point or a bare pad — each designator once. From the pick-and-place file, or read off the board's silkscreen and copper.",
  },
  parts: {
    label: "Parts placed",
    one: "part placed",
    many: "parts placed",
    means: "Placements that are parts to fit, on either side: the placements less fiducials, test points, bare pads and parts their BoM line says not to populate.",
  },
  smt: {
    label: "SMT placements",
    one: "SMT placement",
    many: "SMT placements",
    means: "Parts placed that the pick-and-place mounts, both sides: the SMT line is timed by these, and the paste and the SMT joints are worked out from them.",
  },
  tht: {
    label: "Through-hole parts",
    one: "through-hole part",
    many: "through-hole parts",
    means: "Parts placed that go through the board: inserted, and soldered by the wave or selectively.",
  },
  marks: {
    label: "Marks",
    one: "mark",
    many: "marks",
    means: "Fiducials, test points and bare pads: placements with nothing to fit, needing no BoM line.",
  },
  withLine: {
    label: "Placements with a BoM line",
    one: "placement with a BoM line",
    many: "placements with a BoM line",
    means: "Placements whose designator a fitted BoM line lists: what the footprint check judges against the BoM.",
  },
  bomPlaced: {
    label: "BoM designators placed",
    one: "BoM designator placed",
    many: "BoM designators placed",
    means: "Of the designators the fitted BoM lines list, those a placement puts on the board. A designator not placed is in no figure read off the board — not in the joints, the pins or the paste.",
  },
  printedOnly: {
    label: "Printed names without a placement",
    one: "printed name without a placement",
    many: "printed names without a placement",
    means: "Names the silkscreen prints at a land of their own that no placement and no BoM line gives. Shown with their land and side, but in no total: nothing is placed there until a BoM line or a placement gives the part.",
  },
  bomParts: {
    label: "Parts a board on the BoM",
    one: "part a board on the BoM",
    many: "parts a board on the BoM",
    means: "The fitted BoM lines' quantities a board, added up: what the BoM says is fitted, before any board file is read.",
  },
};

/** "713 placements", "535 SMT placements", "1 printed name without a placement". */
export function termCount(term: PlacementTerm, n: number): string {
  const t = PLACEMENT_TERMS[term];
  return `${n.toLocaleString("en-IN")} ${n === 1 ? t.one : t.many}`;
}

/** Every placement in exactly one bucket: parts placed on each side, do-not-populate parts, and marks by kind. */
export type PlacementBreakdown = {
  /** Placements: every row. total = top + bottom + dnp + marks.total. */
  total: number;
  /** Parts placed, by side. */
  top: number;
  bottom: number;
  dnp: number;
  marks: Record<MarkKind, number> & { total: number };
};

/** The placements of a board as the 3D view and step 2 count them (src/server/board-view.ts sets `dnp` and `mark`). */
export function placementBreakdown(parts: readonly { side: string; dnp: boolean; mark?: MarkKind }[]): PlacementBreakdown {
  const off = notFittedCounts([...parts].map((p) => ({ refDes: "", dnp: p.dnp, mark: p.mark })));
  const fitted = parts.filter((p) => !p.dnp);
  return { total: parts.length, top: fitted.filter((p) => p.side !== "BOTTOM").length, bottom: fitted.filter((p) => p.side === "BOTTOM").length, dnp: off.dnp, marks: off.marks };
}

/** The marks by kind, in the words of the kind: "46 test points · 1 bare pad or hole". Kinds with none left out. */
export function marksByKind(marks: Partial<Record<MarkKind, number>>, sep = " · "): string {
  return (["fiducial", "test-point", "pad"] as const)
    .filter((k) => marks[k])
    .map((k) => `${marks[k]!.toLocaleString("en-IN")} ${PLACEMENT_KIND_LABEL[k][marks[k] === 1 ? "one" : "many"]}`)
    .join(sep);
}

/**
 * BoM designators placed (`PLACEMENT_TERMS.bomPlaced`): of the designators the fitted lines list, how many a placement
 * gives. A designator on a do-not-populate line and on a fitted one counts as fitted.
 */
export type BomPlaced = { designators: number; placed: number; notPlaced: number; /** placed ÷ designators; 1 when the BoM lists none. */ share: number };

export function bomPlaced(lines: readonly { refDes: string | null; dnp: boolean }[], placed: Iterable<string>): BomPlaced {
  const on = new Set([...placed].map((r) => r.toUpperCase()));
  const refs = new Set<string>();
  for (const l of lines) if (!l.dnp) for (const r of boardRefs(l.refDes)) refs.add(r.toUpperCase());
  const n = [...refs].filter((r) => on.has(r)).length;
  return { designators: refs.size, placed: n, notPlaced: refs.size - n, share: refs.size ? n / refs.size : 1 };
}

/** How far the figures read off the board can be trusted for their designators: all placed, nearly all, or many missing. */
export const PLACED_LEVELS: readonly { atLeast: number; level: "green" | "amber" | "red" }[] = [
  { atLeast: 1, level: "green" },
  { atLeast: 0.85, level: "amber" },
  { atLeast: 0, level: "red" },
];

export const placedLevel = (c: Pick<BomPlaced, "share">): "green" | "amber" | "red" => (PLACED_LEVELS.find((l) => c.share >= l.atLeast - 1e-9) ?? PLACED_LEVELS[PLACED_LEVELS.length - 1]).level;

/** "666 of 800 BoM designators placed". */
export const placedText = (c: Pick<BomPlaced, "placed" | "designators">): string => `${c.placed.toLocaleString("en-IN")} of ${c.designators.toLocaleString("en-IN")} ${c.placed === 1 && c.designators === 1 ? PLACEMENT_TERMS.bomPlaced.one : PLACEMENT_TERMS.bomPlaced.many}`;
