import { THROUGH_HOLE_SHAPES, bodyForLine, type BodySpec } from "./bodies";
import { boardRefs } from "@/lib/refdes";
import { numberNames } from "@/knowledge/part-bodies";
import { decodeMpn } from "@/lib/bom/mpn-decode";
import { splitMpns } from "@/lib/bom/scrub";
import { PLACEMENT_KIND_LABEL, classifyPlacements, givesPins, isMark, markKindsLabel, noPartName, type MarkKind, type PlacementKind } from "@/lib/board/placement-class";
import { formatValue, isNoValue, looksLikePartName, milliMegaSlip, readReading, sameReading, samePartName, valueKindOf, type Quantity, type Reading, type ValueKind } from "@/lib/board/part-value";

/**
 * Do the BoM and the board agree? (Phase 24) Every designator of the BoM, with the package its line names, against
 * the part placed on the board under that designator, with the footprint the CAD files give it. Pure.
 */

export type Level = "green" | "amber" | "red";
/** "none": nothing to judge the board by (its BoM was read off the board itself), so neither a pass nor a fail. */
export type MatchLevel = Level | "none";
export type MatchStatus = "match" | "mismatch" | "check" | "not-on-board" | "not-in-bom";

/** What a footprint or package name says, reduced to what can be compared. */
export type Signature = { kind: "chip"; size: string } | { kind: "leaded"; family: string; pins: number } | { kind: "named"; name: string };

const CHIPS = ["01005", "0201", "0402", "0603", "0805", "1206", "1210", "1812", "2010", "2512"];
/** IPC-7351 names carry the metric size: RESC1608X55N is an 0603. */
const METRIC: Record<string, string> = { "0402": "01005", "0603": "0201", "1005": "0402", "1608": "0603", "2012": "0805", "3216": "1206", "3225": "1210", "4532": "1812", "5025": "2010", "6332": "2512" };

/** Families that are the same land pattern for our purpose. */
const FAMILY: [RegExp, string][] = [
  [/\b(?:[LTVH]?QFP|PQFP)/, "QFP"],
  [/\b(?:[UVWT]?F?QFPN|[VWUT]?D?QFN|MLF|DFN|SON|WSON|UDFN)/, "QFN"],
  [/\b(?:TSSOP|SSOP|MSOP|VSSOP|QSOP)/, "TSSOP"],
  [/\b(?:SOIC|SOP|SO)(?=[-_ ]?\d)/, "SOIC"],
  [/\b(?:[FTUW]?BGA|CSP|WLCSP)/, "BGA"],
  [/\b(?:P?DIP|DIL)/, "DIP"],
  [/\bPLCC/, "PLCC"],
];

// Customers write the hyphen of a SOT name as a space too ("NPN TRANSISTOR SOT 23").
const NAMED: [RegExp, string][] = [
  [/SOT[- ]?23-3\b/, "SOT-23"],
  [/SOT[- ]?23-?5\b|SOT[- ]?25\b/, "SOT-23-5"],
  [/SOT[- ]?23-?6\b|SOT[- ]?26\b/, "SOT-23-6"],
  [/SOT[- ]?23(?!-?\d)/, "SOT-23"],
  [/SOT[- ]?223/, "SOT-223"],
  [/SOT[- ]?89/, "SOT-89"],
  [/SOT[- ]?323|SC-?70(?!-)/, "SOT-323"],
  // Customers write the hyphen as a space too ("SOD -123", "SOD 123").
  [/SOD\s?-?\s?123/, "SOD-123"],
  [/SOD\s?-?\s?323/, "SOD-323"],
  [/SOD\s?-?\s?882/, "SOD-882"],
  [/TO-?220/, "TO-220"],
  [/TO-?263|D2PAK/, "TO-263"],
  [/TO-?252|\bDPAK/, "TO-252"],
  [/TO-?92/, "TO-92"],
  [/DO-?41/, "DO-41"],
  [/\bSMA\b|DO-?214-?AC/, "SMA"],
  [/\bSMB\b|DO-?214-?AA/, "SMB"],
  [/\bSMC\b|DO-?214-?AB/, "SMC"],
  [/HC-?49|\b49[- ]?US\b/, "HC-49"],
];

/** Reads a package or footprint name ("0603", "C_0603_1608Metric", "LQFP-48_7x7mm_P0.5mm", "SOT-23"). */
export function signature(name: string | null | undefined): Signature | null {
  // CAD names join words with underscores ("C_0603_1608Metric"): treat them as spaces so word boundaries work.
  const f = (name ?? "").toUpperCase().replace(/_/g, " ").trim();
  if (!f) return null;
  const named = NAMED.find(([re]) => re.test(f));
  if (named) return { kind: "named", name: named[1] };
  for (const [re, family] of FAMILY) {
    // A number in mils or millimetres after the family is its body width ("SOIC 150 mil"), not its pin count.
    const m = f.match(new RegExp(`${re.source}[-_ ]?(\\d{1,4})(?![\\d.])(?!\\s?(?:MILS?|MM)\\b)`));
    if (m) return { kind: "leaded", family, pins: Number(m[1]) };
  }
  // A small outline written SO-G8 (a gull-wing SO-8), and Digi-Key's order: the pin count first ("8-SOIC", "16-TSSOP",
  // "144LQFP", "20-VQFN").
  const gull = f.match(/\bSO-?G(\d{1,2})\b/);
  if (gull) return { kind: "leaded", family: "SOIC", pins: Number(gull[1]) };
  const counted = f.match(/(?:^|[^0-9A-Z.])(\d{1,4})-?((?:HT|V|T)?SSOP|MSOP|QSOP|SOIC|SOP|SO|[LTVHP]?QFP|[UVWT]?QFN|[UW]?DFN|W?SON|[FTUL]{0,2}BGA|P?DIP)\b/);
  if (counted) {
    const w = counted[2];
    const family = /SSOP|MSOP|QSOP/.test(w) ? "TSSOP" : /^SO(?:IC|P)?$/.test(w) ? "SOIC" : /QFP/.test(w) ? "QFP" : /QFN|DFN|SON/.test(w) ? "QFN" : /BGA/.test(w) ? "BGA" : /DIP/.test(w) ? "DIP" : null;
    if (family) return { kind: "leaded", family, pins: Number(counted[1]) };
  }
  const ipc = f.match(/\b(?:RESC|CAPC|INDC|LEDC|DIOC|FUSC|BEADC)(\d{4})/);
  if (ipc && METRIC[ipc[1]]) return { kind: "chip", size: METRIC[ipc[1]] };
  const chip = f.match(new RegExp(`(?:^|[^0-9])(${CHIPS.join("|")})(?![0-9])`));
  if (chip) return { kind: "chip", size: chip[1] };
  return null;
}

export const signatureLabel = (s: Signature) => (s.kind === "chip" ? s.size : s.kind === "leaded" ? `${s.family}-${s.pins}` : s.name);

const plain = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Compares the BoM's package with the board's footprint. `who`: whose package it is, where it is not the BoM's own ("matched part"). */
export function compare(bomPkg: string | null | undefined, footprint: string | null | undefined, who = "BoM"): { status: "match" | "mismatch" | "check"; why: string } {
  const a = signature(bomPkg);
  const b = signature(footprint);
  if (!bomPkg?.trim() && !footprint?.trim()) return { status: "check", why: "no package in the BoM and no footprint on the board" };
  if (!bomPkg?.trim()) return { status: "check", why: "the BoM line names no package" };
  if (!footprint?.trim()) return { status: "check", why: "the board files name no footprint" };
  if (a && b) {
    if (a.kind !== b.kind) return { status: "mismatch", why: `${who} ${signatureLabel(a)}, board ${signatureLabel(b)}` };
    const same = a.kind === "chip" ? a.size === (b as typeof a).size : a.kind === "leaded" ? a.family === (b as typeof a).family && a.pins === (b as typeof a).pins : a.name === (b as typeof a).name;
    return same ? { status: "match", why: signatureLabel(a) } : { status: "mismatch", why: `${who} ${signatureLabel(a)}, board ${signatureLabel(b)}` };
  }
  // Names we cannot read (modules, connectors): the same words, or one inside the other, is a match.
  const pa = plain(bomPkg);
  const pb = plain(footprint);
  if (pa === pb || (pa.length >= 4 && pb.includes(pa)) || (pb.length >= 4 && pa.includes(pb))) return { status: "match", why: bomPkg.trim() };
  return { status: "check", why: `cannot compare “${bomPkg.trim()}” with “${footprint.trim()}”` };
}

/**
 * One BoM line. value / description: the line's value cell and description (the value is read from the value cell, else
 * the description); text: both in one string, for callers that do not keep them apart. catalogPkg: the package of the
 * part matched to the line, from our catalogue — compared with the board on its own, since a BoM's package column is
 * often copied from the same CAD data as the board. catalogConfirmed: false when that match is our own guess, not yet
 * confirmed (a disagreement is then to check, not a stop). rawMpn: the part numbers as uploaded (may list alternates).
 * customerPn: the customer's own part number, which a board's value cell sometimes carries.
 */
export type MatchLineIn = {
  id: string;
  lineNo: number;
  refDes: string | null;
  pkg: string | null;
  mpn: string | null;
  dnp: boolean;
  text?: string | null;
  value?: string | null;
  description?: string | null;
  rawMpn?: string | null;
  catalogPkg?: string | null;
  catalogConfirmed?: boolean;
  customerPn?: string | null;
  /** The BoM's own package cell, where `pkg` may be a catalogue package filled in for an empty one. */
  ownPkg?: string | null;
  /** Who makes the part: the catalogue part's maker when the match is confirmed, else the line's own maker cell. */
  maker?: string | null;
};

