/**
 * How a reference designator is written, as far as reading one off a silkscreen needs it: letters that say what kind
 * of part it is, then its number — "C10", "TP3", "FID2". A stroke font can draw a letter and a figure alike (the
 * letter I and a 1 drawn as a plain bar, the letter O and a 0); where the strokes leave it open, the place in the
 * designator says which it is: after the letters come figures. Pure; nothing here knows a board.
 */

/**
 * Letters that start a reference designator (IEEE 315 class letters and the usual CAD library ones). A board read on
 * its own prints pin and net names too ("PB1", "CH3", "INT1", "REV3"); only lettering that starts like a designator
 * is taken as one.
 */
export const DESIGNATOR_PREFIXES: ReadonlySet<string> = new Set(
  "A AE ANT AR B BT BZ C CN CON CP CR D DS DZ E F FB FL FID H HS IC J JP K L LED LD LS M MH MK MOD P PS Q R RN RT RV RY S SP SW T TB TH TP TR U VR X XP Y Z ZD".split(" "),
);

/** The letters a figure can be mistaken for when a font draws the two with the same strokes. */
const FIGURE_OF: Record<string, string> = { I: "1", O: "0" };

const WELL_FORMED = /^([A-Z]{1,3})([0-9]{1,4})$/;

/** Whether a word is a designator as usually written: known letters, then a number. */
export function isUsualDesignator(text: string): boolean {
  const m = text.match(WELL_FORMED);
  return !!m && DESIGNATOR_PREFIXES.has(m[1]);
}

/**
 * A word as the strokes read it, respelt as the designator it has to be when a bar is the legend's 1: "CI0" is C10,
 * "RI5" R15, "R2I" R21, "TPI0" TP10 — the letters that start a designator, and after them only figures and the
 * letters drawn like figures (I, O). With `bare`, a word with no figure at all counts too ("RI" is R1, "UII" U11).
 * Null: the word is a usual designator already, or cannot be one this way (no known letters in front, another
 * letter in the number, a number that starts with 0 — a board that writes R01 says so itself, see `designatorStyles`).
 * The longest letters win: "LDI0" is LD10.
 */
export function designatorByGrammar(text: string, opts?: { bare?: boolean }): string | null {
  if (!/^[A-Z][A-Z0-9]{1,6}$/.test(text) || isUsualDesignator(text)) return null;
  if (!opts?.bare && !/[0-9]/.test(text)) return null;
  for (let p = Math.min(3, text.length - 1); p >= 1; p--) {
    const prefix = text.slice(0, p);
    if (!DESIGNATOR_PREFIXES.has(prefix)) continue;
    let number = "";
    for (const ch of text.slice(p)) number += ch >= "0" && ch <= "9" ? ch : (FIGURE_OF[ch] ?? "?");
    // The bar is what is being settled: a word with none in its number is left to the strokes.
    if (number.includes("?") || number.length > 4 || number[0] === "0" || !text.slice(p).includes("I")) continue;
    return prefix + number;
  }
  return null;
}
