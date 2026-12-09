import { describe, expect, it } from "vitest";
import { componentsCost, type LineCostIn } from "@/lib/costing/components";
import { lineWait, sourceWeeks } from "@/lib/costing/lead";
import { compareSources, fill, isStrategy, RISK_BAND, sourceRisk, summarisePlan, STRATEGY, type Candidate, type OrderKey, type PlanLine } from "@/lib/costing/strategy";

const c = (over: Partial<Candidate>): Candidate => ({ tier: 4, kind: "AUTHORISED", source: "DigiKey", available: 10_000, unit: 10, leadWeeks: 1, coc: true, condition: "NEW_FACTORY_SEALED", offerId: "o1", excessListingId: null, ...over });

const stores = c({ tier: 1, kind: "INTERNAL_STOCK", source: "Our stores", available: 300, unit: 12, leadWeeks: 0, offerId: null });
const digikey = c({ source: "DigiKey", unit: 10, leadWeeks: 1, offerId: "dk" });
const mouser = c({ source: "Mouser", unit: 9.5, leadWeeks: 3, offerId: "mo" });
const partner = c({ tier: 3, kind: "PARTNER_EXCESS", source: "Partner EMS", unit: 6, leadWeeks: 1, coc: false, condition: "NEW_OPEN_REEL", offerId: null, excessListingId: "ex" });
const broker = c({ tier: 5, kind: "BROKER", source: "Broker X", unit: 4, leadWeeks: 2, coc: false, offerId: "br" });
const all = [stores, digikey, mouser, partner, broker];
const order = (key: Parameters<typeof compareSources>[0], cs = all) => [...cs].sort(compareSources(key)).map((x) => x.source);

describe("how risky a source is", () => {
  it("ranks our shelf, authorised sellers, partner stock and brokers", () => {
    expect(sourceRisk(stores)).toBe(0);
    expect(sourceRisk(digikey)).toBe(1);
    expect(sourceRisk(c({ coc: false }))).toBe(1.5);
    expect(sourceRisk(partner)).toBe(4);
    expect(sourceRisk(c({ tier: 3, kind: "CHANNEL_PARTNER" }))).toBe(2);
    expect(sourceRisk(broker)).toBe(5);
    expect([0, 1.5, 4, 5].map(RISK_BAND)).toEqual(["ours", "authorised", "open", "broker"]);
    expect([isStrategy("price"), isStrategy("order"), isStrategy(undefined)]).toEqual([true, false, false]);
  });
});

describe("the order a line is filled in", () => {
  it("our order goes by tier, then price", () => {
    expect(order("order")).toEqual(["Our stores", "Partner EMS", "Mouser", "DigiKey", "Broker X"]);
  });

  it("lowest price goes by landed price alone", () => {
    expect(order("price")).toEqual(["Broker X", "Partner EMS", "Mouser", "DigiKey", "Our stores"]);
  });

  it("shortest lead takes the shelf, then what ships soonest by the wait rule, safer first among equals", () => {
    // Every seller's stock ships in about a week, whatever its factory lead (Mouser's 3 weeks is the factory's): the
    // sellers tie, so the safer goes first and, among equally safe, the cheaper.
    expect(order("lead")).toEqual(["Our stores", "Mouser", "DigiKey", "Partner EMS", "Broker X"]);
    expect(order("lead", [c({ source: "In stock", leadWeeks: 0, unit: 1 }), stores])).toEqual(["Our stores", "In stock"]);
    // A partner listing quotes its own lead: three weeks is slower than a seller's week.
    expect(order("lead", [c({ tier: 3, kind: "PARTNER_EXCESS", source: "Slow partner", unit: 1, leadWeeks: 3, offerId: null, excessListingId: "sp" }), mouser])).toEqual(["Mouser", "Slow partner"]);
  });

  it("ranks by the same rule the wait is measured by", () => {
    for (const x of [...all, c({ leadWeeks: null }), c({ tier: 3, kind: "PARTNER_EXCESS", offerId: null, excessListingId: "e", leadWeeks: null })]) {
      expect(sourceWeeks(x)).toBe(lineWait({ id: "l", label: "l", shortfall: 0, factoryLeadWeeks: null, mfrLeadWeeks: null, allocations: [{ tier: x.tier, offerId: x.offerId, leadWeeks: x.leadWeeks, qty: 1 }] }).weeks);
    }
  });

  it("lowest risk takes our stock, authorised sellers, partner stock, and brokers last", () => {
    expect(order("risk")).toEqual(["Our stores", "Mouser", "DigiKey", "Partner EMS", "Broker X"]);
  });
});

