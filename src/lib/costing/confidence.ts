/**
 * How far an estimate can be taken as a price (Phase 87, P2·14). The Estimate printed "from ₹23,000 a board · from
 * ₹23,00,000 for 100 pcs" as if quoted, while 51 of 131 lines had no price and every fab on step 5 was a placeholder
 * with sample prices. So the estimate states its own footing at the top of its card — the lines priced, what the bare
 * board's price is — and the lot is a quote only when both are firm: every line priced, and the bare board priced by
 * a fab's own quote or taken from our stock. Anything less is shown, and said, as an estimate, not a quote. Pure.
 */
import type { Coverage } from "./components";

export type Level = "green" | "amber" | "red";

/** What the bare board's price in the estimate is. */
export type BoardBasis = "quote" | "stock" | "estimate" | "sample" | "none";

/** Each basis: its words on the Estimate, its colour, and what it means. Data, so every page and the assistant say the same. */
export const BOARD_BASIS: Record<BoardBasis, { label: string; level: Level; means: string }> = {
  quote: { label: "fab's quote", level: "green", means: "The chosen fab's own quote, typed in on the bare-board step." },
  stock: { label: "our stock", level: "green", means: "Bare boards from our stores, at book cost." },
  estimate: { label: "our estimate", level: "amber", means: "Worked out from the board's area, layers, finish and quantity: no fab has quoted it yet." },
  sample: { label: "sample fab", level: "red", means: "A placeholder fab with made-up prices: no real fab has priced this board." },
  none: { label: "no price", level: "red", means: "No fab on file and no boards in stock: the bare board is not in the price." },
};

/** Lines priced, as a share of the lines that need a price: all of them is green. */
export const LINES_PRICED_LEVELS: readonly { atLeast: number; level: Level }[] = [
  { atLeast: 1, level: "green" },
  { atLeast: 0.9, level: "amber" },
  { atLeast: 0, level: "red" },
];

/** Placeholder vendors are named "… — sample" (prisma/seed-data/vendors.ts): their prices are made up. */
export const isSampleVendor = (name: string | null | undefined): boolean => /[—–-]\s*sample\s*$/i.test((name ?? "").trim());

type FabIn = { id: string; name: string; quoted: unknown };

/** The bare board's price basis: the chosen source, or the one the estimate fell back on (`chosen.auto`). */
export function boardBasis(b: { chosen: { kind: "stock" | "fab"; id: string } | null; fabs?: FabIn[]; online?: FabIn[] }): BoardBasis {
  if (!b.chosen) return "none";
  if (b.chosen.kind === "stock") return "stock";
  const fab = [...(b.fabs ?? []), ...(b.online ?? [])].find((o) => o.id === b.chosen!.id);
  if (!fab) return "estimate";
  if (fab.quoted) return "quote";
  return isSampleVendor(fab.name) ? "sample" : "estimate";
}

export type EstimateConfidence = {
  /** The lot is a quote: every line priced, and the bare board priced by a fab's quote or our stock. */
  firm: boolean;
  /** The worst of the two. */
  level: Level;
  lines: { priced: number; total: number; level: Level };
  board: { basis: BoardBasis; level: Level; label: string; means: string };
  /** Why the lot is not a quote, in a few words, worst first; null when it is one. */
  why: string | null;
};

const RANK: Record<Level, number> = { green: 0, amber: 1, red: 2 };

export function estimateConfidence(i: { coverage: Pick<Coverage, "lines" | "priced"> | null | undefined; board: Parameters<typeof boardBasis>[0] }): EstimateConfidence {
  const total = i.coverage?.lines ?? 0;
  const priced = i.coverage?.priced ?? 0;
  const share = total ? priced / total : 1;
  const linesLevel = (LINES_PRICED_LEVELS.find((l) => share >= l.atLeast - 1e-9) ?? LINES_PRICED_LEVELS[LINES_PRICED_LEVELS.length - 1]).level;
  const basis = boardBasis(i.board);
  const b = BOARD_BASIS[basis];
  const level = RANK[b.level] > RANK[linesLevel] ? b.level : linesLevel;
  const unpriced = total - priced;
  const reasons = [
    { level: linesLevel, text: unpriced > 0 ? `${unpriced.toLocaleString("en-IN")} line${unpriced === 1 ? "" : "s"} unpriced` : null },
    { level: b.level, text: basis === "sample" ? "bare board at a sample price" : basis === "none" ? "no bare board price" : basis === "estimate" ? "no fab quote yet" : null },
  ]
    .filter((r): r is { level: Level; text: string } => !!r.text)
    .sort((x, y) => RANK[y.level] - RANK[x.level]);
  const firm = unpriced <= 0 && (basis === "quote" || basis === "stock");
  return { firm, level, lines: { priced, total, level: linesLevel }, board: { basis, level: b.level, label: b.label, means: b.means }, why: firm ? null : reasons.map((r) => r.text).join(" · ") || null };
}
