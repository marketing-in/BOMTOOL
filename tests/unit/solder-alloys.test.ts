import { describe, expect, it } from "vitest";
import { ASSEMBLY } from "@/data/assembly";
import { DEFAULT_RATES } from "@/data/costing";
import { SOLDER_PROCESSES, type SolderProcessKey } from "@/knowledge/process-class";
import { SOLDER_ALLOYS, barWeightRatio, pasteWeightRatio, wetPasteDensity } from "@/knowledge/solder-alloys";
import { processCosts, type ProcessStepIn } from "@/lib/costing/process";
import { quoteForQty } from "@/lib/costing/quote";
import { consumablesForLot, PASTE_ALLOWANCE_KEY } from "@/lib/feasibility/consumables";
import type { AsmPart } from "@/lib/feasibility/joints";
import { panelise } from "@/lib/feasibility/panel";
import { allowanceNote, beadGrams, dnpPasteGrams, estimatePaste, pasteByPackage, pasteDensity, pasteForLot, pasteRate, solderForLot } from "@/lib/feasibility/paste";
import { smtLineSheet } from "@/lib/feasibility/smt-line";
import { buildRoute, type RouteLine, type RoutePart } from "@/lib/ops/route";

/**
 * A leaded (Non-RoHS) job is weighed and costed as the leaded alloy everywhere at once (Phase 85, fix workbook RC-12):
 * the paste a board, the bead on the stencil, the jars to issue, the consumables rows, the bar solder and the printing
 * rows of the quote — and they name the alloy the route and the line sheet name. A made-up two-sided board.
 */

const part = (refDes: string, over: Partial<AsmPart> = {}): AsmPart => ({ refDes, side: "TOP", mount: "SMT", kind: "chip", pkg: "0603", pins: 2, pitchMm: 0, lengthMm: 1.6, widthMm: 0.8, ...over });
const BOARD: AsmPart[] = [
  ...Array.from({ length: 60 }, (_, i) => part(`R${i + 1}`)),
  ...Array.from({ length: 20 }, (_, i) => part(`C${i + 1}`, { side: "BOTTOM", pkg: "0805", lengthMm: 2, widthMm: 1.25 })),
  part("U1", { kind: "gullwing", pkg: "SOIC-8", pins: 8, pitchMm: 1.27, lengthMm: 4.9, widthMm: 3.9 }),
  part("L1", { kind: "molded", pkg: "IND-4x4", lengthMm: 4, widthMm: 4, cls: "inductor" }),
  part("J1", { mount: "THT", kind: "connector", pkg: "HDR-1x10", pins: 10, pitchMm: 2.54, lengthMm: 25, widthMm: 2.5 }),
];
const DNP = [part("R99")];
const PROCESSES: SolderProcessKey[] = ["ROHS", "NON_ROHS"];
const K = pasteWeightRatio("NON_ROHS");

