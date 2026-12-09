/**
 * Is this catalogue part the part the BoM line asks for? (Phase 85, fix workbook RC-3.) The line is read for its
 * value, tolerance, ratings, technology and lands; a catalogue part is read the same way from its parameters, with
 * its description as the fallback; the rules in src/knowledge/substitution.ts then say fits, deviation or excluded.
 * A list may say "fits" only for parts every check ran on and passed. Pure.
 */
import {
  CHIP_CODES,
  CLASS_FROM_CHIP_SIZE,
  DIELECTRICS,
  IPC_MOULDED_LANDS,
  MOLDED_CASES,
  MOUNT_WORDS,
  NON_POLAR_WORDS,
  ORDERING_SUFFIXES,
  OTHER_KINDS,
  REQUIRED_TO_FIT,
  SAFETY_CLASS_WORDS,
  SUBSTITUTION_RULES,
  TECHNOLOGY_CLASSES,
  UNSORTED_CATEGORIES,
  classOfCategory,
  technologyClass,
  type SubstituteKind,
} from "@/knowledge/substitution";
import { chipCodeOf, parseDescription, type ParsedDescription } from "./describe";

export type Mount = "SMD" | "THT";

/** The lands a part sits on, as far as they are known. */
export type Lands = {
  mount: Mount | null;
  /** Chip size, as the inch code ("0603"). */
  chip: string | null;
  /** A can's body, diameter × height in mm ("10x16"), or a moulded case by its EIA size ("3528"), when the text gives it. */
  body: string | null;
  /** Through-hole lead spacing, mm. */
  pitchMm: number | null;
};

export type Unread = "value" | "voltage" | "technology" | "lands" | "dielectric";

/** A tolerance's two sides, %: ±10 % is 10 and 10, "+80/−20 %" is 80 and 20. */
export type Tolerance = { plusPct: number; minusPct: number };

/** What a BoM line asks for. */
export type Requested = {
  kind: SubstituteKind | null;
  /** Another kind of part the line names, with its article ("a thermistor", "an LED"): it is not compared with plain passives. */
  otherKind: string | null;
  /** Farads, ohms or henries. */
  value: number | null;
  /** As the line states it, % (the wider side of an asymmetric one). */
  tolerancePct: number | null;
  /** As the line states it, both sides. */
  tolerance: Tolerance | null;
  /** The tolerance a part may have when the line states none: the usual one for its technology, %. */
  usualTolerancePct: number | null;
  /** A DC rating, V. */
  voltage: number | null;
  /** An AC rating, V ("275VAC"). */
  voltageAc: number | null;
  /** Mains safety classes asked ("X2"). */
  safety: string[];
  /** The line asks for a non-polar (bipolar) part of a polarised technology. */
  nonPolar: boolean;
  power: number | null;
  current: number | null;
  dielectric: string | null;
  /** Technology class key (src/knowledge/substitution.ts). */
  technology: string | null;
  lands: Lands;
  /** Where the lands were read: the BoM line, the board under its designators, or nowhere. */
  landsFrom: "bom" | "board" | null;
  /** The BoM and the board name different lands for this line — nothing may be said to fit until that is settled. */
  landsConflict: string | null;
  /** What the line does not give, of what its kind needs before a part may be said to fit. */
  unread: Unread[];
  /** The value was read, so parts can be compared with it. */
  judgeable: boolean;
  /** "1000 µF 25 V aluminium electrolytic, through-hole 5.08 mm". */
  label: string;
};

/** A catalogue part, read for the same attributes. */
export type Offered = {
  kind: SubstituteKind | null;
  otherKind: string | null;
  value: number | null;
  tolerancePct: number | null;
  tolerance: Tolerance | null;
  voltage: number | null;
  voltageAc: number | null;
  safety: string[];
  nonPolar: boolean;
  power: number | null;
  current: number | null;
  dielectric: string | null;
  technology: string | null;
  lands: Lands;
  /** The catalogue's package name, for wording. */
  packageName: string | null;
};

export type Verdict = {
  verdict: "fits" | "deviation" | "excluded";
  /** Why it is not a plain fit, in the page's words. */
  why: string[];
  /** The checks that ran and passed ("1000 µF", "35 V ≥ 25 V"). */
  checked: string[];
};

export type LineText = {
  description?: string | null;
  value?: string | null;
  package?: string | null;
  /** What the board shows under the line's designators: land patterns read off the copper, CAD footprints, mounting. */
  board?: { coppers?: (string | null)[]; footprints?: (string | null)[]; mounts?: (string | null)[] } | null;
};

