/**
 * Chip part sizes (Phase 85, fix workbook D-32): the EIA inch code of a two-terminal chip — resistor, MLCC, ferrite,
 * chip LED — with its nominal body, length × width in mm. Smallest first: the order a placer's "smallest chip" limit
 * is judged in.
 *
 * Source: the nominal body sizes of IEC 60115-8 (chip resistors) and EIA-198 (MLCCs), which share one series; the
 * metric code is the same body in tenths of a millimetre (0603 inch = 1608 metric). Version 1, 8 Dec 2026.
 * Version 2, 9 Dec 2026: `CHIP_CODES` (the one order every chip limit is judged in) and `CHIP_DESIGNATORS`.
 */
export const CHIP_BODIES = [
  { code: "01005", lengthMm: 0.4, widthMm: 0.2 },
  { code: "0201", lengthMm: 0.6, widthMm: 0.3 },
  { code: "0402", lengthMm: 1.0, widthMm: 0.5 },
  { code: "0603", lengthMm: 1.6, widthMm: 0.8 },
  { code: "0805", lengthMm: 2.0, widthMm: 1.25 },
  { code: "1206", lengthMm: 3.2, widthMm: 1.6 },
  { code: "1210", lengthMm: 3.2, widthMm: 2.5 },
  { code: "1812", lengthMm: 4.5, widthMm: 3.2 },
  { code: "2010", lengthMm: 5.0, widthMm: 2.5 },
  { code: "2512", lengthMm: 6.3, widthMm: 3.2 },
] as const;

export type ChipCode = (typeof CHIP_BODIES)[number]["code"];

/**
 * The codes alone, smallest first: the one order a board's smallest chip and a placer's smallest-chip limit are judged
 * in, everywhere (the line check, the route, the work order, the machine sheets). Five lists of their own, three of
 * them without 1812 and 2010, judged a board whose smallest chip was one of those smaller than every placer's limit.
 */
export const CHIP_CODES = CHIP_BODIES.map((c) => c.code) as unknown as readonly [ChipCode, ...ChipCode[]];

/**
 * How far a body may be from the nominal and still be that size, as a share of each side. Makers hold chips to about
 * ±0.1–0.2 mm; neighbouring sizes are at least 11 % apart on one side (1812 and 2010), most 25 % or more.
 */
export const CHIP_BODY_TOLERANCE = 0.1;

/**
 * Designator letters of the parts that are chips: resistor (R), capacitor (C), inductor (L) — the class letters of
 * IEEE 315 / ASME Y14.44 — the ferrite bead (FB) and the LED (LED) as CAD libraries letter them. A size read from a
 * part's body or land alone says "chip" only for these: a diode (D), transistor (Q), crystal (Y) or fuse (F) on two
 * pads may sit on a land the size of a chip's — a SOD-523 on an 0603's, a tantalum A case or a MiniMELF on a 1206's —
 * and is no chip. A package name that states a chip size still counts for any designator (a chip LED lettered D).
 */
export const CHIP_DESIGNATORS = ["R", "C", "L", "FB", "LED"] as const;
