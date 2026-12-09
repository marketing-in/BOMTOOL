import { parseSiValue } from "@/lib/units";
import { CHIP_CODES, IPC_CHIP_LANDS } from "@/knowledge/substitution";

export type PassiveKind = "capacitor" | "resistor" | "inductor";

export type ParsedDescription = {
  kind: PassiveKind | null;
  capacitance?: number;
  resistance?: number;
  inductance?: number;
  /** The first voltage the text gives, AC or DC. */
  voltage?: number;
  /** A voltage written as AC ("275VAC", "250 V RMS"). */
  voltageAc?: number;
  /** A voltage not written as AC ("25V", "630VDC"). */
  voltageDc?: number;
  /** The tolerance, %: the wider side of an asymmetric one ("+80/−20 %" is 80). */
  tolerance?: number;
  /** An asymmetric tolerance's two sides, % ("+80 %, −20 %"). */
  tolerancePlus?: number;
  toleranceMinus?: number;
  power?: number;
  /** Rated current, A (an inductor's "22A"). */
  current?: number;
  dielectric?: string;
  package?: string;
};

/** Inch chip codes (src/knowledge/substitution.ts), as the reader looks for them. */
const CHIP_SIZES = CHIP_CODES.map((c) => c.inch);
const INCH_OF_METRIC = new Map(CHIP_CODES.map((c) => [c.metric, c.inch]));

/** Dielectric quality order: a better dielectric can replace a worse one. X8R (150 °C) is above X7R, X7S above X6S. */
export const DIELECTRIC_RANK: Record<string, number> = { C0G: 7, X8R: 6, X7R: 5, X7S: 4, X6S: 3, X5R: 2, Y5V: 1, Z5U: 1 };

function num(text: string): number | null {
  return parseSiValue(text);
}

const INCH = new RegExp(`(?<!\\d)(?<!\\d\\.)(${CHIP_SIZES.join("|")})(?!\\.?\\d)`);
const IPC = new RegExp(`(?<![A-Z])(?:${IPC_CHIP_LANDS})(\\d{4})(?!\\d)`, "i");
const METRIC = /(?<![\d.])(\d{4})(?:\s*METRIC\b|M\b)/i;

/**
 * The chip size a text names, as the inch code: an IPC-7351 land name first (its digits are metric: CAPC0603X33N is
 * an 0201), then a metric code that says so ("1608 metric", "0603M"), then an inch code. Null when none.
 */
export function chipCodeOf(text: string | null | undefined): string | null {
  const t = text ?? "";
  const ipc = t.match(IPC);
  if (ipc) return INCH_OF_METRIC.get(ipc[1]) ?? null;
  const metric = t.match(METRIC);
  if (metric && INCH_OF_METRIC.has(metric[1])) return INCH_OF_METRIC.get(metric[1])!;
  return t.match(INCH)?.[1] ?? null;
}

/**
 * A hyphen beside a bare number: part of a part number ("ZZB-3-R010" is no 3 Ω), unless the text around it is the
 * resistor's own words — "RES-100-1%-0603", "22-5%", "47E-5%-0805".
 */
function hyphenOk(text: string, at: number, length: number): boolean {
  const before = text.slice(0, at);
  const after = text.slice(at + length);
  if (before.endsWith("-") && !/\bRES(?:ISTORS?)?-$/i.test(before)) return false;
  if (after.startsWith("-") && !new RegExp(`^-\\s*(?:\\d+(?:\\.\\d+)?\\s*%|OHMS?\\b|Ω|(?:${CHIP_SIZES.join("|")})\\b)`, "i").test(after)) return false;
  return true;
}

function firstWith(text: string, re: RegExp): RegExpMatchArray | null {
  for (const m of text.matchAll(re)) if (hyphenOk(text, m.index!, m[0].length)) return m;
  return null;
}