/** `pkg` is the matched catalogue part's package, filled in for a BoM line that names none of its own. */
const fromCatalogue = (l: Pick<MatchLineIn, "pkg" | "ownPkg">) => l.ownPkg !== undefined && !l.ownPkg?.trim() && !!l.pkg?.trim();
/**
 * copper: the land pattern read off the pads under the part ("0402", "SOT-23", "QFN-24 + EP 0.5 mm"), when known.
 * onPads: the part was placed from the silkscreen and the pads (Phase 45), not from a file: it has no footprint name
 * of its own, and its copper is what the board says. fits: what that placing found when it laid the part the line
 * describes on the land — true it fits, false it cannot be that part, null the line said nothing to check it by.
 */
export type MatchPlacementIn = {
  refDes: string;
  footprint: string | null;
  x: number;
  y: number;
  side: string;
  value?: string | null;
  copper?: string | null;
  onPads?: boolean;
  fits?: boolean | null;
  /** Marked on the board by hand (a power module, a screw): a person put it there, there is no land to compare. */
  manual?: boolean;
  /** The placement file's own pin count for the part (PADS / Allegro "Pins"), when it gives one. */
  pins?: number | null;
  /** The file's own SMD / THT column ("SMD" | "THT"), when it gives one. */
  mount?: string | null;
  /** How many pads the land the part was set on has (the aligner's reading of the copper under it). */
  padCount?: number | null;
};

/**
 * One thing found about a designator. level "mismatch" is a stop (red); "check" is for a person to confirm (amber).
 * on: footprint (BoM package vs board footprint), copper (the part's package vs the pads it sits on), catalogue (catalogue package vs board footprint), value (the BoM's
 * value vs the board's), part (part names), kind (a footprint named for another kind of part), package (a package or
 * footprint we cannot read or compare). text goes into the designator's why; detail is the mismatch list's line.
 */
export type RefNote = { on: "board" | "footprint" | "copper" | "catalogue" | "value" | "part" | "kind" | "package"; level: "mismatch" | "check"; text: string; detail: string };

type ValueLineIn = Pick<MatchLineIn, "text" | "value" | "description" | "mpn" | "rawMpn" | "customerPn">;

/** What both sides give for a designator's value, as shown beside its footprint ("220 pF" / "1.5 nF"). */
export type ValuePair = { bom: string; board: string; same: boolean };

/**
 * The BoM's value for the quantity: the value cell, else the description. A bare number in the value cell ("1") is
 * weaker than a value with its unit or prefix in the description ("RES 10K 1%"), so the description wins over it.
 */
function bomReading(line: ValueLineIn, q: Quantity): Reading | null {
  const cell = readReading(line.value, q, "field");
  if (cell && cell.tier < 2) return cell;
  const desc = readReading(line.description, q);
  if (desc && desc.tier < 2) return desc;
  return cell ?? desc ?? readReading(line.text, q);
}

/** The kind of value to compare for a designator, given both sides; null when there is nothing to compare. */
function kindFor(ref: string, line: ValueLineIn, board: string): ValueKind | null {
  const kind = valueKindOf(ref, [line.value, line.description, line.text].filter(Boolean).join(" "));
  // A crystal under Q (older European and Eagle designs): compared by frequency when the board gives it in hertz.
  if (kind === "part" && /^Q\d/i.test(ref.trim()) && readReading(board, "frequency", "field")?.tier === 0) return "frequency";
  return kind;
}

/**
 * The value the BoM gives against the value the board files carry for the same designator. A different value is a
 * different part — the BoM changed after the layout, or one of them is wrong — so it is a mismatch, like a footprint;
 * except the same digits with milli and mega swapped (10 MΩ / 10 mΩ), a typing slip to confirm. Part names (ICs,
 * transistors, diodes) that clearly differ are only to check: CAD libraries often carry generic names. Nothing is
 * said when either side has no readable value, or the board's says "not fitted". compared: both sides gave one.
 */
export function compareValue(ref: string, line: ValueLineIn, boardValue: string | null | undefined): { note: RefNote | null; compared: boolean; pair: ValuePair | null } {
  const none = { note: null, compared: false, pair: null };
  const board = (boardValue ?? "").trim();
  if (isNoValue(board)) return none;
  const kind = kindFor(ref, line, board);
  if (!kind) return none;
  if (kind === "part") {
    if (!looksLikePartName(board)) return none;
    const same = samePartName(board, [line.mpn, line.rawMpn], [line.value, line.description, line.text, line.customerPn]);
    if (same === null) return none;
    const bom = line.mpn ?? line.rawMpn ?? "";
    const pair = { bom, board, same };
    return { note: same ? null : { on: "part", level: "check", text: `part: BoM ${bom}, board ${board}`, detail: `BoM ${bom} · board ${board}` }, compared: true, pair };
  }
  const want = bomReading(line, kind);
  const have = readReading(board, kind, "field");
  if (!want || !have) return none;
  const a = formatValue(want.v, kind);
  const b = formatValue(have.v, kind);
  if (sameReading(want, have)) return { note: null, compared: true, pair: { bom: a, board: b, same: true } };
  const pair = { bom: a, board: b, same: false };
  if (milliMegaSlip(want.v, have.v)) return { note: { on: "value", level: "check", text: `value to confirm: BoM ${a}, board ${b} (milli or mega?)`, detail: `BoM ${a} · board ${b}: milli or mega?` }, compared: true, pair };
  return { note: { on: "value", level: "mismatch", text: `value: BoM ${a}, board ${b}`, detail: `BoM ${a} · board ${b}` }, compared: true, pair };
}

/** The note alone (see compareValue). */
export function checkValue(ref: string, line: ValueLineIn, boardValue: string | null | undefined): RefNote | null {
  return compareValue(ref, line, boardValue).note;
}

/** The value difference alone, as the designator's why says it ("value: BoM 220 pF, board 1.5 nF"), or null. */
export function valueDiffers(ref: string, bomText: string | null | undefined, boardValue: string | null | undefined): string | null {
  const v = checkValue(ref, { text: bomText, mpn: null }, boardValue);
  return v?.on === "value" ? v.text : null;
}

type PartKindName = "capacitor" | "resistor" | "inductor";
const KIND_OF_REF: Record<string, PartKindName> = { C: "capacitor", R: "resistor", L: "inductor" };
const FOOTPRINT_KIND: [RegExp, PartKindName][] = [
  [/^(?:C|CP|CAP|CAPC|CAPACITOR)(?=[ -]?\d|[ -]|$)/, "capacitor"],
  [/^(?:R|RES|RESC|RESISTOR)(?=[ -]?\d|[ -]|$)/, "resistor"],
  [/^(?:L|IND|INDC|INDUCTOR)(?=[ -]?\d|[ -]|$)/, "inductor"],
];

/** The kind of part a footprint's name is for ("C_0402" → capacitor, "IND_7MH2-1" → inductor), or null. */
export function footprintKind(footprint: string | null | undefined): PartKindName | null {
  const f = (footprint ?? "").toUpperCase().replace(/_/g, " ").trim();
  return FOOTPRINT_KIND.find(([re]) => re.test(f))?.[1] ?? null;
}

/**
 * A footprint named for another kind of part ("C_0402" under an inductor): often one generic chip library used for
 * both, which is fine, but sometimes the wrong land under the part. Only to check by eye, never a stop.
 */
export function kindCheck(ref: string, footprint: string | null | undefined): RefNote | null {
  const want = KIND_OF_REF[ref.match(/^[A-Za-z]+/)?.[0].toUpperCase() ?? ""];
  const named = footprintKind(footprint);
  if (!want || !named || want === named) return null;
  const text = `footprint named for ${named === "inductor" ? "an" : "a"} ${named} on ${want === "inductor" ? "an" : "a"} ${want}`;
  return { on: "kind", level: "check", text, detail: `${footprint?.trim()} is named for ${named === "inductor" ? "an" : "a"} ${named}; ${ref} is ${want === "inductor" ? "an" : "a"} ${want}` };
}

const sameSignature = (a: string, b: string) => {
  const sa = signature(a);
  const sb = signature(b);
  return plain(a) === plain(b) || (!!sa && !!sb && signatureLabel(sa) === signatureLabel(sb));
};

/**
 * What a part-number cell says of its package: a power transistor's case, a 1117 regulator's, a chip passive's size.
 * A cell that lists alternates ("A / B") names a package only when every one of them names the same.
 */
function numberSays(mpn: string | null | undefined, maker?: string | null): { package: string | null; unsure?: string } {
  const cell = (mpn ?? "").trim();
  if (!cell) return { package: null };
  const one = (m: string) => {
    const named = numberNames(m, maker);
    return named.package || named.unsure ? named : { package: decodeMpn(m)?.size ?? null };
  };
  const list = splitMpns(cell);
  if (list.length < 2) return one(cell);
  const each = list.map(one);
  return each[0].package && each.every((e) => e.package === each[0].package) ? { package: each[0].package } : { package: null };
}

/** The package a part number itself names, or null. `maker`: the line's manufacturer, for a letter that depends on it. */
export function packageOfNumber(mpn: string | null | undefined, maker?: string | null): string | null {
  return numberSays(mpn, maker).package;
}

const samePackage = (a: Signature, b: Signature) => a.kind === b.kind && signatureLabel(a) === signatureLabel(b);

