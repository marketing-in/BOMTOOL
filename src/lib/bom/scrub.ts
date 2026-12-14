import { normaliseMpn, resolveManufacturer, type AliasIndex } from "@/lib/normalise";
import { boardRefs, toJoins } from "@/lib/refdes";
import type { BomField, ColumnMapping } from "./fields";
import { isBareBoardLine } from "./bare-board";
import { checkLine, checkToIssue } from "./line-checks";
import { distributorFromHeader, distributorFromPn } from "@/knowledge/distributor-pns";
import { conflictDetail, numbersInText, samePartNumber, sameMakerName, settleSources, type PartSource } from "./part-sources";
import { isAlternatesHeader } from "./columns";

export type ScrubIssue =
  | "MISSING_MPN"
  | "MISSING_QTY"
  | "QTY_FROM_REFDES"
  | "QTY_REFDES_MISMATCH"
  | "UNKNOWN_MANUFACTURER"
  | "DUPLICATE_MPN";

export type ScrubbedLine = {
  lineNo: number;
  rawRow: string[];
  rawMpn: string | null;
  mpn: string | null; // cleaned
  /** Further part numbers the cell or the description names: approved alternates, tried when the first does not match. */
  altMpns?: string[];
  /** The maker an alternate names, by position in altMpns (an alternates column gives "MPN (Maker)"); unset: the line's own. */
  altMakers?: (string | null | undefined)[];
  /** The part-number cell as written, when it holds words besides a maker and part numbers ("Size: …", "custom part"). */
  note?: string;
  /** The row says the part is made to the customer's drawing: no distributor sells it. */
  custom?: boolean;
  /** Part numbers the row gives that name another part of the same maker: the conflict's other side, never tried. */
  conflictMpns?: string[];
  rawManufacturer: string | null;
  manufacturer: string | null; // canonical, when recognised
  qty: number;
  refDes: string | null;
  description: string | null;
  value: string | null;
  package: string | null;
  dnp: boolean;
  customerPn: string | null;
  /** A distributor's part number for the line, and whose it is (from the column's header, else the number's shape). */
  supplierPn?: string | null;
  supplierName?: string | null;
  /** Scrub codes, and line checks as "CODE: what is wrong". */
  issues: string[];
};

const EMPTY_MPN = /^(n\/?a|none|tbd|tba|-+|\?+|x+|0|null|generic|any)$/i;
const DNP_VALUE = /^(dnp|dnf|dni|nf|nc|no|n|false|0|not fitted|not placed|do not (place|populate|fit|install)|no ?pop|no ?stuff)$/i;
// "PARTS NOT INSTALLED", "OPEN JUMPERS": nothing is fitted at those designators.
const DNP_TEXT = /\b(DNP|DNF|DNI|NOT ?FITTED|NOT ?INSTALLED|NOT ?MOUNTED|NOT ?LOADED|NOT ?POPULATED|UNPOPULATED|NO ?POP(ULATE)?|DO NOT (PLACE|POPULATE|FIT|INSTALL|MOUNT|LOAD)|OPEN JUMPERS?)\b/i;

