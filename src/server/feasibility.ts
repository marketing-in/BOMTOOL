import "server-only";
import { db } from "@/lib/db";
import { getBuild } from "@/server/build";
import { countDnp, countJoints } from "@/lib/feasibility/joints";
import { ASSEMBLY } from "@/data/assembly";
import { dnpPasteGrams, pasteByPackage, pasteForLot, solderForLot } from "@/lib/feasibility/paste";
import { panelise } from "@/lib/feasibility/panel";
import { smtLineSheet } from "@/lib/feasibility/smt-line";
import { consumablesForLot, maskedParts } from "@/lib/feasibility/consumables";
import { analyseExpenses } from "@/lib/costing/expenses";
import { planCapacity } from "@/lib/feasibility/capacity";
import { feederSetups, lineFits, type JobNeeds } from "@/lib/ops/planning";
import { effectiveCapability } from "@/lib/ops/machines";

/**
 * The figures of one build (Phase 15) for one BoM revision at one quantity: joints, paste, shifts and cost gathered
 * from the build's costing, the process route and our lines. The nine sign-off gates that judged them were removed on
 * 1 Dec 2026 (Phase 54): each step of the BoM shows its own checks.
 */

const CHIPS = ["01005", "0201", "0402", "0603", "0805", "1206", "1210", "2512"];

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
  const chipNames = smt.filter((p) => p.kind === "chip" && p.pkg).map((p) => CHIPS.find((c) => new RegExp(`(^|[^0-9])${c}([^0-9]|$)`).test(p.pkg!))).filter((x): x is string => !!x);
  const smallestChip = [...chipNames].sort((x, y) => CHIPS.indexOf(x) - CHIPS.indexOf(y))[0] ?? null;
  const needs: JobNeeds = {
    smallestChip,
    finestPitchMm: joints.finestPitchMm,
    hasBga: smt.some((p) => p.kind === "array"),
    boardMm: [b.board.facts.widthMm, b.board.facts.heightMm],
    doubleSided: joints.smt.TOP.placements > 0 && joints.smt.BOTTOM.placements > 0,
    hasTht: joints.tht.parts > 0,
    smdLines: smt.length,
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
      secondsPerBoard: b.process.steps.find((p) => p.key === s.key)?.seconds ?? b.rates.smtMinCycleSec,
      setupHours: b.rates.smtSetupHoursPerSide,
      shiftsPerDay: lineByCode.get(s.where?.line ?? "")?.shiftsPerDay ?? 2,
    })),
    tht: joints.tht.parts || joints.pressFit.parts ? { parts: joints.tht.parts, joints: joints.tht.joints, selective: !!step("selective"), pressFitParts: joints.pressFit.parts, line: thtLine?.code ?? null, shiftsPerDay: thtLine?.shiftsPerDay ?? 2 } : null,
    coating: !!coat,
    maskParts: masked.length,
    test: { nets: joints.inspection.probeNets, ict: !!step("ict"), program: !!step("program"), line: thtLine?.code ?? null, shiftsPerDay: thtLine?.shiftsPerDay ?? 2 },
    box: b.box.chosen ? { minutesPerUnit: b.rates.boxBuildMinutes, line: boxLine?.code ?? null, shiftsPerDay: boxLine?.shiftsPerDay ?? 1 } : null,
  });
  const smtHas = (type: string) => !!smtLine && smtLine.machines.some((m) => m.type === type);
  const smtSheet = placeSteps.length
    ? smtLineSheet({
        qty,
        parts,
        paste: b.paste.sides,
        panel,
        passes: placeSteps.map((s) => ({ side: s.side ?? "TOP", secondsPerBoard: b.process.steps.find((p) => p.key === s.key)?.seconds ?? b.rates.smtMinCycleSec, setupHours: b.rates.smtSetupHoursPerSide })),
        line: smtLine ? { code: smtLine.code, name: smtLine.name, capacityCph: smtLine.capacityCph, feederSlots: smtLine.feederSlots, hasSpi: smtHas("SPI"), hasAoi: smtHas("AOI"), hasXray: smtHas("XRAY") } : null,
        feeders,
        moistureSensitive: step("kitting")?.refs.length ?? 0,
        board: { layers: b.board.facts.layers, thicknessMm: b.board.facts.thicknessMm },
      })
    : null;
  const smtShifts = capacity.stages.filter((s) => s.key.startsWith("smt-")).reduce((s, x) => s + x.shifts, 0);
  const pasteLot = pasteForLot(b.paste, qty, smtShifts, b.rates.pastePerKg);
  const solderLot = solderForLot(joints.tht.joints, qty);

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
    pasteLot,
    pasteByPackage: pasteByPackage(ASSEMBLY.dnp.inPaste ? [...parts, ...b.assembly.dnp] : parts, b.paste),
    pinCount,
    solderLot,
    dnp: { ...dnp, pasteG: dnpPasteGrams(b.assembly.dnp), counted: ASSEMBLY.dnp.inPinCount, printed: ASSEMBLY.dnp.inPaste },
    panel,
    smtSheet,
    panels: Math.ceil(qty / panel.boards),
    masked: masked.map((p) => p.refDes),
    coating: !!coat,
    consumables: consumablesForLot({
      qty,
      boardAreaCm2: (b.board.facts.widthMm * b.board.facts.heightMm) / 100,
      paste: b.paste.sides.length ? { perBoardG: b.paste.gramsPerBoard, issueG: pasteLot.issueG, cost: pasteLot.cost, jars: pasteLot.jars } : null,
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
    expenses: b.quotes.map((q) => analyseExpenses(q, { chargeMoqExcess: b.rates.chargeMoqExcess, solderLot: solderForLot(joints.tht.joints, q.qty).cost })),
    holes: b.viewer.board.fab?.holes ?? null,
    capacity,
    /** Solder paste in the assembly cost of one board. */
    pastePerBoard,
    /** Days before the material is in: the longest lead on order. */
    materialLeadDays: Math.max(0, b.leadDays - 7),
  };
}

export type Feasibility = NonNullable<Awaited<ReturnType<typeof getFeasibility>>>;
