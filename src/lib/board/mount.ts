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
  /** From the copper it stands on: drilled pads are through-hole. */
  pads?: Mount | null;
  /** The shape of the body it is drawn with. */
  shape?: BodyShape | null;
  /** The placement file's own SMD / THT column for this part, when the file has one. */
  file?: Mount | null;
};

/**
 * The mount the process route should plan with. A catalogue mount somebody chose (THT, press-fit, chassis, cable,
 * other) stands. An SMD or missing one gives way, in this order, to: the words on the line, drilled pads on the
 * board, the footprint's name, and a body shape that only exists with leads through the board.
 *
 * The placement file's own SMD / THT column comes before all of those (Phase 85): it is the land as the CAD tool
 * drew it, for this designator on this board, where the rest are guesses from words. It says which pass the part
 * goes through — the mounter, or hand insertion and the wave. Only a mount somebody chose that is no soldering
 * pass at all stands over it: chassis, cable, other; and press-fit, a kind of through-hole.
 */
export function resolveMount(f: MountFacts): string | null {
  const c = f.catalogue ?? null;
  if (f.file) {
    if (c === "CHASSIS" || c === "CABLE" || c === "OTHER") return c;
    if (c === "PRESS_FIT" && f.file === "THT") return c;
    return f.file;
  }
  if (c && c !== "SMD") return c;
  const said = mountFromText(...(f.text ?? []));
  if (said) return said;
  if (f.pads === "THT") return "THT";
  if (f.footprint) return f.footprint;
  if (f.shape && THROUGH_HOLE_SHAPES.has(f.shape)) return "THT";
  return c ?? f.pads ?? null;
}
