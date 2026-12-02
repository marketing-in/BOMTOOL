/**
 * The colour bands of a leaded resistor, from its value and tolerance (src/knowledge/resistor-colours.ts). Pure.
 */
import { BAND_HEX, DIGIT_COLOUR, MULTIPLIER_COLOUR, TOLERANCE_COLOUR, type BandColour } from "@/knowledge/resistor-colours";

/**
 * The bands in reading order, the tolerance last. Two figures for 2 % and wider, three for 1 % and tighter — and
 * three whenever two cannot write the value (4.75 kΩ at 2 %). Null for a value no colour code can write.
 */
export function resistorBands(ohms: number | null | undefined, tolerancePct?: number | null): BandColour[] | null {
  if (ohms === null || ohms === undefined || !Number.isFinite(ohms) || ohms < 0) return null;
  // A zero-ohm link: one black band.
  if (ohms === 0) return ["black"];
  const tolerance = tolerancePct && tolerancePct > 0 ? tolerancePct : 5;
  const write = (figures: number): { digits: number[]; power: number } | null => {
    let power = Math.floor(Math.log10(ohms)) - (figures - 1);
    let n = Math.round(ohms / 10 ** power);
    if (n >= 10 ** figures) {
      n = Math.round(n / 10);
      power++;
    }
    // The figures must say the value itself, to the part in a thousand a tolerance band could tell apart.
    if (!(power in MULTIPLIER_COLOUR) || Math.abs(n * 10 ** power - ohms) > ohms * 0.002) return null;
    return { digits: String(n).padStart(figures, "0").split("").map(Number), power };
  };
  const code = (tolerance >= 2 ? write(2) : null) ?? write(3);
  if (!code) return null;
  const band = [...TOLERANCE_COLOUR].sort((a, b) => Math.abs(a[0] - tolerance) - Math.abs(b[0] - tolerance))[0];
  const bands: BandColour[] = [...code.digits.map((d) => DIGIT_COLOUR[d]), MULTIPLIER_COLOUR[code.power]];
  // ± 20 % is written by leaving the tolerance band off.
  if (tolerance < 15) bands.push(band[1]);
  return bands;
}

/** The same as the colours to paint, for the 3D body. */
export const bandHexes = (bands: BandColour[]): string[] => bands.map((b) => BAND_HEX[b]);