/**
 * A resistance written with its unit. Upper-case "MOHM" with the M against OHM is milliohm in some catalogues
 * ("10 MOHM") and megaohm in others, so its value is left unread; "M OHM", "MOhm", "MΩ" and "MEG" are mega, "m"
 * ("10mOhm", "10 mΩ") and "MILLI" milli.
 */
const OHMS = /(?<![\w.])(\d+(?:\.\d+)?|\.\d+)\s*(MILLI|MEGA?|[kKmM]?)(\s*-?\s*)(Ω|OHMS?)(?!\w)/i;

/** The ohms a text gives: a value, `null` when it is written but cannot be read, or nothing. */
function readOhms(text: string, isRes: boolean): { value: number | null } | null {
  const o = text.match(OHMS);
  if (o) {
    const [, figure, prefix, gap, unit] = o;
    const n = Number(figure.startsWith(".") ? `0${figure}` : figure);
    if (prefix === "m" || /^milli$/i.test(prefix)) return { value: n / 1000 };
    if (/^mega?$/i.test(prefix)) return { value: n * 1e6 };
    if (prefix === "M") return !gap && /^OHM/.test(unit) ? { value: null } : { value: n * 1e6 };
    return { value: prefix ? n * 1000 : n };
  }
  const raw =
    text.match(/(?<![\w.])(\d+(?:\.\d+)?[RkKM]\d*)(?![\w.%])/)?.[1] ??
    // "220E", "4E7", "5.1E": E for the ohm sign, as many Indian BoMs write it — only on a line that says resistor.
    (isRes ? firstWith(text, /(?<![\w.])(\d+(?:\.\d+)?E\d*)(?![\w%])/g)?.[1] : undefined) ??
    // A bare number in a resistor's line — but never half of a fraction (the 1 and the 4 of "1/4W" are a rating) and
    // never a piece of a part number ("ZZB-3-R010" is no 3 Ω).
    (isRes ? firstWith(text, /(?<![\w./])(\d+(?:\.\d+)?[kKM]?)(?![\w.%/])(?!\s*(?:V|W|%|pF|nF|uF|\/))/g)?.[1] : undefined);
  if (!raw) return null;
  const clean = raw.replace(/\s+/g, "").replace(/^(\d+(?:\.\d+)?)E(\d*)$/, "$1R$2");
  // A bare chip size ("0603") must not be read as a 603 Ω resistor.
  if (CHIP_SIZES.includes(clean)) return null;
  const v = num(clean);
  return v === null ? null : { value: v };
}

/**
 * Pulls passive parameters out of free text such as
 *   "CAP CER 10uF 25V X7R 0805", "10k 1% 0603 0.1W", "RES 4K7 0402", "IND 10uH 1A", "100nF/50V".
 */
