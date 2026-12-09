import { describe, expect, it } from "vitest";
import { DEFAULT_RATES } from "@/data/costing";
import type { ManualOpKey, SolderProcessKey } from "@/knowledge/process-class";
import { pasteWeightRatio } from "@/knowledge/solder-alloys";
import { HAND_STEPS, jobCostRows, processCosts, stepsAddedByJob } from "@/lib/costing/process";
import { quoteForQty } from "@/lib/costing/quote";
import { buildRoute, type RouteLine, type RoutePart } from "@/lib/ops/route";

/**
 * The Estimate's strip "in the price of a board" (Phase 85, fix workbook RC-12): what the BoM's process, IPC class and
 * manual operations put in the price, row by row. Checked the only way that cannot drift: the same made-up board is
 * routed and priced with the job and without it, and the strip's rows must add up to the difference.
 */

const smtMachines = ["STENCIL_PRINTER", "SPI", "PICK_AND_PLACE", "REFLOW_OVEN", "AOI"].map((type) => ({ type, vendor: "Acme", model: type.slice(0, 2) }));
const LINES: RouteLine[] = [
  { code: "A1", name: "SMT A1", type: "SMT", capability: { minChip: "0201", minPitchMm: 0.3, bga: true, doubleSided: true, maxBoardMm: [400, 300], leaded: true, ipcClass3: true }, capacityCph: 40_000, machines: smtMachines },
  { code: "T1", name: "Through-hole T1", type: "THT", capability: { wave: true, leaded: true, ipcClass3: true }, machines: [{ type: "WAVE_SOLDER", vendor: "Acme", model: "W1" }, { type: "WASHER", vendor: "Acme", model: "C1" }] },
  { code: "B1", name: "Box build B1", type: "BOX_BUILD", capability: {}, machines: [{ type: "FCT", vendor: "Acme", model: "T1" }] },
];
const part = (refDes: string, over: Partial<RoutePart> = {}): RoutePart => ({ refDes, side: "TOP", mount: "SMD", pkg: "0603", family: "CHIP", pitchMm: null, category: "resistor", msl: null, dnp: false, ...over });
const PARTS: RoutePart[] = [
  ...Array.from({ length: 40 }, (_, i) => part(`R${i + 1}`)),
  part("U1", { pkg: "SOIC-8", family: "SOIC", pitchMm: 1.27, category: "opamp" }),
  ...Array.from({ length: 4 }, (_, i) => part(`J${i + 1}`, { mount: "THT", pkg: "Header", family: "HEADER", category: "connector" })),
];

type Job = { process?: SolderProcessKey; class3?: boolean; ops?: [ManualOpKey, number][]; /** The board spec's own coating. */ coating?: string };
const QTY = 250;
/** Paste on the top side in lead-free paste, grams: a made-up deposit, heavier in the leaded alloy. */
const DEPOSIT_G = 0.6;

function priced(job: Job, qty = QTY) {
  const ops = (job.ops ?? []).map(([key, count]) => ({ key, count, note: null }));
  const process = job.process ?? "ROHS";
  const route = buildRoute({ parts: PARTS, board: { layers: 4, finish: "ENIG", widthMm: 120, heightMm: 80 }, stage: "NPI", buildQty: qty, lines: LINES, coating: job.coating ?? null, job: { leaded: process === "NON_ROHS", class3: !!job.class3, manualOps: ops } });
  const costs = processCosts(
    route.map((s) => ({ key: s.key, stage: s.stage, title: s.title, side: s.side, refs: s.refs.length, line: s.where?.line ?? null, units: s.units, pasteGrams: s.key.startsWith("print-") ? DEPOSIT_G * pasteWeightRatio(process) : undefined })),
    LINES.map((l) => ({ code: l.code, capacityCph: l.capacityCph ?? null })),
    DEFAULT_RATES,
    { process, manualOps: ops.map((o) => o.key), specCoating: !!job.coating },
  );
  // A class 3 bare board costs more: a made-up ₹18 of a ₹108 board.
  const board = job.class3 ? { unit: 108, nre: 0, class3Extra: 18 } : { unit: 90, nre: 0 };
  const quote = quoteForQty({ qty, board, components: { perBoard: 400, moqExcess: 0, unpriced: 0 }, box: null }, costs, DEFAULT_RATES);
  return { route, costs, quote, rows: jobCostRows(quote, costs.steps), keys: route.map((s) => s.key) };
}

/** The strip's rows against the price: with the job, less the same board with no job (and the same board spec). */
function check(job: Job, qty = QTY) {
  const withJob = priced(job, qty);
  const plain = priced({ coating: job.coating }, qty);
  const strip = withJob.rows.reduce((s, r) => s + r.perBoard, 0);
  const change = withJob.quote.material + withJob.quote.conversion - (plain.quote.material + plain.quote.conversion);
  expect(strip).toBeCloseTo(change, 6);
  return { ...withJob, strip, change, plain, rowKeys: withJob.rows.map((r) => r.key) };
}

describe("a BoM that sets nothing puts nothing in the strip", () => {
  it("has no rows on the default job, with or without a coating in the board spec", () => {
    expect(priced({}).rows).toEqual([]);
    expect(priced({ coating: "acrylic" }).rows).toEqual([]);
    expect(priced({}).costs.steps.some((s) => s.byJob || s.jobExtra)).toBe(false);
  });
});

