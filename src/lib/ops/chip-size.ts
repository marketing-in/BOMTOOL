/**
 * The size of a chip part, and the smallest chip on a board (Phase 85, fix workbook D-32).
 *
 * A chip's size was read from its package name alone, and only a part matched to the catalogue (or placed from a CAD
 * footprint name) has one. A chip the app sized another way — from the size in its BoM line's words or part number,
 * or from the land it sits on — had a body of exactly that size and no name, so it was left out: the "smallest chip"
 * was the smallest *named* chip, a size too large on a board whose small chips were not in the catalogue, and no size
 * at all on a board with no package names. So the body is read too — but only a body that is evidence:
 *
 *   - a body whose size nobody read (`assumed`: a footprint name with no size in it, drawn at its kind's usual size)
 *     says nothing of the chip's size. Taken as evidence, an 0402 board with IPC-named footprints read "0603";
 *   - a body sized from its land says "chip" only on a chip designator (`CHIP_DESIGNATORS`): a SOD-523 diode's land
 *     reads like an 0603's, and the diode is no chip.
 *
 * A package name that states a size is evidence for any part: "0603", "C_0603_1608Metric", and the IPC-7351 names
 * "CAPC1005X55N" (a 1.0 × 0.5 mm capacitor chip: an 0402). Pure.
 */
import { CHIP_BODIES, CHIP_BODY_TOLERANCE, CHIP_CODES, CHIP_DESIGNATORS, type ChipCode } from "@/knowledge/chip-sizes";

export type ChipLike = {
  pkg?: string | null;
  kind?: string | null;
  pins?: number | null;
  lengthMm?: number | null;
  widthMm?: number | null;
  /** The designator. Given, a size read from the body alone counts only on a chip designator (R, C, L, FB, LED). */
  refDes?: string | null;
  /** The body's size is the usual one for its kind, not read from a name, a BoM line or a land: it is no evidence of a size. */
  assumed?: boolean | null;
};

/** A size code standing on its own in a package name: "0603", "C_0603_1608Metric", "RES0603" — not "10603". */
const byCode = (pkg: string): ChipCode | null => CHIP_CODES.find((c) => new RegExp(`(^|[^0-9])${c}([^0-9]|$)`).test(pkg)) ?? null;
/**
 * An IPC-7351 chip land name: family, "C" for chip, the body in tenths of a mm, "X" and the height — RESC1608X55N,
 * CAPC1005X55N, INDC2012X100N, LEDC1608X80N, FUSC3216X100N. Polarised (CAPCP), moulded (CAPM, DIOM) and MELF names
 * are not chips and do not match.
 */
const IPC_CHIP = /(?:^|[^A-Z])(?:RES|CAP|IND|LED|FUS)C(\d{2})(\d{2})X\d/i;
/** The chip size an IPC-7351 chip land name states ("CAPC1005X55N": 0402); null for any other name. */
export const byIpcName = (pkg: string): ChipCode | null => {
  const m = pkg.match(IPC_CHIP);
  return m ? chipSizeOfBody(Number(m[1]) / 10, Number(m[2]) / 10) : null;
};
/** An IPC name first: its code is metric, so "RESC0603X26N" is an 0201 that the inch reading would take for an 0603. */
const named = (pkg: string): ChipCode | null => byIpcName(pkg) ?? byCode(pkg);

/** The chip size a body is, by its length and width in either order; null when it is no standard chip. */
export function chipSizeOfBody(lengthMm: number, widthMm: number, tolerance = CHIP_BODY_TOLERANCE): ChipCode | null {
  const [l, w] = lengthMm >= widthMm ? [lengthMm, widthMm] : [widthMm, lengthMm];
  if (!(w > 0)) return null;
  const off = (c: (typeof CHIP_BODIES)[number]) => Math.max(Math.abs(l - c.lengthMm) / c.lengthMm, Math.abs(w - c.widthMm) / c.widthMm);
  const best = [...CHIP_BODIES].sort((a, b) => off(a) - off(b))[0];
  return off(best) <= tolerance ? best.code : null;
}

/** The designator's letters name a part that is a chip (R7, C12, FB2, LED3 — not D4, Q1, Y1, F2). */
export const isChipDesignator = (refDes: string) => (CHIP_DESIGNATORS as readonly string[]).includes(refDes.trim().toUpperCase().match(/^[A-Z]+/)?.[0] ?? "");

/**
 * The size of one part if it is a chip: what its package name says, else what its body is — when the body is
 * evidence (see the head of this file). A part of another kind (a moulded diode, an IC) is no chip whatever its size;
 * a part whose kind is not known is judged by its name alone.
 */
export function chipSizeOf(p: ChipLike): ChipCode | null {
  if (p.kind != null && p.kind !== "chip") return null;
  const byName = p.pkg ? named(p.pkg) : null;
  if (byName) return byName;
  if (p.kind !== "chip" || (p.pins ?? 2) > 2) return null;
  if (p.assumed) return null;
  if (p.refDes != null && !isChipDesignator(p.refDes)) return null;
  return p.lengthMm && p.widthMm ? chipSizeOfBody(p.lengthMm, p.widthMm) : null;
}

/**
 * The size of a part placed on the board, as the process route takes it (src/server/board-view.ts): its package's
 * name, else its footprint's ("CAPC1005X55N": 0402), else the body drawn for it — when that body is evidence.
 */
export function placedChipSize(a: { refDes: string; pkg: string | null; footprint: string | null; body: { kind: string; pins: number; length: number; width: number; assumed?: boolean } }): ChipCode | null {
  return chipSizeOf({ pkg: a.pkg ?? a.footprint, kind: a.body.kind, pins: a.body.pins, lengthMm: a.body.length, widthMm: a.body.width, refDes: a.refDes, assumed: a.body.assumed });
}

/** Where a chip code stands in the one order, smallest first; -1 for a code that is no chip size. */
export const chipRank = (code: string) => (CHIP_CODES as readonly string[]).indexOf(code);

/**
 * The board's chip is smaller than a placer's smallest-chip limit. Both must be chip sizes: a code that is not one
 * sets no limit and asks none, rather than ranking below every size.
 */
export function chipBelowLimit(chip: string | null | undefined, limit: string | null | undefined): boolean {
  if (!chip || !limit) return false;
  const [c, l] = [chipRank(chip), chipRank(limit)];
  return c >= 0 && l >= 0 && c < l;
}

/** The smallest chip among these parts, or null when none is a chip of a known size. */
export function smallestChip(parts: ChipLike[]): ChipCode | null {
  let best: ChipCode | null = null;
  for (const p of parts) {
    const c = chipSizeOf(p);
    if (c && (best === null || chipRank(c) < chipRank(best))) best = c;
  }
  return best;
}