describe("the alloy of each process, as knowledge", () => {
  it("is the alloy the process is named with, for every process", () => {
    for (const p of PROCESSES) expect(SOLDER_ALLOYS[p].alloy).toBe(SOLDER_PROCESSES[p].pasteAlloy);
    expect(SOLDER_PROCESSES.NON_ROHS.barAlloy).toBe(SOLDER_ALLOYS.NON_ROHS.alloy);
  });

  it("melts where the oven profile of that process says it does", () => {
    const within = (c: number, [lo, hi]: [number, number]) => c >= lo && c <= hi;
    expect(within(ASSEMBLY.smt.profile.liquidusC, SOLDER_ALLOYS.ROHS.meltsC)).toBe(true);
    expect(within(ASSEMBLY.smt.profileLeaded.liquidusC, SOLDER_ALLOYS.NON_ROHS.meltsC)).toBe(true);
  });

  it("gives a wet density close to the plant's own for lead-free paste, so the arithmetic can carry the ratio", () => {
    const worked = wetPasteDensity(SOLDER_ALLOYS.ROHS);
    expect(Math.abs(worked - ASSEMBLY.paste.densityGPerCm3) / ASSEMBLY.paste.densityGPerCm3).toBeLessThan(0.03);
  });

  it("makes leaded paste and leaded bar heavier by the alloys' densities, and leaves lead-free as it was", () => {
    expect(pasteWeightRatio("ROHS")).toBe(1);
    expect(barWeightRatio("ROHS")).toBe(1);
    expect(K).toBeCloseTo(wetPasteDensity(SOLDER_ALLOYS.NON_ROHS) / wetPasteDensity(SOLDER_ALLOYS.ROHS), 12);
    expect(K).toBeGreaterThan(1.05);
    expect(K).toBeLessThan(1.2);
    expect(barWeightRatio("NON_ROHS")).toBeCloseTo(SOLDER_ALLOYS.NON_ROHS.densityGPerCm3 / SOLDER_ALLOYS.ROHS.densityGPerCm3, 12);
    expect(pasteDensity("ROHS")).toBe(ASSEMBLY.paste.densityGPerCm3);
    expect(pasteDensity("NON_ROHS")).toBeCloseTo(ASSEMBLY.paste.densityGPerCm3 * K, 12);
  });

  it("claims a price only for the alloy that has one on file", () => {
    expect(SOLDER_ALLOYS.ROHS.priceNote).toBeNull();
    expect(SOLDER_ALLOYS.NON_ROHS.priceNote).toMatch(/No leaded price on file/);
    expect(pasteRate("ROHS", DEFAULT_RATES)).toEqual({ inrPerKg: DEFAULT_RATES.pastePerKg, note: null });
    // No leaded rate is invented: the rate on file, and the words that say whose rate it is.
    expect(pasteRate("NON_ROHS", DEFAULT_RATES)).toEqual({ inrPerKg: DEFAULT_RATES.pastePerKg, note: SOLDER_ALLOYS.NON_ROHS.priceNote });
  });
});

describe("paste on one board", () => {
  const leadFree = estimatePaste(BOARD, null, undefined, DNP);
  const leaded = estimatePaste(BOARD, null, undefined, DNP, "NON_ROHS");

  it("is the same deposit, weighed as the leaded alloy: grams × the alloys' weight ratio, side by side", () => {
    expect(leaded.gramsPerBoard).toBeCloseTo(leadFree.gramsPerBoard * K, 9);
    expect(leaded.sides.map((s) => s.side)).toEqual(["TOP", "BOTTOM"]);
    leaded.sides.forEach((s, i) => {
      expect(s.grams).toBeCloseTo(leadFree.sides[i].grams * K, 9);
      expect(s.heavyExtraG).toBeCloseTo(leadFree.sides[i].heavyExtraG * K, 9);
      // The stencil does not change: the same apertures, the same volume.
      expect([s.apertures, s.areaMm2, s.stencilUm, s.volumeMm3]).toEqual([leadFree.sides[i].apertures, leadFree.sides[i].areaMm2, leadFree.sides[i].stencilUm, leadFree.sides[i].volumeMm3]);
    });
  });

  it("says which alloy and which density it was weighed at", () => {
    expect(leadFree).toMatchObject({ process: "ROHS", alloy: "SAC305", densityGPerCm3: ASSEMBLY.paste.densityGPerCm3 });
    expect(leaded).toMatchObject({ process: "NON_ROHS", alloy: "Sn63Pb37" });
    expect(leaded.densityGPerCm3).toBeCloseTo(ASSEMBLY.paste.densityGPerCm3 * K, 12);
  });

  it("leaves a lead-free job's figures exactly as they were", () => {
    expect(estimatePaste(BOARD, null, undefined, DNP, "ROHS")).toEqual(leadFree);
    expect(leadFree.sides[0].volumeMm3).toBeGreaterThan(0);
    // Volume × the plant's own density, to the rounding of the volume shown.
    expect(leadFree.sides[0].grams).toBeCloseTo((leadFree.sides[0].volumeMm3 * ASSEMBLY.paste.densityGPerCm3) / 1000, 4);
  });

  it("weighs a measured paste layer and the pads of unplaced parts as the same alloy", () => {
    const fab = { paste: { top: { apertures: 400, areaMm2: 300, source: "paste-layer" as const }, bottom: null }, holes: null };
    expect(estimatePaste(BOARD, fab, undefined, [], "NON_ROHS").sides[0].grams).toBeCloseTo(estimatePaste(BOARD, fab).sides[0].grams * K, 9);
    expect(dnpPasteGrams(DNP, undefined, "NON_ROHS")).toBeCloseTo(dnpPasteGrams(DNP) * K, 12);
  });

  it("shares a leaded board's paste out by package to the leaded figure", () => {
    const rows = pasteByPackage([...BOARD, ...DNP], leaded);
    expect(rows.reduce((s, r) => s + r.grams, 0)).toBeCloseTo(leaded.gramsPerBoard, 9);
  });
});

