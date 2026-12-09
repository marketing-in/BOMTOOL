/**
 * What the components of one build cost, from each line's sourcing plan at that quantity (src/server/bom-pipeline):
 * our stock at book cost (market price when the lot has none), customer-consigned stock free, bought parts landed,
 * MOQ / reel left-overs apart, and a shortfall — or stock offered without a price — at the market price of the part.
 *
 * This is the one source of the component cost (fix workbook RC-6): the Components header, the four ways to source
 * and the Estimate all show the figure from here, with its two parts — what a source holds today and what is on
 * order at the best known price — and how many lines are in it (`Coverage`).
 */
import { PRICE_PRECISION } from "@/data/costing";
import { convert, formatMoney, type Currency } from "@/lib/currency";

export type LineCostIn = {
  id: string;
  dnp: boolean;
  matched: boolean;
  /** Priced in another step (the bare board, the box). */
  excluded: boolean;
  required: number;
  shortfall: number;
  allocations: { tier: number; kind: string; qty: number; orderQty: number; unit: number | null; landedUnit: number | null }[];
  /** Best authorised landed unit (else plain unit) — the market price of the part. */
  marketUnit: number | null;
};

export type LineCost = {
  /** Cost of the parts this build uses, incl. attrition. */
  cost: number;
  /** MOQ / reel parts bought beyond the need. */
  moqExcess: number;
  /** Average unit over the build need. */
  unit: number | null;
  /** Tier of the source that covers most of the need. */
  mainTier: number | null;
  priced: boolean;
  /** Short with no price at all. */
  unpricedQty: number;
  /** Needs a price in this step: not DNP, not priced with the bare board or the box. */
  counted: boolean;
  /** Of `cost`: the parts a source holds today, at that source's price. */
  stock: number;
  /** Of `cost`: the parts nobody holds, at the best known price — an estimate until they are ordered. */
  onOrder: number;
  /** Parts of the need nobody holds (priced or not). */
  shortQty: number;
};

/** How much of a BoM the component cost covers, and what it is made of — carried wherever the figure is shown. */
export type Coverage = {
  /** Lines that need a price in this step. */
  lines: number;
  /** Lines with a price for their whole need. */
  priced: number;
  /** Lines with no price, or none for part of their need: not (fully) in the figure. */
  unpriced: number;
  /** Per board: parts a source holds today, at that source's price. */
  inStock: number;
  /** Per board: parts nobody holds, at the best known price. */
  onOrder: number;
  /** Lines with part of their need nobody holds, priced or not. */
  shortLines: number;
  /** Of them, the lines in `onOrder`: short and priced at the best known price. A short line with no price is in `unpriced`, not here. */
  onOrderLines: number;
};

export function lineCost(l: LineCostIn): LineCost {
  if (l.dnp || l.excluded) return { cost: 0, moqExcess: 0, unit: null, mainTier: null, priced: true, unpricedQty: 0, counted: false, stock: 0, onOrder: 0, shortQty: 0 };
  if (!l.matched) return { cost: 0, moqExcess: 0, unit: null, mainTier: null, priced: false, unpricedQty: l.required, counted: true, stock: 0, onOrder: 0, shortQty: 0 };
  let cost = 0;
  let moqExcess = 0;
  let unpricedQty = 0;
  let onOrder = 0;
  for (const a of l.allocations) {
    const own = a.tier <= 2;
    const unit = a.kind === "CONSIGNED" ? 0 : own ? (a.unit ?? l.marketUnit) : (a.landedUnit ?? a.unit ?? l.marketUnit);
    if (unit === null) {
      unpricedQty += a.qty;
      continue;
    }
    cost += unit * a.qty;
    if (!own) moqExcess += unit * Math.max(0, a.orderQty - a.qty);
  }
  if (l.shortfall > 0) {
    if (l.marketUnit !== null) onOrder = l.marketUnit * l.shortfall;
    else unpricedQty += l.shortfall;
  }
  const stock = cost;
  cost += onOrder;
  const main = [...l.allocations].sort((a, b) => b.qty - a.qty)[0];
  return { cost, moqExcess, unit: l.required ? cost / l.required : null, mainTier: main?.tier ?? null, priced: unpricedQty === 0, unpricedQty, counted: true, stock, onOrder, shortQty: Math.max(0, l.shortfall) };
}

export function componentsCost(lines: LineCostIn[], qty: number) {
  const byLine = new Map(lines.map((l) => [l.id, lineCost(l)]));
  const all = [...byLine.values()];
  const boards = Math.max(1, qty);
  const counted = all.filter((x) => x.counted);
  const coverage: Coverage = {
    lines: counted.length,
    priced: counted.filter((x) => x.priced).length,
    unpriced: counted.filter((x) => !x.priced).length,
    inStock: counted.reduce((s, x) => s + x.stock, 0) / boards,
    onOrder: counted.reduce((s, x) => s + x.onOrder, 0) / boards,
    shortLines: counted.filter((x) => x.shortQty > 0).length,
    onOrderLines: counted.filter((x) => x.onOrder > 0).length,
  };
  return {
    perBoard: all.reduce((s, x) => s + x.cost, 0) / boards,
    moqExcess: all.reduce((s, x) => s + x.moqExcess, 0),
    unpriced: all.filter((x) => !x.priced).length,
    coverage,
    byLine,
  };
}

/** "123 of 180 lines priced" — the marker that travels with the figure. */
export const coverageLabel = (c: Pick<Coverage, "lines" | "priced">) => `${c.priced.toLocaleString("en-IN")} of ${c.lines.toLocaleString("en-IN")} lines priced`;

/**
 * A price shown to the precision its data supports (fix workbook D-16). With every line priced it is exact. With
 * lines unpriced it is short by their cost, so it is a floor, cut to the figures that still mean something:
 * PRICE_PRECISION.figures by the share of lines without a price. Cut down, never rounded up: "from ₹1,20,000" for a
 * sum of ₹1,18,000 would promise more than the priced lines add up to.
 */
export function supportedPrice(value: number, c: Pick<Coverage, "lines" | "unpriced"> | null | undefined, rule: { maxShare: number; figures: number }[]): { value: number; exact: boolean } {
  if (!c || !c.unpriced || !c.lines || !Number.isFinite(value) || value <= 0) return { value, exact: true };
  const share = c.unpriced / c.lines;
  const figures = (rule.find((r) => share <= r.maxShare) ?? rule[rule.length - 1]).figures;
  const step = 10 ** (Math.floor(Math.log10(value)) - figures + 1);
  return { value: Math.floor(value / step + 1e-9) * step, exact: false };
}

/**
 * A price as shown in the display currency: exact while every line is priced, else "from" a floor (fix workbook
 * D-16). The floor is cut in the currency it is shown in — converted first, cut after — so "from $540" in dollars as
 * "from ₹48,000" in rupees, never "from $544.22", and never above the figure the priced lines add up to.
 */
export function priceShown(inr: number, c: Pick<Coverage, "lines" | "unpriced"> | null | undefined, currency: Currency, exact: (inr: number) => string): string {
  const s = supportedPrice(convert(inr, "INR", currency), c, PRICE_PRECISION);
  return s.exact ? exact(inr) : `from ${formatMoney(s.value, currency)}`;
}