/**
 * The part number a ruling may rest on: the customer's own, or the catalogue part's when the match is confirmed (an
 * exact number, or a person chose it). A catalogue part that is still our own guess says nothing about the board:
 * its number always agrees with its own package, and the guess may be what is wrong.
 */
const rulingNumber = (l: Pick<MatchLineIn, "mpn" | "rawMpn" | "catalogConfirmed">) => (l.catalogConfirmed === false ? l.rawMpn : l.mpn);

/**
 * Who is right in a package conflict, by the part number (Phase 85): the number is what gets bought, and where a
 * maker's numbering names the package it settles the question — on every conflict, whichever two sides disagree.
 * `said`: the side that is not the board ("the BoM's package", "the description", "the catalogue's package") and
 * what it names; `board`: the footprint name or the land read off the copper.
 *
 * It rules only when the number sides with one of the two. Null when the number names no package, one of the sides
 * cannot be read, or the number names a third package (then it settles nothing between these two, and a number
 * against the BoM, the board and the catalogue at once is more likely misread than all three wrong). `right:
 * "unknown"`: the number has a case letter that means another package at another maker, and the maker is not known —
 * said, and not ruled on.
 */
export function adjudicate(mpn: string | null | undefined, said: { who: string; pkg: string | null | undefined }, board: string | null | undefined, maker?: string | null): { package: string | null; right: "board" | "bom" | "unknown"; text: string } | null {
  const a = signature(said.pkg);
  const b = signature(board);
  if (!a || !b || samePackage(a, b)) return null;
  const says = numberSays(mpn, maker);
  const name = mpn?.trim() ? `the part number ${mpn.trim()}` : "the part number";
  if (!says.package) return says.unsure ? { package: null, right: "unknown", text: `cannot tell from ${name}: ${says.unsure}` } : null;
  const numbered = says.package;
  const n = signature(numbered);
  if (!n) return null;
  const article = /^[AEIO08]/i.test(numbered) ? "an" : "a";
  if (samePackage(n, b)) return { package: numbered, right: "board", text: `${name} is ${article} ${numbered}: ${said.who} is wrong, the board is right` };
  if (samePackage(n, a)) return { package: numbered, right: "bom", text: `${name} is ${article} ${numbered}: ${said.who} is right, the board's land is wrong for it` };
  return null;
}

/**
 * The package of the part matched to the line, from our catalogue, against the board's footprint. Says something
 * only when the catalogue's package differs from the BoM's package column and clearly disagrees with the board. A
 * stop when the match is confirmed (an exact part number, or a person chose it); when it is still our own guess, the
 * guess may be what is wrong, so it is only to check.
 */
export function catalogueCheck(line: Pick<MatchLineIn, "pkg" | "catalogPkg" | "mpn" | "catalogConfirmed" | "rawMpn" | "maker">, footprint: string | null | undefined): RefNote | null {
  const cat = line.catalogPkg?.trim();
  if (!cat || !footprint?.trim() || (line.pkg?.trim() && sameSignature(line.pkg, cat))) return null;
  if (compare(cat, footprint).status !== "mismatch") return null;
  const s = signature(footprint);
  const fp = s ? signatureLabel(s) : footprint.trim();
  const part = line.mpn ? `catalogue part ${line.mpn}` : "the catalogue part";
  const by = adjudicate(rulingNumber(line), { who: "the catalogue's package", pkg: cat }, footprint, line.maker);
  const ruled = by ? ` — ${by.text}` : "";
  if (line.catalogConfirmed === false) {
    const matched = line.mpn ? `the matched catalogue part ${line.mpn}` : "the matched catalogue part";
    return { on: "catalogue", level: "check", text: `${matched} is ${cat}, board ${fp}: confirm the match${ruled}`, detail: `board ${fp} · ${matched} is ${cat} (match not confirmed)${ruled}` };
  }
  return { on: "catalogue", level: "mismatch", text: `footprint ${fp}, ${part} is ${cat}${ruled}`, detail: `board ${fp} · ${part} is ${cat}${ruled}` };
}

/**
 * The part against the copper it sits on (Phase 44): the package the line calls for — the matched part's own when the
 * catalogue knows it, else the BoM's package column — against the land pattern read off the pads. A chip of another
 * size, another pin count or another named package is a stop when the part is sure (an exact part number, or the BoM's
 * own package), to check when the part is our guess. Nothing to say when either side cannot be read.
 */
export function copperCheck(line: Pick<MatchLineIn, "pkg" | "catalogPkg" | "mpn" | "catalogConfirmed" | "rawMpn" | "maker">, copper: string | null | undefined): RefNote | null {
  const own = line.catalogPkg?.trim() || line.pkg?.trim();
  if (!own || !copper?.trim()) return null;
  const a = signature(own);
  const b = signature(copper);
  if (!a || !b) return null;
  let differs: boolean;
  if (a.kind !== b.kind) {
    // A SOT-23 and a 3-lead leaded name are the same thing seen two ways; only a chip against a leaded part is clear.
    // A two-terminal package (SMB, SOD-323) on pads that read as a chip size is no contradiction: both are two pads.
    const twoPads = (s: Signature) => s.kind === "chip" || (s.kind === "named" && /^(?:SMA|SMB|SMC|SOD-|DO-41|HC-49)/.test(s.name));
    differs = (a.kind === "chip" || b.kind === "chip") && !(twoPads(a) && twoPads(b));
  } else if (a.kind === "chip") differs = a.size !== (b as typeof a).size;
  else if (a.kind === "leaded") differs = a.pins !== (b as typeof a).pins;
  else differs = a.name !== (b as typeof a).name;
  if (!differs) return null;
  const who = line.catalogPkg?.trim() ? (line.mpn ? `part ${line.mpn} is ${own}` : `the part is ${own}`) : `BoM says ${own}`;
  const sure = line.catalogPkg?.trim() ? line.catalogConfirmed !== false : true;
  // The part's own number names its package (a power transistor's, a regulator's, a chip's size): it says which side
  // is wrong, and saying so settles the question.
  const by = adjudicate(rulingNumber(line), { who: line.catalogPkg?.trim() ? "the catalogue's package" : "the BoM's package", pkg: own }, copper, line.maker);
  const byNumber = by ? ` — ${by.text}` : "";
  return {
    on: "copper",
    level: sure ? "mismatch" : "check",
    text: `the pads are ${signatureLabel(b)}, ${who}${sure ? "" : ": confirm the match"}${byNumber}`,
    detail: `pads ${signatureLabel(b)} · ${who}${byNumber}`,
  };
}

/**
 * The package a line's description names (Digi-Key's "IC REG LDO ADJ 1A SOT223", "… 8-SOIC") against the copper,
 * when it differs from the package column: a line whose footprint column agrees with the board can still describe a
 * part that does not fit it (a SOT-223 regulator on a TO-263 land).
 */
export function describedCheck(line: Pick<MatchLineIn, "pkg" | "catalogPkg" | "description" | "mpn" | "catalogConfirmed" | "rawMpn" | "maker">, copper: string | null | undefined): RefNote | null {
  const said = described(line.description);
  if (!said || !copper?.trim()) return null;
  const own = line.catalogPkg?.trim() || line.pkg?.trim();
  if (own && sameSignature(own, said)) return null;
  const cu = copperCheck({ pkg: said, catalogPkg: null, mpn: line.mpn, catalogConfirmed: true }, copper);
  if (!cu) return null;
  const b = signature(copper)!;
  const by = adjudicate(rulingNumber(line), { who: "the description", pkg: said }, copper, line.maker);
  const byNumber = by ? ` — ${by.text}` : "";
  return { on: "copper", level: "mismatch", text: `the pads are ${signatureLabel(b)}, the description says ${said}${byNumber}`, detail: `pads ${signatureLabel(b)} · description ${said}${byNumber}` };
}

/** The package a description names, as a package name ("SOT-223", "SOIC-8", "0805"); null when it names none. */
export function described(text: string | null | undefined): string | null {
  const s = signature(text);
  return s ? signatureLabel(s) : null;
}

/** What a match rests on: two names compared, the pads under the part, the file's pin count and mounting, or a person's mark. */
export type MatchHow = "name" | "pads" | "file" | "hand";

export type RefResult = {
  ref: string;
  status: MatchStatus;
  why: string;
  lineNo: number | null;
  mpn: string | null;
  /** The package the BoM line itself names (null when its package cell is empty). */
  bomPkg: string | null;
  /** The matched catalogue part's package, compared in its place when the BoM line names none. */
  partPkg?: string;
  footprint: string | null;
  x: number | null;
  y: number | null;
  side: string | null;
  /** A name the board prints at a land that no placement and no BoM line gives: not a row of the placement list. */
  printed?: true;
  /** What was found, most serious first (empty or absent for a match, not-on-board and not-in-bom). */
  notes?: RefNote[];
  /** The value (or part name) each side gives, when both give one and they were compared. */
  values?: ValuePair;
  /** A reviewer said it is not a problem (a pad left empty on purpose, a package named another way): why. Its status stays. */
  waived?: string;
  /** For a designator both sides have: what the verdict rests on. */
  how?: MatchHow;
  /**
   * Not-on-board on a board read off its silkscreen (Gerbers only, no pick-and-place file): the reader did not tie
   * this designator to a land. That is the reader's miss, not proof the part has nowhere to go — to check by eye,
   * not a stop. Absent when a file says where the parts sit: then a designator it lacks has no place.
   */
  unread?: true;
};

/** BoM designators the silkscreen reader did not tie to a land, less those a reviewer waived: amber, not red. */
const unreadCount = (refs: readonly Pick<RefResult, "status" | "unread" | "waived">[] | undefined) => (refs ?? []).filter((r) => r.status === "not-on-board" && r.unread && !r.waived).length;