describe("paste for a lot", () => {
  const leadFree = estimatePaste(BOARD, null);
  const leaded = estimatePaste(BOARD, null, undefined, [], "NON_ROHS");
  const shifts = { TOP: 0.4, BOTTOM: 0.3 };

  it("is heavier in every figure: the boards' paste, the wipes and the bead on each stencil", () => {
    const [a, b] = [pasteForLot(leadFree, 400, shifts, 6500), pasteForLot(leaded, 400, shifts, 6500)];
    for (const k of ["printedG", "wipeG", "beadG", "allowanceG", "issueG", "cost"] as const) expect(b[k]).toBeCloseTo(a[k] * K, 6);
    expect(b.stencils).toEqual([
      { side: "TOP", shifts: 1, beadG: beadGrams("NON_ROHS") },
      { side: "BOTTOM", shifts: 1, beadG: beadGrams("NON_ROHS") },
    ]);
    expect(beadGrams("ROHS")).toBe(ASSEMBLY.paste.beadGPerSidePerShift);
    expect(beadGrams("NON_ROHS")).toBeCloseTo(ASSEMBLY.paste.beadGPerSidePerShift * K, 9);
    expect(b).toMatchObject({ process: "NON_ROHS", alloy: "Sn63Pb37" });
    expect(a).toMatchObject({ process: "ROHS", alloy: "SAC305" });
  });

  it("still adds up: a board × the boards + the stencil allowance = the issue, in whole jars", () => {
    for (const qty of [50, 400, 5000]) {
      const l = pasteForLot(leaded, qty, shifts, 6500);
      expect(l.printedG).toBeCloseTo(leaded.gramsPerBoard * qty, 9);
      expect(l.allowanceG).toBeCloseTo(l.wipeG + l.beadG, 9);
      expect(l.issueG).toBeCloseTo(l.printedG + l.allowanceG, 9);
      expect(l.jars).toBe(Math.ceil(l.issueG / ASSEMBLY.paste.jarG));
    }
  });

  it("can take a jar more than the same lot in lead-free paste", () => {
    // A lot whose lead-free issue is just under a jar: 480 g against the jar on file.
    const target = ASSEMBLY.paste.jarG - 20;
    const perBoard = leadFree.gramsPerBoard * (1 + ASSEMBLY.paste.wipeLossPct / 100);
    const qty = Math.floor((target - 2 * ASSEMBLY.paste.beadGPerSidePerShift) / perBoard);
    expect(qty).toBeGreaterThan(0);
    expect(pasteForLot(leadFree, qty, shifts, 6500).jars).toBe(1);
    expect(pasteForLot(leaded, qty, shifts, 6500).jars).toBe(2);
  });

  it("names the bead it used", () => {
    expect(allowanceNote(pasteForLot(leadFree, 400, shifts, 6500))).toBe(`${ASSEMBLY.paste.beadGPerSidePerShift} g bead × 2 stencils + ${ASSEMBLY.paste.wipeLossPct} % wipes`);
    expect(allowanceNote(pasteForLot(leaded, 400, shifts, 6500))).toBe(`${Math.round(ASSEMBLY.paste.beadGPerSidePerShift * K)} g bead × 2 stencils + ${ASSEMBLY.paste.wipeLossPct} % wipes`);
    expect(allowanceNote(pasteForLot(leaded, 50_000, { TOP: 2.4, BOTTOM: 0.6 }, 6500))).toBe(`${Math.round(ASSEMBLY.paste.beadGPerSidePerShift * K)} g bead × 4 stencil-shifts + ${ASSEMBLY.paste.wipeLossPct} % wipes`);
  });
});

