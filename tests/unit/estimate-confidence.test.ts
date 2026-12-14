import { describe, expect, it } from "vitest";
import { BOARD_BASIS, boardBasis, estimateConfidence, isSampleVendor } from "@/lib/costing/confidence";
import { shownPrices } from "@/lib/costing/components";

/**
 * Phase 87, P2·14: the Estimate read as a quote — "from ₹23,000 a board · ₹23,00,000 for 100 pcs" — with a third of
 * its lines unpriced and only placeholder fabs behind the bare board. It now says how firm it is, and the lot is a
 * quote only when every line is priced and a fab has quoted the board (or it comes from our stock). Made-up fabs.
 */

const fabs = [
  { id: "f1", name: "Riverside Boards — sample", quoted: null },
  { id: "f2", name: "Hillside PCB Works", quoted: null },
  { id: "f3", name: "Lakeside Circuits", quoted: { unit: 410, nre: 6000, leadDays: 12 } },
];
const online = [{ id: "o1", name: "Quick-turn pool - Sample", quoted: null }];
const fab = (id: string, auto = false) => ({ chosen: { kind: "fab" as const, id, auto }, fabs, online });

describe("what the bare board's price in an estimate is", () => {
  it("tells a placeholder fab by its name", () => {
    expect(isSampleVendor("Riverside Boards — sample")).toBe(true);
    expect(isSampleVendor("Quick-turn pool - Sample")).toBe(true);
    expect(isSampleVendor("Sample Street Circuits")).toBe(false);
    expect(isSampleVendor("Hillside PCB Works")).toBe(false);
    expect(isSampleVendor(null)).toBe(false);
  });

  it("reads the chosen source: a fab's quote, our stock, our estimate, a sample fab, nothing", () => {
    expect(boardBasis(fab("f3"))).toBe("quote");
    expect(boardBasis({ chosen: { kind: "stock", id: "p1" }, fabs, online })).toBe("stock");
    expect(boardBasis(fab("f2"))).toBe("estimate");
    expect(boardBasis(fab("f1", true))).toBe("sample");
    expect(boardBasis(fab("o1"))).toBe("sample");
    expect(boardBasis({ chosen: null, fabs: [], online: [] })).toBe("none");
    expect(BOARD_BASIS.sample.level).toBe("red");
    expect(BOARD_BASIS.quote.level).toBe("green");
  });
});

describe("how firm an estimate is", () => {
  it("is no quote with lines unpriced and a sample fab, and says both, worst first", () => {
    const c = estimateConfidence({ coverage: { lines: 131, priced: 80 }, board: fab("f1", true) });
    expect(c.firm).toBe(false);
    expect(c.level).toBe("red");
    expect(c.lines).toEqual({ priced: 80, total: 131, level: "red" });
    expect(c.board).toMatchObject({ basis: "sample", level: "red", label: "sample fab" });
    expect(c.why).toBe("51 lines unpriced · bare board at a sample price");
  });

  it("is no quote with every line priced while no fab has quoted the board", () => {
    expect(estimateConfidence({ coverage: { lines: 40, priced: 40 }, board: fab("f1") })).toMatchObject({ firm: false, level: "red", why: "bare board at a sample price" });
    expect(estimateConfidence({ coverage: { lines: 40, priced: 40 }, board: fab("f2") })).toMatchObject({ firm: false, level: "amber", why: "no fab quote yet" });
    expect(estimateConfidence({ coverage: { lines: 40, priced: 40 }, board: { chosen: null } })).toMatchObject({ firm: false, level: "red", why: "no bare board price" });
  });

  it("is no quote with a few lines unpriced, even on a quoted board — amber, not red", () => {
    const c = estimateConfidence({ coverage: { lines: 131, priced: 125 }, board: fab("f3") });
    expect(c).toMatchObject({ firm: false, level: "amber", why: "6 lines unpriced" });
    expect(c.lines.level).toBe("amber");
    // Puts the worse reason first.
    expect(estimateConfidence({ coverage: { lines: 131, priced: 125 }, board: fab("f1") }).why).toBe("bare board at a sample price · 6 lines unpriced");
  });

  it("is a quote with every line priced and the board quoted or in stock", () => {
    expect(estimateConfidence({ coverage: { lines: 40, priced: 40 }, board: fab("f3") })).toMatchObject({ firm: true, level: "green", why: null });
    expect(estimateConfidence({ coverage: { lines: 40, priced: 40 }, board: { chosen: { kind: "stock", id: "p1" } } })).toMatchObject({ firm: true, level: "green", why: null });
  });

  it("leaves the figures the Estimate shows adding up, whatever their footing", () => {
    // The totals reconciliation (accuracy report defect 7) is the price's own: firm or not, lot + one-off + GST = total.
    for (const c of [{ lines: 131, unpriced: 51 }, { lines: 40, unpriced: 0 }]) {
      const s = shownPrices({ unitPrice: 23_456.78, qty: 100, nreTotal: 40_000 }, 18, c, "INR");
      expect(s.invoice).toBeCloseTo(s.lot + s.nre, 2);
      expect(s.total).toBeCloseTo(s.invoice + s.gst, 2);
    }
  });
});
