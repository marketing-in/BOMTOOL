/**
 * Everything a lot uses up besides the parts: paste, bar solder, flux, stencil wipes, coating, masks, bags and
 * labels — per board and for the lot. Quantities from the plant figures (src/data/assembly.ts). Pure.
 *
 * The paste and the bar are named by their alloy (Phase 85, fix workbook RC-12), the one the job's process solders
 * with: the route and the line sheet name it, and stores must issue the same one.
 */
import { ASSEMBLY, type AssemblyConfig } from "@/data/assembly";
import { SOLDER_PROCESSES, type SolderProcessKey } from "@/knowledge/process-class";
import { SOLDER_ALLOYS } from "@/knowledge/solder-alloys";
import type { AsmPart } from "./joints";
import { allowanceNote, type PasteLot } from "./paste";

/** `perBoard`: null for what the lot uses whatever its size (the bead on a stencil), so a board has no share of it. */
export type Consumable = { key: string; label: string; unit: string; perBoard: number | null; lot: number; /** INR for the lot, where a rate is on file. */ cost: number | null; note: string };

/** The row of the paste no board carries: wipes and the bead left on the stencils. With the "paste" row it is what stores issue. */
export const PASTE_ALLOWANCE_KEY = "paste-allowance";

/** The row of the paste for BoM designators no placement gives (src/lib/feasibility/paste.ts `unplacedPaste`): on the boards, an estimate. */
export const PASTE_UNPLACED_KEY = "paste-unplaced";

/** Parts that must be masked before conformal coating: anything that mates, moves or is probed. */
export function maskedParts(parts: AsmPart[]): AsmPart[] {
  return parts.filter((p) => p.cls === "connector" || p.cls === "relay" || /^(SW|S|TP|RV|VR|BZ|LS|MK|BT)\d/i.test(p.refDes));
}

export type ConsumablesInput = {
  qty: number;
  /** The job's soldering process: the alloy the paste and the bar rows are of. Left out: lead-free. */
  process?: SolderProcessKey;
  boardAreaCm2: number;
  /**
   * Paste on one board, and the lot's paste (src/lib/feasibility/paste.ts): printed, not placed, allowance, issue,
   * jars. `unplaced`: the BoM designators no placement gives, that `lot.unplacedG` is for.
   */
  paste: { perBoardG: number; lot: Pick<PasteLot, "printedG" | "wipeG" | "beadG" | "allowanceG" | "stencils" | "issueG" | "jars" | "cost"> & Partial<Pick<PasteLot, "unplacedG">>; unplaced?: number } | null;
  solder: { perBoardG: number; lotG: number; cost: number } | null;
  /** Wave or selective soldering on the route. */
  wave: boolean;
  /** SMT sides printed, and boards on one panel (a print is a panel). */
  sides: number;
  boardsPerPanel: number;
  coating: boolean;
  masked: number;
  boxed: boolean;
};

export function consumablesForLot(i: ConsumablesInput, cfg: AssemblyConfig = ASSEMBLY): Consumable[] {
  const qty = Math.max(1, i.qty);
  const c = cfg.consumables;
  const out: Consumable[] = [];
  const process = i.process ?? "ROHS";
  // A cost worked out at another alloy's rate says so on its row.
  const priced = SOLDER_ALLOYS[process].priceNote;
  const withPrice = (note: string) => (priced ? `${note}. ${priced}` : note);
  // Paste in two rows that each add up (fix workbook D-30): what the boards carry — a board × the boards — and the
  // stencil allowance, which no board carries. Together they are what stores issue, in whole jars.
  if (i.paste && i.paste.lot.issueG > 0) {
    const l = i.paste.lot;
    const share = (g: number) => (l.issueG > 0 ? (l.cost * g) / l.issueG : 0);
    const alloy = SOLDER_PROCESSES[process].pasteAlloy;
    out.push({ key: "paste", label: `Solder paste (${alloy}) on the boards`, unit: "g", perBoard: i.paste.perBoardG, lot: l.printedG, cost: share(l.printedG), note: withPrice(`a board × ${qty.toLocaleString("en-IN")} boards`) });
    // The parts no placement gives yet (Phase 87, P1·8): their paste is on the boards too, an estimate until they are placed.
    if ((l.unplacedG ?? 0) > 0) {
      const n = i.paste.unplaced ?? 0;
      out.push({ key: PASTE_UNPLACED_KEY, label: `Solder paste (${alloy}), parts not placed`, unit: "g", perBoard: l.unplacedG! / qty, lot: l.unplacedG!, cost: share(l.unplacedG!), note: `estimate for ${n ? `${n.toLocaleString("en-IN")} BoM designator${n === 1 ? "" : "s"}` : "BoM designators"} no placement gives` });
    }
    out.push({ key: PASTE_ALLOWANCE_KEY, label: `Solder paste (${alloy}), stencil allowance`, unit: "g", perBoard: null, lot: l.allowanceG, cost: share(l.allowanceG), note: `${allowanceNote(l, cfg)}; scrapped, not on the boards` });
  }
  if (i.solder && i.solder.lotG > 0) out.push({ key: "solder", label: `Bar solder (${SOLDER_PROCESSES[process].barAlloy})`, unit: "g", perBoard: i.solder.perBoardG, lot: i.solder.lotG, cost: i.solder.cost, note: withPrice(`with ${cfg.solder.drossPct} % dross`) });
  if (i.wave) {
    const ml = (i.boardAreaCm2 / 100) * c.waveFluxMlPerDm2;
    out.push({ key: "flux", label: "Flux", unit: "ml", perBoard: ml, lot: ml * qty, cost: null, note: `${c.waveFluxMlPerDm2} ml per dm² ahead of the wave` });
  }
  if (i.sides > 0) {
    const prints = Math.ceil(qty / Math.max(1, i.boardsPerPanel)) * i.sides;
    const wipes = Math.ceil(prints / c.printsPerWipe);
    out.push({ key: "wipes", label: "Under-stencil wipes", unit: "wipes", perBoard: wipes / qty, lot: wipes, cost: null, note: `${prints.toLocaleString("en-IN")} prints, one wipe every ${c.printsPerWipe}` });
  }
  if (i.coating) {
    const ml = i.boardAreaCm2 * 2 * c.coatMlPerCm2;
    out.push({ key: "coat", label: "Conformal coating", unit: "ml", perBoard: ml, lot: ml * qty, cost: null, note: "both sides, with overspray" });
    if (i.masked > 0) out.push({ key: "mask", label: "Masking caps / tape", unit: "pcs", perBoard: i.masked, lot: i.masked * qty, cost: null, note: "connectors, switches and test points masked before coating" });
  }
  out.push({ key: "bags", label: i.boxed ? "Cartons and labels" : "ESD bags and labels", unit: "pcs", perBoard: 1, lot: qty, cost: null, note: "one per unit" });
  return out;
}