/** A placement the check sets aside, and says so: a do-not-populate part, or a mark of the board that is no part. */
export type SetAside = {
  ref: string;
  /** The do-not-populate line, for an excluded part. */
  lineNo: number | null;
  side: string;
  x: number | null;
  y: number | null;
  footprint: string | null;
  /** For a mark: what it is. */
  kind?: MarkKind;
  /** For a mark its own footprint names: what that says ("mounting hole", "net tie", "solder jumper", "logo"). */
  what?: string;
  /** For a mark: what told it from a part — the placement file's pin count, its name, or a lone pad read off the board. */
  by?: "pins" | "name" | "board";
  /** A reviewer said its miss on the Gerbers is not a problem: why. */
  waived?: string;
  /** Read off the silkscreen at a land, not a row of the placement list. */
  printed?: boolean;
  /** What the Gerbers say against it, when it does not sit on them (no copper pad where it is placed, outside the board). */
  note?: string;
};

/**
 * Where every placement went (Phase 85). Each placement given to the check is in exactly one bucket, so
 * placements = match + check + mismatch + notInBom + excluded + marks + repeated, and `unaccounted` is 0. The four
 * judged buckets count by status whether or not a reviewer waived the designator.
 *
 * Two figures stand beside the identity, because they are no placements: `notOnBoard`, BoM designators nothing
 * places; and `printed`, names a board read off its silkscreen prints at a land that neither a placement nor a BoM
 * line gives (they show under "not in the BoM", or with the marks).
 */
export type Tally = { placements: number; match: number; check: number; mismatch: number; notInBom: number; excluded: number; marks: number; repeated: number; unaccounted: number; notOnBoard: number; printed: number };

/**
 * What there was to compare. ownBom: the BoM was read off this board (Gerbers only), so agreeing with it proves
 * nothing. packages / values: some fitted line of the BoM names a package / a value of its own. byName, byPads,
 * byFile, byHand: how many matches rest on two footprint names, on the pads under the part, on the placement file's
 * pin count and mounting, and on a person's mark. "Same footprint" is true of `ownPkg` of them only.
 */
export type Basis = {
  ownBom: boolean;
  packages: boolean;
  values: boolean;
  byName: number;
  byPads: number;
  byFile: number;
  byHand: number;
  /** Matches that compared the BoM line's own package with the board (its footprint name, or the land under the part). */
  ownPkg: number;
  /**
   * The other matches — their line names no package — by what was compared instead: the matched catalogue part's
   * package, the pads under the part against what the line describes, the file's pin count and mounting, nothing (a
   * person's mark).
   */
  other: { part: number; pads: number; file: number; hand: number };
};

/** The parts of the board as read: how many, of which kind, on which side. */
export type BoardParts = { total: number; kinds: Record<PlacementKind, number>; top: number; bottom: number };

export type FootprintMatch = {
  level: MatchLevel;
  /** False when the board has no placed parts to compare with (no Gerbers or pick-and-place file yet). */
  hasBoard: boolean;
  title: string;
  summary: string;
  counts: Record<MatchStatus, number>;
  /** Designators whose value differs between the BoM and the board files (each is a mismatch; a milli/mega slip to confirm is not counted). */
  valueDiffs: number;
  /** Designators whose value (or part name) both sides give, and so was compared. */
  valuesChecked: number;
  /** Of those, how many agree. */
  valuesAgree?: number;
  total: number;
  refs: RefResult[];
  /** Designators a reviewer marked "not a problem": out of the counts and the level, still listed (with `waived`). */
  waived?: number;
  /** Do the placements sit on the Gerbers (src/lib/board/placement-fit.ts)? Absent when there were no Gerbers to look at. */
  fit?: { level: "green" | "amber" | "red"; note: string; foreign: boolean; misses: number };
  /** Placements whose BoM line says do not populate: left out of the check on purpose, and listed. */
  excluded?: SetAside[];
  /** Fiducials, test points and bare pads that no BoM line lists: marks of the board, with nothing to fit. */
  marks?: SetAside[];
  /** Designators the placement list gives more than once (the later rows). */
  repeated?: string[];
  tally?: Tally;
  basis?: Basis;
  board?: BoardParts;
};

/** What the footprint check needs from the placement-against-Gerber check: designator (upper case) → why it misses. */
export type FitIn = { level: "green" | "amber" | "red"; note: string; foreign: boolean; why: Record<string, string> };