export type PartFacts = {
  categorySlug?: string | null;
  description?: string | null;
  packageName?: string | null;
  packageMount?: string | null;
  packagePitchMm?: number | null;
  /** The part's own mounting flag; SMD is the default of an imported part, so only THT is taken as a fact. */
  mountType?: string | null;
  /** Numeric parameters in SI units and text parameters, by key. */
  num?: Record<string, number | null | undefined>;
  text?: Record<string, string | null | undefined>;
};

const BODY = /(?<![\d.])(\d{1,2}(?:\.\d)?)\s*[xX×*]\s*(\d{1,2}(?:\.\d{1,2})?)(?![\d.])/;
const IPC_MOULDED = new RegExp(`(?<![A-Z])(?:${IPC_MOULDED_LANDS})(\\d{4})(?!\\d)`, "i");
const PRIMARY: Record<SubstituteKind, "capacitance" | "resistance" | "inductance"> = { capacitor: "capacitance", resistor: "resistance", inductor: "inductance" };
const KIND_NAME: Record<SubstituteKind, string> = { capacitor: "capacitor", resistor: "resistor", inductor: "inductor" };
const METRIC_OF = new Map(CHIP_CODES.map((c) => [c.inch, c.metric]));

const trim = (n: number) => String(Number(n.toPrecision(4)));

/** "1000 µF", "22 pF", "4.7 kΩ", "10 µH" — the way a buyer writes the value. */
export function valueLabel(kind: SubstituteKind, v: number): string {
  if (kind === "capacitor") return v < 1e-9 ? `${trim(v * 1e12)} pF` : v < 1e-6 ? `${trim(v * 1e9)} nF` : v < 1 ? `${trim(v * 1e6)} µF` : `${trim(v)} F`;
  if (kind === "resistor") return v === 0 ? "0 Ω" : v < 1 ? `${trim(v * 1e3)} mΩ` : v < 1e3 ? `${trim(v)} Ω` : v < 1e6 ? `${trim(v / 1e3)} kΩ` : `${trim(v / 1e6)} MΩ`;
  return v < 1e-6 ? `${trim(v * 1e9)} nH` : v < 1e-3 ? `${trim(v * 1e6)} µH` : v < 1 ? `${trim(v * 1e3)} mH` : `${trim(v)} H`;
}

/** "±10 %", "+80/−20 %". */
export const toleranceLabel = (t: Tolerance) => (t.plusPct === t.minusPct ? `±${trim(t.plusPct)} %` : `+${trim(t.plusPct)}/−${trim(t.minusPct)} %`);

function classFromWords(kind: SubstituteKind | null, text: string): string | null {
  for (const t of TECHNOLOGY_CLASSES) {
    if ((kind && t.kind !== kind) || !t.words) continue;
    if (new RegExp(t.words, "i").test(text)) return t.key;
  }
  return null;
}

/** Another kind of part the text names (src/knowledge/substitution.ts OTHER_KINDS), by its label. */
export function otherKindOf(text: string | null | undefined): string | null {
  const t = text ?? "";
  return OTHER_KINDS.find((k) => new RegExp(k.words, "i").test(t))?.label ?? null;
}

function mountFromWords(text: string): Mount | null {
  return MOUNT_WORDS.find((m) => new RegExp(m.words, "i").test(text))?.mount ?? null;
}

/** A can's body, diameter × height: both at least 3 mm, so the "1×2" of a pin grid is not taken for one. */
function bodyOf(text: string | null | undefined): string | null {
  const m = (text ?? "").match(BODY);
  return m && Number(m[1]) >= 3 && Number(m[2]) >= 3 ? `${Number(m[1])}x${Number(m[2])}` : null;
}

/**
 * A moulded tantalum or polymer case by its EIA size: "Case B", "SIZE B", "CAPMP3528…" and "3528" are the same
 * lands. A case letter is read only where the part is a moulded one — the line's technology, or the text itself — for
 * an aluminium can's maker uses the letters for its can diameters.
 */
