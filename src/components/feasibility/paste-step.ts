import { PASTE_SOURCE_LABEL, type PasteEstimate } from "@/lib/feasibility/paste";
import { mg, n0, n1 } from "./format";

/** What a step of the process route shows of the paste: the figure under its icon, and the rest as label and value. */
export type StepPaste = { short: string; facts: [string, string][]; note: string };

/**
 * The paste of a printing step, or what its inspection measures, from the board's paste estimate (Phase 89) — the same
 * figures "Paste & joints" shows, nothing worked out again. Null for any other step, and for a side with no paste.
 * `partial`: some BoM designators have no placement; paste worked out from the parts is then of the placed ones only.
 */
export function pasteForStep(key: string, est: Pick<PasteEstimate, "sides" | "alloy"> | null | undefined, partial = false): StepPaste | null {
  const at = /^(print|spi)-(top|bottom)$/.exec(key);
  const side = at ? est?.sides.find((s) => s.side.toLowerCase() === at[2]) : undefined;
  if (!at || !est || !side) return null;
  const deposits: [string, string] = [at[1] === "print" ? "Apertures" : "Deposits", n0(side.apertures)];
  const volume: [string, string] = ["Volume", `${n1(side.volumeMm3)} mm³`];
  const area: [string, string] = ["Area", `${n1(side.areaMm2)} mm²`];
  const note = `${PASTE_SOURCE_LABEL[side.source]}${partial && side.source === "packages" ? ", placed parts only" : ""}`;
  return at[1] === "print"
    ? { short: mg(side.grams), facts: [["Paste a board", mg(side.grams)], ["Alloy", est.alloy], ["Stencil", `${side.stencilUm} µm`], deposits, area, volume], note }
    : { short: `${n0(side.apertures)} deposits`, facts: [deposits, volume, ["Stencil", `${side.stencilUm} µm`]], note };
}