const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString("en-IN")} ${k === 1 ? one : many}`;

const NOTE_ORDER: RefNote["on"][] = ["footprint", "copper", "catalogue", "value", "package", "kind", "part"];
const byWeight = (a: RefNote, b: RefNote) => (a.level === b.level ? NOTE_ORDER.indexOf(a.on) - NOTE_ORDER.indexOf(b.on) : a.level === "mismatch" ? -1 : 1);

/**
 * Whether a land of `pins` pads is the part's own: as many as it has pins, give or take what boards add. A strip
 * sold long to be cut to the board ("1 X 36 PIN STRIP") has as many posts as the board wants; an exposed pad or a
 * power tab may add one, and so may a crystal's can (a pad its case is soldered or strapped to).
 */
export function pinsFit(body: Pick<BodySpec, "kind" | "shape" | "pins">, pins: number): boolean {
  if (body.shape === "header" && body.pins >= 20 && pins < body.pins) return true;
  const extra = body.kind === "leadless" || body.shape === "dpak" || body.shape === "sot223" || body.shape === "hc49" || body.kind === "quad" ? 1 : 0;
  return pins >= body.pins && pins <= body.pins + extra;
}

/**
 * How the part a line describes is mounted, when its words or the part rules say: through-hole or surface-mount.
 * Null when neither does (a test point, a module, a can that comes both ways).
 */
export function lineMount(body: Pick<BodySpec, "kind" | "shape"> | null, description: string | null | undefined): "THT" | "SMD" | null {
  const d = (description ?? "").toUpperCase();
  if (/THROUGH[ -]?HOLE|\bTHT\b|\bPTH\b|\bT\.?H\b/.test(d)) return "THT";
  if (/\bSMD\b|\bSMT\b|SURFACE[ -]?MOUNT/.test(d)) return "SMD";
  if (!body) return null;
  if (body.shape && THROUGH_HOLE_SHAPES.has(body.shape)) return "THT";
  if (body.kind === "chip" || body.kind === "molded" || body.kind === "leadless" || body.kind === "quad" || body.kind === "array" || (body.kind === "gullwing" && !body.shape)) return "SMD";
  return null;
}

/**
 * Neither the BoM nor the board files name a footprint (a BoM with no package column, a PADS or Allegro position
 * report with none), but the file gives each part's pin count and whether it is SMD or through-hole, and the part was
 * set on a land of the copper (Phase 79). What both sides do say is compared: the part the line describes (its part
 * number and words, by the part rules) has that many pins and mounts that way, and the land it stands on has that
 * many pads, drilled or not as the file says. All agreeing, the part fits its land: that is a match. Anything one side
 * does not say or the two disagree on leaves it to check (a disagreement the file's pin count shows is pinsCheck's).
 */
export function fileAgrees(l: Pick<MatchLineIn, "mpn" | "rawMpn" | "description" | "pkg">, p: Pick<MatchPlacementIn, "pins" | "mount" | "copper" | "padCount">): string | null {
  const copper = p.copper?.trim();
  if (!p.pins || p.pins < 1 || !copper || !p.padCount) return null;
  const body = bodyForLine({ mpn: l.rawMpn ?? l.mpn, description: l.description, pkg: l.pkg });
  if (!body || !(body.pins >= 1) || !pinsFit(body, p.pins) || p.padCount !== p.pins) return null;
  const file = p.mount === "THT" || p.mount === "SMD" ? p.mount : null;
  const said = lineMount(body, l.description);
  if (file && said && file !== said) return null;
  // The copper as read: drilled pads for a through-hole part, none for a surface-mount one.
  const drilled = /through-hole|DIP-|mounting hole/i.test(copper);
  const mount = file ?? said;
  if (mount && drilled !== (mount === "THT")) return null;
  // A land that reads as a package of its own is that package's: the line's own, when it names one, must be the same.
  const own = signature(described(l.description) ?? l.pkg);
  const land = signature(copper);
  if (own && land && signatureLabel(own) !== signatureLabel(land) && copperCheck({ pkg: signatureLabel(own), catalogPkg: null, mpn: null, catalogConfirmed: true }, copper)) return null;
  return `${n(p.pins, "pin")}${mount ? `, ${mount === "THT" ? "through-hole" : "SMD"}` : ""}, on ${copper}: as the line describes`;
}

/**
 * A part placed on its pads from the silkscreen: what its pads say against its line. Two names that can both be read
 * (an 0805 line on pads that read 0805) are left to the copper check. Where a name cannot be read — an aluminium
 * can's land is "2 pads 9.4 × 1.3 mm", a header's "2×10 through-hole" — the placing itself laid the part the line
 * describes on the land, and its finding stands: it fits, it cannot be that part, or (the line said nothing to go
 * by) a person should look.
 */
function onPadsVerdict(l: MatchLineIn, copper: string, fits: boolean | null | undefined): { status: "match" | "mismatch" | "check"; why: string } {
  const own = l.catalogPkg?.trim() || l.pkg?.trim();
  if (fits === false) return { status: "mismatch", why: `the pads (${copper}) cannot be the part this line describes` };
  if (own && signature(own) && signature(copper)) return { status: "match", why: `on its pads (${copper})` };
  if (fits) return { status: "match", why: `on its pads (${copper}), which fit the part the line describes` };
  return { status: "check", why: own ? `the pads are ${copper}: they could not be compared with ${own}` : `the pads are ${copper}: the BoM line names no package to compare them with` };
}

/**
 * The package the pads read as, when the line's own package — its matched part's, else the one its description
 * names — can be read too and is the same; null when either cannot be read or they differ.
 */
function padsAgree(l: MatchLineIn, copper: string | null | undefined): string | null {
  if (!copper?.trim()) return null;
  const b = signature(copper);
  if (!b) return null;
  const own = l.catalogPkg?.trim() || described(l.description);
  if (own && signature(own)) return copperCheck({ pkg: own, catalogPkg: null, mpn: l.mpn, catalogConfirmed: true }, copper) ? null : signatureLabel(b);
  // No package named, but the part is known by its number or words (a size-A tantalum, a MELF diode): a two-pad
  // body on pads of a chip size a little longer than itself is on its own land.
  if (b.kind !== "chip") return null;
  const body = bodyForLine({ mpn: l.rawMpn ?? l.mpn, description: l.description });
  const land = CHIP_LAND[b.size];
  if (!body || body.pins !== 2 || !(body.kind === "chip" || body.kind === "molded") || !land) return null;
  return body.length >= 0.55 * land && body.length <= 1.15 * land ? signatureLabel(b) : null;
}

/** The length of a chip size's body, mm: what a land read as that size is drawn for. */
const CHIP_LAND: Record<string, number> = { "0201": 0.6, "0402": 1, "0603": 1.6, "0805": 2, "1206": 3.2, "1210": 3.2, "1812": 4.5, "2010": 5, "2512": 6.35 };

/**
 * The placement file's pin count against the part the line describes (Phase 78). The file's count is the footprint's
 * own pads, so a line describing another count is a line that does not fit the board: a header of three ways on a
 * four-hole land, or a description that slipped a row (an 8-pin chip's words on a 160-pin part). Only bodies whose
 * pin count the part rules know for sure are compared, and an exposed pad or a power tab may add one.
 */
export function pinsCheck(l: Pick<MatchLineIn, "mpn" | "rawMpn" | "description">, pins: number | null | undefined): RefNote | null {
  if (!pins || pins < 1) return null;
  const body = bodyForLine({ mpn: l.rawMpn ?? l.mpn, description: l.description });
  if (!body || !(body.pins >= 1) || body.kind === "generic" || body.kind === "module") return null;
  if (pinsFit(body, pins)) return null;
  const said = `${body.pins}-pin`;
  return { on: "package", level: "mismatch", text: `the placement file gives ${pins} pins; the line describes a ${said} part`, detail: `placement file ${pins} pins · BoM ${said}` };
}

/**
 * The land the part stands on against the part's own pin count (Phase 87): the matched catalogue part's package
 * where the catalogue knows it, else what the line's part number and words say by the part rules. A land of
 * another pad count is not the part's land as read — a 3-pin transistor on two pads read as an 0805, a five-pin
 * module on a row of three — whether the reading of the copper or the land itself is wrong, and the designator must
 * not pass as matched (or "accounted for") on it. Only to check by eye: the pads are read from the copper alone.
 * Fewer pads than pins always counts: the part cannot stand on them. More pads counts for small parts only — a
 * connector, a module or a relay is often soldered by mounting and shield pads its pin count leaves out.
 * Nothing is said when the placement file's own pin count already disagrees with the line (pinsCheck says so), when
 * the part's pin count is not known, or when the land's pad count is not.
 */
export function landPinsCheck(l: Pick<MatchLineIn, "mpn" | "rawMpn" | "description" | "pkg" | "catalogPkg">, p: Pick<MatchPlacementIn, "padCount" | "copper" | "pins">): RefNote | null {
  const pads = p.padCount;
  if (!pads || pads < 1) return null;
  // The matched part's package first: a line's words are read before its package cell, and they may be another line's.
  const cat = l.catalogPkg?.trim();
  const body = (cat ? bodyForLine({ pkg: cat }) : null) ?? bodyForLine({ mpn: l.rawMpn ?? l.mpn, description: l.description, pkg: l.pkg?.trim() || null });
  if (!body || !(body.pins >= 1) || pinsFit(body, pads)) return null;
  if (pads > body.pins && (body.kind === "connector" || body.kind === "module" || body.kind === "generic")) return null;
  if (p.pins && p.pins >= 1 && !pinsFit(body, p.pins)) return null;
  const land = p.copper?.trim() ? ` (${p.copper.trim()})` : "";
  const text = `the land has ${n(pads, "pad")}${land}; the part the line describes has ${n(body.pins, "pin")}: check the land by eye`;
  return { on: "copper", level: "check", text, detail: `land ${n(pads, "pad")}${land} · part ${n(body.pins, "pin")}` };
}

/** Everything found for one placed designator of a BoM line: its status, why, and the notes behind them. */
export function judgeRef(ref: string, l: MatchLineIn, p: Pick<MatchPlacementIn, "footprint" | "value" | "copper" | "onPads" | "fits" | "manual" | "pins" | "mount" | "padCount">): { status: "match" | "mismatch" | "check"; why: string; notes: RefNote[]; valueCompared: boolean; values: ValuePair | null; how: MatchHow } {
  // Marked by hand: where it goes is a person's word, and it stands on no land of its own to compare with the line.
  if (p.manual) return { status: "match", why: "marked on the board by hand", notes: [], valueCompared: false, values: null, how: "hand" };
  // A part placed from the silkscreen and the pads has no CAD footprint name to compare: its pads speak for the
  // board. A part a file placed keeps the name comparison, with or without a name — a file that names no footprint
  // is still to check.
  const copper = p.copper?.trim();
  const fromPads = !!p.onPads && !p.footprint?.trim() && !!copper;
  // Neither the BoM nor the board files name a footprint (a BoM with no package column, a position file with none):
  // the pads under the part and the package its line describes can still agree, and that is a match.
  const agreed = !fromPads && !l.pkg?.trim() && !p.footprint?.trim() ? padsAgree(l, copper) : null;
  const cu = copperCheck(l, p.copper) ?? describedCheck(l, p.copper);
  // No footprint name in the files, but the land the part stands on: the BoM's package against it (Phase 79) — the
  // same package, or the same words as the land reads; else their pin count and SMD / THT column against the line.
  const bare = !fromPads && !agreed && !cu && !p.footprint?.trim() && !!copper;
  // When the file gives the part's pin count, the land must have that many pads: it is the part's own, not a neighbour's.
  const onLand = bare && !!l.pkg?.trim() && (!p.pins || p.padCount === p.pins) && compare(l.pkg, copper).status === "match";
  const filed = bare && !onLand ? fileAgrees(l, p) : null;
  // Whose package `pkg` is: the BoM's own, or the matched catalogue part's where the BoM line names none. A catalogue
  // match that is still our own guess is not sure: a disagreement with it is to confirm, not a stop.
  const part = fromCatalogue(l);
  const whose = part ? "matched part" : "BoM";
  const sure = !part || l.catalogConfirmed !== false;
  const named = fromPads || agreed || onLand || filed ? null : compare(l.pkg, p.footprint, whose);
  const c = fromPads
    ? onPadsVerdict(l, copper, p.fits)
    : agreed
      ? ({ status: "match", why: `the pads are ${agreed}, as the line describes` } as const)
      : onLand
        ? ({ status: "match", why: `the pads are ${copper}, as ${part ? "the matched part's package says" : "the BoM says"}` } as const)
        : filed
          ? ({ status: "match", why: filed } as const)
          : named!.status === "match" && part
            ? ({ status: "match", why: `footprint ${named!.why}, as the matched part's package` } as const)
            : named!;
  const notes: RefNote[] = [];
  const ruleOn = rulingNumber(l);
  // What the match rests on: two names compared, the pads under the part, or the file's pin count and mounting.
  const how: MatchHow = fromPads || agreed || onLand ? "pads" : filed ? "file" : "name";
  if (fromPads) {
    // Where both names can be read the copper check says the same thing more exactly.
    if (c.status === "mismatch" && !cu) {
      const own = l.catalogPkg?.trim() || l.pkg?.trim();
      const who = l.catalogPkg?.trim() ? "the catalogue's package" : own ? "the BoM's package" : "the description";
      const by = adjudicate(ruleOn, { who, pkg: own || described(l.description) }, copper, l.maker);
      notes.push({ on: "copper", level: "mismatch", text: by ? `${c.why} — ${by.text}` : c.why, detail: `pads ${copper} · ${whose} ${l.pkg ?? l.mpn ?? "—"}${by ? ` — ${by.text}` : ""}` });
    } else if (c.status === "check") notes.push({ on: "package", level: "check", text: c.why, detail: `${whose} ${l.pkg ?? "names no package"} · pads ${copper}` });
  } else if (c.status === "mismatch" && !sure) {
    // The package that disagrees is our own unconfirmed catalogue match's: the guess may be what is wrong.
    const pkg = signature(l.pkg);
    const fp = signature(p.footprint);
    const text = `matched part ${pkg ? signatureLabel(pkg) : l.pkg} (match not confirmed), board ${fp ? signatureLabel(fp) : p.footprint}: confirm the match`;
    notes.push({ on: "catalogue", level: "check", text, detail: `matched part ${l.pkg} (match not confirmed) · board ${p.footprint ?? "—"}` });
  } else if (c.status === "mismatch") {
    // Two names that disagree: the part's own number says which one is wrong, where it names a package.
    const by = adjudicate(ruleOn, { who: part ? "the matched part's package" : "the BoM's package", pkg: l.pkg }, p.footprint, l.maker);
    notes.push({ on: "footprint", level: "mismatch", text: by ? `${c.why} — ${by.text}` : c.why, detail: `${whose} ${l.pkg ?? "—"} · board ${p.footprint ?? "—"}${by ? ` — ${by.text}` : ""}` });
  } else if (c.status === "check") notes.push({ on: "package", level: "check", text: c.why, detail: `${whose} ${l.pkg ?? "names no package"} · board ${p.footprint ?? "—"}` });
  const cat = catalogueCheck(l, p.footprint);
  if (cat) notes.push(cat);
  if (cu) notes.push(cu);
  const v = compareValue(ref, l, p.value);
  if (v.note) notes.push(v.note);
  const k = kindCheck(ref, p.footprint);
  if (k) notes.push(k);
  const pc = pinsCheck(l, p.pins);
  if (pc) notes.push(pc);
  // A land of another pad count than the part has pins: never passed silently, whatever the names compared said —
  // unless a stop on the package already says the land is not the part's.
  const lp = notes.some((x) => x.level === "mismatch" && (x.on === "copper" || x.on === "footprint" || x.on === "package")) ? null : landPinsCheck(l, p);
  if (lp) notes.push(lp);
  notes.sort(byWeight);
  const status = notes.some((n) => n.level === "mismatch") ? "mismatch" : notes.length ? "check" : "match";
  return { status, why: notes.length ? notes.map((n) => n.text).join(" · ") : c.why, notes, valueCompared: v.compared, values: v.pair, how };
}