function caseOf(text: string | null | undefined, mouldedLine: boolean): string | null {
  const t = text ?? "";
  const ipc = t.match(IPC_MOULDED)?.[1];
  if (ipc && Object.values(MOLDED_CASES).includes(ipc)) return ipc;
  const moulded = mouldedLine || /\bTANT|POLYMER|MOULD|MOLD/i.test(t);
  if (moulded) {
    const letter = t.match(/\b(?:CASE|SIZE)[\s-]*([A-Z])\b/i)?.[1]?.toUpperCase();
    if (letter && MOLDED_CASES[letter]) return MOLDED_CASES[letter];
  }
  // A bare "3216" is a moulded case only where the text speaks of one; elsewhere it may be a metric chip size.
  if (!moulded && !/\bCASE\b/i.test(t)) return null;
  return t.match(/(?<![\d.])(\d{4})(?![\d.])/g)?.find((c) => Object.values(MOLDED_CASES).includes(c)) ?? null;
}

/** The lands a text names: a moulded case, a chip size, a can's body, a lead spacing, how it mounts. */
function landsOf(text: string, mouldedLine: boolean): Lands {
  const ipcMoulded = IPC_MOULDED.test(text);
  const chip = ipcMoulded ? null : chipCodeOf(text);
  const moulded = chip ? null : caseOf(text, mouldedLine);
  const pitch = text.match(/through-hole,\s*(\d+(?:\.\d+)?)\s*mm/i) ?? text.match(/\b(?:pitch|P)\s*[=:]?\s*(\d+(?:\.\d+)?)\s*mm\b/i);
  const tht = /through-hole/i.test(text) || mountFromWords(text) === "THT";
  return { mount: chip || moulded ? "SMD" : tht ? "THT" : mountFromWords(text), chip, body: chip ? null : (moulded ?? bodyOf(text)), pitchMm: pitch ? Number(pitch[1]) : null };
}

const known = (l: Lands) => !!l.chip || !!l.body || l.pitchMm !== null;
const bodyLabel = (b: string) => (b.includes("x") ? `${b.replace("x", " × ")} mm` : `case ${b}`);
const landsLabel = (l: Lands) =>
  [l.chip, l.body ? bodyLabel(l.body) : null, l.mount === "THT" ? `through-hole${l.pitchMm !== null ? ` ${l.pitchMm} mm` : ""}` : !l.chip && l.mount === "SMD" ? "surface-mount" : null].filter(Boolean).join(", ");

/** Every value of a list agrees (ignoring blanks): that value, else null. */
function agreed<T>(list: (T | null)[]): T | null {
  const set = [...new Set(list.filter((x): x is T => x !== null).map((x) => JSON.stringify(x)))];
  return set.length === 1 ? (JSON.parse(set[0]) as T) : null;
}

/** The mains safety classes a capacitor's text names ("X2", "X1/Y2"). */
function safetyOf(kind: SubstituteKind | null, text: string): string[] {
  if (kind !== "capacitor") return [];
  const out = new Set<string>();
  for (const m of text.matchAll(new RegExp(SAFETY_CLASS_WORDS, "gi"))) {
    out.add(`${m[1].toUpperCase()}${m[2]}`);
    if (m[3]) out.add(`${m[3].toUpperCase()}${m[4]}`);
  }
  return [...out];
}

const sides = (d: ParsedDescription): Tolerance | null =>
  d.tolerancePlus !== undefined && d.toleranceMinus !== undefined ? { plusPct: d.tolerancePlus, minusPct: d.toleranceMinus } : d.tolerance !== undefined ? { plusPct: d.tolerance, minusPct: d.tolerance } : null;

