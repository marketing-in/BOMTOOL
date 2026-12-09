import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_RATES, PRICE_PRECISION } from "@/data/costing";
import { componentsCost, coverageLabel, priceShown, supportedPrice, type LineCostIn } from "@/lib/costing/components";
import { ASSUMED_FACTORY_WEEKS, deliveryText, lineWait, materialFor, materialText, materialTile, materialWait, shortSaid, waitText, type WaitIn } from "@/lib/costing/lead";
import { MOCK_FX, convert, formatMoney } from "@/lib/currency";
import { quoteForQty } from "@/lib/costing/quote";
import { fixedWait, savesNoTime, summarisePlan, type OrderKey, type PlanLine } from "@/lib/costing/strategy";
import { SIMULATED_LABEL, factsWithSource, priceWithSource } from "@/lib/price-source";

/**
 * Fix workbook RC-6 (D-15, D-16), RC-7 (D-17, D-18) and D-34: one component cost with its basis and coverage, a
 * price no more precise than its data, line time and material wait apart with the part that drives the wait, and a
 * simulated price that never reads as "…mock". Every line and part here is made up.
 */

type Alloc = LineCostIn["allocations"][number] & { source: string; coc: boolean; condition: string; offerId: string | null; excessListingId: string | null; leadWeeks: number | null };
const buy = (source: string, qty: number, unit: number, over: Partial<Alloc> = {}): Alloc => ({ tier: 4, kind: "AUTHORISED", qty, orderQty: qty, unit, landedUnit: unit, source, coc: true, condition: "NEW_FACTORY_SEALED", offerId: `o-${source}`, excessListingId: null, leadWeeks: 12, ...over });
const ours = (qty: number, unit: number): Alloc => buy("Our stores", qty, unit, { tier: 1, kind: "INTERNAL_STOCK", orderQty: 0, offerId: null, leadWeeks: 0 });

type Made = { id: string; label: string; required: number; shortfall: number; marketUnit: number | null; matched: boolean; allocations: Alloc[]; factoryLeadWeeks: number | null };
const made = (id: string, label: string, required: number, allocations: Alloc[], over: Partial<Made> = {}): Made => ({ id, label, required, shortfall: 0, marketUnit: 5, matched: true, allocations, factoryLeadWeeks: null, ...over });

const costIn = (l: Made): LineCostIn => ({ id: l.id, dnp: false, matched: l.matched, excluded: false, required: l.required, shortfall: l.shortfall, allocations: l.allocations, marketUnit: l.marketUnit });
const waitIn = (l: Made): WaitIn => ({ id: l.id, label: l.label, shortfall: l.shortfall, factoryLeadWeeks: l.factoryLeadWeeks, mfrLeadWeeks: null, allocations: l.allocations.map((a) => ({ tier: a.tier, offerId: a.offerId, leadWeeks: a.leadWeeks, qty: a.qty })) });
/** A plan summed the way the build does it: the quote's cost rule and the one wait rule over the same lines. */
function card(key: OrderKey, lines: Made[], qty: number, current: Made[] = lines) {
  const cost = componentsCost(lines.map(costIn), qty);
  const main = (l: Made) => [...l.allocations].sort((a, b) => b.qty - a.qty)[0] ?? null;
  const plan: PlanLine[] = lines.filter((l) => l.matched).map((l) => ({ id: l.id, label: l.label, cost: cost.byLine.get(l.id)!, used: l.allocations, wait: lineWait(waitIn(l)), current: main(current.find((c) => c.id === l.id)!) }));
  return { cost, result: summarisePlan(key, plan, qty) };
}

// A BoM of 100 boards: one line on our shelf, one bought, one part bought and part short, one short everywhere
// (priced at the best known price), one short with no price anywhere, one with no part matched.
const U1 = made("u1", "U1 ZZ-MCU-48", 100, [ours(100, 120)]);
const R1 = made("r1", "R1 ZZ-RES-10K", 1000, [ours(300, 0.12), buy("Seller B", 700, 0.095)]);
const C9 = made("c9", "C9 ZZ-TANT-1U", 200, [buy("Seller A", 50, 9)], { shortfall: 150, marketUnit: 10, factoryLeadWeeks: 67 });
const Q3 = made("q3", "Q3 ZZ-FET-P", 100, [], { shortfall: 100, marketUnit: 40, factoryLeadWeeks: 98 });
const X7 = made("x7", "X7 ZZ-XTAL", 100, [], { shortfall: 100, marketUnit: null, factoryLeadWeeks: 20 });
const J2 = made("j2", "J2 not matched", 100, [], { matched: false });
const BOM = [U1, R1, C9, Q3, X7, J2];

