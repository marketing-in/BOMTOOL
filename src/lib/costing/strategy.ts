/**
 * Ways to source the components of a build. The plant's own order is our stock → partners → distributors →
 * marketplace; a strategy re-orders every line's sources instead — by lowest price, shortest lead time or lowest
 * supply risk — and the line is then filled from the top of that order until its need is covered. The quote's
 * analysis (src/server/bom-pipeline.ts) and the comparison shown before choosing use the same order. Pure.
 */
import type { LineCost } from "./components";
import { materialWait, sourceWeeks, type LineWait } from "./lead";

export type StrategyKey = "price" | "lead" | "risk";
export type OrderKey = StrategyKey | "order";

export const STRATEGY: Record<OrderKey, { label: string; picks: string }> = {
  order: { label: "Our sourcing order", picks: "Our stores first, then partners, authorised distributors, and the open market last." },
  price: { label: "Lowest price", picks: "The cheapest landed price on every line, wherever it comes from." },
  lead: { label: "Shortest lead time", picks: "Whatever is on a shelf soonest: our stores first, then the fastest seller." },
  risk: { label: "Lowest risk", picks: "Our stores, then authorised distributors with a certificate; brokers only when nobody else has stock." },
};

export const isStrategy = (v: unknown): v is StrategyKey => v === "price" || v === "lead" || v === "risk";

/** One place a line could be bought from, priced for the quantity the build needs. */
export type Candidate = {
  tier: number;
  kind: string;
  source: string;
  available: number;
  /** Landed unit cost at the build's need; null when nothing gives the source a price. */
  unit: number | null;
  /**
   * What covering the need from this source really costs, per part needed: its minimum order and pack size bought
   * in full. A reel of 3,000 at a low unit price is dear for a need of 200; cut tape at a higher one is not. Sources
   * are compared on this; `unit` is what the seller charges a part.
   */
  outlay?: number | null;
  /**
   * The source's own lead, weeks: a partner or excess listing's quoted lead; for a seller, 0 when it holds the whole
   * need, else its factory lead (shown on the line page). "Shortest lead time" does not rank by this alone: it ranks by
   * the wait rule (`sourceWeeks`, src/lib/costing/lead.ts), where a seller's stock ships in about a week.
   */
  leadWeeks: number | null;
  coc: boolean;
  condition: string;
  offerId: string | null;
  excessListingId: string | null;
};

type SourceRef = Pick<Candidate, "tier" | "offerId" | "excessListingId">;

export type StrategyLine = {
  id: string;
  label: string;
  /** Parts the build needs on this line, attrition included. */
  required: number;
  candidates: Candidate[];
  /** The source the current quote takes most of this line from, if any. */
  current: SourceRef | null;
};

/**
 * How exposed a source is: 0 our own shelf, 1 an authorised seller, 2–4 partner and excess stock by paperwork and
 * condition, 5 a broker.
 */
export function sourceRisk(c: Pick<Candidate, "tier" | "kind" | "coc" | "condition">): number {
  if (c.tier <= 2) return 0;
  if (c.kind === "AUTHORISED" || c.kind === "MANUFACTURER") return c.coc ? 1 : 1.5;
  if (c.kind === "BROKER") return 5;
  return 2 + (c.coc ? 0 : 1) + (c.condition === "NEW_FACTORY_SEALED" ? 0 : 1);
}

export type Band = "ours" | "authorised" | "open" | "broker";
export const RISK_BAND = (r: number): Band => (r === 0 ? "ours" : r < 2 ? "authorised" : r < 5 ? "open" : "broker");

// Ranked by the rule the wait is measured by (fix workbook RC-7): what is taken from a seller's stock ships in about a
// week whether or not that seller holds the whole need — the rest comes from the next source — so "Shortest lead
// time" never shows a longer wait than another way of sourcing the same lines.
const lead = (c: Candidate) => sourceWeeks(c);
const price = (c: Candidate) => c.outlay ?? c.unit ?? Infinity;
const tier = (c: Candidate) => c.tier;

const KEYS: Record<OrderKey, ((c: Candidate) => number)[]> = {
  order: [tier, price],
  price: [price, lead, sourceRisk],
  // Equally fast: the safer source first, so our shelf leads a seller's stock (as the per-line ranking, rank.ts).
  lead: [lead, sourceRisk, price],
  risk: [sourceRisk, lead, price],
};