/** Whether a designator's value (not its part name) differs between the BoM and the board: a stop. */
const valueStop = (notes: RefNote[] | undefined) => (notes ?? []).some((x) => x.on === "value" && x.level === "mismatch");

/** What the check is told beyond the two lists. */
export type MatchOptions = {
  /** The BoM was made from this board's own parts (Gerbers only, no BoM supplied): there is nothing to check against. */
  ownBom?: boolean;
};

/**
 * `fit`, when the Gerbers were read: a placement that does not sit on them (outside the board, or no copper pad under it)
 * is a mismatch whatever its footprint name says — the board cannot be built as drawn.
 *
 * Every placement ends in exactly one bucket (Tally): judged with its BoM line, not in the BoM, excluded because
 * its line says do not populate, a mark of the board (a fiducial, a test point, a bare pad: classified from the
 * placement's own data, src/lib/board/placement-class.ts), or a repeat of a designator already listed.
 */
export function matchFootprints(
  lines: MatchLineIn[],
  placements: MatchPlacementIn[],
  fit?: FitIn | null,
  /** Names the board prints at a land of their own that no BoM line lists (a board read off its silkscreen). */
  printed?: { refDes: string; x: number; y: number; side: "TOP" | "BOTTOM"; copper: string }[] | null,
  opts: MatchOptions = {},
): FootprintMatch {
  const counts: Record<MatchStatus, number> = { match: 0, mismatch: 0, check: 0, "not-on-board": 0, "not-in-bom": 0 };
  const placed = new Map(placements.map((p) => [p.refDes.toUpperCase(), p]));
  const fitted = lines.filter((l) => !l.dnp);
  const dnp = new Map<string, number>();
  for (const l of lines) if (l.dnp) for (const ref of boardRefs(l.refDes)) if (!dnp.has(ref)) dnp.set(ref, l.lineNo);
  const refs: RefResult[] = [];
  const seen = new Set<string>();
  if (!placements.length) {
    const total = fitted.reduce((s, l) => s + boardRefs(l.refDes).length, 0);
    return {
      level: "amber",
      hasBoard: false,
      title: "No board to compare with yet",
      summary: `The BoM has ${n(total, "designator")}, but no Gerbers or pick-and-place file say where the parts sit. Add them to check the footprints and values.`,
      counts,
      valueDiffs: 0,
      valuesChecked: 0,
      total: 0,
      refs,
    };
  }
  let valuesChecked = 0;
  let valuesAgree = 0;
  // Every placement read off the silkscreen (or marked by hand): a BoM designator with none was not found by the
  // reader — no file says it has nowhere to go.
  const fromSilk = placements.some((p) => p.onPads) && placements.every((p) => p.onPads || p.manual);
  // What each match rests on, counted as the designators are judged (a match cannot be waived, so these stand).
  let ownPkg = 0;
  const other = { part: 0, pads: 0, file: 0, hand: 0 };
  for (const l of fitted) {
    // The package shown as the BoM's is the BoM's own; a catalogue package compared in its place is shown as that.
    const part = fromCatalogue(l);
    const pkgs = part ? { bomPkg: null, partPkg: l.pkg! } : { bomPkg: l.pkg };
    for (const ref of boardRefs(l.refDes)) {
      if (seen.has(ref)) continue;
      seen.add(ref);
      const p = placed.get(ref);
      if (!p) {
        refs.push({ ref, status: "not-on-board", why: fromSilk ? "in the BoM, not found on the silkscreen" : "in the BoM, not placed on the board", lineNo: l.lineNo, mpn: l.mpn, ...pkgs, footprint: null, x: null, y: null, side: null, ...(fromSilk ? { unread: true as const } : {}) });
        continue;
      }
      const j = judgeRef(ref, l, p);
      const off = fit?.why[ref];
      if (off) {
        // Not on the Gerbers: that comes first, and makes the designator red whatever its footprint name says.
        j.notes.unshift({ on: "board", level: "mismatch", text: off, detail: off });
        j.why = j.status === "match" ? off : `${off} · ${j.why}`;
        j.status = "mismatch";
      }
      if (j.valueCompared) valuesChecked++;
      if (j.values?.same) valuesAgree++;
      if (j.status === "match") {
        const compared = j.how === "name" || j.how === "pads";
        if (compared && !part && l.pkg?.trim()) ownPkg++;
        else other[j.how === "hand" ? "hand" : j.how === "file" ? "file" : part ? "part" : "pads"]++;
      }
      refs.push({ ref, status: j.status, why: j.why, lineNo: l.lineNo, mpn: l.mpn, ...pkgs, footprint: p.footprint, x: p.x, y: p.y, side: p.side, notes: j.notes, how: j.how, ...(j.values ? { values: j.values } : {}) });
    }
  }
  // What each placement is by its own data: a mark of the board (a fiducial, a test point, a bare pad) needs no BoM
  // line, so one that has none is not a part "missing from the BoM". A hand mark is a person's word: a part.
  const own = placements.filter((p) => !p.manual).map((p) => ({ refDes: p.refDes, pins: p.pins, mount: p.mount, footprint: p.footprint, value: p.value }));
  const kinds = classifyPlacements(own);
  const filePins = givesPins(own);
  const kindOf = (p: MatchPlacementIn): PlacementKind => (p.manual ? "component" : (kinds.get(p.refDes.toUpperCase()) ?? "component"));
  const excluded: SetAside[] = [];
  const marks: SetAside[] = [];
  const repeated: string[] = [];
  const counted = new Set<string>();
  const board: BoardParts = { total: 0, kinds: { component: 0, fiducial: 0, "test-point": 0, pad: 0 }, top: 0, bottom: 0 };
  for (const p of placements) {
    const ref = p.refDes.toUpperCase();
    // The same designator on a second row of the list: one place on the board, counted once.
    if (counted.has(ref)) {
      repeated.push(ref);
      continue;
    }
    counted.add(ref);
    const kind = kindOf(p);
    board.total++;
    board.kinds[kind]++;
    board[p.side.toUpperCase() === "BOTTOM" ? "bottom" : "top"]++;
    if (seen.has(ref)) continue;
    // Set aside, but a placement that misses the Gerbers still says so: the finding is about the files, not the BoM.
    const aside = { ref, side: p.side, x: p.x, y: p.y, footprint: p.footprint, ...(fit?.why[ref] ? { note: fit.why[ref] } : {}) };
    // Its line says do not populate: left out of the check on purpose — and listed, so the counts still add up.
    if (dnp.has(ref)) excluded.push({ ...aside, lineNo: dnp.get(ref)! });
    else if (isMark(kind)) {
      const what = noPartName({ refDes: ref, footprint: p.footprint, value: p.value });
      marks.push({ ...aside, lineNo: null, kind, ...(what ? { what } : {}), by: p.onPads ? "board" : filePins && !what ? "pins" : "name" });
    } else refs.push({ ref, status: "not-in-bom", why: fit?.why[ref] ? `placed on the board, no BoM line · ${fit.why[ref]}` : "placed on the board, no BoM line", lineNo: null, mpn: null, bomPkg: null, footprint: p.footprint, x: p.x, y: p.y, side: p.side });
  }
  // A board read off its silkscreen has no placement for a part the BoM does not list — but the board prints its
  // name at a land: it is on the board all the same, and somebody has to say whether it is fitted.
  for (const p of printed ?? []) {
    const ref = p.refDes.toUpperCase();
    if (seen.has(ref) || dnp.has(ref) || placed.has(ref)) continue;
    seen.add(ref);
    const kind = classifyPlacements([{ refDes: ref }]).get(ref) ?? "component";
    if (isMark(kind)) marks.push({ ref, lineNo: null, side: p.side, x: p.x, y: p.y, footprint: p.copper, kind, printed: true, by: "board" });
    else refs.push({ ref, status: "not-in-bom", why: `printed on the board at a ${p.copper} land, no BoM line`, lineNo: null, mpn: null, bomPkg: null, footprint: p.copper, x: p.x, y: p.y, side: p.side, printed: true });
  }
  const judged = { match: 0, check: 0, mismatch: 0, notInBom: 0 };
  for (const r of refs) {
    if (!counted.has(r.ref) || r.status === "not-on-board") continue;
    judged[r.status === "not-in-bom" ? "notInBom" : r.status]++;
  }
  const inMarks = marks.filter((m) => !m.printed).length;
  const tally: Tally = {
    placements: placements.length,
    ...judged,
    excluded: excluded.length,
    marks: inMarks,
    repeated: repeated.length,
    unaccounted: 0,
    notOnBoard: refs.filter((r) => r.status === "not-on-board").length,
    printed: refs.filter((r) => r.status === "not-in-bom" && !counted.has(r.ref)).length + (marks.length - inMarks),
  };
  tally.unaccounted = tally.placements - (tally.match + tally.check + tally.mismatch + tally.notInBom + tally.excluded + tally.marks + tally.repeated);
  const matches = refs.filter((r) => r.status === "match");
  const basis: Basis = {
    ownBom: !!opts.ownBom,
    // The BoM's own package cell where the caller keeps it apart from a catalogue package filled in for it.
    packages: fitted.some((l) => !!(l.ownPkg !== undefined ? l.ownPkg : l.pkg)?.trim()),
    values: fitted.some((l) => !!l.value?.trim()),
    byName: matches.filter((r) => r.how === "name").length,
    byPads: matches.filter((r) => r.how === "pads").length,
    byFile: matches.filter((r) => r.how === "file").length,
    byHand: matches.filter((r) => r.how === "hand").length,
    ownPkg,
    other,
  };
  return summarise(refs, fit, valuesChecked, valuesAgree, { excluded, marks, repeated, tally, basis, board });
}

