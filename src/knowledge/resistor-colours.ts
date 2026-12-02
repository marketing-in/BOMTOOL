/**
 * The colour code printed on leaded resistors (IEC 60062): which colour stands for which figure, multiplier and
 * tolerance, and how many bands a resistor carries. Used to draw an axial resistor with the bands of its own value.
 *
 * Read from the end the bands are crowded at: two figures (three on a 1 % part), then the multiplier, then — set
 * apart at the other end — the tolerance. 4.7 kΩ ± 5 % is yellow, violet, red, gold; 4.75 kΩ ± 1 % is yellow,
 * violet, green, brown, brown. A zero-ohm link carries one black band.
 */
export const RESISTOR_COLOURS_VERSION = 1;

export type BandColour = "black" | "brown" | "red" | "orange" | "yellow" | "green" | "blue" | "violet" | "grey" | "white" | "gold" | "silver";

/** As printed: lacquer colours on a tan body, in sRGB. */
export const BAND_HEX: Record<BandColour, string> = {
  black: "#1a1a1a",
  brown: "#6b3a1e",
  red: "#c62828",
  orange: "#ef6c00",
  yellow: "#f2c300",
  green: "#2e7d32",
  blue: "#1e56a0",
  violet: "#7b3fa0",
  grey: "#8a8a8a",
  white: "#f2f2ee",
  gold: "#b8923a",
  silver: "#b9bcc0",
};

/** The figure each colour stands for, 0 – 9. */
export const DIGIT_COLOUR: BandColour[] = ["black", "brown", "red", "orange", "yellow", "green", "blue", "violet", "grey", "white"];

/** The multiplier's power of ten: silver × 0.01 and gold × 0.1, then black × 1 up to white × 10⁹. */
export const MULTIPLIER_COLOUR: Record<number, BandColour> = { [-2]: "silver", [-1]: "gold", 0: "black", 1: "brown", 2: "red", 3: "orange", 4: "yellow", 5: "green", 6: "blue", 7: "violet", 8: "grey", 9: "white" };

/** The tolerance band, by tolerance in per cent. ± 20 % has no band. */
export const TOLERANCE_COLOUR: [number, BandColour][] = [
  [0.1, "violet"],
  [0.25, "blue"],
  [0.5, "green"],
  [1, "brown"],
  [2, "red"],
  [5, "gold"],
  [10, "silver"],
];

/** The lacquer of the body itself, by how the resistor is made. Makers differ; these are the common ones. */
export const RESISTOR_BODY = {
  /** Carbon film, and the tan most film resistors are drawn in. */
  film: "#d9c39a",
  /** Wirewound, cement and metal-oxide power parts: an off-white or grey coating. */
  power: "#d8d4c8",
} as const;