/** Sorts sources into the order a line is filled in. Ties keep their existing order. */
export function compareSources(key: OrderKey) {
  return (a: Candidate, b: Candidate) => {
    for (const f of KEYS[key]) {
      const x = f(a);
      const y = f(b);
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  };
}

/** Fills one line from its sources in the strategy's order. */
export function fill(key: OrderKey, line: Pick<StrategyLine, "required" | "candidates">) {
  const sorted = line.candidates.filter((c) => c.available > 0 && c.unit !== null).sort(compareSources(key));
  const used: { c: Candidate; qty: number }[] = [];
  let remaining = line.required;
  for (const c of sorted) {
    if (remaining <= 0) break;
    const qty = Math.min(remaining, c.available);
    used.push({ c, qty });
    remaining -= qty;
  }
  return { used, short: Math.max(0, remaining), cost: used.reduce((s, u) => s + u.qty * u.c.unit!, 0) };
}

const same = (a: SourceRef | null, b: SourceRef) => !!a && (b.offerId ? a.offerId === b.offerId : b.excessListingId ? a.excessListingId === b.excessListingId : a.tier <= 2 && !a.offerId && !a.excessListingId);

export type FactoryWait = { label: string; weeks: number; qty: number; held: number; assumed: boolean };

export type StrategyResult = {
  key: OrderKey;
  label: string;
  picks: string;
  /**
   * Components for one board, landed — the same figure the quote carries once this way of sourcing is chosen
   * (src/lib/costing/components.ts): `inStock` + `onOrder`.
   */
  perBoard: number;
  /** Of it: parts a source holds today. */
  inStock: number;
  /** Of it: parts nobody holds, at the best known price — the same under every way of sourcing. */
  onOrder: number;
  /** Lines that need a price, and how many have one. */
  lines: number;
  priced: number;
  /** The longest wait over every line, weeks: stock on its way or the factory, whichever is longer. */
  leadWeeks: number;
  /** The longest wait for what sources hold — the part a way of sourcing can change. */
  stockWeeks: number;
  slowest: { label: string; source: string } | null;
  /** The longest wait for the factory, for parts nobody holds — no way of sourcing changes it. `held`: parts of that line sources do hold. */
  factory: FactoryWait | null;
  /** Lines by where most of their parts come from. */
  mix: Record<Band, number>;
  /** Lines that need more than one source. */
  split: number;
  /** Lines no source covers in full: the rest waits for the factory. */
  short: number;
  /** Lines whose main source is not the one the quote uses now. */
  changes: number;
};

/** One line as a way of sourcing fills it: the pipeline's own plan, its cost and its wait. */
export type PlanLine = {
  id: string;
  label: string;
  cost: Pick<LineCost, "stock" | "onOrder" | "priced" | "shortQty">;
  /** The sources the plan takes parts from. */
  used: (Pick<Candidate, "tier" | "kind" | "source" | "coc" | "condition" | "offerId" | "excessListingId"> & { qty: number })[];
  wait: LineWait;
  /** The source the current quote takes most of this line from, if any. */
  current: SourceRef | null;
};

/**
 * One way of sourcing over a BoM, summed from the plan the quote itself would use (fix workbook RC-6, RC-7): the
 * cost is the quote's component cost for that plan, split into what sources hold and what is on order; the wait is
 * the longest line, with the factory's part of it kept apart because no way of sourcing can shorten that.
 */
export function summarisePlan(key: OrderKey, lines: PlanLine[], buildQty: number): StrategyResult {
  const boards = Math.max(1, buildQty);
  const wait = materialWait(lines.map((l) => l.wait));
  const r: StrategyResult = {
    key,
    ...STRATEGY[key],
    perBoard: 0,
    inStock: lines.reduce((s, l) => s + l.cost.stock, 0) / boards,
    onOrder: lines.reduce((s, l) => s + l.cost.onOrder, 0) / boards,
    lines: lines.length,
    priced: lines.filter((l) => l.cost.priced).length,
    leadWeeks: wait.weeks,
    stockWeeks: wait.stockWeeks,
    slowest: null,
    factory: wait.factory ? { label: wait.factory.label, weeks: wait.factory.weeks, qty: wait.factory.shortQty, held: wait.factory.heldQty, assumed: wait.factory.assumed } : null,
    mix: { ours: 0, authorised: 0, open: 0, broker: 0 },
    split: 0,
    short: 0,
    changes: 0,
  };
  r.perBoard = r.inStock + r.onOrder;
  for (const l of lines) {
    if (l.cost.shortQty > 0) r.short++;
    if (!l.used.length) continue;
    if (l.used.length > 1) r.split++;
    const main = [...l.used].sort((a, b) => b.qty - a.qty)[0];
    r.mix[RISK_BAND(sourceRisk(main))]++;
    if (!same(l.current, main)) r.changes++;
    if (wait.stockDriver?.id === l.id) r.slowest = { label: l.label, source: [...l.used].filter((u) => u.tier >= 3).sort((a, b) => b.qty - a.qty)[0]?.source ?? main.source };
  }
  return r;
}

/**
 * What the four ways of sourcing cannot change: when the longest wait is for a part nobody holds, every one of them
 * waits the same weeks for it. The page then says so once, instead of showing the same number four times with a
 * higher price on some (fix workbook D-18).
 */
export function fixedWait(results: StrategyResult[]): FactoryWait | null {
  const f = results[0]?.factory;
  if (!f || !results.every((r) => r.factory && r.factory.weeks >= r.stockWeeks && r.factory.weeks === f.weeks)) return null;
  return f;
}

/**
 * "Shortest lead time" that costs more than our own order and brings the material no sooner: said on its card. Only
 * that card — the others are chosen for their price or their risk, not for time.
 */
export function savesNoTime(s: StrategyResult, base: StrategyResult): boolean {
  return s.key === "lead" && s.perBoard > base.perBoard + 0.005 && s.leadWeeks >= base.leadWeeks && s.stockWeeks >= base.stockWeeks;
}
