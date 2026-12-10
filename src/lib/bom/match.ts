import type { Lifecycle, MatchMethod } from "@prisma/client";
import { normaliseMpn } from "@/lib/normalise";
import { parseDescription, type ParsedDescription } from "./describe";
import { dielectricCovers, isOrderingTail, judge, readOffered, readRequested, technologyCheck, type PartFacts } from "./substitute";
import { classOfCategory } from "@/knowledge/substitution";
import type { ScrubbedLine } from "./scrub";

export type CatalogPart = {
  id: string;
  mpn: string;
  mpnNormalised: string;
  manufacturer: string;
  categorySlug: string;
  packageName: string | null;
  lifecycle: Lifecycle;
  /** Numeric parameter values (SI) and text values, by parameter key. */
  num: Record<string, number | null>;
  text: Record<string, string>;
  /** What the substitution rules read besides (src/lib/bom/substitute.ts): the words, the package's mounting and pitch. */
  description?: string | null;
  packageMount?: string | null;
  packagePitchMm?: number | null;
  mountType?: string | null;
};

/** A catalogue part as the substitution rules read it. */
const factsOf = (p: CatalogPart): PartFacts => ({
  categorySlug: p.categorySlug,
  description: p.description ?? null,
  packageName: p.packageName,
  packageMount: p.packageMount ?? null,
  packagePitchMm: p.packagePitchMm ?? null,
  mountType: p.mountType ?? null,
  num: p.num,
  text: p.text,
});

export type MatchCandidate = { partId: string; method: MatchMethod; confidence: number; reason: string };

export type MatchResult = {
  candidates: MatchCandidate[];
  selected: MatchCandidate | null;
  needsReview: boolean;
};

const CATEGORIES: Record<"capacitor" | "resistor" | "inductor", string[]> = {
  capacitor: ["mlcc", "tantalum-cap", "aluminium-cap", "polymer-cap", "film-cap"],
  resistor: ["resistor-chip", "resistor-current-sense"],
  inductor: ["inductor"],
};

/** Matching thresholds: auto-select at ≥ AUTO_SELECT; anything not exact still asks for a human look. */
export const AUTO_SELECT = 60;
/**
 * The most a guess scores on a line that names its own part: shown as a suggestion, never chosen for the customer.
 * A part number a few characters off (TXS0108EPWR for TXB0108PWR) is another part as often as it is a typo, and an
 * equivalent from the description is a substitution only the customer can approve.
 */
export const SUGGESTION_MAX = AUTO_SELECT - 1;