describe("D-15: one component cost, with what it is made of", () => {
  const { cost, result } = card("order", BOM, 100);
  const c = cost.coverage;

  it("splits the figure into parts in stock and parts on order, and they add up to it", () => {
    expect(c.inStock).toBeCloseTo((100 * 120 + 300 * 0.12 + 700 * 0.095 + 50 * 9) / 100, 6);
    expect(c.onOrder).toBeCloseTo((150 * 10 + 100 * 40) / 100, 6);
    expect(c.inStock + c.onOrder).toBeCloseTo(cost.perBoard, 9);
    // Three lines are short; the on-order figure is C9 and Q3 only. X7 is short too but has no price — it is counted
    // with the lines not priced, never beside the on-order figure.
    expect(c.shortLines).toBe(3);
    expect(c.onOrderLines).toBe(2);
  });

  it("says how many lines are in it", () => {
    expect(c).toMatchObject({ lines: 6, priced: 4, unpriced: 2 });
    expect(coverageLabel(c)).toBe("4 of 6 lines priced");
    expect(coverageLabel({ lines: 180, priced: 123 })).toBe("123 of 180 lines priced");
  });

  it("the card of a way of sourcing is the quote's own figure for that plan — not a second sum", () => {
    expect(result.perBoard).toBeCloseTo(cost.perBoard, 9);
    expect(result.inStock).toBeCloseTo(c.inStock, 9);
    expect(result.onOrder).toBeCloseTo(c.onOrder, 9);
    // The old cards left out what is on order; on this BoM that is the bigger half.
    expect(result.onOrder).toBeGreaterThan(0);
    expect(result.perBoard).toBeGreaterThan(result.inStock);
  });

  it("carries the coverage into the Estimate's quote", () => {
    const q = quoteForQty({ qty: 100, board: { unit: 50, nre: 0 }, components: { perBoard: cost.perBoard, moqExcess: 0, unpriced: cost.unpriced, coverage: c }, box: null }, { steps: [], nre: [] }, DEFAULT_RATES);
    expect(q.coverage).toEqual(c);
    expect(q.byGroup.components).toBeCloseTo(cost.perBoard, 9);
    expect(q.unpriced).toBe(2);
  });

  it("leaves out DNP lines and lines priced in another step", () => {
    const cov = componentsCost([{ ...costIn(U1), id: "a", dnp: true }, { ...costIn(U1), id: "b", excluded: true }, costIn(U1)], 100).coverage;
    expect(cov).toMatchObject({ lines: 1, priced: 1, unpriced: 0 });
  });
});

describe("D-16: a price no more precise than its data", () => {
  it("is exact when every line is priced", () => {
    expect(supportedPrice(12345.67, { lines: 90, unpriced: 0 }, PRICE_PRECISION)).toEqual({ value: 12345.67, exact: true });
    expect(supportedPrice(12345.67, null, PRICE_PRECISION)).toEqual({ value: 12345.67, exact: true });
  });

  it("is a floor, cut down and never rounded up, when lines have no price: two figures past a tenth of the lines, three under", () => {
    // A third of the lines unpriced: two figures. One line in thirty: three.
    expect(supportedPrice(12345.67, { lines: 90, unpriced: 30 }, PRICE_PRECISION)).toEqual({ value: 12000, exact: false });
    expect(supportedPrice(5678.91, { lines: 30, unpriced: 1 }, PRICE_PRECISION)).toEqual({ value: 5670, exact: false });
    // 1,18,000 is "from 1,10,000", not "from 1,20,000": a floor never promises more than was added up.
    expect(supportedPrice(118_000, { lines: 16, unpriced: 4 }, PRICE_PRECISION).value).toBe(110_000);
    expect(supportedPrice(0.85, { lines: 16, unpriced: 4 }, PRICE_PRECISION).value).toBeCloseTo(0.85, 9);
    expect(supportedPrice(123.45, { lines: 20, unpriced: 3 }, PRICE_PRECISION).value).toBeCloseTo(120, 9);
    expect(supportedPrice(1_234_567, { lines: 90, unpriced: 30 }, PRICE_PRECISION).value).toBe(1_200_000);
  });

  it("cuts a floor shown in dollars or euros in that currency, not in rupees converted after", () => {
    // 57 of 180 lines unpriced, ₹48,157.68 a board. Cut in rupees and then converted it read "from $544.22".
    const cov = { lines: 180, unpriced: 57 };
    const inr = 48_157.68;
    const usd = (v: number) => formatMoney(convert(v, "INR", "USD", MOCK_FX), "USD");
    expect(usd(supportedPrice(inr, cov, PRICE_PRECISION).value)).toBe("$544.22");
    expect(priceShown(inr, cov, "USD", usd)).toBe("from $540");
    expect(priceShown(inr, cov, "EUR", usd)).toBe(`from ${formatMoney(460, "EUR")}`);
    expect(priceShown(inr, cov, "INR", usd)).toBe(`from ${formatMoney(48_000, "INR")}`);
    // A floor never above the exact figure in the same currency.
    for (const v of [9_960, 5_678.91, 118_000, 48_157.68, 0.853]) for (const cur of ["INR", "USD", "EUR"] as const) {
      const floor = supportedPrice(convert(v, "INR", cur, MOCK_FX), cov, PRICE_PRECISION).value;
      expect(floor).toBeLessThanOrEqual(convert(v, "INR", cur, MOCK_FX) + 1e-9);
    }
    // Every line priced: the exact figure, as the page formats it.
    expect(priceShown(inr, { lines: 180, unpriced: 0 }, "USD", usd)).toBe(usd(inr));
  });
});

