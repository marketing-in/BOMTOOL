import { describe, expect, it } from "vitest";
import { ASSEMBLY } from "@/data/assembly";
import { DEFAULT_RATES } from "@/data/costing";
import { CHIP_CODES } from "@/knowledge/chip-sizes";
import { processCosts, type ProcessStepIn } from "@/lib/costing/process";
import { planCapacity } from "@/lib/feasibility/capacity";
import type { AsmPart } from "@/lib/feasibility/joints";
import { allowanceNote, estimatePaste, padsOf, pasteForLot, stencilFor } from "@/lib/feasibility/paste";
import { chipBelowLimit, chipSizeOf, isChipDesignator, smallestChip } from "@/lib/ops/chip-size";
import { estimateOnLine, lineNow, lotDateHours, smtSecondsPerSide, stagesOf, type JobIn, type LineIn } from "@/lib/ops/line-time";
import { buildNeeds, checkPlant, CHIP_ORDER, lineToSchedule, type LineIn as PlantLine } from "@/lib/ops/machines";
import { lineFits, type JobNeeds } from "@/lib/ops/planning";
import { buildRoute, type RouteLine, type RoutePart } from "@/lib/ops/route";
import { finishAfter } from "@/lib/ops/work-calendar";

/**
 * Review of Phase 85's line and paste work (findings 63–70, 72; follow-up B4), as general rules on made-up boards,
 * parts and lines. Nothing here is a real line, board or customer.
 */

const part = (refDes: string, o: Partial<AsmPart> = {}): AsmPart => ({ refDes, side: "TOP", mount: "SMT", kind: "chip", pkg: null, pins: 2, pitchMm: 1.2, lengthMm: 1.6, widthMm: 0.8, ...o });
/** A chip drawn at its kind's usual size because its footprint name says no size ("CAP", "R_SMD", an IPC name). */
const assumed = (refDes: string, o: Partial<AsmPart> = {}) => Object.assign(part(refDes, o), { assumed: true });
const board = { widthMm: 100, heightMm: 60, thicknessMm: 1.6 };

describe("finding 63 · a size nobody read is no evidence of a chip size", () => {
  it("does not call a body drawn at its kind's usual size an 0603", () => {
    expect(chipSizeOf({ pkg: null, kind: "chip", pins: 2, lengthMm: 1.6, widthMm: 0.8, assumed: true })).toBeNull();
    // A body read from a name, a line or a land is still evidence.
    expect(chipSizeOf({ pkg: null, kind: "chip", pins: 2, lengthMm: 1.6, widthMm: 0.8 })).toBe("0603");
    expect(chipSizeOf({ pkg: null, kind: "chip", pins: 2, lengthMm: 1.0, widthMm: 0.5, refDes: "C5" })).toBe("0402");
  });

  it("reads an IPC-7351 chip land name as its size, and other IPC families as no chip", () => {
    expect(chipSizeOf({ pkg: "CAPC1005X55N", kind: "chip" })).toBe("0402");
    expect(chipSizeOf({ pkg: "RESC1608X55N", kind: "chip" })).toBe("0603");
    expect(chipSizeOf({ pkg: "CAPC3216X100N", kind: "chip" })).toBe("1206");
    // The metric 0603 of an IPC name is the inch 0201, not an inch 0603.
    expect(chipSizeOf({ pkg: "RESC0603X26N", kind: "chip" })).toBe("0201");
    expect(chipSizeOf({ pkg: "Capacitor_SMD:CAPC2012X125N" })).toBe("0805");
    expect(chipSizeOf({ pkg: "CAPCP3216X180N", kind: "chip" })).toBeNull();
    expect(chipSizeOf({ pkg: "DIOM5226X240N", kind: "chip" })).toBeNull();
  });

  it("gives an 0402 board with IPC-named or unsized footprints no '0603' smallest chip", () => {
    const named = Array.from({ length: 6 }, (_, i) => assumed(`C${i + 1}`, { pkg: "CAPC1005X55N" }));
    const unsized = Array.from({ length: 6 }, (_, i) => assumed(`R${i + 1}`));
    expect(smallestChip(named)).toBe("0402");
    expect(smallestChip(unsized)).toBeNull();
    expect(buildNeeds(unsized, board).smt.smallestChip).toBeNull();
    // The foil follows the size the name gives; an unsized chip asks for none.
    expect(stencilFor(named)).toBe(ASSEMBLY.stencilUm.standard);
    expect(stencilFor(unsized)).toBe(ASSEMBLY.stencilUm.coarse);
    // Its paste is not the chip table's 0603 pad.
    expect(padsOf(assumed("R1")).areaMm2).not.toBeCloseTo(padsOf(part("R1", { pkg: "0603" })).areaMm2, 6);
  });

  it("does not drop a line on a size nobody read", () => {
    // A line whose placers take 0805 and up, and a board of 1206s whose footprint name is "CAP".
    const caps = Array.from({ length: 10 }, (_, i) => assumed(`C${i + 1}`));
    const line: PlantLine = { id: "a", code: "A", name: "A", type: "SMT", capability: { minChip: "0805", minPitchMm: 0.4, maxBoardMm: [400, 300] }, machines: [] };
    const check = checkPlant([line], buildNeeds(caps, board));
    expect(check.lines[0].steps.flatMap((s) => s.reasons).join(" ")).not.toMatch(/chips are smaller/);
  });
});