/** Reads what a BoM line asks for. */
export function readRequested(line: LineText): Requested {
  const text = [line.value, line.description, line.package].filter(Boolean).join(" ");
  const d = parseDescription(line.value, line.description, line.package);
  const otherKind = otherKindOf(text);
  const kind = d.kind;
  const value = kind ? (d[PRIMARY[kind]] ?? null) : null;
  const worded = kind ? classFromWords(kind, text) : null;
  const mouldedLine = !!technologyClass(worded)?.mouldedCase;

  // The lands: the BoM's own package first, then what the board shows under every one of the line's designators.
  const own = landsOf([line.package, line.description].filter(Boolean).join(" "), mouldedLine);
  const b = line.board;
  const seen = (b?.coppers ?? []).map((c, i) => {
    const l = landsOf([c, b?.footprints?.[i]].filter(Boolean).join(" "), mouldedLine);
    const m = b?.mounts?.[i];
    return { ...l, mount: l.mount ?? (m === "THT" || m === "SMD" ? m : null) };
  });
  const board: Lands = seen.length
    ? { mount: agreed(seen.map((s) => s.mount)), chip: agreed(seen.map((s) => s.chip)), body: agreed(seen.map((s) => s.body)), pitchMm: agreed(seen.map((s) => s.pitchMm)) }
    : { mount: null, chip: null, body: null, pitchMm: null };
  const conflict =
    own.chip && board.chip && own.chip !== board.chip
      ? `the BoM says ${own.chip}, the board's lands are ${board.chip}`
      : own.mount && board.mount && own.mount !== board.mount
        ? `the BoM says ${own.mount === "THT" ? "through-hole" : "surface-mount"}, the board's lands are ${board.mount === "THT" ? "through-hole" : "surface-mount"}`
        : null;
  const lands: Lands = known(own) ? { ...own, mount: own.mount ?? board.mount, pitchMm: own.pitchMm ?? (own.chip ? null : board.pitchMm) } : known(board) ? { ...board, mount: board.mount ?? own.mount } : { ...own, mount: own.mount ?? board.mount };
  const landsFrom = conflict ? null : known(own) ? "bom" : known(board) ? "board" : null;

  const technology = kind ? (worded ?? (lands.chip ? (CLASS_FROM_CHIP_SIZE[kind] ?? null) : null)) : null;
  const cls = technologyClass(technology);
  const voltage = d.voltageDc ?? null;
  const voltageAc = d.voltageAc ?? null;

  const need: Unread[] = kind ? [...REQUIRED_TO_FIT[kind], ...(cls?.mustGive ?? [])] : ["value"];
  const unread = need.filter((n) =>
    n === "value" ? value === null : n === "voltage" ? voltage === null && voltageAc === null : n === "technology" ? technology === null : n === "dielectric" ? !d.dielectric : !landsFrom,
  );
  if (!kind && !unread.includes("value")) unread.push("value");

  const volts = [voltage !== null ? `${trim(voltage)} V` : null, voltageAc !== null ? `${trim(voltageAc)} V AC` : null].filter(Boolean).join(" ");
  const what = kind && value !== null ? [valueLabel(kind, value), volts || null, technologyClass(technology)?.label ?? KIND_NAME[kind]].filter(Boolean).join(" ") : "";
  const label = what && landsFrom && landsLabel(lands) ? `${what}, ${landsLabel(lands)}` : what;
  const tolerance = sides(d);
  return {
    kind,
    otherKind,
    value,
    tolerancePct: d.tolerance ?? null,
    tolerance,
    usualTolerancePct: cls?.defaultTolerancePct ?? null,
    voltage,
    voltageAc,
    safety: safetyOf(kind, text),
    nonPolar: new RegExp(NON_POLAR_WORDS, "i").test(text),
    power: d.power ?? null,
    current: d.current ?? null,
    dielectric: d.dielectric ?? null,
    technology,
    lands,
    landsFrom,
    landsConflict: conflict,
    unread,
    // A line that names another kind of part (a thermistor's "10K", a bead's "600 OHM") is never compared with plain passives.
    judgeable: !!kind && value !== null && !otherKind,
    label,
  };
}

/** Reads a catalogue part the same way: its parameters first, its description where a parameter is missing. */
export function readOffered(p: PartFacts): Offered {
  const cls = classOfCategory(p.categorySlug);
  // Filed under another kind of part (a thermistor, a bead, an array, an IC): not a plain passive, whatever its words.
  const filedElsewhere = !!p.categorySlug && !cls && !UNSORTED_CATEGORIES.includes(p.categorySlug);
  const d = parseDescription(p.description, p.packageName);
  const otherKind = otherKindOf(p.description);
  const kind = filedElsewhere || otherKind ? null : (cls?.kind ?? d.kind);
  const num = p.num ?? {};
  const fromText = (key: "capacitance" | "resistance" | "inductance") => (d.kind === kind ? (d[key] ?? null) : null);
  const value = kind ? (num[PRIMARY[kind]] ?? fromText(PRIMARY[kind])) : null;
  const text = [p.packageName, p.description].filter(Boolean).join(" ");
  const technology = cls?.key ?? classFromWords(kind, p.description ?? "");
  const mouldedPart = !!technologyClass(technology)?.mouldedCase;
  const chip = (p.packageName && IPC_MOULDED.test(p.packageName) ? null : chipCodeOf(p.packageName)) ?? (p.packageName ? null : chipCodeOf(p.description));
  const pkgMount = p.packageMount === "THT" || p.packageMount === "SMD" ? p.packageMount : null;
  const mount: Mount | null = pkgMount ?? (chip ? "SMD" : p.mountType === "THT" ? "THT" : mountFromWords(text));
  const tolNum = num.tolerance ?? null;
  // The catalogue's "voltage" is the rated DC voltage, unless the part's own words give that figure as AC ("310 VAC X2").
  const acOnly = d.voltageAc !== undefined && d.voltageDc === undefined;
  const dcParam = num.voltage ?? null;
  const voltage = dcParam !== null && !(acOnly && Math.abs(dcParam - d.voltageAc!) < 1e-9) ? dcParam : (d.voltageDc ?? null);
  return {
    kind,
    otherKind,
    value,
    tolerancePct: tolNum ?? d.tolerance ?? null,
    tolerance: tolNum !== null ? { plusPct: tolNum, minusPct: tolNum } : sides(d),
    voltage,
    voltageAc: d.voltageAc ?? null,
    safety: safetyOf(kind, text),
    nonPolar: new RegExp(NON_POLAR_WORDS, "i").test(p.description ?? ""),
    power: num.power ?? d.power ?? null,
    current: num.current ?? num.isat ?? d.current ?? null,
    dielectric: p.text?.dielectric ?? d.dielectric ?? null,
    // A chip size says ceramic or chip resistor for a part whose category and words do not, as for a line.
    technology: technology ?? (kind && chip ? (CLASS_FROM_CHIP_SIZE[kind] ?? null) : null),
    lands: { mount, chip, body: chip ? null : (caseOf(p.packageName, mouldedPart) ?? bodyOf(p.packageName)), pitchMm: p.packagePitchMm ?? null },
    packageName: p.packageName ?? null,
  };
}