describe("D-17: line time and material wait are two figures", () => {
  it("one rule for how long a line's material takes", () => {
    expect(lineWait(waitIn(U1))).toMatchObject({ weeks: 0, from: "shelf" });
    // A seller's stock ships in about a week, whatever its factory lead.
    expect(lineWait(waitIn(R1))).toMatchObject({ weeks: 1, from: "seller" });
    expect(lineWait(waitIn(made("e", "E1", 10, [buy("Partner", 10, 1, { tier: 3, offerId: null, excessListingId: "x", leadWeeks: 3 })])))).toMatchObject({ weeks: 3, from: "seller" });
    expect(lineWait(waitIn(C9))).toMatchObject({ weeks: 67, from: "factory", shortQty: 150, heldQty: 50, assumed: false });
    expect(lineWait(waitIn({ ...Q3, factoryLeadWeeks: null }))).toMatchObject({ weeks: ASSUMED_FACTORY_WEEKS, assumed: true });
  });

  it("a part nobody holds with a quoted lead of 0 is not here now: its lead is not on file", () => {
    // A seller's "0 days" for parts no source holds. It read as 0 weeks — "material on the shelf".
    const zero = lineWait(waitIn({ ...Q3, factoryLeadWeeks: 0 }));
    expect(zero).toMatchObject({ weeks: ASSUMED_FACTORY_WEEKS, from: "factory", assumed: true });
    expect(materialWait([zero]).factory?.id).toBe("q3");
    expect(materialWait([zero]).driver?.id).toBe("q3");
    // The maker's lead stands in when the seller's is 0.
    expect(lineWait({ ...waitIn(Q3), factoryLeadWeeks: 0, mfrLeadWeeks: 20 })).toMatchObject({ weeks: 20, assumed: false });
  });

  it("at the same weeks a quoted lead is named before an assumed one, with how many more wait as long", () => {
    const short = (id: string, lead: number | null) => lineWait(waitIn(made(id, `${id} ZZ-PART`, 10, [], { shortfall: 10, factoryLeadWeeks: lead })));
    const w = materialWait([short("A", null), short("B", null), short("C", 12)]);
    expect(w.driver).toMatchObject({ id: "C", assumed: false });
    expect(w.tied).toBe(2);
    // All assumed: the first is named, as assumed.
    expect(materialWait([short("A", null), short("B", null)]).driver).toMatchObject({ id: "A", assumed: true });
  });

  it("names the part that drives the longest wait", () => {
    const w = materialWait(BOM.filter((l) => l.matched).map((l) => lineWait(waitIn(l))));
    expect(w.weeks).toBe(98);
    expect(w.driver).toMatchObject({ label: "Q3 ZZ-FET-P", from: "factory", shortQty: 100 });
    expect(w.stockWeeks).toBe(1);
    expect(w.factoryLines).toBe(3);
    expect(waitText(w.driver!)).toBe("100 pcs from the factory, 98 wk");
  });

  it("writes the headline as two halves, never one number", () => {
    const m = materialFor({ parts: [lineWait(waitIn(U1)), lineWait(waitIn(C9))], board: { days: 12, name: "Fab One" }, box: null, unknownLines: 0 });
    expect(deliveryText(10.2, m)).toBe("11 working days on the line · material to 67 wk (longest: C9 ZZ-TANT-1U)");
    const shelf = materialFor({ parts: [lineWait(waitIn(U1))], board: { days: 0, name: "Our stock" }, box: null, unknownLines: 0 });
    expect(deliveryText(0.4, shelf)).toBe("1 working day on the line · material on the shelf");
  });
});

