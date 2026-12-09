import { describe, expect, it, vi } from "vitest";
import { planCapacity } from "@/lib/feasibility/capacity";
import { smtSecondsPerSide } from "@/lib/ops/line-time";
import { checkPlant, buildNeeds, type LineIn as PlantLine } from "@/lib/ops/machines";
import type { AsmPart } from "@/lib/feasibility/joints";

/**
 * Step 4's line time for one BoM (src/server/line-time.ts) at a work order's own quantity (review finding 67), dated
 * stage by stage (finding 65). The BoM's figures (src/server/feasibility.ts), its line check and the database are
 * stood in for by made-up rows: a BoM quoted at 100 boards, one SMT line on 3 shifts, a through-hole line on 2 and a
 * box-build line on 1.
 */

const RATES = { smtEfficiency: 0.35, smtMinCycleSec: 20, smtSetupHoursPerSide: 1.5 };
const HPS = 8 * 0.85;
const rows = [
  { id: "s1", code: "S1", name: "S1", type: "SMT", shiftsPerDay: 3, capacityCph: 40_000, sortOrder: 1, active: true, machines: [{ type: "PICK_AND_PLACE", specs: { actualCph: 12_000 } }] },
  { id: "t1", code: "T1", name: "T1", type: "THT", shiftsPerDay: 2, capacityCph: null, sortOrder: 2, active: true, machines: [] },
  { id: "b1", code: "B1", name: "B1", type: "BOX_BUILD", shiftsPerDay: 1, capacityCph: null, sortOrder: 3, active: true, machines: [] },
];
const S1 = { capacityCph: 40_000, actualCph: 12_000 };
/** Step 7's plan for the quoted 100 boards: SMT on S1, through-hole and test on T1, box build on B1. */
const plan = (qty: number) =>
  planCapacity({
    qty,
    smt: [{ side: "TOP", line: "S1", placements: 400, secondsPerBoard: smtSecondsPerSide(400, S1, RATES), setupHours: RATES.smtSetupHoursPerSide, shiftsPerDay: 3 }],
    tht: { parts: 30, joints: 120, selective: false, pressFitParts: 0, line: "T1", shiftsPerDay: 2 },
    coating: false,
    test: { nets: 200, ict: false, program: false, line: "T1", shiftsPerDay: 2 },
    box: { minutesPerUnit: 10, line: "B1", shiftsPerDay: 1 },
  });

const chip = (i: number): AsmPart => ({ refDes: `R${i}`, side: "TOP", mount: "SMT", kind: "chip", pkg: "0603", pins: 2, pitchMm: 0, lengthMm: 1.6, widthMm: 0.8 });
const plantLines: PlantLine[] = rows.map((r) => ({ id: r.id, code: r.code, name: r.name, type: r.type, capability: { minChip: "0201", maxBoardMm: [400, 300] }, machines: [] }));

const seen = vi.hoisted(() => ({ asked: [] as (number | undefined)[] }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/feasibility", () => ({
  // The BoM is quoted at 100 boards only: any other quantity falls back to it, as getFeasibility does.
  getFeasibility: async (_id: string, wantQty?: number) => {
    seen.asked.push(wantQty);
    return { title: "Made-up board", product: null, qty: 100, quantities: [100], joints: { smt: { TOP: { placements: 400 }, BOTTOM: { placements: 0 } } }, capacity: plan(100), build: { rates: RATES }, smtSheet: null };
  },
}));
vi.mock("@/server/lines", () => ({ lineFitFor: async () => checkPlant(plantLines, buildNeeds(Array.from({ length: 10 }, (_, i) => chip(i + 1)), { widthMm: 100, heightMm: 80, thicknessMm: 1.6 }), { smt: "S1" }) }));
vi.mock("@/lib/db", () => ({
  db: {
    line: { findMany: async () => rows },
    bomRevision: { findUnique: async () => ({ bom: { projectId: "p1" } }) },
    workOrder: { findMany: async () => [] },
    bomLine: { groupBy: async () => [] },
  },
}));

const { lineTimeFor } = await import("@/server/line-time");

describe("finding 67 · a work order's own quantity", () => {
  it("is worked at that quantity, not at the BoM's quoted one", async () => {
    const t = (await lineTimeFor("rev-1", 5000, undefined, true))!;
    expect(t.qty).toBe(5000);
    expect(t.quotedQty).toBe(100);
    const e = t.estimates.find((x) => x.code === "S1")!;
    // Step 7's own plan, had it been made for 5,000 boards.
    expect(e.totalHours).toBeCloseTo(plan(5000).totalHours, 0);
    expect(e.days).toBeCloseTo(plan(5000).days, 1);
    // What it was: the hours of 100 boards.
    expect(e.totalHours).toBeGreaterThan(20 * plan(100).totalHours);
  });

  it("leaves step 4 at the BoM's quantities when not asked for an exact one", async () => {
    const t = (await lineTimeFor("rev-1", 5000))!;
    expect(t.qty).toBe(100);
    expect(t.estimates.find((x) => x.code === "S1")!.totalHours).toBeCloseTo(plan(100).totalHours, 0);
  });
});

describe("finding 65 · each stage on its own line's shifts", () => {
  it("gives step 4 the working days of step 7 for the planned line", async () => {
    const t = (await lineTimeFor("rev-1", 100))!;
    const e = t.estimates.find((x) => x.code === "S1")!;
    expect(e.days).toBeCloseTo(plan(100).days, 1);
    // The lot on S1's clock: its days × the hours S1 works a day.
    expect(t.lots.find((l) => l.lineId === "s1")!.dateHours).toBeCloseTo(plan(100).days * 3 * HPS, 0);
  });

  it("dates the lot from a through-hole line's free time by the same stages", async () => {
    const t = (await lineTimeFor("rev-1", 100))!;
    const lot = t.lots.find((l) => l.lineId === "t1")!;
    expect(lot.hours).toBeCloseTo(plan(100).totalHours, 6);
    expect(lot.dateHours).toBeCloseTo(plan(100).days * 2 * HPS, 6);
  });
});