type Extras = Pick<FootprintMatch, "excluded" | "marks" | "repeated" | "tally" | "basis" | "board">;

/** "47 components · 4 fiducials · 4 test points", in that order, kinds with none left out. */
export function kindsLine(kinds: Partial<Record<PlacementKind, number>>): string {
  return (["component", "fiducial", "test-point", "pad"] as const)
    .filter((k) => kinds[k])
    .map((k) => `${kinds[k]!.toLocaleString("en-IN")} ${PLACEMENT_KIND_LABEL[k][kinds[k] === 1 ? "one" : "many"]}`)
    .join(" · ");
}

/** How many marks of each kind. */
function markKinds(marks: SetAside[]): Record<MarkKind, number> {
  const out: Record<MarkKind, number> = { fiducial: 0, "test-point": 0, pad: 0 };
  for (const m of marks) out[m.kind ?? "pad"]++;
  return out;
}

/** The marks bucket named for what is in it (markKindsLabel): never a kind it does not hold. */
export const marksLabel = (marks: SetAside[]): string => markKindsLabel(markKinds(marks));

/** "8 fiducials · 7 test points · 23 bare pads and holes need no BoM line" — the marks by kind, for the summary. */
export function marksLine(marks: SetAside[]): string | null {
  if (!marks.length) return null;
  return `${kindsLine(markKinds(marks))} ${marks.length === 1 ? "needs" : "need"} no BoM line`;
}

/**
 * How the marks were told from parts, in a sentence for each way that was used — never a rule that was not applied
 * (a board read off its copper has no pin counts; a file without a Pins column was told by name alone).
 */
export function marksNote(marks: SetAside[]): string {
  const by = new Set(marks.map((m) => m.by ?? "name"));
  const said = [
    by.has("pins") ? "Told by the placement file's pin counts: no pins is a fiducial, one pin a test point or a bare pad, unless its own name says which." : null,
    by.has("name") ? "Told by name (FID3, TP12, or a footprint named for a fiducial, a test point, a mounting hole, a net tie, a solder jumper or a logo): the placement data gives no pin count to go by." : null,
    by.has("board") ? "Lone bare pads read off the board's copper, named as the board prints them. Where it prints no name the pad is numbered here, and a fiducial cannot always be told from a test point." : null,
  ].filter(Boolean);
  return `${said.join(" ")} Nothing to fit, so no BoM line is needed.`.trim();
}

/**
 * Fiducials and test points that miss the Gerbers (no copper where they are placed, or outside the outline), less
 * those a reviewer waived. A fiducial is a copper dot and a test point an exposed pad: one the Gerbers do not have
 * is a finding about the files. A bare pad or hole is left out: a mounting hole has no copper to find.
 */
export function marksOffGerbers(marks: SetAside[] | undefined): SetAside[] {
  return (marks ?? []).filter((m) => m.note && !m.waived && !m.printed && (m.kind === "fiducial" || m.kind === "test-point"));
}

/**
 * How "match" is to be read on this board: "read" — the BoM was read off the board, nothing was checked;
 * "footprint" — every match compared the BoM's own package with the board; "accounted" — some or all matches rest
 * on something else (the line names no package), so "same footprint" is not said of the board as a whole.
 */
export function matchKind(m: Pick<FootprintMatch, "basis">): "read" | "footprint" | "accounted" {
  const b = m.basis;
  if (!b) return "footprint";
  if (b.ownBom) return "read";
  const matches = b.byName + b.byPads + b.byFile + b.byHand;
  return (matches ? b.ownPkg < matches : !b.packages) ? "accounted" : "footprint";
}

/**
 * What the figures rest on, for the step to say in one line — or null when every match compared the BoM's own
 * package with the board (the usual case: footprint names against footprint names).
 */
export function basisNote(m: Pick<FootprintMatch, "basis">): string | null {
  const b = m.basis;
  if (!b) return null;
  if (b.ownBom) return "Read from the board; no BoM supplied to check against.";
  if (matchKind(m) !== "accounted") return null;
  const o = b.other;
  const k = (v: number) => v.toLocaleString("en-IN");
  const by = [o.part ? `the matched catalogue part's package (${k(o.part)})` : null, o.pads ? `the pads under it (${k(o.pads)})` : null, o.file ? `its pin count and SMD / through-hole (${k(o.file)})` : null].filter(Boolean);
  // On a BoM with no packages this is every part; where only some lines name none, it is those.
  const checked = by.length ? ` Each ${b.packages ? "of those" : "part"} was checked against ${by.join(", ")}.` : "";
  const hand = o.hand ? ` ${n(o.hand, "part")} marked on the board by hand ${o.hand === 1 ? "was" : "were"} not compared.` : "";
  if (!b.packages) return `No package data in this BoM${b.values ? "" : " and no values"}: ${o.part ? "the BoM's own footprints could not be compared" : "footprints were not compared by name"}.${checked}${hand}`;
  const matches = b.byName + b.byPads + b.byFile + b.byHand;
  const unnamed = o.part + o.pads + o.file;
  const same = b.ownPkg ? `${k(b.ownPkg)} of ${k(matches)} ${b.ownPkg === 1 ? "has" : "have"} the same footprint in the BoM and on the board.` : "";
  const rest = unnamed ? `${same ? " The other " : "The "}${k(unnamed)} ${unnamed === 1 ? "is on a line that names" : "are on lines that name"} no package.` : "";
  return `${same}${rest}${checked}${hand}`.trim();
}

/**
 * The verdict on a set of judged designators: counts, level, title and summary. A designator a reviewer waived is
 * listed but not counted: the board is judged on what is left.
 */