const mountName = (m: Mount) => (m === "THT" ? "through-hole" : "surface-mount");
/** One size for a chip and a moulded case, metric: an 1206 chip and a case A (3216) sit on the same lands. */
const sizeKey = (l: Lands) => (l.chip ? (METRIC_OF.get(l.chip) ?? l.chip) : l.body && !l.body.includes("x") ? l.body : null);
const sizeLabel = (l: Lands) => l.chip ?? (l.body ? bodyLabel(l.body) : "");

/** Do the part's lands sit on the lands asked for? */
function judgeLands(r: Requested, o: Offered): { state: "ok" | "unchecked" | "no"; text: string } {
  const want = r.lands;
  const have = o.lands;
  if (want.mount && have.mount && want.mount !== have.mount) return { state: "no", text: `${mountName(have.mount)}${have.chip ? ` ${have.chip}` : ""}, the lands are ${mountName(want.mount)}` };
  if (r.landsConflict) return { state: "unchecked", text: `lands not settled: ${r.landsConflict}` };
  if (!r.landsFrom) return { state: "unchecked", text: "lands not checked: the BoM gives no package" };
  const wantKey = sizeKey(want);
  const haveKey = sizeKey(have);
  if (wantKey) {
    if (haveKey) return haveKey === wantKey ? { state: "ok", text: sizeLabel(want) } : { state: "no", text: `${sizeLabel(have)} does not sit on ${sizeLabel(want)} lands` };
    if (have.body) return { state: "no", text: `${bodyLabel(have.body)} body, the lands are for ${sizeLabel(want)}` };
    return o.packageName ? { state: "no", text: `${o.packageName} does not sit on ${sizeLabel(want)} lands` } : { state: "unchecked", text: "package not on file" };
  }
  if (haveKey) return { state: "no", text: have.chip ? `a ${have.chip} chip does not sit on these lands` : `a ${bodyLabel(have.body!)} part does not sit on these lands` };
  if (want.body && have.body) {
    if (want.body === have.body) return { state: "ok", text: bodyLabel(want.body) };
    const samePitch = want.pitchMm !== null && have.pitchMm !== null && Math.abs(want.pitchMm - have.pitchMm) <= SUBSTITUTION_RULES.leadPitchSlackMm;
    return samePitch ? { state: "unchecked", text: `another body (${bodyLabel(have.body)} for ${bodyLabel(want.body)}): check the room and the height` } : { state: "no", text: `${bodyLabel(have.body)} body, the lands are for ${bodyLabel(want.body)}` };
  }
  if (want.pitchMm !== null) {
    if (have.pitchMm === null) return { state: "unchecked", text: `lead spacing not on file (lands: ${want.pitchMm} mm)` };
    return Math.abs(want.pitchMm - have.pitchMm) <= SUBSTITUTION_RULES.leadPitchSlackMm ? { state: "ok", text: `${have.pitchMm} mm lead spacing` } : { state: "no", text: `${have.pitchMm} mm lead spacing, the lands are ${want.pitchMm} mm apart` };
  }
  return { state: "unchecked", text: "lands not checked" };
}

