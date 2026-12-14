import { describe, expect, it } from "vitest";
import { ASSEMBLY } from "@/data/assembly";
import type { AsmPart } from "@/lib/feasibility/joints";
import { estimatePaste, pasteForLot, unplacedPaste, type FabMeasure } from "@/lib/feasibility/paste";
import { consumablesForLot, PASTE_ALLOWANCE_KEY, PASTE_UNPLACED_KEY } from "@/lib/feasibility/consumables";
import { consumableNeeds } from "@/lib/validation/consumables";
import { pasteSum } from "@/components/feasibility/paste-sum";

/**
 * Phase 87, P1·8: a board read off its Gerbers alone placed some of its parts, and the paste worked out from them was
 * ordered short. The paste for the designators no placement gives is now its own figure in the lot. Every board, part
 * and lot here is made up.
 */

const part = (refDes: string, o: Partial<AsmPart> = {}): AsmPart => ({ refDes, side: "TOP", mount: "SMT", kind: "chip", pkg: "0603", pins: 2, pitchMm: 1.2, lengthMm: 1.6, widthMm: 0.8, ...o });
const placedParts = Array.from({ length: 40 }, (_, i) => part(`C${i + 1}`));
const est = estimatePaste(placedParts, null);
const num = (s: string) => Number(s.replace(/[^\d.]/g, ""));

describe("paste for the BoM designators no placement gives", () => {
  it("is the placed designators' average for each one missing, when the paste was worked out from the parts", () => {
    const u = unplacedPaste(est, { placed: 40, notPlaced: 10 });
    expect(u.basis).toBe("packages");
    expect(u.designators).toBe(10);
    expect(u.gramsPerBoard).toBeCloseTo((est.gramsPerBoard * 10) / 40, 9);
  });

  it("is none when every designator is placed, or when the paste was measured off the board", () => {
    expect(unplacedPaste(est, { placed: 50, notPlaced: 0 })).toMatchObject({ gramsPerBoard: 0, basis: "none" });
    expect(unplacedPaste(est, null)).toMatchObject({ gramsPerBoard: 0, basis: "none" });
    // A paste layer has every aperture of the side, placed or not.
    const fab: FabMeasure = { paste: { top: { apertures: 120, areaMm2: 60, source: "paste-layer" }, bottom: null }, holes: null };
    const measured = estimatePaste(placedParts, fab);
    expect(measured.sides[0].source).toBe("paste-layer");
    expect(unplacedPaste(measured, { placed: 40, notPlaced: 10 })).toMatchObject({ gramsPerBoard: 0, designators: 10, basis: "measured" });
    // No surface-mount side printed: nothing to go by.
    expect(unplacedPaste(estimatePaste([], null), { placed: 0, notPlaced: 5 })).toMatchObject({ gramsPerBoard: 0, basis: "none" });
  });

  it("goes into the lot as its own figure: printed + not placed + stencil allowance = to issue, in whole jars", () => {
    const u = unplacedPaste(est, { placed: 40, notPlaced: 10 });
    const plain = pasteForLot(est, 2000, { TOP: 1 }, 6500);
    const lot = pasteForLot(est, 2000, { TOP: 1 }, 6500, undefined, u.gramsPerBoard);
    expect(plain.unplacedG).toBe(0);
    expect(lot.unplacedG).toBeCloseTo(u.gramsPerBoard * 2000, 9);
    expect(lot.printedG).toBeCloseTo(plain.printedG, 9);
    // It is printed like the rest, so the wipes take their share of it too.
    expect(lot.wipeG).toBeCloseTo(((lot.printedG + lot.unplacedG) * ASSEMBLY.paste.wipeLossPct) / 100, 9);
    expect(lot.issueG).toBeCloseTo(lot.printedG + lot.unplacedG + lot.allowanceG, 9);
    expect(lot.jars).toBe(Math.ceil(lot.issueG / ASSEMBLY.paste.jarG));
    expect(lot.issueG).toBeGreaterThan(plain.issueG);
    // Shown rounded once, the three parts still add up to the issue shown.
    const shown = pasteSum(lot.printedG, lot.allowanceG, lot.unplacedG);
    expect(shown.unplaced).toBeDefined();
    expect(num(shown.printed) + num(shown.unplaced!) + num(shown.allowance)).toBeCloseTo(num(shown.issue), 6);
    expect(pasteSum(lot.printedG, lot.allowanceG)).not.toHaveProperty("unplaced");
  });

  it("is a row of the lot's consumables, and stores issue it with the rest", () => {
    const u = unplacedPaste(est, { placed: 40, notPlaced: 10 });
    const lot = pasteForLot(est, 2000, { TOP: 1 }, 6500, undefined, u.gramsPerBoard);
    const rows = consumablesForLot({ qty: 2000, boardAreaCm2: 50, paste: { perBoardG: est.gramsPerBoard, lot, unplaced: 10 }, solder: null, wave: false, sides: 1, boardsPerPanel: 4, coating: false, masked: 0, boxed: false });
    expect(rows.map((r) => r.key).slice(0, 3)).toEqual(["paste", PASTE_UNPLACED_KEY, PASTE_ALLOWANCE_KEY]);
    const row = rows.find((r) => r.key === PASTE_UNPLACED_KEY)!;
    expect(row).toMatchObject({ unit: "g", lot: lot.unplacedG });
    expect(row.note).toMatch(/10 BoM designators/);
    // The three paste rows' costs are the lot's paste cost.
    const cost = rows.filter((r) => r.key.startsWith("paste")).reduce((s, r) => s + (r.cost ?? 0), 0);
    expect(cost).toBeCloseTo(lot.cost, 6);
    const need = consumableNeeds({ revisionId: "rev", sides: [{ side: "TOP", stencilUm: 120 }], lot: rows }, []).find((n) => n.key === "paste")!;
    expect(Math.abs((need.need ?? 0) - (lot.printedG + lot.unplacedG + lot.allowanceG))).toBeLessThanOrEqual(0.5);
    expect(need.need ?? 0).toBeGreaterThan(lot.printedG + lot.allowanceG);
  });
});