export function levenshtein(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-6;

export class Catalog {
  private byKey = new Map<string, CatalogPart[]>();
  constructor(readonly parts: CatalogPart[]) {
    for (const p of parts) this.byKey.set(p.mpnNormalised, [...(this.byKey.get(p.mpnNormalised) ?? []), p]);
  }
  exact(key: string) {
    return this.byKey.get(key) ?? [];
  }
}

function mpnCandidates(line: ScrubbedLine, catalog: Catalog): MatchCandidate[] {
  const own = mpnCandidatesFor(line.mpn, line, catalog);
  if (Math.max(0, ...own.map((c) => c.confidence)) >= 90) return own;
  // An approved alternate the customer wrote into the same cell.
  // An alternate that names its own maker is checked against that maker, not the first part's.
  const alternates = (line.altMpns ?? []).flatMap((alt, i) => {
    const maker = line.altMakers?.[i];
    return mpnCandidatesFor(alt, maker === undefined ? line : { ...line, manufacturer: maker }, catalog).map((c) => ({ ...c, reason: `Alternate named on the line (${alt}): ${c.reason}` }));
  });
  return [...own, ...alternates];
}

function mpnCandidatesFor(mpn: string | null, line: ScrubbedLine, catalog: Catalog): MatchCandidate[] {
  if (!mpn) return [];
  const key = normaliseMpn(mpn);
  const mfrAgrees = (p: CatalogPart) => !line.manufacturer || line.manufacturer === p.manufacturer;
  const out: MatchCandidate[] = [];

  for (const p of catalog.exact(key)) {
    const literal = mpn.trim().toUpperCase() === p.mpn.toUpperCase();
    out.push({
      partId: p.id,
      method: literal ? "EXACT" : "NORMALISED",
      confidence: mfrAgrees(p) ? (literal ? 100 : 98) : 70,
      reason: mfrAgrees(p) ? "MPN match" : `MPN match, but manufacturer is ${p.manufacturer}`,
    });
  }
  if (out.length) return out;

  // Fuzzy: ordering-code variants (…TR, …-T, /NOPB, #PBF), truncated MPNs and small typos.
  if (key.length < 5) return out;
  // The value the line's words give, for a series member ("RC0805FR-07" for RC0805FR-0710KL and RC0805FR-071KL alike).
  const said = parseDescription(line.value, line.description, line.package);
  const saidKey = said.kind === "capacitor" ? "capacitance" : said.kind === "resistor" ? "resistance" : said.kind === "inductor" ? "inductance" : null;
  const saidValue = saidKey ? said[saidKey] : undefined;
  for (const p of catalog.parts) {
    const k = p.mpnNormalised;
    let conf = 0;
    let reason = "";
    let series = false;
    if ((k.startsWith(key) || key.startsWith(k)) && Math.min(k.length, key.length) >= 6) {
      const diff = Math.abs(k.length - key.length);
      // Only a packing or lead-free ending leaves the part the same; anything else is another member of the series.
      series = !isOrderingTail(k.startsWith(key) ? k.slice(key.length) : key.slice(k.length));
      const have = saidKey ? p.num[saidKey] : undefined;
      if (series && saidValue !== undefined && have !== null && have !== undefined && !near(have, saidValue)) continue;
      if (diff <= 6) {
        conf = 88 - diff * 3;
        reason = series
          ? `Same series as ${mpn}, another value or variant: ${p.mpn} — check`
          : k.startsWith(key)
            ? `Base MPN of ${p.mpn} (ordering suffix differs)`
            : `${p.mpn} with extra suffix`;
      }
    } else if (key.length >= 6) {
      const d = levenshtein(key, k, 2);
      if (d <= 2) {
        conf = Math.min(SUGGESTION_MAX, 80 - d * 10);
        reason = `Close to ${p.mpn} (${d} character${d > 1 ? "s" : ""} different): another part, or a typo — check`;
      }
    }
    if (!conf) continue;
    const typo = !(k.startsWith(key) || key.startsWith(k));
    if (line.manufacturer && line.manufacturer !== p.manufacturer) conf -= 25;
    else if (line.manufacturer && !typo) conf += 5;
    // A typo or a series member is a suggestion only: never chosen for the customer.
    out.push({ partId: p.id, method: "FUZZY", confidence: Math.max(1, Math.min(typo || series ? SUGGESTION_MAX : 95, conf)), reason });
  }
  return out;
}

function parametricCandidates(line: ScrubbedLine, catalog: Catalog): MatchCandidate[] {
  const want: ParsedDescription = parseDescription(line.value, line.description, line.package);
  if (!want.kind) return [];
  const primaryKey = want.kind === "capacitor" ? "capacitance" : want.kind === "resistor" ? "resistance" : "inductance";
  const primary = want[primaryKey];
  if (primary === undefined) return [];

  // The part the line asks for, as the substitution rules read it (src/lib/bom/substitute.ts): an electrolytic is never
  // matched by a ceramic, and a thermistor, bead, array or LED line is not matched with plain resistors at all.
  const asked = readRequested({ value: line.value, description: line.description, package: line.package });
  if (asked.otherKind) return [];
  const technology = asked.technology;

  const out: MatchCandidate[] = [];
  for (const p of catalog.parts) {
    if (!CATEGORIES[want.kind].includes(p.categorySlug)) continue;
    const have = p.num[primaryKey];
    if (have === null || have === undefined || !near(have, primary)) continue;
    if (want.package && p.packageName !== want.package) continue;
    const tech = technologyCheck(technology, classOfCategory(p.categorySlug)?.key ?? null);
    if (tech.state === "no") continue;

    let conf = 70;
    const notes: string[] = [];
    if (want.package) conf += 10;
    if (want.voltage !== undefined) {
      const v = p.num.voltage;
      if (v === null || v === undefined || v < want.voltage) continue;
      if (near(v, want.voltage)) conf += 5;
      else notes.push(`${v} V ≥ ${want.voltage} V`);
    }
    if (want.dielectric) {
      const d = p.text.dielectric;
      if (!d || !dielectricCovers(want.dielectric, d)) continue;
      if (d === want.dielectric) conf += 5;
      else notes.push(`${d} for ${want.dielectric}`);
    } else if (want.kind === "capacitor" && p.categorySlug !== "mlcc") {
      conf -= 5; // unspecified dielectric: prefer MLCC
    }
    if (want.tolerance !== undefined) {
      const t = p.num.tolerance;
      if (t !== null && t !== undefined && t > want.tolerance) continue;
    }
    if (want.power !== undefined) {
      const w = p.num.power;
      if (w !== null && w !== undefined && w < want.power) continue;
    }
    // An inductor must carry the current the line asks for (a 22 A coil is no 4 mm chip inductor).
    if (want.current !== undefined) {
      const i = p.num.current ?? p.num.isat;
      if (i !== null && i !== undefined) {
        if (i < want.current) continue;
      } else {
        conf -= 10;
        notes.push(`current rating unknown, ${want.current} A asked`);
      }
    }
    if (p.lifecycle === "ACTIVE") conf += 3;
    else conf -= 10;
    conf -= notes.length * 3;
    // Another technology that engineering may approve is a suggestion, never chosen for the customer.
    if (tech.state === "approval") {
      conf = Math.min(conf, SUGGESTION_MAX);
      notes.push(`${tech.text}: engineering to approve`);
    }
    // Chosen for the line only when every check of the Components step ran and passed against the line's own words:
    // value, ratings stated, technology, dielectric and lands. Anything less is a suggestion; another part is dropped.
    const v = judge(asked, readOffered(factsOf(p)));
    if (v.verdict === "excluded") continue;
    if (v.verdict === "deviation") {
      conf = Math.min(conf, SUGGESTION_MAX);
      if (tech.state !== "approval") notes.push(`not a confirmed drop-in: ${v.why.join("; ")}`);
    }
    out.push({
      partId: p.id,
      method: "PARAMETRIC",
      confidence: Math.max(1, Math.min(90, conf)),
      reason: `Parametric: ${p.mpn}${notes.length ? ` (${notes.join(", ")})` : ""}`,
    });
  }
  return out;
}

export function matchLine(line: ScrubbedLine, catalog: Catalog): MatchResult {
  let candidates = mpnCandidates(line, catalog);
  const best = Math.max(0, ...candidates.map((c) => c.confidence));
  // A line that names its part gets equivalents as suggestions; a line with a value and a package only (no part
  // number) takes the best of them.
  // Words in the part-number cell ("Size: …", "no specific part number") name no part, but say the customer meant one:
  // equivalents are suggestions there too, never taken for the line.
  const named = !!line.mpn || !!line.altMpns?.length || !!line.note;
  if (best < 90)
    candidates = [
      ...candidates,
      ...parametricCandidates(line, catalog).map((c) => (named ? { ...c, confidence: Math.min(SUGGESTION_MAX, c.confidence), reason: `${c.reason} — an equivalent of the BoM's part, for the customer to approve` } : c)),
    ];

  const seen = new Set<string>();
  candidates = candidates
    .sort((a, b) => b.confidence - a.confidence)
    .filter((c) => (seen.has(c.partId) ? false : (seen.add(c.partId), true)))
    .slice(0, 5);

  const top = candidates[0];
  const selected = top && top.confidence >= AUTO_SELECT ? top : null;
  const needsReview = !selected || selected.confidence < 95;
  return { candidates, selected, needsReview };
}
