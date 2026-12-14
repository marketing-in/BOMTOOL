import "server-only";
import { db } from "@/lib/db";
import { getBuild } from "@/server/build";
import { countDnp, countJoints } from "@/lib/feasibility/joints";
import { ASSEMBLY } from "@/data/assembly";
import { dnpPasteGrams, pasteByPackage, pasteForLot, pasteRate, solderForLot, unplacedPaste } from "@/lib/feasibility/paste";
import { SOLDER_ALLOYS } from "@/knowledge/solder-alloys";
import { panelise } from "@/lib/feasibility/panel";
import { smtLineSheet } from "@/lib/feasibility/smt-line";
import { consumablesForLot, maskedParts } from "@/lib/feasibility/consumables";
import { analyseExpenses } from "@/lib/costing/expenses";
import { handStage, planCapacity } from "@/lib/feasibility/capacity";
import { feederSetups, lineFits, type JobNeeds } from "@/lib/ops/planning";
import { effectiveCapability } from "@/lib/ops/machines";
import { smallestChip as smallestChipOf } from "@/lib/ops/chip-size";
import { measuredCph, smtSecondsPerSide } from "@/lib/ops/line-time";

/**
 * The figures of one build (Phase 15) for one BoM revision at one quantity: joints, paste, shifts and cost gathered
 * from the build's costing, the process route and our lines. The nine sign-off gates that judged them were removed on
 * 1 Dec 2026 (Phase 54): each step of the BoM shows its own checks.
 */