describe("finding 69 · a non-chip part on a chip-sized land is no chip", () => {
  it("knows a chip designator", () => {
    for (const ref of ["R7", "C12", "L3", "FB2", "LED4", "r9"]) expect(isChipDesignator(ref), ref).toBe(true);
    for (const ref of ["D4", "Q1", "Y1", "F2", "U3", "RN1", "TP1"]) expect(isChipDesignator(ref), ref).toBe(false);
  });

  it("keeps a diode's land size but not the chip name; a chip package named on it still counts", () => {
    expect(chipSizeOf({ refDes: "D1", kind: "chip", pins: 2, lengthMm: 1.6, widthMm: 0.8 })).toBeNull();
    expect(chipSizeOf({ refDes: "F1", kind: "chip", pins: 2, lengthMm: 3.2, widthMm: 1.6 })).toBeNull();
    expect(chipSizeOf({ refDes: "R1", kind: "chip", pins: 2, lengthMm: 1.6, widthMm: 0.8 })).toBe("0603");
    expect(chipSizeOf({ refDes: "D2", pkg: "LED-0603", kind: "chip", pins: 2, lengthMm: 1.6, widthMm: 0.8 })).toBe("0603");
  });

  it("one SOD-523 does not make a board of 1206s 'chips down to 0603' — in the line check or the route", () => {
    const parts = [part("R1", { lengthMm: 3.2, widthMm: 1.6 }), part("R2", { lengthMm: 3.2, widthMm: 1.6 }), part("D1")];
    expect(smallestChip(parts)).toBe("1206");
    expect(buildNeeds(parts, board).smt.smallestChip).toBe("1206");
    const rp = (refDes: string, chip: string | null): RoutePart => ({ refDes, side: "TOP", mount: "SMD", pkg: null, chip, family: null, pitchMm: null, category: null, msl: null, dnp: false });
    const why = buildRoute({ parts: [rp("R1", "1206"), rp("R2", "1206"), rp("D1", "0603")], board: { layers: 2, finish: "HASL", widthMm: 100, heightMm: 60 }, stage: "PROTOTYPE", buildQty: 100 }).find((s) => s.key === "place-top")!.why;
    expect(why).toMatch(/chips down to 1206/);
  });
});