describe("bar solder for a lot", () => {
  it("fills the same joints with a heavier alloy", () => {
    const [a, b] = [solderForLot(120, 500), solderForLot(120, 500, undefined, "NON_ROHS")];
    expect(a.perBoardG).toBeCloseTo(120 * ASSEMBLY.solder.gPerThtJoint, 12);
    expect(b.perBoardG).toBeCloseTo(a.perBoardG * barWeightRatio("NON_ROHS"), 12);
    expect(b.lotG).toBeCloseTo(a.lotG * barWeightRatio("NON_ROHS"), 9);
    expect(b.lotG).toBeCloseTo(b.perBoardG * 500 * (1 + ASSEMBLY.solder.drossPct / 100), 9);
  });

  it("is costed at the bar rate on file, and says so when that is not the leaded one", () => {
    const [a, b] = [solderForLot(120, 500), solderForLot(120, 500, undefined, "NON_ROHS")];
    expect(a.cost).toBeCloseTo((a.lotG / 1000) * ASSEMBLY.solder.barInrPerKg, 9);
    expect(b.cost).toBeCloseTo((b.lotG / 1000) * ASSEMBLY.solder.barInrPerKg, 9);
    expect(a.priceNote).toBeNull();
    expect(b.priceNote).toBe(SOLDER_ALLOYS.NON_ROHS.priceNote);
  });
});

describe("the consumables rows", () => {
  const rows = (process: SolderProcessKey | undefined, qty = 400) => {
    const est = estimatePaste(BOARD, null, undefined, [], process);
    const lot = pasteForLot(est, qty, { TOP: 0.4, BOTTOM: 0.3 }, pasteRate(process ?? "ROHS", DEFAULT_RATES).inrPerKg);
    const out = consumablesForLot({ qty, process, boardAreaCm2: 96, paste: { perBoardG: est.gramsPerBoard, lot }, solder: solderForLot(10, qty, undefined, process), wave: true, sides: 2, boardsPerPanel: 4, coating: false, masked: 0, boxed: false });
    return { est, lot, out, row: (key: string) => out.find((c) => c.key === key)! };
  };

  it("name the alloy of the job's process on the paste and the bar", () => {
    const leaded = rows("NON_ROHS");
    expect(leaded.row("paste").label).toBe("Solder paste (Sn63Pb37) on the boards");
    expect(leaded.row(PASTE_ALLOWANCE_KEY).label).toBe("Solder paste (Sn63Pb37), stencil allowance");
    expect(leaded.row("solder").label).toBe("Bar solder (Sn63Pb37)");
    const leadFree = rows("ROHS");
    expect(leadFree.row("paste").label).toBe("Solder paste (SAC305) on the boards");
    expect(leadFree.row("solder").label).toBe(`Bar solder (${SOLDER_PROCESSES.ROHS.barAlloy})`);
    // Nothing said about the process: lead-free, as before.
    expect(rows(undefined).out).toEqual(leadFree.out);
  });

  it("carry the leaded grams, and each row still adds up", () => {
    const [a, b] = [rows("ROHS"), rows("NON_ROHS")];
    expect(b.row("paste").perBoard).toBeCloseTo(a.row("paste").perBoard! * K, 9);
    expect(b.row("paste").lot).toBeCloseTo(b.est.gramsPerBoard * 400, 9);
    expect(b.row(PASTE_ALLOWANCE_KEY).perBoard).toBeNull();
    expect(b.row("paste").lot + b.row(PASTE_ALLOWANCE_KEY).lot).toBeCloseTo(b.lot.issueG, 9);
    expect(b.row("paste").cost! + b.row(PASTE_ALLOWANCE_KEY).cost!).toBeCloseTo(b.lot.cost, 6);
    expect(b.row("solder").lot).toBeCloseTo(a.row("solder").lot * barWeightRatio("NON_ROHS"), 9);
  });

  it("say the cost is at the lead-free rate when no leaded price is on file, and say nothing of it on a lead-free job", () => {
    const leaded = rows("NON_ROHS");
    expect(leaded.row("paste").note).toContain(SOLDER_ALLOYS.NON_ROHS.priceNote!);
    expect(leaded.row("solder").note).toContain(SOLDER_ALLOYS.NON_ROHS.priceNote!);
    expect(rows("ROHS").out.map((c) => c.note).join(" ")).not.toMatch(/price on file/);
  });
});