/**
 * Does a dielectric stand in for the one asked: it covers the whole temperature range and changes no more over it
 * (src/knowledge/substitution.ts DIELECTRICS). An unknown code is not compared.
 */
export function dielectricCovers(asked: string, offered: string): boolean | null {
  const a = DIELECTRICS[asked];
  const o = DIELECTRICS[offered];
  if (!a || !o) return null;
  return o.lowC <= a.lowC && o.highC >= a.highC && o.changePct <= a.changePct;
}

/** One mains safety class asked against the classes a part carries. */
function safetyCheck(asked: string, have: string[]): { state: "ok" | "unchecked" | "no"; text: string } {
  if (!have.length) return { state: "unchecked", text: `safety class ${asked} not on file` };
  const [letter, n] = [asked[0], Number(asked.slice(1))];
  const same = have.find((h) => h[0] === letter && Number(h.slice(1)) <= n);
  if (same) return { state: "ok", text: `class ${same}` };
  // A Y (line-to-earth) part for an X place is engineering's call; an X part, or a lower class, never.
  if (letter === "X" && have.some((h) => h[0] === "Y")) return { state: "unchecked", text: `class ${have.join("/")} for ${asked}` };
  return { state: "no", text: `class ${have.join("/")}, not ${asked}` };
}

/** One catalogue part against the part asked for. */
export function judge(r: Requested, o: Offered): Verdict {
  const why: string[] = [];
  const checked: string[] = [];
  const out = (reason: string): Verdict => ({ verdict: "excluded", why: [reason], checked });
  if (r.otherKind) return { verdict: "deviation", why: [`the BoM line is ${r.otherKind} — not compared`], checked };
  if (!r.judgeable || !r.kind || r.value === null) return { verdict: "deviation", why: ["the BoM line's value could not be read"], checked };
  const kind = r.kind;
  if (o.otherKind) return out(`${o.otherKind}, not a ${KIND_NAME[kind]}`);
  if (o.kind !== kind) return out(o.kind ? `a ${KIND_NAME[o.kind]}, not a ${KIND_NAME[kind]}` : `not a ${KIND_NAME[kind]}`);

  // Value: the same nominal value fits; another value is another part (SUBSTITUTION_RULES.otherValueIs).
  if (o.value === null) return out("value not on file — cannot be compared");
  {
    // A zero-ohm link is only ever replaced by a zero-ohm link.
    const off = r.value === 0 ? (o.value === 0 ? 0 : Infinity) : Math.abs(o.value - r.value) / r.value;
    if (off > SUBSTITUTION_RULES.sameValueShare) return out(`${valueLabel(kind, o.value)}, not ${valueLabel(kind, r.value)}`);
    checked.push(valueLabel(kind, o.value));
  }

  // Tolerance: the one stated, side by side; where the line states none, the usual one for its technology.
  const askedTol = r.tolerance ?? (r.usualTolerancePct !== null ? { plusPct: r.usualTolerancePct, minusPct: r.usualTolerancePct } : null);
  if (r.tolerance && !o.tolerance) why.push("tolerance not on file");
  else if (askedTol && o.tolerance && (o.tolerance.plusPct > askedTol.plusPct + 1e-9 || o.tolerance.minusPct > askedTol.minusPct + 1e-9))
    why.push(r.tolerance ? `${toleranceLabel(o.tolerance)} for ${toleranceLabel(askedTol)}` : `${toleranceLabel(o.tolerance)}, wider than the usual ${toleranceLabel(askedTol)}`);
  else if (r.tolerance && o.tolerance) checked.push(toleranceLabel(o.tolerance));

  // Ratings: never below what the line asks, and a figure the line states that the part does not is not a fit.
  if (r.voltage !== null) {
    if (o.voltage === null) why.push(o.voltageAc !== null ? `rated ${trim(o.voltageAc)} V AC; a DC rating is not on file` : "voltage rating not on file");
    else if (o.voltage < r.voltage) return out(`rated ${trim(o.voltage)} V, under ${trim(r.voltage)} V`);
    else checked.push(o.voltage === r.voltage ? `${trim(o.voltage)} V` : `${trim(o.voltage)} V ≥ ${trim(r.voltage)} V`);
  }
  if (r.voltageAc !== null) {
    // A DC figure says nothing of an AC one: a 400 V DC film part is not rated for 275 V AC across the mains.
    if (o.voltageAc === null) why.push(o.voltage !== null ? `rated ${trim(o.voltage)} V DC; an AC rating is not on file` : "AC voltage rating not on file");
    else if (o.voltageAc < r.voltageAc) return out(`rated ${trim(o.voltageAc)} V AC, under ${trim(r.voltageAc)} V AC`);
    else checked.push(`${trim(o.voltageAc)} V AC`);
  }
  if (r.voltage === null && r.voltageAc === null && r.unread.includes("voltage")) why.push("the BoM gives no voltage");
  for (const asked of r.safety) {
    const s = safetyCheck(asked, o.safety);
    if (s.state === "no") return out(s.text);
    (s.state === "ok" ? checked : why).push(s.text);
  }
  if (r.power !== null) {
    if (o.power === null) why.push("power rating not on file");
    else if (o.power < r.power) return out(`rated ${trim(o.power)} W, under ${trim(r.power)} W`);
    else checked.push(`${trim(o.power)} W`);
  }
  if (r.current !== null) {
    if (o.current === null) why.push("current rating not on file");
    else if (o.current < r.current) return out(`rated ${o.current} A, under ${r.current} A`);
    else checked.push(`${o.current} A`);
  }

  // Technology: the same class, or one the knowledge says engineering may approve.
  const asked = technologyClass(r.technology);
  const got = technologyClass(o.technology);
  if (asked) {
    if (!got) why.push("technology not on file");
    else if (got.key === asked.key) checked.push(got.label);
    else {
      const ok = asked.withApproval.find((a) => a.key === got.key);
      if (!ok) return out(`${got.label}, not ${asked.label}`);
      why.push(`${got.label} for ${asked.label}: ${ok.why}`);
    }
    // A polarised technology: a non-polar line takes a non-polar part only.
    if (asked.polarised && got?.polarised) {
      if (r.nonPolar && !o.nonPolar) return out("polarised, the line asks for non-polar");
      if (!r.nonPolar && o.nonPolar) why.push("non-polar for polarised: another series — check its size");
      else if (r.nonPolar) checked.push("non-polar");
    }
  } else if (r.unread.includes("technology")) why.push(`the BoM does not say which kind of ${KIND_NAME[kind]}`);
  if (got?.key === "ceramic" || asked?.key === "ceramic") {
    if (r.dielectric) {
      const covers = o.dielectric ? dielectricCovers(r.dielectric, o.dielectric) : null;
      if (!o.dielectric) why.push("dielectric not on file");
      else if (covers === false) return out(`${o.dielectric}, not ${r.dielectric}`);
      else if (covers === null) why.push(`${o.dielectric} for ${r.dielectric}: not compared`);
      else checked.push(o.dielectric);
    } else if (r.unread.includes("dielectric")) why.push("the BoM gives no dielectric");
  }

  const lands = judgeLands(r, o);
  if (lands.state === "no") return out(lands.text);
  if (lands.state === "ok") checked.push(lands.text);
  else why.push(lands.text);

  const reasons = [...new Set(why)];
  return { verdict: reasons.length ? "deviation" : "fits", why: reasons, checked };
}