describe("finding 72 · one chip order: 1812 and 2010 are chips like the others", () => {
  const needs = (smallestChip: string): JobNeeds => ({ smallestChip, finestPitchMm: null, hasBga: false, boardMm: [100, 60], doubleSided: false, hasTht: false, smdLines: 4 });

  it("a line that takes 0201 takes 1812 and 2010", () => {
    for (const c of ["1812", "2010", "1210", "2512"]) expect(lineFits("SMT", { minChip: "0201" }, needs(c)).ok, c).toBe(true);
    expect(lineFits("SMT", { minChip: "0402" }, needs("0201")).reasons).toEqual(["smallest chip 0201 < line minimum 0402"]);
  });

  it("a code that is no chip size sets no limit and asks none", () => {
    expect(chipBelowLimit("01005", "0201")).toBe(true);
    expect(chipBelowLimit("2512", "0201")).toBe(false);
    expect(chipBelowLimit("SOD-123", "0201")).toBe(false);
    expect(chipBelowLimit("0402", "odd")).toBe(false);
    expect(CHIP_ORDER).toEqual(CHIP_CODES);
    expect([...CHIP_ORDER].indexOf("1812")).toBeLessThan([...CHIP_ORDER].indexOf("2512"));
  });

  it("the route plans a board of 2010s on the line that fits it, not on the first line with a placer", () => {
    const machines = ["STENCIL_PRINTER", "PICK_AND_PLACE", "REFLOW_OVEN"].map((type) => ({ type, vendor: "Acme", model: "M" }));
    const small: RouteLine = { code: "S1", name: "S1", type: "SMT", capability: { minChip: "0201", maxBoardMm: [50, 50] }, capacityCph: 40_000, machines };
    const big: RouteLine = { code: "S2", name: "S2", type: "SMT", capability: { minChip: "0201", maxBoardMm: [400, 300] }, capacityCph: 40_000, machines };
    const parts: RoutePart[] = ["R1", "R2"].map((refDes) => ({ refDes, side: "TOP", mount: "SMD", pkg: "2010", family: "CHIP", pitchMm: null, category: null, msl: null, dnp: false }));
    const r = buildRoute({ parts, board: { layers: 2, finish: "HASL", widthMm: 100, heightMm: 60 }, stage: "PROTOTYPE", buildQty: 100, lines: [small, big] });
    expect(r.find((s) => s.key === "place-top")!.where?.line).toBe("S2");
    // The line check reads the size too, and finds no chip limit in the way.
    expect(buildNeeds([part("R1", { pkg: "2010", lengthMm: 5, widthMm: 2.5 })], board).smt.smallestChip).toBe("2010");
  });
});

describe("finding 64 · the planned line is the route's line, and the check's pick is named apart", () => {
  const machines = (types: string[]) => types.map((type, i) => ({ type, vendor: "Acme", model: type.slice(0, 2), position: i + 1, specs: null }));
  const cap = { minChip: "0201", minPitchMm: 0.3, maxBoardMm: [400, 300] as [number, number] };
  // L1 first on file with no SPI or AOI (amber); L2 complete (green).
  const L1: PlantLine = { id: "l1", code: "L1", name: "L1", type: "SMT", capability: cap, machines: machines(["STENCIL_PRINTER", "PICK_AND_PLACE", "REFLOW_OVEN"]) };
  const L2: PlantLine = { id: "l2", code: "L2", name: "L2", type: "SMT", capability: cap, machines: machines(["STENCIL_PRINTER", "SPI", "PICK_AND_PLACE", "REFLOW_OVEN", "AOI"]) };
  const chips = Array.from({ length: 40 }, (_, i) => part(`C${i + 1}`, { pkg: "0603" }));

  it("keeps the route's line as planned when the check would rather use another", () => {
    const plant = checkPlant([L1, L2], buildNeeds(chips, board), { smt: "L1" });
    expect(plant.use.smt).toBe("L2");
    expect(plant.planned.smt).toBe("L1");
    // The schedule puts a work order with no line where the route, the price and step 7 have it.
    expect(lineToSchedule(plant, [L1, L2]).lineId).toBe("l1");
  });

  it("falls back to the check's line when the route's line is refused or stopped", () => {
    const plant = checkPlant([L1, { ...L2, capability: { ...cap, leaded: true } }, { ...L1, id: "l3", code: "L3", capability: { ...cap, leaded: true } }], buildNeeds(chips, board, { leaded: true }), { smt: "L1" });
    // L1 is not confirmed for leaded work: never scheduled there.
    expect(lineToSchedule(plant, [L1, L2, { ...L1, id: "l3", code: "L3" }]).lineId).toBe("l2");
  });
});

