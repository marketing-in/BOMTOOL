import { describe, expect, it } from "vitest";
import { priceShown, saidShown, shownPrices, type ShownPrices } from "@/lib/costing/components";
import { convert, formatMoney, type Currency } from "@/lib/currency";

// Accuracy report defect 7: the figures of a price shown together are a sum, and the shown figures must add up —
// "from ₹49,00,000" + "from ₹8,90,000" were shown beside a total "from ₹58,00,000". All values here are made up.

const CURRENCIES: Currency[] = ["INR", "USD", "EUR"];
const cents = (v: number) => Math.round(v * 100);

/** The amount a shown figure says, read back off the text as a person reads it. */
function readBack(text: string, currency: Currency): number {
  const digits = text.replace(/^from\s+/, "").replace(/[^\d.,-]/g, "");
  const plain = currency === "EUR" ? digits.replace(/\./g, "").replace(",", ".") : digits.replace(/,/g, "");
  return Number(plain);
}

/** A small fixed random sequence, so a failure can be run again. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("figures shown together add up (accuracy report defect 7)", () => {
  it("the report's own lot: the shown lot and GST add up to the shown total", () => {
    // 1000 boards at ₹4,931.304, no one-off, GST 18 %, 56 of 181 lines without a price.
    const cov = { lines: 181, unpriced: 56 };
    const q = { unitPrice: 4931.304, qty: 1000, nreTotal: 0 };
    // Each figure cut on its own does not add up: that was the fault.
    const alone = [q.unitPrice * 1000, q.unitPrice * 1000 * 0.18, q.unitPrice * 1000 * 1.18].map((v) => readBack(priceShown(v, cov, "INR", String), "INR"));
    expect(alone[0] + alone[1]).not.toBe(alone[2]);
    const s = shownPrices(q, 18, cov, "INR");
    expect(saidShown(s, "lot")).toBe(`from ${formatMoney(49_00_000, "INR")}`);
    expect(saidShown(s, "gst")).toBe(`from ${formatMoney(8_82_000, "INR")}`);
    expect(saidShown(s, "total")).toBe(`from ${formatMoney(57_82_000, "INR")}`);
    expect(saidShown(s, "unit", { unit: true })).toBe(`from ${formatMoney(4_900, "INR", { unit: true })}`);
    // The one-off is known: never "from".
    expect(saidShown(s, "nre")).toBe(formatMoney(0, "INR"));
  });

  it("for many made-up prices, quantities, one-offs, rates and coverages, in rupees, dollars and euros", () => {
    const next = random(7);
    let floors = 0;
    for (let i = 0; i < 800; i++) {
      const unitPrice = 10 ** (next() * 6 - 0.5) * (1 + next());
      const qty = 1 + Math.floor(10 ** (next() * 3.7));
      const nreTotal = next() < 0.3 ? 0 : Math.round(next() * 2e5 * 100) / 100;
      const gstPct = [0, 5, 12, 18, 28][Math.floor(next() * 5)];
      const lines = 1 + Math.floor(next() * 300);
      const unpriced = next() < 0.25 ? 0 : Math.floor(next() * (lines + 1));
      const cov = next() < 0.05 ? null : { lines, unpriced };
      for (const currency of CURRENCIES) {
        const s: ShownPrices = shownPrices({ unitPrice, qty, nreTotal }, gstPct, cov, currency);
        const exactLot = convert(unitPrice * qty, "INR", currency);
        const exactNre = convert(nreTotal, "INR", currency);
        const exactGst = ((exactLot + exactNre) * gstPct) / 100;
        const exactTotal = exactLot + exactNre + exactGst;
        // The shown parts add up to the shown total, to the cent: as numbers, and as read off the text.
        expect(cents(s.lot) + cents(s.nre)).toBe(cents(s.invoice));
        expect(cents(s.invoice) + cents(s.gst)).toBe(cents(s.total));
        const said = (k: "lot" | "nre" | "gst" | "total" | "invoice") => cents(readBack(saidShown(s, k), currency));
        expect(said("lot") + said("nre") + said("gst")).toBe(said("total"));
        expect(said("invoice") + said("gst")).toBe(said("total"));
        if (s.exact) {
          // Every line priced: the exact figures, to the cent.
          expect(Math.abs(s.lot - exactLot)).toBeLessThanOrEqual(0.005 + 1e-9);
          expect(Math.abs(s.total - exactTotal)).toBeLessThanOrEqual(0.02);
          expect(saidShown(s, "total")).not.toMatch(/^from /);
        } else {
          floors++;
          // A floor, never above the exact figure; "from" on every figure but the one-off.
          for (const [shown, exact] of [[s.unit, convert(unitPrice, "INR", currency)], [s.lot, exactLot], [s.gst, exactGst], [s.total, exactTotal]] as const) expect(shown).toBeLessThanOrEqual(exact + 1e-6);
          for (const k of ["unit", "lot", "gst", "total", "invoice"] as const) expect(saidShown(s, k)).toMatch(/^from /);
          expect(saidShown(s, "nre")).not.toMatch(/^from /);
          // A board × the quantity is the lot (to a cent where a board costs fractions of one).
          expect(Math.abs(s.unit * qty - s.lot)).toBeLessThan(0.01);
          // The board is still cut to the figures its coverage supports: as the single figure shows it.
          expect(saidShown(s, "unit")).toBe(priceShown(unitPrice, cov, currency, String));
        }
      }
    }
    expect(floors).toBeGreaterThan(1000);
  }, 60_000);
});