describe("the wait for material says only what was checked", () => {
  const seller = (id: string) => lineWait(waitIn(made(id, `${id} ZZ-RES`, 100, [buy("Seller A", 100, 1)])));
  const shelf = lineWait(waitIn(U1));

  it("lines with no part, or a bare board with no source, are never 'in stock' or 'on the shelf'", () => {
    // Every matched line on our shelf, 5 lines with no catalogue part, the board from our own stock.
    const m = materialFor({ parts: [shelf], board: { days: 0, name: "Our stock" }, box: null, unknownLines: 5 });
    expect(m.weeks).toBe(0);
    expect(m.notKnown).toEqual({ lines: 5, board: false });
    expect(materialText(m)).toBe("material: wait not known for 5 lines with no part");
    expect(materialTile(m)).toMatchObject({ value: "Not known", known: false });
    expect(materialText(m)).not.toMatch(/shelf|in stock/i);
    // No fab on file and no stock: the board's wait is not known either.
    const noFab = materialFor({ parts: [shelf], board: { days: null, name: "the fab" }, box: null, unknownLines: 0 });
    expect(materialText(noFab)).toBe("material: wait not known for the bare board (no source)");
    // With a known wait as well, it is "at least" that.
    const some = materialFor({ parts: [lineWait(waitIn(C9))], board: { days: null, name: "the fab" }, box: null, unknownLines: 2 });
    expect(materialText(some)).toBe("material to at least 67 wk (longest: C9 ZZ-TANT-1U; not known for 2 lines with no part and the bare board (no source))");
    expect(materialTile(some)).toMatchObject({ value: "at least 67", unit: "wk", known: false });
    // Everything checked and here: only then on the shelf.
    expect(materialTile(materialFor({ parts: [shelf], board: { days: 0, name: "Our stock" }, box: null, unknownLines: 0 }))).toEqual({ value: "In stock", known: true });
  });

  it("the bare board's own lead counts when it is longer, and no line is flagged for a seller's week", () => {
    // 120 lines bought from sellers (a week each), the bare board 15 days.
    const parts = Array.from({ length: 120 }, (_, i) => seller(`r${i}`));
    const m = materialFor({ parts, board: { days: 15, name: "Fab One" }, box: null, unknownLines: 0 });
    expect(m.driver).toMatchObject({ what: "board", name: "bare board from Fab One" });
    expect(m.weeks).toBe(3);
    expect(m.drivers).toEqual([]);
    expect(materialText(m)).toBe("material to 3 wk (longest: bare board from Fab One)");
    // Board in stock: 120 lines tie at a week — still not one of them is "the longest wait".
    expect(materialFor({ parts, board: { days: 0, name: "Our stock" }, box: null, unknownLines: 0 }).drivers).toEqual([]);
  });

  it("every line tied at the longest wait is flagged, not the first in BoM order", () => {
    const short = (id: string, lead: number | null) => lineWait(waitIn(made(id, `${id} ZZ-PART`, 10, [], { shortfall: 10, factoryLeadWeeks: lead })));
    const m = materialFor({ parts: [seller("r1"), short("A", null), short("B", null), short("C", 12)], board: { days: 10, name: "Fab One" }, box: null, unknownLines: 0 });
    expect(m.drivers).toEqual(["A", "B", "C"]);
    expect(m.driver).toMatchObject({ what: "part", name: "C ZZ-PART", assumed: false });
    expect(m.tied).toBe(2);
    expect(materialText(m)).toBe("material to 12 wk (longest: C ZZ-PART and 2 more)");
    // All assumed: said as assumed, on the tile and in the headline.
    const assumed = materialFor({ parts: [short("A", null), short("B", null)], board: null, box: null, unknownLines: 0 });
    expect(materialText(assumed)).toBe("material to 12 wk assumed (longest: A ZZ-PART and 1 more)");
    expect(materialTile(assumed)).toMatchObject({ value: "to 12", unit: "wk, assumed", note: "longest: A ZZ-PART and 1 more" });
    // The board tied with a part: both named.
    const tie = materialFor({ parts: [lineWait(waitIn(made("p", "P1 ZZ-IND", 10, [buy("Partner", 10, 1, { tier: 3, offerId: null, excessListingId: "x", leadWeeks: 2 })])))], board: { days: 14, name: "Fab One" }, box: null, unknownLines: 0 });
    expect([tie.driver?.what, tie.tied, tie.drivers]).toEqual(["board", 1, ["p"]]);
  });

  it("a part waiting for the factory is the unsourced driver, with what sources do hold", () => {
    const m = materialFor({ parts: [lineWait(waitIn(R1)), lineWait(waitIn(C9))], board: { days: 12, name: "Fab One" }, box: { days: 7, name: "box ZZ-BOX" }, unknownLines: 0 });
    expect(m.unsourced).toEqual({ lineId: "c9", qty: 150, held: 50, assumed: false });
    expect(m.drivers).toEqual(["c9"]);
  });
});