describe("finding 65 · the lot is dated stage by stage, each on its own line's shifts", () => {
  const rates = { smtEfficiency: 0.35, smtMinCycleSec: 20, smtSetupHoursPerSide: 1.5, hoursPerShift: 6.8 };
  const L: LineIn = { id: "s", code: "S", name: "S", type: "SMT", shiftsPerDay: 3, capacityCph: 95_000, actualCph: 66_000 };
  const qty = 1000;
  const sides = [{ side: "TOP" as const, placements: 300 }];
  // Step 7's plan: SMT on the 3-shift line, through-hole and test on 2 shifts, box build on 1.
  const plan = planCapacity({
    qty,
    smt: [{ side: "TOP", line: "S", placements: 300, secondsPerBoard: smtSecondsPerSide(300, L, rates), setupHours: rates.smtSetupHoursPerSide, shiftsPerDay: 3 }],
    tht: { parts: 40, joints: 160, selective: false, pressFitParts: 0, line: "T", shiftsPerDay: 2 },
    coating: false,
    test: { nets: 300, ict: false, program: false, line: "T", shiftsPerDay: 2 },
    box: { minutesPerUnit: 12, line: "B", shiftsPerDay: 1 },
  });
  const job: JobIn = { qty, sides, others: stagesOf(plan) };

  it("gives step 4 the working days step 7 gives", () => {
    const e = estimateOnLine(L, job, rates);
    expect(e.totalHours).toBeCloseTo(plan.totalHours, 0);
    expect(e.days).toBeCloseTo(plan.days, 1);
    // What it was: the whole lot at the SMT line's three shifts — well under step 7's days.
    expect(e.totalHours / (3 * rates.hoursPerShift)).toBeLessThan(0.6 * plan.days);
  });

  it("finishes the lot when its last stage is done on its own line's shifts", () => {
    const e = estimateOnLine(L, job, rates);
    const now = new Date("2026-12-08T09:00:00Z");
    const week = { offDays: [0] };
    const done = lineNow(L, [], lotDateHours(e), now, rates.hoursPerShift, week).finishAt;
    // The same lot dated stage after stage, each by its own line's shifts.
    let at = now;
    for (const s of plan.stages) at = finishAfter(at, s.hours, s.shiftsPerDay, rates.hoursPerShift, week);
    expect(Math.abs(done.getTime() - at.getTime())).toBeLessThan(10 * 60_000);
  });

  it("works the lot at any size: set-up once, the rest by the board", () => {
    const at = (n: number) => estimateOnLine(L, { ...job, qty: n }, rates);
    const [a, b] = [at(1000), at(5000)];
    const setup = rates.smtSetupHoursPerSide + plan.stages.filter((s) => !s.key.startsWith("smt-")).reduce((x, s) => x + s.setupHours, 0);
    expect(b.totalHours - setup).toBeCloseTo(5 * (a.totalHours - setup), 0);
  });
});

