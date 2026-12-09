/**
 * The solder alloy of each soldering process (Phase 85, fix workbook RC-12): what the paste and the bar are made of,
 * how heavy they are and when they melt. One place, so a leaded job is weighed as the leaded alloy everywhere its
 * paste or its bar is counted — grams a board, the bead on the stencil, the jars to issue, the consumables rows and
 * the cost — and agrees with the route and the line sheet, which name the alloy (src/knowledge/process-class.ts).
 *
 * What is here and what is not:
 * - The alloy's name is the one `SOLDER_PROCESSES` gives the process; tests/unit/solder-alloys.test.ts holds the two
 *   files together.
 * - Density and melting range are the figures commonly published for the alloy (makers' alloy tables). They are
 *   properties of the metal, not of our plant.
 * - The plant's own figures stay where they are, in src/data/assembly.ts: the wet density of the lead-free paste it
 *   prints, the bead on a stencil, the grams in a through-hole joint, the price of bar. They are measured or set for
 *   lead-free. For a leaded job they are scaled by the ratios below (the same volume of a heavier metal), never
 *   replaced by a second set of invented figures.
 * - No price of leaded paste or leaded bar is on file. Nothing is assumed about it: the lead-free rate is used and
 *   every place that shows the cost says so (`priceNote`), until purchasing sets a leaded rate.
 *
 * Versioned: raise SOLDER_ALLOYS_VERSION when a figure changes. INDICATIVE — check the density and the metal share
 * against the data sheet of the paste the plant buys.
 */
import type { SolderProcessKey } from "@/knowledge/process-class";

export const SOLDER_ALLOYS_VERSION = 1;

export type SolderAlloy = {
  /** The alloy these figures are of, as SOLDER_PROCESSES names it for the process. */
  alloy: string;
  composition: string;
  /** Density of the solid alloy at room temperature, g/cm³. */
  densityGPerCm3: number;
  /** Solidus and liquidus, °C. The same figure twice for a eutectic alloy. */
  meltsC: [number, number];
  /** Metal in the paste as supplied for stencil printing, % by weight. */
  pasteMetalPct: number;
  /** Why these figures. */
  basis: string;
  /**
   * What to say beside a cost of this alloy's paste or bar. Null: the rate on file is this alloy's own. A sentence:
   * no price of this alloy is on file and the cost is worked out at another alloy's rate.
   */
  priceNote: string | null;
};

/**
 * Density of the flux medium a paste's powder is carried in, g/cm³. Rosin and resin flux media are close to water;
 * the figure only enters as a ratio between two pastes, where it nearly cancels.
 */
export const PASTE_FLUX_DENSITY_G_PER_CM3 = 1.0;

export const SOLDER_ALLOYS: Record<SolderProcessKey, SolderAlloy> = {
  ROHS: {
    alloy: "SAC305",
    composition: "Sn96.5 Ag3.0 Cu0.5",
    densityGPerCm3: 7.4,
    meltsC: [217, 220],
    // The share the plant's own wet density is stated for (src/data/assembly.ts, ASSEMBLY.paste.densityGPerCm3).
    pasteMetalPct: 88.5,
    basis: "Published figures for SAC305: about 7.4 g/cm³, melting from 217 to 220 °C. Paste at 88.5 % metal by weight, the share the plant's wet density is stated for.",
    priceNote: null,
  },
  NON_ROHS: {
    alloy: "Sn63Pb37",
    composition: "Sn63 Pb37",
    densityGPerCm3: 8.4,
    meltsC: [183, 183],
    // A printing paste needs about half its volume in metal whatever the alloy, so a heavier alloy is supplied at a
    // higher share by weight: tin-lead printing pastes are commonly 90 %, against 88–89 % for SAC.
    pasteMetalPct: 90,
    basis: "Published figures for Sn63Pb37: about 8.4 g/cm³, eutectic at 183 °C. Paste taken at 90 % metal by weight, the usual share for a tin-lead printing paste — check the jar's data sheet.",
    priceNote: "No leaded price on file: costed at the lead-free rate until purchasing sets one.",
  },
};

/**
 * Wet density of a paste from its alloy and its metal share, g/cm³: 100 g of paste is `pasteMetalPct` g of metal and
 * the rest flux, and the volumes add. SAC305 at 88.5 %: 100 ÷ (88.5 ÷ 7.4 + 11.5 ÷ 1.0) = 4.26 — within 2 % of the 4.2
 * the plant uses, which is what says the arithmetic can be trusted for the ratio. Sn63Pb37 at 90 %:
 * 100 ÷ (90 ÷ 8.4 + 10 ÷ 1.0) = 4.83.
 */
export function wetPasteDensity(a: Pick<SolderAlloy, "densityGPerCm3" | "pasteMetalPct">): number {
  return 100 / (a.pasteMetalPct / a.densityGPerCm3 + (100 - a.pasteMetalPct) / PASTE_FLUX_DENSITY_G_PER_CM3);
}

/**
 * How much heavier a volume of this process's paste is than the same volume of lead-free paste. 1 for lead-free;
 * 4.83 ÷ 4.26 = 1.13 for leaded. The plant's lead-free figures (wet density, the bead on a stencil) times this are
 * the leaded ones.
 */
export function pasteWeightRatio(process: SolderProcessKey): number {
  return process === "ROHS" ? 1 : wetPasteDensity(SOLDER_ALLOYS[process]) / wetPasteDensity(SOLDER_ALLOYS.ROHS);
}

/**
 * The same for solid solder — bar in a wave or selective pot, the metal of one joint: 8.4 ÷ 7.4 = 1.14 for leaded.
 * A joint fills the same hole whatever the alloy, so its grams follow the alloy's density.
 */
export function barWeightRatio(process: SolderProcessKey): number {
  return process === "ROHS" ? 1 : SOLDER_ALLOYS[process].densityGPerCm3 / SOLDER_ALLOYS.ROHS.densityGPerCm3;
}
