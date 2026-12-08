/**
 * Mechanical parts on a board: screws, standoffs, nuts and washers by their thread, and power modules a driver board
 * sits on. A BoM line names them in words ("HEX STANDOFF M3 NYLON 15MM", "SCREW PAN HEAD M3X8"); a placement the
 * user marked by hand names them the same way. Sizes are the ISO tables' nominal values; a maker's own drawing wins.
 *
 * Versioned: raise MECHANICAL_VERSION when a size or a reading changes (it is part of PART_BODIES_VERSION's bump).
 */

export const MECHANICAL_VERSION = 2;

export type HardwareKind = "screw" | "standoff" | "nut" | "washer";

/** One metric thread's nominal sizes, mm. */
export type ThreadSizes = {
  /** Pan head (ISO 7045): head diameter dk and height k. */
  pan: [number, number];
  /** Socket / cheese head (ISO 4762): dk and k. */
  socket: [number, number];
  /** Hex nut (ISO 4032): across flats s and height m. */
  nut: [number, number];
  /** Plain washer (ISO 7089): outside diameter d2 and thickness h. */
  washer: [number, number];
  /** Hex standoff across flats, as most makers draw them (nylon and brass alike). */
  hexStandoff: number;
  /** Round spacer outside diameter, as most makers draw them. */
  roundSpacer: number;
};

export const THREADS: Record<string, ThreadSizes> = {
  M2: { pan: [4, 1.6], socket: [3.8, 2], nut: [4, 1.6], washer: [5, 0.3], hexStandoff: 4, roundSpacer: 4 },
  "M2.5": { pan: [5, 2], socket: [4.5, 2.5], nut: [5, 2], washer: [6, 0.5], hexStandoff: 5, roundSpacer: 5 },
  M3: { pan: [5.6, 2.4], socket: [5.5, 3], nut: [5.5, 2.4], washer: [7, 0.5], hexStandoff: 5.5, roundSpacer: 6 },
  M4: { pan: [8, 3.1], socket: [7, 4], nut: [7, 3.2], washer: [9, 0.8], hexStandoff: 7, roundSpacer: 8 },
  M5: { pan: [9.5, 3.7], socket: [8.5, 5], nut: [8, 4.7], washer: [10, 1], hexStandoff: 8, roundSpacer: 9 },
  M6: { pan: [12, 4.6], socket: [10, 6], nut: [10, 5.2], washer: [12, 1.6], hexStandoff: 10, roundSpacer: 10 },
};

export const THREAD_SOURCE =
  "ISO 7045 pan head, ISO 4762 socket head, ISO 4032 hex nut, ISO 7089 washer (nominal); standoff across-flats as typical maker drawings";

/** Unified threads seen on boards, by the metric size they are drawn as (4-40 is 2.84 mm, 6-32 3.5 mm). */
const UNIFIED: Record<string, string> = { "2-56": "M2", "4-40": "M3", "6-32": "M4", "8-32": "M4" };

/** What a mechanical part is made of, by the words for it, and the colour it is drawn in. */
export const MATERIALS: { re: RegExp; name: string; color: string }[] = [
  { re: /NYLON|\bPA\s?6?6?\b|POLYAMIDE|PLASTIC/, name: "nylon", color: "#e9e4d4" },
  { re: /BRASS/, name: "brass", color: "#c8a24a" },
  { re: /ALUMIN/, name: "aluminium", color: "#c9ccd2" },
  { re: /STAINLESS|\bSS\b|A2\b|A4\b/, name: "stainless steel", color: "#c9cdd1" },
  { re: /BLACK/, name: "black", color: "#25262a" },
  { re: /STEEL|ZINC|\bZN\b/, name: "steel", color: "#b6bbc1" },
];

/** A mechanical part as read from words. */
export type Hardware = {
  kind: HardwareKind;
  /** "M3" */
  thread: string;
  /** Thread diameter, mm. */
  d: number;
  /** Screw shank or standoff body length, mm (0 for a nut or washer). */
  length: number;
  /** "hex" or "round" (standoffs); "pan" or "socket" (screws). */
  form: string;
  material: string;
  color: string;
  /** A standoff's male thread out of one end (M-F), mm long. */
  stud: number;
};

/** Words that make a line another part that happens to say "screw" or "spacer" (a screw terminal, an LED spacer kit). */
const NOT_HARDWARE = /TERM|CONN|BLOCK|HEADER|FUSE|RELAY|SWITCH|HEAT\s?SINK|\bIC\b|\bCAP\b(?!\s?SCREW)|\bRES\b|\bLED\b|DRIVER|HOLDER|CLAMP|PIN\s?SOCKET/;

const KIND_WORDS: [RegExp, HardwareKind][] = [
  [/STAND-?\s?OFF|\bSPACER|\bPILLAR|\bSTDOFF\b/, "standoff"],
  [/\bWASHER/, "washer"],
  [/\bNUT\b|\bNUTS\b/, "nut"],
  [/\bSCREW|\bBOLT\b|\bSCR\b/, "screw"],
];