describe("conformal coating asked for as a manual operation", () => {
  it("lists the wash and the coating it brings, and they are the whole change", () => {
    const c = check({ ops: [["coat", 1]] });
    expect(c.keys).toEqual(expect.arrayContaining(["clean", "coat"]));
    expect(c.rowKeys).toEqual(["p:clean", "p:coat"]);
    expect(c.strip).toBeCloseTo(DEFAULT_RATES.cleanPerBoard + DEFAULT_RATES.coatingPerBoard, 9);
  });

  it("is added to a heatsink or a staking operation, not left out beside it", () => {
    const heatsink = check({ ops: [["heatsink", 1], ["coat", 1]] });
    expect(heatsink.rowKeys.sort()).toEqual(["p:clean", "p:coat", "p:heatsink"]);
    expect(heatsink.strip).toBeGreaterThan(DEFAULT_RATES.cleanPerBoard + DEFAULT_RATES.coatingPerBoard);
    const stake = check({ ops: [["coat", 1], ["stake", 4]] });
    expect(stake.rowKeys.sort()).toEqual(["p:clean", "p:coat", "p:stake"]);
  });

  it("shares one wash with “cleaning after through-hole”: the wash is listed once", () => {
    const c = check({ ops: [["clean-tht", 1], ["coat", 1]] });
    expect(c.rowKeys).toEqual(["p:clean", "p:coat"]);
    expect(c.strip).toBeCloseTo(DEFAULT_RATES.cleanPerBoard + DEFAULT_RATES.coatingPerBoard, 9);
  });

  it("adds nothing when the board spec already names a coating: the wash and the coat were in the price", () => {
    for (const ops of [[["coat", 1]], [["clean-tht", 1]], [["clean-tht", 1], ["coat", 1]]] as [ManualOpKey, number][][]) {
      const c = check({ coating: "acrylic", ops });
      expect(c.rows).toEqual([]);
      expect(c.change).toBeCloseTo(0, 9);
      expect(c.keys).toEqual(expect.arrayContaining(["clean", "coat"]));
    }
  });

  it("still lists the other operations beside a coating from the board spec", () => {
    const c = check({ coating: "acrylic", ops: [["coat", 1], ["cable-solder", 6]] });
    expect(c.rowKeys).toEqual(["p:cable-solder"]);
  });
});

describe("the other things a job adds", () => {
  it("cleaning after through-hole alone is the job's wash", () => {
    expect(check({ ops: [["clean-tht", 1]] }).rowKeys).toEqual(["p:clean"]);
  });

  it("class 3 lists the dearer bare board and the inspection", () => {
    expect(check({ class3: true }).rowKeys).toEqual(["board-class3", "p:class3-inspect"]);
  });

  it("a leaded job lists the changeover and what its paste costs over lead-free", () => {
    const c = check({ process: "NON_ROHS" });
    expect(c.rowKeys).toEqual(["p:leaded-changeover", "j:paste"]);
    const paste = c.rows.find((r) => r.key === "j:paste")!;
    expect(paste.label).toBe("Leaded paste (Sn63Pb37), over lead-free");
    const printing = (q: typeof c.quote) => q.rows.filter((r) => r.key.startsWith("p:print-")).reduce((s, r) => s + r.perBoard, 0);
    expect(paste.perBoard).toBeCloseTo(printing(c.quote) - printing(c.plain.quote), 9);
    expect(paste.perBoard).toBeGreaterThan(0);
  });

  it("everything at once still adds up, at a small lot and a large one", () => {
    const all: Job = { process: "NON_ROHS", class3: true, ops: [["clean-smt", 1], ["clean-tht", 1], ["heatsink", 2], ["mech-assembly", 1], ["cable-solder", 6], ["stake", 4], ["coat", 1]] };
    for (const qty of [10, 250, 10_000]) {
      const c = check(all, qty);
      expect(c.rowKeys).toEqual(expect.arrayContaining(["board-class3", "p:leaded-changeover", "p:clean-smt", "p:clean", "p:coat", "p:heatsink", "p:mech-assembly", "p:cable-solder", "p:stake", "p:class3-inspect", "j:paste"]));
      expect(new Set(c.rowKeys).size).toBe(c.rowKeys.length);
    }
  });
});

describe("which steps are the job's", () => {
  it("is every hand step, and the coating steps only when the BoM asked and the board spec did not", () => {
    const keys = ["kitting", "print-top", "place-top", "wave", "clean", "mask-coat", "coat", "demask-coat", "stake", "class3-inspect", "fct"];
    expect([...stepsAddedByJob(keys, {})]).toEqual(["stake", "class3-inspect"]);
    expect([...stepsAddedByJob(keys, { manualOps: ["coat"] })]).toEqual(["clean", "mask-coat", "coat", "demask-coat", "stake", "class3-inspect"]);
    expect([...stepsAddedByJob(keys, { manualOps: ["clean-tht"] })]).toEqual(["clean", "stake", "class3-inspect"]);
    expect([...stepsAddedByJob(keys, { manualOps: ["coat", "clean-tht"], specCoating: true })]).toEqual(["stake", "class3-inspect"]);
  });

  it("leaves the capacity plan's own set as it was: coating is not hand work there", () => {
    expect(HAND_STEPS.has("coat")).toBe(false);
    expect(HAND_STEPS.has("clean")).toBe(false);
  });
});