export function cleanMpn(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const unquote = (v: string) => v.replace(/^["'\s]+|["'\s]+$/g, "");
  let s = unquote(unquote(raw).replace(/^(mpn|p\/?n|part ?(no|number)?)\s*[:#]\s*/i, ""));
  s = s.replace(/\s+/g, " ").trim();
  // DigiKey part numbers pasted instead of MPNs: "296-1395-1-ND" can't be cleaned to an MPN,
  // but "LM358DR-ND" style suffixes can.
  s = s.replace(/-ND$/i, "");
  if (!s || EMPTY_MPN.test(s)) return null;
  return s;
}

/**
 * The part numbers in one cell. Customers write an approved second source next to the first: "A / B", "A; B",
 * "A or B", one per line. A slash inside a part number ("LM317T/NOPB") is not a separator: only a slash with a
 * space beside it is.
 */
export function splitMpns(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const parts = raw
    .split(/\s+\/\s*|\s*\/\s+|\s*[;|\n]\s*|\s+(?:or|OR|alt\.?|ALT\.?)\s+|\s*,\s+/)
    .map((p) => cleanMpn(p))
    .filter((p): p is string => !!p);
  const seen = new Set<string>();
  // "Maker / PART" ("Nichicon / UVR1E102MPD"): a first entry with no figure, before one with figures, is the
  // maker, not a part number.
  if (parts.length > 1 && !/\d/.test(parts[0]) && /\d/.test(parts[1])) parts.shift();
  // After the first, only what looks like a part number counts ("… / TI" names the maker, not a second part).
  return parts.filter((p, i) => (i > 0 && (p.length < 4 || !/\d/.test(p))) || seen.has(normaliseMpn(p)) ? false : (seen.add(normaliseMpn(p)), true));
}

/**
 * The maker written before the part number in one cell — "Nichicon / UVR1E102MPD", "Diodes(Zetex) / ZXMN3A01F",
 * "Rohm, MPN: BA10358F-E2" — or null.
 */
export function makerInMpnCell(raw: string | null | undefined): string | null {
  const m = (raw ?? "").match(/^\s*([A-Za-z][A-Za-z&.()\- ]{1,30}?)\s*(?:\/|,\s*M(?:FR)?\.?\s?P\.?\s?N\.?\s*[:=])\s*(?=\S*\d)/i);
  return m && !/\d/.test(m[1]) ? m[1].trim() : null;
}

/**
 * An alternates column: "A; B", "A / B", or "MPN (Maker)" per entry, as written by a customer or by the upload when it
 * joins a part-options sheet to the BoM (src/lib/bom/bom-table.ts).
 */
export function readAlternates(raw: string | null | undefined): { mpn: string; maker: string | null }[] {
  if (!raw) return [];
  const out: { mpn: string; maker: string | null }[] = [];
  for (const entry of raw.split(/\s*;\s*|\s*\n\s*/)) {
    // "MPN (Maker)": the maker set off by a space; brackets joined to the number are the number's ("…-S(LF)(SN)").
    const m = entry.match(/^(.*?)\s+\(([^()]+)\)\s*$/);
    for (const text of splitMpns(m ? m[1] : entry)) {
      const pn = partNumberIn(text);
      if (!pn || out.some((o) => normaliseMpn(o.mpn) === normaliseMpn(pn.mpn))) continue;
      out.push({ mpn: pn.mpn, maker: m ? m[2].trim() : pn.maker });
    }
  }
  return out;
}

/**
 * Words and values that make an entry a description of a part rather than its number: "RK35xx family", "2 to 4 GB". A
 * value ends the word: "4410W-2-103LF" is a trimmer's number, not 4410 watts.
 */
const NOT_A_NUMBER = /\b(family|families|series|class|range|type|compatible|equivalent|similar|based|companion|discrete|generic|module|sensor|chipset|or|to|and|with|in|of|tbd|tbc)\b|(?:^|\s)\d+(?:\.\d+)?\s*(gb|mb|kb|tb|gbit|mbit|mah|ah|uh|µh|nh|mh|v|a|w|mw|hz|khz|mhz|ghz|ohms?|Ω|pf|nf|uf|µf|mm)(?![A-Za-z0-9\-/.])/i;

/** A family written with placeholders: "RV11xx", "BQ2588x", "ICM-426xx", "STM32F0XX", "LM3*". */
const WILDCARD = /[0-9A-Z]x{1,3}(?=$|[-_/\s])|\dX{2,}(?=$|[-_/\s])|[*?#]$/;

/**
 * The part number in one alternate entry, or null when the entry is not one. A second source can be written with its
 * maker in front ("Bosch BMI270", "TI BQ25895"); a guess such as "Rockchip RK35xx family", "LPDDR4X 2 to 4 GB" or a
 * family with placeholders ("TI BQ2588x") names no part, and the matcher should not try it.
 */
export function partNumberIn(text: string): { mpn: string; maker: string | null } | null {
  const t = text.trim();
  if (!t || NOT_A_NUMBER.test(t) || t.split(/\s+/).some((w) => WILDCARD.test(w))) return null;
  const words = t.split(/\s+/);
  const coded = (w: string) => w.length >= 3 && /\d/.test(w) && /[A-Za-z]/.test(w);
  if (words.length === 1) return /\d/.test(t) && t.length >= 3 ? { mpn: t, maker: null } : null;
  // "Maker PART": one coded word last, one to three plain words before it.
  const last = words[words.length - 1];
  const before = words.slice(0, -1);
  if (coded(last) && before.length <= 3 && before.every((w) => /^[A-Za-z][A-Za-z&.-]*$/.test(w))) return { mpn: last, maker: before.join(" ") };
  return null;
}

/** A part number and maker written into the description: "… - MPN : CL05C8R2CB51PNC, MFG. : Samsung". */
export function mpnInText(text: string | null | undefined): { mpn: string | null; maker: string | null } {
  const t = text ?? "";
  const mpn = t.match(/\bM(?:FR)?\.?\s?P\.?\s?N\.?\s*[:=]\s*([A-Z0-9][A-Z0-9\-/=#.+]{4,})/i)?.[1] ?? null;
  const maker = t.match(/\bM(?:FG|FR|AKE|ANUFACTURER)\.?\s*[:=]\s*([A-Za-z][A-Za-z0-9 &.\-]{1,40}?)\s*(?=[,;)\]]|$)/i)?.[1]?.trim() ?? null;
  return { mpn: cleanMpn(mpn?.replace(/[.,;]+$/, "")), maker };
}

// ── A part-number cell that is not (only) a part number (accuracy report, defect 4) ──

/** A label saying the maker's part number follows: "MPN:", "Mfr. P/N:", "P/N:", "Part No.:", "Model:". */
const PN_LABEL = /(?:^|[\s,;(])(?:M(?:FR|FG)?\.?\s?P\.?\s?N\.?|P\/N|PART\s?(?:NO\.?|NUMBER|#)|MODEL(?:\s?NO\.?)?)\s*[:=#]\s*([A-Z0-9][A-Z0-9\-/=#.+()]*[A-Z0-9)+])/i;
/** The same label at the start of the cell, to take off ("MPN: …", "Model: …"). */
const PN_LABEL_AT_START = /^\s*(?:M(?:FR|FG)?\.?\s?P\.?\s?N\.?|P\/N|PART\s?(?:NO\.?|NUMBER|#)|MODEL(?:\s?NO\.?)?)\s*[:=#]\s*/i;
/** A label saying a maker follows: "Make: Acme", "Mfr: TI", "Brand = Yageo". */
const MAKER_LABEL = /(?:^|[\s,;])(?:MAKE|MAKER|MFG|MFR|MANUFACTURER|BRAND)\.?\s*[:=]\s*([A-Za-z][A-Za-z0-9&.()\- ]*?)\s*(?=[,;/]|$)/i;
/** A label of a size or a property: the cell describes the part ("Size: (OD)9 x (H)12mm. Pitch: 5mm."). */
const SPEC_LABEL = /(?:^|[\s,;(])(?:SIZE|PITCH|DIA(?:METER)?|OD|LENGTH|HEIGHT|WIDTH|THICKNESS|COLOU?R|TYPE|VALUE|RATING|SPEC(?:IFICATION)?|NOTE|REMARKS?|STYLE|MATERIAL|CORE|DIMENSIONS?)\s*[:=]/i;
/** Sizes written out: "2.54mm", "(OD)9 x (H)12", "6 X 4". */
const SIZE_WORDS = /\b\d+(?:\.\d+)?\s?mm\b|\(\s?OD\s?\)|\b\d+(?:\.\d+)?\s?[x×]\s?\(?\s?[A-Z]?\s?\)?\s?\d/i;
/** The customer says there is no part number: "no specific part number", "any make", parts taken off old boards. */
const NO_PART_NUMBER = /\bno\s+(?:specific\s+|particular\s+)?(?:part\s*(?:no|number)|p\/n|mpn)\b|\bnot\s+specified\b|\bany\s+(?:make|maker|brand)\b|\bdisassembled\b|\bsalvaged\b/i;
/** Made to the customer's drawing: no distributor sells it, whatever its number. */
const CUSTOM = /\bcustom(?:i[sz]ed|[\s-]?made)?\b|\bmade\s+to\s+order\b/i;
/** The same words as a phrase to take out of the cell ("…, custom part", "(customised part no.)"). */
const CUSTOM_PHRASE = /[,;]?\s*\(?\s*\b(?:custom(?:i[sz]ed|[\s-]?made)?|made\s+to\s+order)\b(?:\s+part(?:\s*(?:no\.?|number))?)?\s*\)?/gi;
/** A remark in brackets after a part number, set off by a space: "(ACME CRYSTALS LTD)", "(no specific part number)". */
const REMARK = /\s\((?:[^()]*\s[^()]*|[A-Za-z]{4,}[^()]*)\)/g;
/** One plain word, a colon, a part number: the maker in front ("ACME: TVS5V0X"). */
const MAKER_COLON = /^([A-Za-z][A-Za-z&.()\- ]{1,30}?)\s*:\s*([A-Za-z0-9][^\s,;:]*\d[^\s,;:]*)$/;

/** What a part-number cell holds (src/lib/bom/scrub.ts `readPartNumberCell`). */
export type PartNumberCell = {
  /** The part numbers it names, the part first ("A / B": a second source written beside it). */
  mpns: string[];
  /** The maker it names, before the number or by a label. */
  maker: string | null;
  /** The cell as written, when it holds words besides a maker and part numbers: a size, a remark, "custom part". */
  note: string | null;
  /** It says the part is made to the customer's drawing. */
  custom: boolean;
};

/**
 * Words that describe a part rather than number it: a label of a size or property, "no specific part number", sizes
 * among several words, three plain words of four letters or more (a sentence), or no figure at all ("TRANSFORMER").
 * A part number, even one written with spaces ("ABC 100 ES", "SWX810 SJM 250 SMTR LFS"), has none of these.
 */
function describes(body: string): boolean {
  if (!/\d/.test(body)) return /[A-Za-z]{3}/.test(body);
  if (SPEC_LABEL.test(body) || NO_PART_NUMBER.test(body)) return true;
  const words = body.split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  if (SIZE_WORDS.test(body)) return true;
  // Three words of four letters or more: a sentence. Short capitals are a part number's codes ("SWX810 SJM 250 SMTR LFS").
  return words.filter((w) => /^[A-Za-z]{4,}[.,;:]?$/.test(w)).length >= 3;
}

/**
 * What a part-number cell holds. A cell such as "Size: (OD)9 x (H)12mm. Pitch: 5mm.", "Make: Acme/", "2.00mm
 * pitch (no specific part number)" or "Model: XFMR-0911, custom part" is not a part number: sourced as one, it finds
 * nothing and the line is left with no source and no price. Its part number, when it has one, is the labelled one
 * ("MPN: …", "Model: …"), or what is left after the maker in front ("Maker / Maker / PART", "MAKER: PART") and a
 * remark in brackets; the rest of the cell is the line's note. A sentence keeps one long number with figures in it
 * ("744771110 Wurth power inductor"); a cell that says it has no part number keeps none.
 */
export function readPartNumberCell(raw: string | null | undefined): PartNumberCell {
  // Runs of spaces are one; a line break stays, as it parts two part numbers ("A\nB").
  const t = (raw ?? "").replace(/[ \t]+/g, " ").trim();
  if (!t || !cleanMpn(t)) return { mpns: [], maker: null, note: null, custom: false };
  // Read with a space typed after a dash inside a number taken out ("XY2950CDT- 3.3G"); the note is the cell as written.
  const u = t.replace(/(?<=\d[A-Za-z]*)-\s+(?=\d)/g, "-");
  const custom = CUSTOM.test(u);
  const makerLabel = u.match(MAKER_LABEL)?.[1]?.trim() || null;
  const labelled = u.match(PN_LABEL);
  // "Make: X, MPN: Y", "Rohm, MPN: Y": the labelled number, with the maker before it.
  if (labelled && /\d/.test(labelled[1]) && (makerLabel || labelled.index! > 0)) {
    const mpn = cleanMpn(labelled[1].replace(/[.,;]+$/, ""));
    const rest = u.replace(labelled[0], " ").replace(MAKER_LABEL, " ").replace(/^[^,]*,/, (m) => (makerInMpnCell(u) ? " " : m));
    return { mpns: mpn ? [mpn] : [], maker: makerLabel ?? makerInMpnCell(u), note: /[A-Za-z]{2}/.test(rest) ? t : null, custom };
  }
  // A label at the start, a remark in brackets and "custom part" are taken out of what is read as the number.
  let body = u
    .replace(PN_LABEL_AT_START, "")
    .replace(REMARK, " ")
    .replace(CUSTOM_PHRASE, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  let maker = makerLabel;
  if (makerLabel) body = body.replace(MAKER_LABEL, " ").replace(/^[\s/,;]+|[\s/,;]+$/g, "").trim();
  // "Maker / Maker / PART": every entry before the first with a figure is a maker.
  const entries = body.split(/\s+\/\s*|\s*\/\s+/).map((e) => e.trim());
  const at = entries.findIndex((e) => /\d/.test(e));
  if (at > 0 && entries.slice(0, at).every((e) => e && !/\d/.test(e) && e.length <= 30 && !describes(`${e} 0`))) {
    maker = maker ?? entries.slice(0, at).join(" / ");
    body = entries.slice(at).join(" / ");
  }
  const colon = body.match(MAKER_COLON);
  if (colon && !SPEC_LABEL.test(body) && !MAKER_LABEL.test(body)) {
    maker = maker ?? colon[1].trim();
    body = colon[2];
  }
  maker = maker ?? makerInMpnCell(u);
  if (!body || describes(body)) {
    // A sentence may still carry one long number with figures in it; a cell that says it has none keeps none.
    const long = NO_PART_NUMBER.test(u) || SPEC_LABEL.test(body) ? [] : body.split(/[\s,;]+/).filter((w) => w.replace(/[^A-Za-z0-9]/g, "").length >= 6 && (w.match(/\d/g)?.length ?? 0) >= 3 && !SIZE_WORDS.test(w));
    return { mpns: long.length === 1 ? [long[0].replace(/[.,;:]+$/, "")] : [], maker, note: t, custom };
  }
  // Only a maker, a "MPN:" label and their separators left out: no note. A remark or "custom part" besides: the cell is the note.
  const left = u.replace(body, "").replace(maker ?? "", "").replace(PN_LABEL_AT_START, "");
  return { mpns: splitMpns(body), maker, note: body !== u && !/^[\s/:,;]*$/.test(left) ? t : null, custom };
}

/** One BoM row's part numbers, read from all its columns (src/lib/bom/scrub.ts `partNumbersOfRow`). */
export type RowPartNumbers = {
  /** The line's part: the cell's, else the other part-number column's, else one labelled in the description. */
  mpn: string | null;
  /** Second sources, tried when the part does not match, each with the maker it names (undefined: the line's own). */
  altMpns: string[];
  altMakers: (string | null | undefined)[];
  /** The part-number cell's words, when it holds more than a maker and part numbers. */
  note: string | null;
  /** The row says the part is made to order. */
  custom: boolean;
  /** The part-number cell holds words, and no column of the row gives a part number. */
  noPartNumber: boolean;
  /** The row's columns or its description name two parts of one maker: what each names, and the finding. */
  conflict: { detail: string; others: string[] } | null;
  /** The maker the part-number cell names, by any of the ways a cell writes it. */
  cellMaker: string | null;
};

/**
 * The part numbers one row gives for its places and which is the line's part. The part-number cell first; when it is
 * words, the row's other part-number column (as the matcher would try it); then a number labelled in the
 * description. Where the cell, the other column and the description name different parts of one maker — more than
 * a packing ending apart — the part most of them give is the line's, the first when none agree, and the row is a
 * conflict to ask about (src/lib/bom/part-sources.ts). The same reading for the upload, the distributor lookup and the
 * choice of part.
 */
export function partNumbersOfRow(row: string[], mapping: ColumnMapping, opts: { header?: string[]; aliases?: AliasIndex } = {}): RowPartNumbers {
  const cellText = pick(row, mapping, "mpn");
  const cell = readPartNumberCell(cellText);
  const makerColumn = pick(row, mapping, "manufacturer");
  const description = pick(row, mapping, "description");
  const columnName = (f: BomField, fallback: string) => {
    const h = opts.header?.[mapping.indexOf(f)]?.replace(/\s+/g, " ").trim();
    return h ? `${h} column` : fallback;
  };
  // The maker the cell names is its part's; the maker column's, when another, is the second part's.
  const otherMaker = cell.maker && makerColumn && !sameMakerName(cell.maker, makerColumn, opts.aliases) ? makerColumn : null;
  const lineMaker = cell.maker ?? makerColumn;
  const alternates = readAlternates(pick(row, mapping, "alternates")).map((a) => ({ mpn: a.mpn, maker: a.maker ?? otherMaker }));
  const written = mpnInText(description);
  const cellName = columnName("mpn", "part-number column");
  const otherName = columnName("alternates", "other part-number column");

  // A column its header calls alternates ("Alternate MPN", "Likely part number") holds second sources the customer
  // approves, or guesses: never the line's own part number, nor a copy of it to compare with.
  const approved = isAlternatesHeader(opts.header?.[mapping.indexOf("alternates")]);
  // The line's part: the cell's; when the cell is words (not when it is empty), the other part-number column's, then
  // a number labelled in the description.
  const words = !cell.mpns.length && !!cell.note;
  let first: PartSource | null = cell.mpns[0] ? { mpn: cell.mpns[0], from: cellName, maker: cell.maker, rank: 0 } : null;
  let rest = alternates;
  if (!first && words && !approved && alternates.length) {
    first = { mpn: alternates[0].mpn, from: otherName, maker: alternates[0].maker, rank: 1 };
    rest = alternates.slice(1);
  }
  if (!first && words && written.mpn) first = { mpn: written.mpn, from: "description", maker: written.maker, rank: 2 };

  // Every other number of the row against the first: the other column's (unless approved alternates) and the description's.
  const others: PartSource[] = [
    ...(approved ? [] : rest.map((a) => ({ mpn: a.mpn, from: otherName, maker: a.maker, rank: 1 }))),
    ...(written.mpn && first?.from !== "description" ? [{ mpn: written.mpn, from: "description", maker: written.maker, rank: 2 }] : []),
  ];
  const settled = first ? settleSources(first, others, numbersInText(description), lineMaker, opts.aliases) : null;
  const part = settled?.part.mpn ?? first?.mpn ?? null;
  const against = settled ? settled.named.map((n) => n.mpn).filter((m) => m !== part) : [];
  const inConflict = (m: string) => !!part && !samePartNumber(m, part) && against.some((o) => samePartNumber(o, m));

  // Second sources: the cell's own, the other column's, the description's — never a number of the conflict.
  const altMpns: string[] = [];
  const altMakers: (string | null | undefined)[] = [];
  const add = (m: string, maker: string | null | undefined) => {
    if ((part && normaliseMpn(m) === normaliseMpn(part)) || inConflict(m) || altMpns.some((a) => normaliseMpn(a) === normaliseMpn(m))) return;
    altMpns.push(m);
    altMakers.push(maker);
  };
  for (const m of cell.mpns.slice(1)) add(m, undefined);
  if (written.mpn) add(written.mpn, undefined);
  for (const a of alternates) add(a.mpn, a.maker);
  return {
    mpn: part,
    altMpns,
    altMakers,
    note: cell.note,
    custom: cell.custom,
    noPartNumber: !part && words && !altMpns.length,
    conflict: settled ? { detail: conflictDetail(settled), others: against } : null,
    cellMaker: cell.maker,
  };
}

export function parseQty(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = raw.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : null;
}

function pick(row: string[], mapping: ColumnMapping, field: BomField): string | null {
  const idx = mapping.indexOf(field);
  if (idx < 0) return null;
  const v = row[idx]?.trim();
  return v ? v : null;
}

/**
 * A real line has an MPN, a quantity or designators. Rows with only text in Value/Description
 * ("Power", "MCU section") are section titles; rows with nothing are spacers.
 */
function isContentRow(row: string[], mapping: ColumnMapping): boolean {
  return (["mpn", "qty", "refDes"] as BomField[]).some((f) => pick(row, mapping, f)) && !isSignOffRow(row) && !isTotalRow(row, mapping);
}

/**
 * The total under the quantity column ("647.5" with every other cell of the row empty): the sum of the lines above,
 * not a line of its own. A line that is only a quantity names no part, no place and no description, so there is
 * nothing to buy or fit; counted as a line it made the BoM one line longer than the customer's (Phase 85, D-31).
 */
export function isTotalRow(row: string[], mapping: ColumnMapping): boolean {
  const filled = row.map((c, i) => (String(c ?? "").trim() ? i : -1)).filter((i) => i >= 0);
  return filled.length === 1 && mapping[filled[0]] === "qty" && /^[\d.,\s]+$/.test(String(row[filled[0]]).trim());
}

/**
 * The sign-off row under a BoM ("Prepared By :(ENG)   Checked By :(QA)   Released By :(PPC)"): who made and
 * passed the document, in whatever columns the cells fell into — not a line of parts.
 */
export function isSignOffRow(row: string[]): boolean {
  const cells = row.map((c) => String(c ?? "").trim()).filter(Boolean);
  const signed = cells.filter((c) => /^(?:prepared|approved|released|checked|verified|reviewed|authori[sz]ed|issued)\s+by\b/i.test(c));
  return signed.length >= 1 && signed.length >= cells.length - 1;
}

/**
 * A note about the bare board written under the lines, in whatever columns it fell into ("PCB LAYERS" under the part
 * numbers, "4" under the makers): a row with no designators and no quantity whose cells together read as the
 * board's spec. Its words, or null.
 */
function boardNote(row: string[], mapping: ColumnMapping): string | null {
  if (pick(row, mapping, "refDes") || pick(row, mapping, "qty")) return null;
  const text = row.map((c) => c?.trim()).filter(Boolean).join(" ");
  return isBareBoardLine(text, null) ? text : null;
}

/** Why a row under the header is not a BoM line: blank of what a line needs, a sign-off, a total, the bare board's note. */
export type LeftOutRow = "empty" | "sign-off" | "total" | "board";

/**
 * Whether a row under the header is a BoM line, and if not, why. The one rule for it: the lines saved (scrubRows) and
 * every count of a BoM's lines (countLines) use it, so the upload, the mapping page and the steps say one number.
 */
export function notALine(row: string[], mapping: ColumnMapping): LeftOutRow | null {
  if (!isContentRow(row, mapping)) return isSignOffRow(row) ? "sign-off" : isTotalRow(row, mapping) ? "total" : "empty";
  if (isBareBoardLine(pick(row, mapping, "description") ?? pick(row, mapping, "value"), pick(row, mapping, "refDes")) || boardNote(row, mapping)) return "board";
  return null;
}

/** How many BoM lines the rows under the header give, and the rows that are not lines by why (blank rows not counted). */
export function countLines(rows: string[][], headerRow: number, mapping: ColumnMapping): { lines: number; leftOut: Partial<Record<Exclude<LeftOutRow, "empty">, number>> } {
  const leftOut: Partial<Record<Exclude<LeftOutRow, "empty">, number>> = {};
  let lines = 0;
  for (const row of rows.slice(headerRow + 1)) {
    const why = notALine(row, mapping);
    if (!why) lines++;
    else if (why !== "empty") leftOut[why] = (leftOut[why] ?? 0) + 1;
  }
  return { lines, leftOut };
}

/** The rows left out, in words: "a sign-off row and a total row left out". Empty when none. */
export function leftOutSays(leftOut: Partial<Record<Exclude<LeftOutRow, "empty">, number>>): string {
  const words: Record<Exclude<LeftOutRow, "empty">, string> = { "sign-off": "sign-off", total: "total", board: "board note" };
  const parts = (Object.keys(words) as Exclude<LeftOutRow, "empty">[]).filter((k) => leftOut[k]).map((k) => `${leftOut[k] === 1 ? "a" : leftOut[k]} ${words[k]} row${leftOut[k] === 1 ? "" : "s"}`);
  const said = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
  return said ? `${said} left out` : "";
}

/** Whether a row as uploaded is such a note: what a line saved from it by an older reader is checked against. */
export const isBoardNoteRow = (row: string[], mapping: ColumnMapping): boolean => !!boardNote(row, mapping);

/** The bare board's line, when the BoM has one: its text and the customer's code for the board. */
export function findBareBoard(rows: string[][], headerRow: number, mapping: ColumnMapping): { text: string; customerPn: string | null } | null {
  for (const row of rows.slice(headerRow + 1)) {
    const text = pick(row, mapping, "description") ?? pick(row, mapping, "value");
    if (isBareBoardLine(text, pick(row, mapping, "refDes"))) return { text: text!, customerPn: pick(row, mapping, "customerPn") };
    const note = boardNote(row, mapping);
    if (note) return { text: note, customerPn: null };
  }
  return null;
}

/** Whose number a distributor part number is: the column's header says, else the number's shape. */
function supplierOf(pn: string | null, header: string | undefined): string | null {
  if (!pn) return null;
  return distributorFromHeader(header) ?? distributorFromPn(pn);
}

/**
 * "J3 to J5: read as one part between J3 and J5 (quantity 1). If it means J3, J4, J5, the quantity should be 3 —
 * ask the customer." `run`: the line's quantity were every "to" a run.
 */
function toRangeDetail(joins: { from: string; to: string; run: string[] }[], qty: number, run: number): string {
  const said = joins.map((j) => `${j.from} to ${j.to}`).join(", ");
  const between = joins.map((j) => `between ${j.from} and ${j.to}`).join(", ");
  const runs = joins.map((j) => j.run.join(", ")).join("; ");
  const one = joins.length === 1 ? "one part" : `${joins.length} parts, one`;
  return qty === run
    ? `${said}: read as ${one} ${between}, but the quantity ${qty} counts ${runs} — ask the customer`
    : `${said}: read as ${one} ${between} (quantity ${qty}). If it means ${runs}, the quantity should be ${run} — ask the customer`;
}

/**
 * Raise when a line check is added or changed (here or in src/lib/bom/line-checks.ts): saved BoMs are then read
 * again once and their lines' checks replaced (src/server/up-to-date.ts). 4: not-fitted words read since Phase 78
 * ("PARTS NOT INSTALLED") mark saved lines not fitted (Phase 79). 5: a part-number cell of words is no part number
 * ("custom / no part number", or the other column's number), two part numbers of one maker on a line are a conflict,
 * "J3 to J5" says both its readings, a fractional quantity is said as written (accuracy report, defects 4 – 6).
 */
export const LINE_CHECKS_VERSION = 5;

export function scrubRows(rows: string[][], headerRow: number, mapping: ColumnMapping, aliases: AliasIndex): ScrubbedLine[] {
  const lines: ScrubbedLine[] = [];
  for (const row of rows.slice(headerRow + 1)) {
    // Not a line (a blank, a sign-off, a total, the bare board's note): the same rule countLines counts by.
    if (notALine(row, mapping)) continue;
    const issues: string[] = [];
    // "Maker / PART" in the part-number cell: the part number is what follows the maker (who goes to the maker field).
    const mpnCell = pick(row, mapping, "mpn");
    const cellMaker = makerInMpnCell(mpnCell);
    const rawMpn = cellMaker && mpnCell ? splitMpns(mpnCell).join(" / ") || mpnCell : mpnCell;
    const refDes = pick(row, mapping, "refDes");
    const description = pick(row, mapping, "description");
    const value = pick(row, mapping, "value");
    // The line's part and its second sources from every column of the row: the cell when it is a part number, else
    // the other part-number column; a conflict between them is the customer's to settle (accuracy report, 4 and 5).
    const read = partNumbersOfRow(row, mapping, { header: rows[headerRow], aliases });
    const written = mpnInText(description);
    const mpn = read.mpn;
    const altMpns = read.altMpns;
    const altMakers = read.altMakers.map((m) => (m === undefined ? undefined : m ? (resolveManufacturer(m, aliases) ?? null) : null));
    const makerColumn = pick(row, mapping, "manufacturer");
    // A maker written into the description belongs to the part number written next to it.
    const makerFromText = written.maker && (!written.mpn || (mpn && normaliseMpn(written.mpn) === normaliseMpn(mpn))) ? written.maker : null;
    // The maker the part-number cell names is that part's; the maker column's, when it is another, is the second's.
    const rawManufacturer = cellMaker ?? makerColumn ?? makerFromText;
    const manufacturer = resolveManufacturer(rawManufacturer, aliases);
    const dnpCell = pick(row, mapping, "dnp");

    // A word in the designator column ("WASHERS") names hardware, not a place on the board: it is not counted.
    const refCount = boardRefs(refDes).length;
    let qty = parseQty(pick(row, mapping, "qty"));
    if (qty === null) {
      if (refCount) {
        qty = refCount;
        issues.push("QTY_FROM_REFDES");
      } else {
        qty = 0;
        issues.push("MISSING_QTY");
      }
    } else if (refCount && qty !== 0) {
      // A quantity of 0 next to designators is the usual way to write "not fitted", not a miscount. "J3 to J5" is one
      // part between two places (a cable's ends): the quantity is the line's parts, and the line says how else it reads.
      const joins = toJoins(refDes);
      const parts = refCount - joins.length;
      const run = refCount - 2 * joins.length + joins.reduce((n, j) => n + j.run.length, 0);
      if (joins.length) issues.push(`REFDES_TO_RANGE: ${toRangeDetail(joins, qty, run)}`);
      // A test point or a fiducial is a place on the board like any other: a line of them that counts otherwise is
      // flagged too. A quantity in parts of a whole ("0.05" of a 40-way strip) says what the board is costed at.
      if (refCount !== qty && parts !== qty && run !== qty) issues.push(Number.isInteger(qty) ? "QTY_REFDES_MISMATCH" : `QTY_REFDES_MISMATCH: quantity ${qty} a board (bought as ${Math.ceil(qty)}) · ${refCount} designators`);
    }

    // "Populate = Yes/Fitted" means placed; "DNP = x" means not placed; free text "DNP" anywhere too.
    const dnpHeader = mapping.indexOf("dnp");
    let dnp = false;
    if (dnpCell) {
      const isPopulateColumn = dnpHeader >= 0 && /populate|fitted|fit|mount|install|assemble|placement/i.test(rows[headerRow]?.[dnpHeader] ?? "");
      dnp = isPopulateColumn ? DNP_VALUE.test(dnpCell) : !/^(no|n|false|0|-)$/i.test(dnpCell);
    }
    if (!dnp && (DNP_TEXT.test(value ?? "") || DNP_TEXT.test(description ?? ""))) dnp = true;
    if (qty === 0 && !issues.includes("MISSING_QTY")) dnp = true;

    // Words where the part number belongs, and no column of the row with one: nothing to source, said plainly. A part
    // made to the customer's drawing is said so too, whatever its number.
    if (!dnp && read.noPartNumber) issues.push(`GENERIC_MPN: the part-number cell reads "${read.note}" — ${read.custom ? "a custom part" : "words, not a maker's part number"}, and no column of the row gives one: custom / no part number, nothing to source`);
    else if (!dnp && read.custom) issues.push(`GENERIC_MPN: the part-number cell reads "${read.note ?? mpn}" — a custom part, made to the customer's drawing: no distributor sells ${mpn ?? "it"}`);
    else if (!mpn && !dnp) issues.push("MISSING_MPN");
    if (!dnp && read.conflict) issues.push(`MPN_CONFLICT: ${read.conflict.detail}`);
    if (!dnp && mapping.includes("manufacturer") && !mapping.includes("alternates") && read.cellMaker && makerColumn && !sameMakerName(read.cellMaker, makerColumn, aliases))
      issues.push(`MAKER_CONFLICT: the part-number cell names ${read.cellMaker}, the maker column ${makerColumn} — ask the customer which maker's part is meant`);
    if (rawManufacturer && !manufacturer && !makerFromText) issues.push("UNKNOWN_MANUFACTURER");
    if (altMpns.length) issues.push("MULTIPLE_MPN");
    if (!dnp) issues.push(...checkLine({ mpns: [...(mpn ? [mpn] : []), ...altMpns], description, value, package: pick(row, mapping, "package") }).map(checkToIssue));

    lines.push({
      lineNo: lines.length + 1,
      rawRow: row,
      rawMpn,
      mpn,
      altMpns,
      ...(altMakers.some((m) => m !== undefined) ? { altMakers } : {}),
      ...(read.note ? { note: read.note } : {}),
      ...(read.custom ? { custom: true } : {}),
      ...(read.conflict ? { conflictMpns: read.conflict.others } : {}),
      rawManufacturer,
      manufacturer,
      qty,
      refDes,
      description,
      value,
      package: pick(row, mapping, "package"),
      dnp,
      customerPn: pick(row, mapping, "customerPn"),
      supplierPn: pick(row, mapping, "supplierPn"),
      supplierName: supplierOf(pick(row, mapping, "supplierPn"), rows[headerRow]?.[mapping.indexOf("supplierPn")]),
      issues,
    });
  }

  // Same MPN on several lines usually means the customer split one part by section; flag for merge.
  const byKey = new Map<string, ScrubbedLine[]>();
  for (const l of lines) {
    if (!l.mpn) continue;
    const key = normaliseMpn(l.mpn);
    byKey.set(key, [...(byKey.get(key) ?? []), l]);
  }
  for (const group of byKey.values()) {
    if (group.length > 1) group.forEach((l) => l.issues.push("DUPLICATE_MPN"));
  }
  return lines;
}