function summarise(refs: RefResult[], fit: FitIn | null | undefined, valuesChecked: number, valuesAgree: number, extra: Extras = {}): FootprintMatch {
  const counts: Record<MatchStatus, number> = { match: 0, mismatch: 0, check: 0, "not-on-board": 0, "not-in-bom": 0 };
  const live = refs.filter((r) => !r.waived);
  const waived = refs.length - live.length;
  for (const r of live) counts[r.status]++;
  const total = refs.length;
  const boardMisses = live.filter((r) => r.notes?.some((x) => x.on === "board")).length;
  const footprintDiffs = live.filter((r) => r.notes?.some((x) => x.level === "mismatch" && x.on !== "value" && x.on !== "board")).length;
  const valueDiffs = live.filter((r) => valueStop(r.notes)).length;
  // A fiducial or a test point the Gerbers do not have: no part is at stake, but the files disagree — to check.
  const marksOff = marksOffGerbers(extra.marks).length;
  // Not found on the silkscreen is the reader's miss: to check by eye, not a stop.
  const unread = unreadCount(live);
  const bad = counts.mismatch + counts["not-on-board"] - unread + counts["not-in-bom"];
  const found: Level = bad ? "red" : counts.check || marksOff || unread ? "amber" : "green";
  const ownBom = !!extra.basis?.ownBom;
  // A BoM read off the board agrees with the board by construction: with nothing found it is no pass, only a reading.
  const level: MatchLevel = ownBom && found === "green" ? "none" : found;
  // Matches that did not compare the BoM's own package (a BoM with no package column, or lines without one): what
  // agrees there is that the part is on the board and fits what its line describes, not two footprint names.
  const accounted = matchKind(extra) === "accounted";
  const unit = accounted ? "accounted for" : "match";
  const problems = [
    boardMisses ? `${n(boardMisses, "placement")} not on the Gerbers` : null,
    marksOff ? `${n(marksOff, "fiducial or test point", "fiducials and test points")} not on the Gerbers` : null,
    footprintDiffs ? n(footprintDiffs, "footprint") + ` ${footprintDiffs === 1 ? "does" : "do"} not match` : null,
    valueDiffs ? `${n(valueDiffs, "value")} ${valueDiffs === 1 ? "differs" : "differ"} between the BoM and the board` : null,
    counts["not-on-board"] - unread ? `${n(counts["not-on-board"] - unread, "BoM designator")} not on the board` : null,
    unread ? `${n(unread, "BoM designator")} not found on the silkscreen — check by eye` : null,
    counts["not-in-bom"] ? `${n(counts["not-in-bom"], "part")} on the board not in the BoM` : null,
    counts.check ? `${counts.check.toLocaleString("en-IN")} to check by eye` : null,
  ].filter(Boolean);
  const agree = valuesChecked ? `, and the ${n(valuesChecked, "value")} both name agree` : "";
  // Where some values are wrong, say how many were compared and agree, so nobody wonders whether the rest were looked at.
  const compared = valuesChecked ? ` ${valuesAgree.toLocaleString("en-IN")} of the ${n(valuesChecked, "value")} both name agree.` : "";
  const notProblems = waived ? ` ${waived.toLocaleString("en-IN")} marked not a problem.` : "";
  // What was set aside, said in the summary too: nothing is left out silently. The marks by what they are.
  const aside = [extra.excluded?.length ? `${extra.excluded.length.toLocaleString("en-IN")} excluded — do not populate` : null, marksLine(extra.marks ?? [])].filter(Boolean);
  const asideNote = aside.length ? ` ${aside.join(" · ")}.` : "";
  const basisSays = accounted ? ` ${basisNote(extra)}` : "";
  const parts = extra.board ? `${n(extra.board.total, "part")} read: ${kindsLine(extra.board.kinds)} (${extra.board.top.toLocaleString("en-IN")} top, ${extra.board.bottom.toLocaleString("en-IN")} bottom).` : "";
  const one = total === 1;
  const all = one ? "The 1 designator" : `All ${n(total, "designator")}`;
  // "On pads that fit" is said only when the pads were what every match was checked against.
  const o = extra.basis?.other;
  const allOnPads = !!extra.basis && !extra.basis.ownPkg && !!o && !o.part && !o.file && !o.hand;
  return {
    level,
    hasBoard: true,
    title: fit?.foreign
      ? "The Gerbers do not fit the placements"
      : ownBom
        ? "Read from the board; no BoM supplied to check against"
        : level === "green"
          ? accounted
            ? "Every designator accounted for"
            : "BoM and board match"
          : level === "amber"
            ? "Almost — a few to check by eye"
            : "BoM and board do not match",
    summary: fit?.foreign
      ? `${fit.note}${/[.?!]$/.test(fit.note) ? "" : "."} Nothing below can be trusted until the Gerbers and the pick-and-place file are the same board.`
      : ownBom
        ? `${parts}${problems.length ? ` ${problems.join(" · ")}.` : ""} Upload the BoM to check it against this board.${notProblems}`
        : level === "green"
          ? waived
            ? `${counts.match.toLocaleString("en-IN")} of ${n(total, "designator")} ${unit};${notProblems}${asideNote}${basisSays}`
            : accounted
              ? `${all} ${one ? "is" : "are"} on the board${allOnPads ? `, ${one ? "" : "each "}on pads that fit what its line describes` : " and accounted for"}${agree}.${asideNote}${basisSays}`
              : `${all} ${one ? "has" : "have"} the same footprint in the BoM and on the board${agree}.${asideNote}`
          : `${counts.match.toLocaleString("en-IN")} of ${n(total, "designator")} ${unit}. ${problems.join(" · ")}.${compared}${notProblems}${asideNote}${basisSays}`,
    counts,
    valueDiffs,
    valuesChecked,
    total,
    refs,
    ...(waived ? { waived } : {}),
    ...(fit ? { fit: { level: fit.level, note: fit.note, foreign: fit.foreign, misses: Object.keys(fit.why).length } } : {}),
    valuesAgree,
    ...extra,
  };
}

/**
 * The key a reviewer's call on a designator is stored under — the same key the Validation page gives its flag
 * (src/lib/validation/checks.ts): a wrong or unchecked footprint is "footprint:R5", a part on one side only
 * "placement:TP9". Null for a match: there is nothing to call.
 */
export function callKey(r: Pick<RefResult, "ref" | "status">): string | null {
  if (r.status === "mismatch" || r.status === "check") return `footprint:${r.ref}`;
  if (r.status === "not-on-board" || r.status === "not-in-bom") return `placement:${r.ref}`;
  return null;
}

/** The key a reviewer's call on a mark that misses the Gerbers is stored under. */
export const markKey = (m: Pick<SetAside, "ref">): string => `placement:${m.ref}`;

/** The check with the designators reviewers marked "not a problem" (key → why) taken out of its counts and level. */
export function waiveRefs(m: FootprintMatch, accepted: Map<string, string | null>): FootprintMatch {
  if (!m.hasBoard || !accepted.size) return m;
  const refs = m.refs.map((r) => {
    const key = callKey(r);
    return key && accepted.has(key) ? { ...r, waived: accepted.get(key) || "Not a problem" } : r;
  });
  const marks = m.marks?.map((x) => (x.note && accepted.has(markKey(x)) ? { ...x, waived: accepted.get(markKey(x)) || "Not a problem" } : x));
  const out = summarise(refs, m.fit ? { level: m.fit.level, note: m.fit.note, foreign: m.fit.foreign, why: {} } : null, m.valuesChecked, m.valuesAgree ?? 0, { excluded: m.excluded, marks, repeated: m.repeated, tally: m.tally, basis: m.basis, board: m.board });
  // The Gerber fit's misses stay as the check found them.
  return m.fit ? { ...out, fit: m.fit } : out;
}

/** One term of the sum under step 3's tiles. */
export type SumTerm = { key: "match" | "check" | "mismatch" | "notInBom" | "waived" | "excluded" | "marks" | "repeated"; count: number };

/**
 * The placements as the sum of the step's buckets, with the same figures the tiles show (Phase 85): the judged
 * buckets less what a reviewer marked "not a problem", and that as a term of its own — so the tiles and the sum
 * agree, and the terms still add up to the placements. Null when the check has no tally (no board).
 */
export function reconciled(m: Pick<FootprintMatch, "tally" | "refs">): { placements: number; terms: SumTerm[]; unaccounted: number } | null {
  const t = m.tally;
  if (!t) return null;
  // Only rows of the placement list: a BoM designator nothing places and a name the board prints are beside the sum.
  const waived = m.refs.filter((r) => r.waived && r.status !== "not-on-board" && !r.printed);
  const less = (status: MatchStatus) => waived.filter((r) => r.status === status).length;
  const terms: SumTerm[] = [
    { key: "match", count: t.match },
    { key: "check", count: t.check - less("check") },
    { key: "mismatch", count: t.mismatch - less("mismatch") },
    { key: "notInBom", count: t.notInBom - less("not-in-bom") },
    { key: "waived", count: waived.length },
    { key: "excluded", count: t.excluded },
    { key: "marks", count: t.marks },
    { key: "repeated", count: t.repeated },
  ];
  return { placements: t.placements, terms, unaccounted: t.placements - terms.reduce((s, x) => s + x.count, 0) };
}

/** The strip's one-line note for the step. */
export function matchNote(m: Pick<FootprintMatch, "level" | "hasBoard" | "counts" | "total"> & Partial<Pick<FootprintMatch, "valueDiffs" | "refs" | "fit" | "basis" | "marks">>): string {
  if (!m.hasBoard) return "Add Gerbers to check the footprints";
  if (m.fit?.foreign) return "The Gerbers do not fit the placements";
  if (m.level === "none") return "Read from the board; no BoM to check against";
  if (m.level === "green") return matchKind(m) === "accounted" ? `${m.total.toLocaleString("en-IN")} of ${m.total.toLocaleString("en-IN")} designators accounted for` : `${m.total.toLocaleString("en-IN")} of ${m.total.toLocaleString("en-IN")} footprints match`;
  const unread = unreadCount(m.refs);
  const bad = m.counts.mismatch + m.counts["not-on-board"] - unread + m.counts["not-in-bom"];
  if (!bad) return `${(m.counts.check + marksOffGerbers(m.marks).length + unread).toLocaleString("en-IN")} to check by eye`;
  const values = m.valueDiffs ?? 0;
  // Only values are wrong: say so, so nobody looks for a footprint problem.
  const onlyValues = values > 0 && values === bad && (m.refs ?? []).every((r) => r.status !== "mismatch" || (r.notes ?? []).every((x) => x.level !== "mismatch" || x.on === "value"));
  if (onlyValues) return `${n(values, "value")} ${values === 1 ? "does" : "do"} not match the board`;
  const base = `${n(bad, "designator")} ${bad === 1 ? "does" : "do"} not match the board`;
  return values ? `${base}, ${values.toLocaleString("en-IN")} by value` : base;
}

/**
 * What has to be fixed before going on from the step, named for what is actually red: "Fix the values first",
 * "Fix the footprints and values first", "Fix the missing designators first".
 */
export function matchHeldNote(m: Pick<FootprintMatch, "counts" | "refs">): string {
  const reds = m.refs.filter((r) => r.status === "mismatch");
  const footprints = reds.some((r) => !r.notes?.length || r.notes.some((x) => x.level === "mismatch" && x.on !== "value"));
  const what = [footprints ? "footprints" : null, reds.some((r) => valueStop(r.notes)) ? "values" : null, m.counts["not-on-board"] - unreadCount(m.refs) + m.counts["not-in-bom"] ? "missing designators" : null].filter((x): x is string => !!x);
  if (!what.length) return "Fix the BoM or the board files first";
  return `Fix the ${what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what[what.length - 1]}` : what[0]} first`;
}