describe("the printing rows of the quote", () => {
  const steps = (process: SolderProcessKey): ProcessStepIn[] => {
    const est = estimatePaste(BOARD, null, undefined, [], process);
    return est.sides.map((s) => ({ key: `print-${s.side.toLowerCase()}`, stage: "smt" as const, title: `Print, ${s.side.toLowerCase()}`, side: s.side, refs: s.placements, line: "L1", pasteGrams: s.grams }));
  };
  const lines = [{ code: "L1", capacityCph: 30_000 }];
  const leadFree = processCosts(steps("ROHS"), lines, DEFAULT_RATES);
  const leaded = processCosts(steps("NON_ROHS"), lines, DEFAULT_RATES, { process: "NON_ROHS" });

  it("cost the leaded grams and the leaded stencil load, at the rate on file", () => {
    leaded.steps.forEach((s, i) => {
      expect(s.perBoard).toBeCloseTo(leadFree.steps[i].perBoard * K, 9);
      expect(s.perLot).toBeCloseTo(leadFree.steps[i].perLot * K, 9);
      expect(s.perLot).toBeCloseTo((beadGrams("NON_ROHS") / 1000) * DEFAULT_RATES.pastePerKg, 9);
    });
  });

  it("name the alloy, and say whose rate it is when there is no leaded one", () => {
    expect(leaded.steps[0].note).toMatch(/g of Sn63Pb37 paste a board/);
    expect(leaded.steps[0].note).toContain(SOLDER_ALLOYS.NON_ROHS.priceNote!);
    expect(leadFree.steps[0].note).toMatch(/g of SAC305 paste a board/);
    expect(leadFree.steps[0].note).not.toMatch(/price on file/);
  });

  it("leave a lead-free job's rows as they were, with nothing put down to the process", () => {
    expect(processCosts(steps("ROHS"), lines, DEFAULT_RATES, { process: "ROHS" })).toEqual(leadFree);
    expect(leadFree.steps.every((s) => s.jobExtra === undefined && s.byJob === undefined)).toBe(true);
    expect(leadFree.steps[0].perBoard).toBeCloseTo(((steps("ROHS")[0].pasteGrams! * (1 + ASSEMBLY.paste.wipeLossPct / 100)) / 1000) * DEFAULT_RATES.pastePerKg, 12);
    expect(leadFree.steps[0].perLot).toBeCloseTo((ASSEMBLY.paste.beadGPerSidePerShift / 1000) * DEFAULT_RATES.pastePerKg, 12);
  });

  it("carry what the leaded alloy costs over lead-free: exactly the difference of the two quotes' printing rows", () => {
    leaded.steps.forEach((s, i) => {
      expect(s.jobExtra!.perBoard).toBeCloseTo(s.perBoard - leadFree.steps[i].perBoard, 9);
      expect(s.jobExtra!.perLot).toBeCloseTo(s.perLot - leadFree.steps[i].perLot, 9);
      expect(s.jobExtra!.label).toBe("Leaded paste (Sn63Pb37), over lead-free");
    });
  });

  it("add up to the lot's paste as stores issue it, when each stencil is on the printer for one shift", () => {
    const qty = 400;
    const est = estimatePaste(BOARD, null, undefined, [], "NON_ROHS");
    const lot = pasteForLot(est, qty, { TOP: 0.4, BOTTOM: 0.3 }, pasteRate("NON_ROHS", DEFAULT_RATES).inrPerKg);
    const q = quoteForQty({ qty, board: null, components: { perBoard: 0, moqExcess: 0, unpriced: 0 }, box: null }, leaded, DEFAULT_RATES);
    const printing = q.rows.filter((r) => r.key.startsWith("p:print-")).reduce((s, r) => s + r.perBoard, 0);
    expect(printing * qty).toBeCloseTo(lot.cost, 6);
  });
});

