/**
 * How a part goes on the board: placed by the pick-and-place (SMD) or put through its holes (THT). Pure.
 *
 * The catalogue's own mount type cannot be trusted when it says SMD: that is the default every part gets when a
 * distributor look-up or a BoM creates it, so a TO-220 "Through Hole" transistor or a board-level heat sink arrives
 * marked SMD. It then went to the placer, and a 38 mm heat sink made the SMT line "impossible" for a board the plant
 * builds every week (Phase 56). So an SMD or unknown catalogue mount is only the last word when nothing better
 * speaks: the part's own description, its footprint, the drilled pads it stands on, and the shape of its body.
 */
import { THROUGH_HOLE_SHAPES, type BodyShape } from "./bodies";

export type Mount = "SMD" | "THT";

/** Words a distributor or a customer writes for a through-hole part, and for a surface-mount one. */
const SAYS_THT = /through[\s-]?hole|\bTHT\b|\bTHD\b|\bP?DIP\b|\bSIP\b|\bradial\b|\baxial\b|\bTO-?(3P?|92|126|218|220|247|251|262|264)\b|\bDO-?(15|27|35|41|201|204)\b|\bHC-?49U\b|\bwire[\s-]lead/i;
const SAYS_SMD_PLAINLY = /surface[\s-]?mount|\bSM[DT]\b/i;
const SMD_PACKAGE = /\b(0201|0402|0603|0805|1206|1210|2010|2512)\b|\b(SOIC|SOP|TSSOP|SSOP|MSOP|QFN|DFN|QFP|LQFP|TQFP|BGA|LGA|SOT-?\d+|SOD-?\d+|D2?PAK|TO-?(252|263))\b/i;

/**
 * What a description or a package name says about the mount, or null when it says nothing. "Surface mount", "SMD"
 * or "SMT" written out decides (an "SMD/THT hybrid" connector is placed and reflowed); then the through-hole words;
 * then a package that only exists as surface-mount.
 */
export function mountFromText(...texts: (string | null | undefined)[]): Mount | null {
  const text = texts.filter(Boolean).join(" ");
  if (!text) return null;
  if (SAYS_SMD_PLAINLY.test(text)) return "SMD";
  // "Heat Sink TO-220 … Board Level" names the part it cools, not its own package: a heat sink is fitted by hand.
  if (/heat\s?sink/i.test(text)) return "THT";
  if (SAYS_THT.test(text)) return "THT";
  if (SMD_PACKAGE.test(text)) return "SMD";
  return null;
}

export type MountFacts = {
  /** Part.mountType from the catalogue: SMD is also the default nobody chose. */
  catalogue?: string | null;
  /** The part's or the BoM line's own words: description, package column, part number. */
  text?: (string | null | undefined)[];
  /** From the footprint name (a KiCad footprint says so itself). */
  footprint?: Mount | null;
  /** From the copper it stands on (`mountFromCopper`): a drilled land is through-hole, a land of surface pads surface-mount. */
  pads?: Mount | null;
  /** The shape of the body it is drawn with. */
  shape?: BodyShape | null;
  /** The placement file's own SMD / THT column for this part, when the file has one. */
  file?: Mount | null;
};

/** Words for a part placed and reflowed with some leads through the board (pin-in-paste): an SMD / THT hybrid. */
const SAYS_HYBRID = /\bhybrid\b|pin[\s-]in[\s-]paste|\bSM[DT]\s*\/\s*TH[TD]\b|\bTH[TD]\s*\/\s*SM[DT]\b/i;

/**
 * What the copper a part was placed on says of its mount, from the land's reading ("SOIC-8 1.27 mm", "0805",
 * "2×10 through-hole, 2.54 mm"): a drilled land is through-hole, a land of surface pads surface-mount. Null where the
 * copper says nothing of the part: no land read, a mounting hole, or one lone pad.
 */
export function mountFromCopper(label: string | null | undefined): Mount | null {
  const l = (label ?? "").trim();
  if (!l || /mounting hole/i.test(l) || /^1[\s-]pad\b/i.test(l)) return null;
  return /through-hole|^DIP-/i.test(l) ? "THT" : "SMD";
}

/**
 * The mount the process route should plan with.
 *
 * The placement file's own SMD / THT column comes first (Phase 85): it is the land as the CAD tool drew it, for this
 * designator on this board. It says which pass the part goes through — the mounter, or hand insertion and the wave.
 *
 * Without one, the land the part was placed on comes next (Phase 87, P1·8): surface pads cannot take a lead through
 * the board, and drilled pads are made for one. A board read off its Gerbers alone counted surface-mount parts as
 * through-hole because their BoM line's words said "SIP", "DIP" or "TO220" — a line written for another variant, or
 * naming the wrong designators — and through-hole parts as surface-mount because a line said "SMD": the paste and the
 * joints were split wrongly between reflow and the wave. Only a hybrid's own words (SMD / THT, pin-in-paste) keep a
 * part on drilled pads with the mounter.
 *
 * Over both, a mount somebody chose that is no soldering pass at all stands: chassis, cable, other; and press-fit on
 * drilled pads, a kind of through-hole. Then a catalogue mount other than SMD; then the line's words, the
 * footprint's name and a body shape that only exists with leads through the board. The catalogue's SMD is the default
 * every looked-up part gets, so it is the last word.
 */
export function resolveMount(f: MountFacts): string | null {
  const c = f.catalogue ?? null;
  if (f.file) {
    if (c === "CHASSIS" || c === "CABLE" || c === "OTHER") return c;
    if (c === "PRESS_FIT" && f.file === "THT") return c;
    return f.file;
  }
  if (f.pads && c !== "CHASSIS" && c !== "CABLE" && c !== "OTHER") {
    if (f.pads === "THT") return c === "PRESS_FIT" ? c : (f.text ?? []).some((t) => t && SAYS_HYBRID.test(t)) ? "SMD" : "THT";
    return "SMD";
  }
  if (c && c !== "SMD") return c;
  const said = mountFromText(...(f.text ?? []));
  if (said) return said;
  if (f.footprint) return f.footprint;
  if (f.shape && THROUGH_HOLE_SHAPES.has(f.shape)) return "THT";
  return c;
}