describe("filling one line", () => {
  it("takes from the top of the order until the need is covered", () => {
    const f = fill("order", { required: 1000, candidates: all });
    expect(f.used.map((u) => [u.c.source, u.qty])).toEqual([["Our stores", 300], ["Partner EMS", 700]]);
    expect(f.cost).toBe(300 * 12 + 700 * 6);
    expect(f.short).toBe(0);
    expect(fill("price", { required: 1000, candidates: all }).used.map((u) => u.c.source)).toEqual(["Broker X"]);
  });

  it("leaves out sources with no price or no stock, and says what is still short", () => {
    const f = fill("price", { required: 500, candidates: [c({ unit: null }), c({ available: 0, unit: 1 }), c({ source: "Small", available: 100, unit: 2 })] });
    expect(f.used.map((u) => u.c.source)).toEqual(["Small"]);
    expect(f.short).toBe(400);
    expect(fill("lead", { required: 10, candidates: [] })).toEqual({ used: [], short: 10, cost: 0 });
  });
});

/**
 * The four ways of sourcing over one BoM (the workbook's check E2): each line ordered by compareSources and filled
 * from the top, as the quote's analysis does (src/server/bom-pipeline.ts); each plan costed by the quote's rule
 * (componentsCost), waited by the one wait rule (lineWait) and summed as the cards are (summarisePlan). Made-up lines.
 */
type Src = Candidate;
type BomLine = { id: string; label: string; required: number; candidates: Src[] };
const KEYS = Object.keys(STRATEGY) as OrderKey[];

function plansOver(bom: BomLine[], qty: number) {
  const main = (used: { c: Candidate; qty: number }[]) => [...used].sort((a, b) => b.qty - a.qty)[0]?.c ?? null;
  const filled = new Map(KEYS.map((k) => [k, bom.map((l) => ({ l, f: fill(k, l) }))]));
  const current = new Map(filled.get("order")!.map(({ l, f }) => [l.id, main(f.used)]));
  return new Map(
    KEYS.map((k) => {
      const lines = filled.get(k)!;
      const costIn = ({ l, f }: (typeof lines)[number]): LineCostIn => ({
        id: l.id, dnp: false, matched: true, excluded: false, required: l.required, shortfall: f.short,
        allocations: f.used.map((u) => ({ tier: u.c.tier, kind: u.c.kind, qty: u.qty, orderQty: u.c.tier >= 3 ? u.qty : 0, unit: u.c.unit, landedUnit: u.c.unit })),
        marketUnit: l.candidates.some((x) => x.tier >= 4 && x.unit !== null) ? Math.min(...l.candidates.filter((x) => x.tier >= 4 && x.unit !== null).map((x) => x.unit!)) : null,
      });
      const cost = componentsCost(lines.map(costIn), qty);
      const plan: PlanLine[] = lines.map(({ l, f }) => ({
        id: l.id, label: l.label, cost: cost.byLine.get(l.id)!,
        used: f.used.map((u) => ({ ...u.c, qty: u.qty })),
        wait: lineWait({ id: l.id, label: l.label, shortfall: f.short, factoryLeadWeeks: 20, mfrLeadWeeks: null, allocations: f.used.map((u) => ({ tier: u.c.tier, offerId: u.c.offerId, leadWeeks: u.c.leadWeeks, qty: u.qty })) }),
        current: current.get(l.id) ?? null,
      }));
      return [k, summarisePlan(k, plan, qty)];
    }),
  );
}

