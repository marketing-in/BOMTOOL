/**
 * Whether the part numbers one BoM row gives for its places name one part (accuracy report, defect 5). A row can
 * give a part number three ways — the part-number cell, the row's other part-number column, a number written in the
 * description — and a customer's BoM sometimes gives two that differ by a character: two microcontrollers, two
 * tolerances of one resistor. Read silently, one of them is bought and the other forgotten. Pure.
 *
 * Two numbers are one part when they differ only by a packing or lead-free ending (the knowledge in
 * src/knowledge/substitution.ts `ORDERING_SUFFIXES`, read by `isOrderingTail`), or when one is the other with a
 * variant or finish ending added ("TCJB225K025RN" / "…RNJ"). A second source — another maker's part in the other
 * column, the convention of "Maker / PART · Make · MPN" BoMs — is no conflict: it is an alternate.
 */
import { normaliseMpn, resolveManufacturer, type AliasIndex } from "@/lib/normalise";
import { ORDERING_SUFFIXES } from "@/knowledge/substitution";
import { isOrderingTail } from "./substitute";
import { levenshtein } from "./match";

/** A packing code Nexperia and NXP write after a comma ("XYZ84-C12,215"): the reel, not the part. */
const COMMA_PACKING = /,\d{3}$/;
const keyOf = (mpn: string) => normaliseMpn(mpn.trim().replace(COMMA_PACKING, ""));

/** The number with up to three packing or lead-free endings taken off its end ("…DBVR" → "…DBV", "…DR2G" → "…D"). */
function stem(k: string): string {
  let s = k;
  for (let i = 0; i < 3; i++) {
    const end = ORDERING_SUFFIXES.filter((x) => s.endsWith(x) && s.length - x.length >= 5).sort((a, b) => b.length - a.length)[0];
    if (!end) break;
    s = s.slice(0, -end.length);
  }
  return s;
}

/**
 * One part under two part numbers: the same once normalised; one the other with a packing or lead-free ending
 * ("LM358D" / "LM358DR", "LM2596S-5.0" / "LM2596S-5.0/NOPB"); one the other with a variant or finish ending that starts with
 * a letter or a sign ("ABC123CSA" / "ABC123CSA+", "XY15T33A" / "XY15T33AY"); a long number and the same cut short;
 * or both with the same number once their packing endings are off ("XYZ61200DBVT" / "XYZ61200DBVR"). A different
 * figure is always another part.
 */
export function samePartNumber(a: string, b: string): boolean {
  const [x, y] = [keyOf(a), keyOf(b)];
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  if (l.startsWith(s)) {
    const tail = l.slice(s.length);
    if (s.length >= 4 && isOrderingTail(tail)) return true;
    if (s.length >= 6 && tail.length <= 6 && !/^\d/.test(tail)) return true;
    // A long number cut short ("QA1J105M05011XY" for "…XY385") names the same part, not another.
    if (s.length >= 10 && tail.length <= 6) return true;
  }
  const [sx, sy] = [stem(x), stem(y)];
  return sx.length >= 5 && sx === sy;
}

/** Two part numbers a character or two apart, or sharing their first half: written for one place, not two parts. */
export function nearPartNumber(a: string, b: string): boolean {
  const [x, y] = [keyOf(a), keyOf(b)];
  if (Math.min(x.length, y.length) < 4) return false;
  if (levenshtein(x, y, 2) <= 2) return true;
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  return p >= 4 && p * 2 >= Math.min(x.length, y.length);
}

/** Words of a maker's name that say nothing of which maker it is. */
const MAKER_FILLER = new Set(["inc", "ltd", "co", "corp", "corporation", "company", "gmbh", "llc", "the", "pvt", "private", "limited", "electronics", "electronic", "elec", "semiconductor", "semiconductors", "semi", "technology", "technologies", "tech", "components", "international", "industries", "group", "india"]);

/** One maker under two names: a word in common ("Infineon(IR)" and "Infineon"), or one maker to the alias table. */
export function sameMakerName(a: string | null | undefined, b: string | null | undefined, aliases?: AliasIndex): boolean {
  if (!a?.trim() || !b?.trim()) return false;
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !MAKER_FILLER.has(w)));
  const wb = words(b);
  if ([...words(a)].some((w) => wb.has(w))) return true;
  if (!aliases?.size) return false;
  const [ra, rb] = [resolveManufacturer(a, aliases), resolveManufacturer(b, aliases)];
  return !!ra && ra === rb;
}