/** The thread a text names: "M3", "M2.5", "4-40"; null when it names none. */
export function threadOf(t: string): string | null {
  const m = t.match(/\bM\s?(2\.5|2|3|4|5|6)(?![0-9.])/);
  if (m) return `M${m[1]}`;
  const u = t.match(/(?:#|\b)(2-56|4-40|6-32|8-32)\b/);
  return u ? UNIFIED[u[1]] : null;
}

/** The length a text gives: "M3X8", "M3 x 8 mm", "15MM", "0.5\""; null when it gives none. */
function lengthOf(t: string, thread: string): number | null {
  const x = t.match(new RegExp(`${thread.replace(".", "\\.")}\\s?[X×*]\\s?(\\d+(?:\\.\\d+)?)`));
  if (x) return Number(x[1]);
  const mm = [...t.matchAll(/(\d+(?:\.\d+)?)\s?MM\b/g)].map((m) => Number(m[1])).filter((v) => v >= 2 && v <= 120);
  if (mm.length) return Math.max(...mm);
  const inch = t.match(/(\d?\.\d+|\d(?:\.\d+)?)\s?(?:"|IN\b|INCH)/);
  return inch ? Math.round(Number(inch[1]) * 25.4 * 10) / 10 : null;
}

/**
 * A screw, standoff, nut or washer from a BoM line's or a mark's words, with its thread, length, form and material;
 * null for anything else. Needs the kind word and a thread: a line saying only "SPACER" is not sized here.
 */
export function hardwareOf(text: string): Hardware | null {
  const t = text.toUpperCase().replace(/\s+/g, " ");
  if (NOT_HARDWARE.test(t)) return null;
  const kind = KIND_WORDS.find(([re]) => re.test(t))?.[1];
  if (!kind) return null;
  const thread = threadOf(t);
  if (!thread) return null;
  const mat = MATERIALS.find((m) => m.re.test(t)) ?? (kind === "standoff" && !/HEX/.test(t) ? MATERIALS[0] : MATERIALS[MATERIALS.length - 1]);
  const d = Number(thread.slice(1));
  const length = kind === "screw" || kind === "standoff" ? (lengthOf(t, thread) ?? (kind === "screw" ? 8 : 10)) : 0;
  const form = kind === "standoff" ? (/ROUND|\bRND\b|CYLIND/.test(t) && !/HEX/.test(t) ? "round" : "hex") : kind === "screw" ? (/SOCKET|CHEESE|CAP\s?SCREW|ALLEN|HEX\s?SOCKET/.test(t) ? "socket" : "pan") : "";
  const stud = kind === "standoff" && /\bM-?\/?F\b|MALE[- ]FEMALE|MALE\/FEMALE/.test(t) ? Math.min(8, Math.max(3, d * 2)) : 0;
  return { kind, thread, d, length, form, material: mat.name, color: mat.color, stud };
}

/** The words a hand-made mark is saved with, so it reads back as the same part ("Standoff M3 × 15 mm hex nylon"). */
export function hardwareWords(h: Pick<Hardware, "kind" | "thread" | "length" | "form" | "material">): string {
  const name = h.kind[0].toUpperCase() + h.kind.slice(1);
  const len = h.kind === "screw" || h.kind === "standoff" ? ` × ${h.length} mm` : "";
  return `${name} ${h.thread}${len}${h.form ? ` ${h.form}` : ""} ${h.material}`.trim();
}

/** The catalogue of hand-markable hardware the board view offers, with the side each usually goes on. */
export const MARKABLE: { kind: HardwareKind; label: string; side: "TOP" | "BOTTOM"; lengths: number[]; materials: string[]; forms: string[] }[] = [
  { kind: "screw", label: "Screw", side: "TOP", lengths: [4, 5, 6, 8, 10, 12, 16, 20], materials: ["steel", "stainless steel", "nylon", "black"], forms: ["pan", "socket"] },
  { kind: "standoff", label: "Standoff", side: "BOTTOM", lengths: [5, 6, 8, 10, 12, 15, 20, 25, 30], materials: ["nylon", "brass", "steel", "aluminium"], forms: ["hex", "round"] },
  { kind: "nut", label: "Nut", side: "BOTTOM", lengths: [], materials: ["steel", "stainless steel", "nylon"], forms: [] },
  { kind: "washer", label: "Washer", side: "TOP", lengths: [], materials: ["steel", "stainless steel", "nylon"], forms: [] },
];

/**
 * Other parts a board is given by hand that are neither threaded hardware nor on the BoM with a designator: a name
 * and the block it takes up. The sizes are starting points the planner changes to the part in hand, not datasheet
 * values; the colour is what such a part usually looks like.
 */
export const OTHER_PARTS: { name: string; size: [number, number, number]; side: "TOP" | "BOTTOM"; color: string }[] = [
  { name: "Heatsink", size: [20, 20, 10], side: "TOP", color: "#17181a" },
  { name: "Bracket", size: [20, 10, 10], side: "TOP", color: "#b6bbc1" },
  { name: "Shield can", size: [20, 15, 3], side: "TOP", color: "#c9cdd1" },
  { name: "Battery holder", size: [25, 22, 6], side: "TOP", color: "#25262a" },
  { name: "Cable tie mount", size: [10, 10, 4], side: "TOP", color: "#e9e4d4" },
  { name: "Thermal pad", size: [15, 15, 1], side: "TOP", color: "#8fa3b8" },
  { name: "Insulator", size: [20, 15, 0.5], side: "BOTTOM", color: "#d8cfa8" },
  { name: "Rubber foot", size: [8, 8, 3], side: "BOTTOM", color: "#25262a" },
  { name: "Label", size: [20, 10, 0.2], side: "TOP", color: "#f2f1ec" },
];

const OTHER_COLOR = "#8a8f98";
const mm = (v: number) => String(Math.round(v * 100) / 100);

/** The words another hand-marked part is saved with, so it reads back as the same block: "Heatsink 20 × 20 × 10 mm". */
export function markedPartWords(name: string, length: number, width: number, height: number): string {
  return `${name.replace(/\s+/g, " ").trim().slice(0, 60)} ${mm(length)} × ${mm(width)} × ${mm(height)} mm`;
}

/** A hand-marked part from its words: its name and its block, mm; null for words not written by `markedPartWords`. */
export function markedPartOf(text: string): { name: string; length: number; width: number; height: number; color: string } | null {
  const m = text.replace(/\s+/g, " ").trim().match(/^(.+?) (\d+(?:\.\d+)?) × (\d+(?:\.\d+)?) × (\d+(?:\.\d+)?) MM$/i);
  if (!m) return null;
  const [length, width, height] = [Number(m[2]), Number(m[3]), Number(m[4])];
  if (!(length > 0 && width > 0 && height > 0) || length > 500 || width > 500 || height > 200) return null;
  const upper = m[1].toUpperCase();
  const preset = OTHER_PARTS.find((o) => upper.includes(o.name.toUpperCase()));
  const material = MATERIALS.find((x) => x.re.test(upper));
  return { name: m[1], length, width, height, color: material?.color ?? preset?.color ?? OTHER_COLOR };
}

/** The reference designator prefix for a hand-marked part with no BoM designator: MP, mechanical part (ASME Y14.44). */
export const MECHANICAL_PREFIX = "MP";

// ── Power modules a driver board is mounted on

/** A power module's outline, mm: overall length (x) and width (z) over its terminals, the baseplate, heights. */
export type ModuleOutline = {
  family: string;
  /** Overall, along the module's length (x) and across it over the power terminals (z). */
  length: number;
  width: number;
  /** Baseplate, x and z. */
  base: [number, number];
  /** Housing height above the baseplate's underside, and to the tips of the signal pins. */
  housing: number;
  pins: number;
  /** Power screw terminals: along x (centres), the across-z offset of the two rows, the thread. */
  terminals: { x: number[]; z: number; thread: string };
  /** Baseplate mounting holes (x, z) and their diameter. */
  holes: { at: [number, number][]; d: number };
  /** Signal pins (x, z) — PressFIT or solder pins into the driver board. */
  signal: [number, number][];
  color: string;
  source: string;
};

const ECONOPACK_PLUS_D: ModuleOutline = {
  family: "EconoPACK+ D",
  length: 164.6,
  width: 152,
  base: [157.5, 137],
  housing: 17,
  pins: 20.55,
  terminals: { x: [-61, -39, -11, 11, 39, 61], z: 68.5, thread: "M6" },
  holes: { at: [-73.25, -25, 25, 73.25].flatMap((x) => [[x, -55] as [number, number], [x, 55] as [number, number]]), d: 5.6 },
  signal: [72, 25, -25, -72].flatMap((x) => [-40, -17.15, -13.34, 9.53, 13.34].map((z) => [x, z] as [number, number])),
  color: "#2b2d30",
  source:
    "Infineon FS450R17OP4P datasheet v3.0 (2018-05-23), package outline: 152 × 164.6 mm overall, baseplate 137 × 157.5 mm, 17 mm housing, 20.55 mm to the PressFIT pin tips, 12 M6 power terminals 22 mm apart in pairs, 8 baseplate holes 110 mm apart across; pin and hole rows placed from the drawing (layout, not measured)",
};

/** Power module families by their maker's part numbers. Only outlines read off a datasheet are listed. */
export const POWER_MODULES: { re: RegExp; outline: ModuleOutline }[] = [
  // Infineon: FS (sixpack) / FF (half bridge) / FP (PIM), current, R, voltage /10, then the housing: O = EconoPACK+ D.
  { re: /^F[SFP]\d{2,4}R\d{2}O[A-Z]\d/, outline: ECONOPACK_PLUS_D },
];

export function moduleOutlineOf(mpn: string | null | undefined): ModuleOutline | null {
  const m = (mpn ?? "").toUpperCase().trim();
  return POWER_MODULES.find((x) => x.re.test(m))?.outline ?? null;
}