/**
 * May a part of one technology class stand in for another: "same", "approval" (engineering decides), "no", or
 * "unknown" when either side does not say. The matcher uses it so that it never proposes a ceramic for an electrolytic.
 */
export function technologyCheck(askedKey: string | null, offeredKey: string | null): { state: "same" | "approval" | "no" | "unknown"; text: string } {
  const asked = technologyClass(askedKey);
  const got = technologyClass(offeredKey);
  if (!asked || !got) return { state: "unknown", text: "" };
  if (asked.key === got.key) return { state: "same", text: got.label };
  return asked.withApproval.some((a) => a.key === got.key) ? { state: "approval", text: `${got.label} for ${asked.label}` } : { state: "no", text: `${got.label}, not ${asked.label}` };
}

/**
 * The end of a part number that only says how it is packed or finished ("TR", "PBF", "TRLPBF", "T1G", "7F") — up to
 * three of the knowledge's endings run together. Anything else (a value code, a package letter) is another part.
 */
export function isOrderingTail(tail: string): boolean {
  const t = tail.toUpperCase();
  if (!t) return true;
  const split = (rest: string, left: number): boolean => !rest || (left > 0 && ORDERING_SUFFIXES.some((s) => rest.startsWith(s) && split(rest.slice(s.length), left - 1)));
  return split(t, 3);
}