export function parseDescription(...parts: (string | null | undefined)[]): ParsedDescription {
  const text = parts
    .filter(Boolean)
    .join(" ")
    .replace(/µ|μ/g, "u")
    // Units written out or the old way: 0.1MICROF, 0.1 MFD, 100 PICOF.
    .replace(/(\d)\s*(?:MICRO\s*F(?:ARADS?)?|MFD|UFD)\b/gi, "$1uF")
    .replace(/(\d)\s*NANO\s*F(?:ARADS?)?\b/gi, "$1nF")
    .replace(/(\d)\s*PICO\s*F(?:ARADS?)?\b/gi, "$1pF");
  const out: ParsedDescription = { kind: null };

  // Not a piece of a number ("0.0603", "10805"), but a full stop before it is punctuation: "CAP.0805".
  const chip = chipCodeOf(text);
  if (chip) out.package = chip;

  const diel = text.match(/\b(X7R|X5R|X7S|X6S|X8R|C0G|COG|NP0|NPO|Y5V|Z5U)\b/i);
  if (diel) {
    const d = diel[1].toUpperCase();
    out.dielectric = d === "NP0" || d === "NPO" || d === "COG" ? "C0G" : d;
  }

  // "25V", "310 VAC", "250 V RMS", and a high-voltage part's "6KV". An AC figure is kept apart from a DC one: a
  // 400 V DC rating says nothing of a 275 V AC one.
  for (const volt of text.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)\s*(k?)V(?:\s?(AC|DC|RMS)\b|\b)/gi)) {
    const v = Number(volt[1]) * (volt[2] ? 1000 : 1);
    out.voltage ??= v;
    if (volt[3] && /AC|RMS/i.test(volt[3])) out.voltageAc ??= v;
    else out.voltageDc ??= v;
  }

  // "+80 %, -20 %", "+80/-20%", "-10/+50%": both sides, and the wider one as the tolerance.
  const plusFirst = text.match(/\+\s*(\d+(?:\.\d+)?)\s*%?\s*[,/]?\s*[-−–]\s*(\d+(?:\.\d+)?)\s*%/);
  const minusFirst = plusFirst ? null : text.match(/[-−–]\s*(\d+(?:\.\d+)?)\s*%?\s*[,/]?\s*\+\s*(\d+(?:\.\d+)?)\s*%/);
  if (plusFirst || minusFirst) {
    out.tolerancePlus = Number(plusFirst ? plusFirst[1] : minusFirst![2]);
    out.toleranceMinus = Number(plusFirst ? plusFirst[2] : minusFirst![1]);
    out.tolerance = Math.max(out.tolerancePlus, out.toleranceMinus);
  } else {
    const tol = text.match(/±?\s*(\d+(?:\.\d+)?)\s*%/);
    if (tol) out.tolerance = Number(tol[1]);
  }

  // Not the 220 of "TO-220 W/PINS": a package number is no wattage.
  const watt = text.match(/(?<![\w.-])(\d+\/\d+|\d+(?:\.\d+)?)\s*(m?)W\b/);
  if (watt) {
    const [a, b] = watt[1].split("/");
    const w = b ? Number(a) / Number(b) : Number(a);
    out.power = watt[2] === "m" ? w / 1000 : w;
  }

  // A crystal's load capacitance ("CRYSTAL 10MHZ 18PF") does not make it a capacitor, nor an oscillator's.
  if (/\b(?:CRYSTAL|XTAL|OSC(?:ILLATOR)?|RESONATOR)\b/i.test(text)) return out;

  const cap = text.match(/(?<![\w.])(\d+(?:\.\d+)?\s*[pnu]|\d+[pnu]\d+)\s*F\b/i) ?? (/\bCAP/i.test(text) ? text.match(/(?<![\w.])(\d+(?:\.\d+)?\s*[pnu]|\d+[pnu]\d+)(?![\w])/i) : null);
  const ind = text.match(/(?<![\w.])(\d+(?:\.\d+)?\s*[num]|\d+[nu]\d+)\s*H\b/i);
  const isRes = /\bRES/i.test(text);

  if (cap && !/\bRES|\bIND/i.test(text)) {
    // "100PF" is picofarads: the prefix is lower case whatever the BoM's typing.
    const v = num(cap[1].replace(/\s+/g, "").toLowerCase() + "F");
    if (v !== null) {
      out.kind = "capacitor";
      out.capacitance = v;
    }
  } else if (ind) {
    // "7.2MH" is millihenries: there is no megahenry on a board.
    const v = num(ind[1].replace(/\s+/g, "").toLowerCase() + "H");
    if (v !== null) {
      out.kind = "inductor";
      out.inductance = v;
      const amps = text.match(/(?<![\w.])(\d+(?:\.\d+)?)\s*(m?)A\b/);
      if (amps) out.current = Number(amps[1]) / (amps[2] ? 1000 : 1);
    }
  } else {
    const ohms = readOhms(text, isRes);
    if (ohms) {
      // A resistance written but not readable ("10 MOHM": milli or mega?) is still a resistor's line, with no value.
      out.kind = "resistor";
      if (ohms.value !== null) out.resistance = ohms.value;
    }
  }
  return out;
}