describe("finding 70 · a side with only do-not-populate pads is not printed", () => {
  const top = Array.from({ length: 40 }, (_, i) => part(`C${i + 1}`, { pkg: "0603" }));
  const dnp = [part("C90", { pkg: "0603", side: "BOTTOM" }), part("C91", { pkg: "0603", side: "BOTTOM" })];

  it("prints one side and charges one stencil and one bead", () => {
    const est = estimatePaste(top, null, undefined, dnp);
    expect(est.sides.map((s) => s.side)).toEqual(["TOP"]);
    const lot = pasteForLot(est, 100, { TOP: 0.2 }, 6500);
    expect(lot.stencils).toEqual([{ side: "TOP", shifts: 1, beadG: ASSEMBLY.paste.beadGPerSidePerShift }]);
    expect(allowanceNote(lot)).toBe(`${ASSEMBLY.paste.beadGPerSidePerShift} g bead × 1 stencil + ${ASSEMBLY.paste.wipeLossPct} % wipes`);
    expect(lot.issueG).toBeCloseTo(lot.printedG * (1 + ASSEMBLY.paste.wipeLossPct / 100) + ASSEMBLY.paste.beadGPerSidePerShift, 6);
  });

  it("a paste layer of the unprinted side does not bring it back when the parts are known", () => {
    const m = { paste: { top: null, bottom: { apertures: 4, areaMm2: 3, source: "paste-layer" as const } }, holes: null };
    expect(estimatePaste(top, m, undefined, dnp).sides.map((s) => s.side)).toEqual(["TOP"]);
    // With no part known at all (a reading of the files alone), the paste layer still says a side is printed.
    expect(estimatePaste([], m).sides.map((s) => s.side)).toEqual(["BOTTOM"]);
  });
});

describe("B4 · the price of a placement says whose rate it is", () => {
  const step = (o: Partial<ProcessStepIn>): ProcessStepIn => ({ key: "place-top", stage: "smt", title: "Pick and place", side: "TOP", refs: 700, line: "S1", ...o });
  const place = (s: ProcessStepIn, lines: Parameters<typeof processCosts>[1]) => processCosts([s], lines, DEFAULT_RATES).steps[0];

  it("prices a line at its own rate, the measured one where the plant has it — the rule step 4 and step 7 use", () => {
    const rated = place(step({}), [{ code: "S1", capacityCph: 30_000 }]);
    expect(rated.note).toMatch(/^700 placements on S1 — \d+ s a board at 35 % of S1's 30,000 cph/);
    const measured = place(step({}), [{ code: "S1", capacityCph: 30_000, actualCph: 8_500 }]);
    expect(measured.seconds).toBeCloseTo(smtSecondsPerSide(700, { capacityCph: 30_000, actualCph: 8_500 }, DEFAULT_RATES), 1);
    expect(measured.note).toMatch(/8,500 placements an hour measured on S1/);
  });

  it("says plainly when no line is planned, and which rate was used", () => {
    const none = place(step({ line: null }), [{ code: "S9", capacityCph: 40_000 }]);
    expect(none.note).toMatch(/^700 placements — no SMT line is planned for this job: priced at 35 % of S9's rated 40,000 cph/);
    expect(place(step({ line: null }), []).note).toMatch(/no SMT line is planned for this job: priced at 35 % of a typical line's rated 30,000 cph/);
    const noSpeed = place(step({ line: "S2" }), [{ code: "S2", capacityCph: null }, { code: "S9", capacityCph: 40_000 }]);
    expect(noSpeed.note).toMatch(/S2 has no speed on file: priced at 35 % of S9's rated 40,000 cph/);
    // The figure itself is what it always was.
    expect(none.seconds).toBeCloseTo(smtSecondsPerSide(700, { capacityCph: 40_000 }, DEFAULT_RATES), 1);
  });

  it("names what follows a wash after SMT: through-hole work, or the hand soldering", () => {
    const clean = (after: string[]) => processCosts([step({}), { key: "clean-smt", stage: "smt", title: "Cleaning after SMT", side: "TOP", refs: 0, line: null }, ...after.map((key) => ({ key, stage: "tht" as const, title: key, side: null, refs: 4, line: null }))], [{ code: "S1", capacityCph: 30_000 }], DEFAULT_RATES).steps.find((s) => s.key === "clean-smt")!.note;
    expect(clean(["insert", "wave"])).toBe("Flux removal after SMT, before through-hole work");
    expect(clean(["cable-solder"])).toBe("Flux removal after SMT, before the hand soldering");
  });
});