export type Judged<T> = { part: T; verdict: Verdict };

/**
 * Sorts a pool of catalogue parts for a line into those that fit, those engineering would have to approve and those
 * that are another part. The order inside each group is the caller's (availability, then price).
 */
export function substitutes<T>(r: Requested, pool: T[], facts: (p: T) => PartFacts): { fits: Judged<T>[]; deviations: Judged<T>[]; excluded: Judged<T>[] } {
  const all = pool.map((part) => ({ part, verdict: judge(r, readOffered(facts(part))) }));
  return { fits: all.filter((x) => x.verdict.verdict === "fits"), deviations: all.filter((x) => x.verdict.verdict === "deviation"), excluded: all.filter((x) => x.verdict.verdict === "excluded") };
}

/** Values that count as the one asked: the same nominal value, within rounding. */
export function sameValueWindow(r: Requested): { lo: number; hi: number } | null {
  if (r.value === null) return null;
  const s = SUBSTITUTION_RULES.sameValueShare;
  return { lo: r.value * (1 - s) - 1e-18, hi: r.value * (1 + s) + 1e-18 };
}

/**
 * Of the catalogue parts with no value parameter (and unsorted imports whose words may name the line's kind), which
 * to compare with the line: those whose description reads as the line's kind and value. Those whose value cannot be
 * read from their words are counted, for the page must not say they were checked.
 */
export function readablePool<T>(r: Requested, rows: T[], facts: (p: T) => PartFacts, inScope: (p: T) => boolean): { near: T[]; unread: number; ofKind: number } {
  const w = sameValueWindow(r);
  const near: T[] = [];
  let unread = 0;
  let ofKind = 0;
  for (const p of rows) {
    const o = readOffered(facts(p));
    // An unsorted import counts as one of the line's kind only when its words say so.
    if (o.kind !== r.kind || o.otherKind) {
      if (inScope(p)) ofKind++;
      continue;
    }
    ofKind++;
    if (o.value === null) unread++;
    else if (w && o.value >= w.lo && o.value <= w.hi) near.push(p);
  }
  return { near, unread, ofKind };
}

/**
 * How a list of parts for a line may be offered:
 *   judged    — the line's value was read: every part is compared with it, and only a fit is one click away;
 *   blank     — the line asks for nothing yet (a footprint read off the Gerbers): the buyer says which part it is;
 *   unchecked — the line asks for a part that could not be read: the list is just its category and claims nothing.
 */
export type ChoiceMode = "judged" | "blank" | "unchecked";
export type UseMode = "direct" | "confirm" | "none";

/**
 * What the list beside a line may be called, and whether its rows may be taken with one click. "Fits" is only said
 * where a check ran: against the part asked for (judged), or — on a line that asks for nothing — against its package.
 */
export function listOffer(asked: Requested, nothingAsked: boolean, filteredByPackage: boolean): { mode: ChoiceMode; claim: "fits" | "category"; use: UseMode } {
  if (asked.judgeable) return { mode: "judged", claim: fitClaim(asked).mayFit ? "fits" : "category", use: "none" };
  if (nothingAsked && filteredByPackage) return { mode: "blank", claim: "fits", use: "direct" };
  return { mode: nothingAsked ? "blank" : "unchecked", claim: "category", use: "none" };
}

/**
 * How one row may be taken. A fit: one click. Anything else in a list the page drew up: not from there. Anything else
 * the buyer searched for by hand: as a deviation, confirmed with a second click and marked for engineering review.
 */
export function rowUse(list: "catalogue" | "search", verdict: Verdict["verdict"] | null | undefined): UseMode {
  if (!verdict || verdict === "fits") return "direct";
  return list === "search" ? "confirm" : "none";
}

/** May a list for this line say "fits", and what to tell the buyer when it may not. */
export function fitClaim(r: Requested): { mayFit: boolean; missing: string | null } {
  if (r.otherKind && r.kind) return { mayFit: false, missing: `the line is ${r.otherKind}, not a plain ${KIND_NAME[r.kind]}` };
  if (!r.judgeable) return { mayFit: false, missing: "the value could not be read from this line" };
  const words: Record<Unread, string> = { value: "value", voltage: "voltage", technology: "technology", dielectric: "dielectric", lands: r.landsConflict ? "lands (BoM and board disagree)" : "package" };
  return r.unread.length ? { mayFit: false, missing: `${r.unread.map((u) => words[u]).join(", ")} not given` } : { mayFit: true, missing: null };
}