/** Part numbers written into a description ("MCU 100 PIN AB12C3457XYZ QFP"): words with letters and figures. */
export function numbersInText(text: string | null | undefined): string[] {
  return (text ?? "")
    .split(/[\s,;:()[\]]+/)
    .map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9+]+$/g, ""))
    .filter((w) => keyOf(w).length >= 5 && /[A-Za-z]/.test(w) && /\d/.test(w));
}

/** Where a part number was read: a column (by its header) or the description; `rank` is the row's order of them. */
export type PartSource = { mpn: string; from: string; maker: string | null; rank: number };

export type Settled = {
  /** The line's part: the one most sources give, the first when no number is given more often. */
  part: PartSource;
  /** Every part number the row gives for the place, each with all the sources that give it, in the row's order. */
  named: { mpn: string; from: string[] }[];
  /** More sources give the line's part than any other number. */
  agreed: boolean;
};

/**
 * The part numbers a row gives against each other. `first`: the part-number cell's (or, when it gives none, the other
 * column's). `others`: the other column's entries and a number labelled in the description, each with its maker
 * (null: the line's own). `words`: numbers written in the description. Returns null when they name one part, or
 * another maker's part (a second source); else what each source names, and which is the line's.
 *
 * An entry of the same maker is another part of the conflict only when it is near the first (a character or two, or
 * the same first half): a same-maker number of another series is an approved alternate. A number written in the
 * description counts only a character or two from a column's, or when it is one of them — words such as "SOD-523"
 * or "10UH" are no part number.
 */
export function settleSources(first: PartSource, others: PartSource[], words: string[], lineMaker: string | null, aliases?: AliasIndex): Settled | null {
  type Group = { mpn: string; from: string[]; maker: string | null; rank: number };
  const groups: Group[] = [{ mpn: first.mpn, from: [first.from], maker: first.maker, rank: first.rank }];
  const group = (mpn: string) => groups.find((g) => samePartNumber(g.mpn, mpn));
  const give = (g: Group, from: string, rank: number) => {
    if (!g.from.includes(from)) g.from.push(from);
    g.rank = Math.min(g.rank, rank);
  };
  const sameMaker = (m: string | null) => m === null || !lineMaker || sameMakerName(m, lineMaker, aliases);
  for (const o of others) {
    const g = group(o.mpn);
    if (g) give(g, o.from, o.rank);
    else if (sameMaker(o.maker) && nearPartNumber(o.mpn, first.mpn)) groups.push({ mpn: o.mpn, from: [o.from], maker: o.maker, rank: o.rank });
  }
  for (const w of words) {
    // A description cut short at its cell's width ("… HEADER XH-10-15-") still names the number it starts.
    const g = group(w) ?? (keyOf(w).length >= 6 ? groups.find((x) => keyOf(x.mpn).startsWith(keyOf(w))) : undefined);
    if (g) give(g, "description", 2);
    else if (keyOf(w).length >= 6 && groups.some((x) => levenshtein(keyOf(x.mpn), keyOf(w), 2) <= 2)) groups.push({ mpn: w, from: ["description"], maker: null, rank: 2 });
  }
  if (groups.length < 2) return null;
  const most = Math.max(...groups.map((g) => g.from.length));
  const top = groups.filter((g) => g.from.length === most);
  // Two sources that agree against one: theirs is the part — unless only the description gives it.
  const agreed = most > 1 && top.length === 1 && top[0].rank < 2;
  const part = agreed ? top[0] : groups[0];
  return {
    part: { mpn: part.mpn, from: part.from[0], maker: part.maker, rank: part.rank },
    named: [...groups].sort((a, b) => a.rank - b.rank).map((g) => ({ mpn: g.mpn, from: g.from })),
    agreed,
  };
}

const COUNT = ["two", "three", "four", "five", "six"];

/** The finding for a row whose sources name two parts: what each source says, and which is read as the line's part. */
export function conflictDetail(s: Settled): string {
  const list = s.named.map((g) => `${g.mpn} (${g.from.join(" and ")})`);
  const names = `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  const why = s.agreed ? `${s.part.mpn} is read as the part, as more of the line gives it` : `the first, ${s.part.mpn}, is read as the part until then`;
  return `the line names ${COUNT[s.named.length - 2] ?? s.named.length} part numbers: ${names} — ask the customer; ${why}`;
}