describe("“nobody holds it” only when nobody holds any", () => {
  it("names the parts no source holds", () => {
    expect(shortSaid({ qty: 150, held: 50 })).toBe("no source holds the last 150 pcs");
    expect(shortSaid({ qty: 100, held: 0 })).toBe("nobody holds this part");
  });
});

describe("D-18: a wait no way of sourcing can change is said once", () => {
  // Shortest lead buys R1 from a dearer seller; the part nobody holds waits 98 weeks either way.
  const R1fast = { ...R1, allocations: [ours(300, 0.12), buy("Seller A", 700, 0.2)] };
  const order = card("order", BOM, 100).result;
  const lead = card("lead", [U1, R1fast, C9, Q3, X7, J2], 100, BOM).result;

  it("every way of sourcing carries the same factory wait, kept apart from the wait for stock", () => {
    for (const r of [order, lead]) {
      expect(r.leadWeeks).toBe(98);
      expect(r.stockWeeks).toBe(1);
      expect(r.factory).toEqual({ label: "Q3 ZZ-FET-P", weeks: 98, qty: 100, held: 0, assumed: false });
    }
    expect(fixedWait([order, lead])).toEqual({ label: "Q3 ZZ-FET-P", weeks: 98, qty: 100, held: 0, assumed: false });
  });

  it("a way that costs more and brings the stock no sooner is told so", () => {
    expect(lead.perBoard).toBeGreaterThan(order.perBoard);
    expect(savesNoTime(lead, order)).toBe(true);
    expect(savesNoTime(order, order)).toBe(false);
    // Lowest risk is chosen for its risk, not its speed: it is not told off for the time.
    expect(savesNoTime({ ...lead, key: "risk" }, order)).toBe(false);
  });

  it("where the parts can all be had, a faster way does shorten the wait and nothing is called fixed", () => {
    const slow = made("s", "L1 ZZ-IND", 100, [buy("Partner", 100, 3, { tier: 3, kind: "PARTNER_EXCESS", offerId: null, excessListingId: "x", leadWeeks: 2 })]);
    const fast = { ...slow, allocations: [buy("Seller A", 100, 4)] };
    const a = card("order", [U1, slow], 100).result;
    const b = card("lead", [U1, fast], 100, [U1, slow]).result;
    expect([a.leadWeeks, b.leadWeeks]).toEqual([2, 1]);
    expect(fixedWait([a, b])).toBeNull();
    expect(savesNoTime(b, a)).toBe(false);
    expect(b.changes).toBe(1);
  });

  it("counts where lines come from, split and short lines, as the cards did before", () => {
    expect(order.mix).toEqual({ ours: 1, authorised: 2, open: 0, broker: 0 });
    expect(order.split).toBe(1);
    expect(order.short).toBe(3);
    expect(order.changes).toBe(0);
    expect(order.slowest).toEqual({ label: "R1 ZZ-RES-10K", source: "Seller B" });
    expect(summarisePlan("order", [], 100)).toMatchObject({ perBoard: 0, leadWeeks: 0, factory: null, lines: 0 });
  });
});

describe("D-34: a simulated price never reads as “…mock”", () => {
  it("marks it with a word of its own", () => {
    expect(priceWithSource("₹8.52", true)).toBe("₹8.52 (simulated)");
    expect(priceWithSource("₹8.52", false)).toBe("₹8.52");
    expect(factsWithSource(["Seller A", "₹8.52", false, "4,000 in stock"], true)).toBe("Seller A · ₹8.52 · 4,000 in stock · simulated");
    expect(SIMULATED_LABEL).not.toMatch(/mock/i);
  });

  it("no page or component prints the word mock as a label", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".tsx")) files.push(p);
      }
    };
    walk(path.resolve(__dirname, "../../src"));
    // The word as text between tags, tacked onto a shown string (" · mock"), or in a sentence ("mock market").
    const label = />\s*mock\s*<|·\s*mock\b|\bmock (?:market|offers?|prices?|data)\b/i;
    const hits = files.filter((f) => readFileSync(f, "utf8").split("\n").some((line) => label.test(line)));
    expect(hits.map((f) => path.relative(path.resolve(__dirname, "../.."), f))).toEqual([]);
  });
});