export async function getFeasibility(revisionId: string, wantQty?: number) {
  const [b, lines] = await Promise.all([
    getBuild(revisionId),
    db.line.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" }, include: { machines: true } }),
  ]);
  if (!b) return null;

  const qty = wantQty && b.quantities.includes(wantQty) ? wantQty : b.refQty;
  const quote = b.quotes.find((q) => q.qty === qty) ?? b.quotes[0];
  const route = b.viewer.route;
  const step = (key: string) => route.find((s) => s.key === key) ?? null;
  const parts = b.assembly.parts;
  const joints = countJoints(parts);
  const dnp = countDnp(b.assembly.dnp);
  // The plant's pin count takes the do-not-populate parts with it; the joints we solder and inspect do not.
  const dnpPins = ASSEMBLY.dnp.inPinCount ? dnp.weighted : 0;
  const pinCount = joints.weighted + dnpPins;
  const panel = panelise(b.board.facts.widthMm, b.board.facts.heightMm);
  const smt = parts.filter((p) => p.mount === "SMT");

  // ── Lines
  const lineByCode = new Map(lines.map((l) => [l.code, l]));
  // A chip's size by its package name, else by its body when that is evidence (src/lib/ops/chip-size.ts, D-32): every
  // size of the one chip order, 1812 and 2010 included.
  const smallestChip = smallestChipOf(smt);
  const needs: JobNeeds = {
    smallestChip,
    finestPitchMm: joints.finestPitchMm,
    hasBga: smt.some((p) => p.kind === "array"),
    boardMm: [b.board.facts.widthMm, b.board.facts.heightMm],
    doubleSided: joints.smt.TOP.placements > 0 && joints.smt.BOTTOM.placements > 0,
    hasTht: joints.tht.parts > 0,
    smdLines: smt.length,
    leaded: b.job.now.leaded,
    class3: b.job.now.class3,
  };
  const smtLines = lines.filter((l) => l.type === "SMT" || l.type === "MIXED");
  const fits = smtLines.map((l) => ({ l, fit: lineFits(l.type, effectiveCapability(l), needs) }));
  const placeSteps = route.filter((s) => s.key.startsWith("place-"));
  const smtLine = lineByCode.get(placeSteps[0]?.where?.line ?? "") ?? fits.find((x) => x.fit.ok)?.l ?? null;
  const viewerByRef = new Map(b.viewer.parts.map((p) => [p.refDes, p]));
  const uniqueSmd = new Map<string, { wide: boolean }>();
  for (const p of smt) {
    const v = viewerByRef.get(p.refDes);
    uniqueSmd.set(v?.partId ?? v?.mpn ?? `${p.pkg}:${v?.value ?? p.refDes}`, { wide: Math.max(p.lengthMm, p.widthMm) > 8 });
  }
  const feeders = smt.length ? feederSetups([...uniqueSmd.values()], smtLine?.feederSlots ?? null) : null;

  // ── Capacity
  // Placement seconds a side on the line the route planned: the rule step 4 times every line by, with the rate the
  // plant measured on that line when it has one (src/lib/ops/line-time.ts) — so this lot has one line time on that
  // line in step 4 and in step 7 (fix workbook D-19). No line on file: the quote's own seconds.
  const placeSeconds = (s: (typeof placeSteps)[number]) => {
    const line = lineByCode.get(s.where?.line ?? "");
    if (line) return smtSecondsPerSide(s.refs.length, { capacityCph: line.capacityCph, actualCph: measuredCph(line.machines) }, b.rates);
    return b.process.steps.find((p) => p.key === s.key)?.seconds ?? b.rates.smtMinCycleSec;
  };
  const thtLine = lines.find((l) => l.type === "THT" || l.type === "MIXED") ?? null;
  const boxLine = lines.find((l) => l.type === "BOX_BUILD") ?? null;
  const coat = step("coat");
  const masked = coat ? maskedParts(parts) : [];
  const capacity = planCapacity({
    qty,
    smt: placeSteps.map((s) => ({
      side: s.side ?? "TOP",
      line: s.where?.line ?? null,
      placements: s.refs.length,
      secondsPerBoard: placeSeconds(s),
      setupHours: b.rates.smtSetupHoursPerSide,
      shiftsPerDay: lineByCode.get(s.where?.line ?? "")?.shiftsPerDay ?? 2,
    })),
    tht: joints.tht.parts || joints.pressFit.parts ? { parts: joints.tht.parts, joints: joints.tht.joints, selective: !!step("selective"), pressFitParts: joints.pressFit.parts, line: thtLine?.code ?? null, shiftsPerDay: thtLine?.shiftsPerDay ?? 2 } : null,
    coating: !!coat,
    maskParts: masked.length,
    test: { nets: joints.inspection.probeNets, ict: !!step("ict"), program: !!step("program"), line: thtLine?.code ?? null, shiftsPerDay: thtLine?.shiftsPerDay ?? 2 },
    box: b.box.chosen ? { minutesPerUnit: b.rates.boxBuildMinutes, line: boxLine?.code ?? null, shiftsPerDay: boxLine?.shiftsPerDay ?? 1 } : null,
    // Hand work the BoM's process, class and manual operations add (Phase 85, fix workbook RC-12): in the lot's hours.
    hand: handStage(b.process.steps, { line: thtLine?.code ?? boxLine?.code ?? null, shiftsPerDay: thtLine?.shiftsPerDay ?? boxLine?.shiftsPerDay ?? 2 }),
  });
  const smtHas = (type: string) => !!smtLine && smtLine.machines.some((m) => m.type === type);
  const smtSheet = placeSteps.length
    ? smtLineSheet({
        qty,
        parts,
        paste: b.paste.sides,
        panel,
        passes: placeSteps.map((s) => ({ side: s.side ?? "TOP", secondsPerBoard: placeSeconds(s), setupHours: b.rates.smtSetupHoursPerSide })),
        line: smtLine ? { code: smtLine.code, name: smtLine.name, capacityCph: smtLine.capacityCph, feederSlots: smtLine.feederSlots, hasSpi: smtHas("SPI"), hasAoi: smtHas("AOI"), hasXray: smtHas("XRAY") } : null,
        feeders,
        moistureSensitive: step("kitting")?.refs.length ?? 0,
        board: { layers: b.board.facts.layers, thicknessMm: b.board.facts.thicknessMm, thicknessAssumed: b.board.facts.said?.thicknessMm.by === "assumed" },
        leaded: b.job.now.leaded,
      })
    : null;
  // Each side's stencil is on the printer for that side's shifts only.
  const shiftsOf = (side: "top" | "bottom") => capacity.stages.find((s) => s.key === `smt-${side}`)?.shifts ?? 0;
  // The paste and the bar of the job's own alloy (fix workbook RC-12): the build weighed the paste for its process,
  // and the lot, the bar, the consumables and their cost follow it.
  const solderProcess = b.job.now.process;
  // What the joints, pins and paste rest on (Phase 87, P1·8): the BoM designators the placements give. Paste worked
  // out from the placed parts gets an allowance of its own for the rest, so the lot's paste is not short by them.
  const placed = b.viewer.placedOfBom ?? null;
  const unplaced = unplacedPaste(b.paste, placed);
  const pasteLot = pasteForLot(b.paste, qty, { TOP: shiftsOf("top"), BOTTOM: shiftsOf("bottom") }, pasteRate(solderProcess, b.rates).inrPerKg, undefined, unplaced.gramsPerBoard);
  const solderLot = solderForLot(joints.tht.joints, qty, undefined, solderProcess);

  const pastePerBoard = quote.rows.filter((r) => r.key.startsWith("p:print-")).reduce((sum, r) => sum + r.perBoard, 0);

  return {
    revisionId,
    title: b.title,
    product: b.product,
    qty,
    quantities: b.quantities,
    build: b,
    quote,
    joints,
    paste: b.paste,
    /** The alloy the paste and the bar of this job are weighed and costed as: name, wet density used, and what to say beside a cost when no price of this alloy is on file. */
    solderAlloy: { process: solderProcess, paste: b.paste.alloy, pasteDensityGPerCm3: b.paste.densityGPerCm3, meltsC: SOLDER_ALLOYS[solderProcess].meltsC, priceNote: SOLDER_ALLOYS[solderProcess].priceNote },
    pasteLot,
    /** BoM designators placed (src/lib/board/placement-counts.ts): null when the layout is the BoM's own (no placements). */
    placed,
    /** Paste a board for the BoM designators no placement gives, and what it was worked out from. */
    unplaced,
    pasteByPackage: pasteByPackage(ASSEMBLY.dnp.inPaste ? [...parts, ...b.assembly.dnp] : parts, b.paste),
    pinCount,
    solderLot,
    // The pads of do-not-populate parts on a side that is printed: a side with only such pads is not printed at all.
    dnp: { ...dnp, pasteG: dnpPasteGrams(b.assembly.dnp.filter((p) => b.paste.sides.some((s) => s.side === p.side)), undefined, solderProcess), counted: ASSEMBLY.dnp.inPinCount, printed: ASSEMBLY.dnp.inPaste },
    panel,
    smtSheet,
    panels: Math.ceil(qty / panel.boards),
    masked: masked.map((p) => p.refDes),
    coating: !!coat,
    consumables: consumablesForLot({
      qty,
      process: solderProcess,
      boardAreaCm2: (b.board.facts.widthMm * b.board.facts.heightMm) / 100,
      paste: b.paste.sides.length ? { perBoardG: b.paste.gramsPerBoard, lot: pasteLot, unplaced: unplaced.designators } : null,
      solder: joints.tht.joints ? solderLot : null,
      wave: joints.tht.parts > 0,
      sides: b.paste.sides.length,
      boardsPerPanel: panel.boards,
      coating: !!coat,
      masked: masked.length,
      boxed: !!b.box.chosen,
    }),
    smtLine: smtLine ? { code: smtLine.code, name: smtLine.name, shiftsPerDay: smtLine.shiftsPerDay } : null,
    /** What we spend against what we charge, at every quoted quantity. */
    expenses: b.quotes.map((q) => analyseExpenses(q, { chargeMoqExcess: b.rates.chargeMoqExcess, solderLot: solderForLot(joints.tht.joints, q.qty, undefined, solderProcess).cost })),
    holes: b.viewer.board.fab?.holes ?? null,
    capacity,
    /** Solder paste in the assembly cost of one board. */
    pastePerBoard,
    /** Days before the material is in: the longest lead on order. */
    materialLeadDays: Math.max(0, b.leadDays - 7),
  };
}

export type Feasibility = NonNullable<Awaited<ReturnType<typeof getFeasibility>>>;