describe("the same alloy on the route, the line sheet and the stores rows", () => {
  const machines = [{ type: "STENCIL_PRINTER", vendor: "Acme", model: "P1" }, { type: "PICK_AND_PLACE", vendor: "Acme", model: "M1" }, { type: "REFLOW_OVEN", vendor: "Acme", model: "O1" }];
  const LINES: RouteLine[] = [
    { code: "A1", name: "SMT A1", type: "SMT", capability: { minChip: "0201", minPitchMm: 0.3, bga: true, doubleSided: true, maxBoardMm: [400, 300], leaded: true }, capacityCph: 40_000, machines },
    { code: "T1", name: "Through-hole T1", type: "THT", capability: { wave: true, leaded: true }, machines: [{ type: "WAVE_SOLDER", vendor: "Acme", model: "W1" }] },
  ];
  const rp = (refDes: string, over: Partial<RoutePart> = {}): RoutePart => ({ refDes, side: "TOP", mount: "SMD", pkg: "0603", family: "CHIP", pitchMm: null, category: "resistor", msl: null, dnp: false, ...over });
  const route = buildRoute({
    parts: [...Array.from({ length: 30 }, (_, i) => rp(`R${i + 1}`)), rp("J1", { mount: "THT", pkg: "Header", family: "HEADER", category: "connector" })],
    board: { layers: 2, finish: "HASL", widthMm: 120, heightMm: 80 },
    stage: "NPI",
    buildQty: 100,
    lines: LINES,
    job: { leaded: true, class3: false, manualOps: [] },
  });

  it("is one name: what the printer is told to load is what stores are told to issue", () => {
    const alloy = SOLDER_ALLOYS.NON_ROHS.alloy;
    const text = (key: string) => {
      const s = route.find((x) => x.key === key)!;
      return [s.why, ...s.checks].join(" ");
    };
    expect(text("print-top")).toContain(alloy);
    expect(text("wave")).toContain(alloy);

    const est = estimatePaste(BOARD, null, undefined, [], "NON_ROHS");
    const sheet = smtLineSheet({
      qty: 100,
      parts: BOARD,
      paste: est.sides,
      panel: panelise(120, 80),
      passes: [{ side: "TOP", secondsPerBoard: 30, setupHours: 1.5 }],
      line: { code: "A1", name: "SMT A1", capacityCph: 40_000, feederSlots: 60, hasSpi: false, hasAoi: false, hasXray: false },
      feeders: null,
      moistureSensitive: 0,
      board: { layers: 2, thicknessMm: 1.6 },
      leaded: true,
    });
    const printer = sheet.sides[0].stations.find((s) => s.key === "print")!;
    expect(printer.settings.join(" ")).toContain(alloy);

    const lot = pasteForLot(est, 100, 1, DEFAULT_RATES.pastePerKg);
    const stores = consumablesForLot({ qty: 100, process: "NON_ROHS", boardAreaCm2: 96, paste: { perBoardG: est.gramsPerBoard, lot }, solder: solderForLot(10, 100, undefined, "NON_ROHS"), wave: true, sides: 2, boardsPerPanel: 4, coating: false, masked: 0, boxed: false });
    for (const key of ["paste", PASTE_ALLOWANCE_KEY, "solder"]) expect(stores.find((c) => c.key === key)!.label).toContain(alloy);
    expect(est.alloy).toBe(alloy);
    expect(lot.alloy).toBe(alloy);
  });
});