describe("the four ways of sourcing over a BoM", () => {
  const bom: BomLine[] = [
    { id: "l1", label: "U1 ZZ-MCU", required: 100, candidates: [stores, digikey, broker] },
    { id: "l2", label: "R1 ZZ-RES", required: 1000, candidates: [stores, digikey, mouser] },
    // Two sellers hold 600 each of a need of 1,000 (factory lead 16 weeks); a partner holds it all, three weeks away.
    { id: "l3", label: "C3 ZZ-CAP", required: 1000, candidates: [c({ source: "Seller 1", available: 600, unit: 10, leadWeeks: 16, offerId: "s1" }), c({ source: "Seller 2", available: 600, unit: 11, leadWeeks: 16, offerId: "s2" }), c({ tier: 3, kind: "PARTNER_EXCESS", source: "Partner 3 wk", available: 1000, unit: 12, leadWeeks: 3, coc: false, offerId: null, excessListingId: "p3" })] },
    { id: "l4", label: "X9 ZZ-CUSTOM", required: 100, candidates: [] },
  ];
  const r = plansOver(bom, 100);
  const [ours, price, lead, risk] = KEYS.map((k) => r.get(k)!);

  it("returns our order, then price, lead and risk", () => {
    expect([ours.key, price.key, lead.key, risk.key]).toEqual(["order", "price", "lead", "risk"]);
  });

  it("lowest price is no dearer than any other way, and what nobody holds costs the same under all four", () => {
    for (const s of [ours, lead, risk]) expect(price.perBoard).toBeLessThanOrEqual(s.perBoard + 1e-9);
    expect(price.perBoard).toBeLessThan(ours.perBoard);
    expect(new Set([ours, price, lead, risk].map((s) => s.onOrder.toFixed(6))).size).toBe(1);
  });

  it("shortest lead is no slower than any other way — measured by the rule it is ranked by", () => {
    for (const s of [ours, price, risk]) {
      expect(lead.stockWeeks).toBeLessThanOrEqual(s.stockWeeks);
      expect(lead.leadWeeks).toBeLessThanOrEqual(s.leadWeeks);
    }
    // C3 from the two sellers' stock, a week — not the partner's three because each seller holds less than the need.
    expect(lead.stockWeeks).toBe(1);
  });

  it("lowest risk takes no broker while another source has stock; our order starts at our stores", () => {
    expect(risk.mix.broker).toBe(0);
    expect(price.mix.broker).toBe(1);
    expect(ours.mix.ours).toBeGreaterThanOrEqual(1);
    // X9 has nowhere to buy under any way; R1 needs two sources in our order.
    expect([ours.short, price.short, lead.short, risk.short]).toEqual([1, 1, 1, 1]);
    expect(ours.split).toBeGreaterThanOrEqual(1);
    expect(ours.changes).toBe(0);
  });

  it("holds over many made-up lines: price never dearer, lead never slower, line by line", () => {
    // A small fixed generator, so a failure repeats.
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
    for (let n = 0; n < 300; n++) {
      const need = 50 + Math.floor(rnd() * 2000);
      const cands: Src[] = Array.from({ length: 1 + Math.floor(rnd() * 5) }, (_, i) => {
        const tier = pick([1, 3, 4, 4, 5]);
        const kind = tier === 1 ? "INTERNAL_STOCK" : tier === 3 ? "PARTNER_EXCESS" : tier === 4 ? "AUTHORISED" : "BROKER";
        return c({ tier, kind, source: `S${i}`, available: 1 + Math.floor(rnd() * need * 1.2), unit: Math.round(rnd() * 1000) / 100 + 0.01, leadWeeks: pick([null, 0, 1, 2, 3, 6, 16]), coc: rnd() > 0.4, offerId: tier === 1 || tier === 3 ? null : `o${i}`, excessListingId: tier === 3 ? `x${i}` : null });
      });
      const line = { required: need, candidates: cands };
      const waitOf = (k: OrderKey) => Math.max(0, ...fill(k, line).used.map((u) => sourceWeeks(u.c)));
      for (const k of KEYS) {
        expect(fill("price", line).cost).toBeLessThanOrEqual(fill(k, line).cost + 1e-6);
        expect(waitOf("lead")).toBeLessThanOrEqual(waitOf(k));
        expect(fill(k, line).short).toBe(fill("order", line).short);
      }
    }
  });
});

describe("a minimum order bought in full", () => {
  it("ranks a source on what covering the need costs, not on its price a part", () => {
    // A need of 206: a reel of 3,000 at 3.12 a part is 9,360 to cover it (45.44 a part needed); cut tape at 5.79 is not.
    const reel = c({ source: "DigiKey reel", unit: 3.12, outlay: (3.12 * 3000) / 206, offerId: "reel" });
    const tape = c({ source: "DigiKey cut tape", unit: 5.79, outlay: 5.79, offerId: "tape" });
    expect(order("price", [reel, tape])).toEqual(["DigiKey cut tape", "DigiKey reel"]);
    expect(order("order", [reel, tape])).toEqual(["DigiKey cut tape", "DigiKey reel"]);
    // With nothing said about the outlay the price a part decides, as before.
    expect(order("price", [c({ source: "A", unit: 3 }), c({ source: "B", unit: 2 })])).toEqual(["B", "A"]);
  });
});
