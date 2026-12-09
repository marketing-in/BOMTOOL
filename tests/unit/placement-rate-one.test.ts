import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_RATES } from "@/data/costing";
import { priceLines, processCosts, type ProcessStepIn } from "@/lib/costing/process";
import { estimateOnLine, measuredCph, smtSecondsPerSide } from "@/lib/ops/line-time";

/**
 * One placement rate for the price and the plan (fix workbook D-19). The quote (src/server/build.ts) prices a placement
 * step on the line the route planned, at the rate step 4 (src/server/line-time.ts) and step 7 (src/server/feasibility.ts)
 * time that line by: the rate its placers were measured at, else rated × efficiency. Made-up line and board.
 */
/** A line as build.ts selects it: two placers measured at 9,000 and 6,000 placements an hour, rated 40,000 together. */
const rows = [
  {
    code: "S1",
    capacityCph: 40_000,
    type: "SMT",
    capability: {},
    machines: [
      { type: "STENCIL_PRINTER", specs: null },
      { type: "PICK_AND_PLACE", specs: { actualCph: 9_000 } },
      { type: "PICK_AND_PLACE", specs: { actualCph: 6_000 } },
      { type: "REFLOW_OVEN", specs: {} },
    ],
  },
];
const step = (key: string, side: "TOP" | "BOTTOM", refs: number): ProcessStepIn => ({ key, stage: "smt", title: "Pick and place", side, refs, line: "S1" });
const steps = [step("place-top", "TOP", 150), step("place-bottom", "BOTTOM", 60)];
const r1 = (n: number) => Math.round(n * 10) / 10;

describe("one placement rate for price and plan", () => {
  it("prices each side at the seconds steps 4 and 7 give the line", () => {
    const quote = processCosts(steps, priceLines(rows), DEFAULT_RATES).steps;
    const measured = measuredCph(rows[0].machines);
    expect(measured).toBe(15_000);
    // Step 7: each side at smtSecondsPerSide on the planned line, with its measured rate.
    for (const s of steps) {
      expect(quote.find((q) => q.key === s.key)!.seconds).toBe(r1(smtSecondsPerSide(s.refs, { capacityCph: 40_000, actualCph: measured }, DEFAULT_RATES)));
    }
    // Step 4: the line's estimate, both sides together, at the build's rates (as src/server/line-time.ts passes them).
    const rates = { smtEfficiency: DEFAULT_RATES.smtEfficiency, smtMinCycleSec: DEFAULT_RATES.smtMinCycleSec, smtSetupHoursPerSide: DEFAULT_RATES.smtSetupHoursPerSide, hoursPerShift: 7 };
    const plan = estimateOnLine({ id: "l1", code: "S1", name: "SMT S1", type: "SMT", shiftsPerDay: 2, capacityCph: 40_000, actualCph: measured }, { qty: 100, sides: [{ side: "TOP", placements: 150 }, { side: "BOTTOM", placements: 60 }] }, rates);
    expect(r1(quote.reduce((t, q) => t + (q.seconds ?? 0), 0))).toBe(plan.secondsPerBoard);
    expect(plan.cphBasis).toBe("measured");
    expect(quote[0].note).toMatch(/15,000 placements an hour measured on S1/);
  });

  it("a line whose placers are not all measured is priced rated × efficiency, as the plan times it", () => {
    const half = [{ ...rows[0], machines: [{ type: "PICK_AND_PLACE", specs: { actualCph: 9_000 } }, { type: "PICK_AND_PLACE", specs: null }] }];
    const [top] = processCosts([steps[0]], priceLines(half), DEFAULT_RATES).steps;
    expect(top.seconds).toBe(r1(smtSecondsPerSide(150, { capacityCph: 40_000 }, DEFAULT_RATES)));
    // And the measured rate does change the price: priced without it, the same line is another figure.
    const [measured] = processCosts([steps[0]], priceLines(rows), DEFAULT_RATES).steps;
    expect(measured.seconds).not.toBe(top.seconds);
  });

  it("the quote is built with the lines' machines and their measured rate", () => {
    const build = readFileSync(path.resolve(__dirname, "../../src/server/build.ts"), "utf8");
    expect(build).toMatch(/db\.line\.findMany\(\{[^)]*machines: \{ select: \{ type: true, specs: true \} \}/);
    expect(build).toMatch(/processCosts\([\s\S]*?priceLines\(smtLines\)/);
  });
});
