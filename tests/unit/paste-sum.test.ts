import { describe, expect, it } from "vitest";
import { grams } from "@/components/feasibility/format";
import { pasteSum } from "@/components/feasibility/paste-sum";

/** Review finding 71: the lot's paste equation, printed from figures rounded once so it adds up as shown. Made-up figures. */
const num = (s: string) => Number(s.replace(/[^\d.]/g, ""));

describe("the paste for a lot adds up as printed", () => {
  it("rounded each on its own, the parts did not add up to the issue", () => {
    // 9.66 g printed on the lot, 300.4 g stencil allowance: the issue is 310.06 g.
    expect([grams(9.66), grams(300.4), grams(310.06)]).toEqual(["9.66 g", "300 g", "310 g"]);
    const e = pasteSum(9.66, 300.4);
    expect(e).toEqual({ printed: "9.66 g", allowance: "300.40 g", issue: "310.06 g" });
  });

  it("holds for any made-up lot: the parts shown sum to the issue shown, within a unit of the issue worked out", () => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let n = 0; n < 500; n++) {
      const printed = rnd() < 0.3 ? rnd() * 10 : rnd() * 5000;
      const allowance = rnd() < 0.3 ? rnd() * 10 : rnd() * 800;
      const e = pasteSum(printed, allowance);
      const unit = /\.\d\d g$/.test(e.issue) ? 0.01 : 1;
      expect(Math.abs(num(e.printed) + num(e.allowance) - num(e.issue))).toBeLessThan(unit / 100);
      expect(Math.abs(num(e.issue) - (printed + allowance))).toBeLessThanOrEqual(unit + 1e-9);
    }
  });

  it("uses whole grams when both parts are 10 g or more", () => {
    expect(pasteSum(1234.4, 500.4)).toEqual({ printed: "1,234 g", allowance: "500 g", issue: "1,734 g" });
  });
});
