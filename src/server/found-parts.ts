/**
 * Catalogue look-ups for parts read off a board's Gerbers (Phase 14): what in our catalogue fits a footprint, for the
 * quick look's table and the components step's "Choose the part".
 */
import "server-only";
import type { Lifecycle, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { Currency } from "@/lib/currency";
import { bestOffer } from "@/lib/pricing";
import { expandRefDes } from "@/lib/refdes";
import { normaliseMpn } from "@/lib/normalise";
import { GUESSED_MARK, KIND_CATEGORIES, kindForLine, packageHint, type FoundGroup, type LineKind } from "@/lib/board/find-parts";
import { fitClaim, isOrderingTail, judge, listOffer, readablePool, readOffered, readRequested, sameValueWindow, type ChoiceMode, type PartFacts, type Requested, type Verdict } from "@/lib/bom/substitute";
import { KIND_CATEGORY_POOL, POOL_WORDS, UNSORTED_CATEGORIES, type SubstituteKind } from "@/knowledge/substitution";

export type CatalogueFit = { parts: number; inStock: number; href: string | null };

/** Parts in a footprint's packages (exact names, or family and pin count) and of the categories a kind allows. */
export function fitsWhere(footprint: string | null, kind: LineKind | null): Prisma.PartWhereInput | null {
  const hint = packageHint(footprint);
  // Leaded footprints say more than the kind: a radial is an electrolytic, film cap or inductor, a header a header.
  const cats = /^Radial/i.test(footprint ?? "")
    ? ["aluminium-cap", "polymer-cap", "film-cap", "supercap", "inductor"]
    : /^Header/i.test(footprint ?? "")
      ? ["connector-header", "terminal-block", "connector-wtb"]
      : kind
        ? KIND_CATEGORIES[kind]
        : [];
  const pkg: Prisma.PartWhereInput[] = [
    ...(hint.names.length ? [{ package: { name: { in: hint.names } } }] : []),
    ...(hint.family && hint.pins ? [{ package: { family: hint.family, pinCount: hint.pins } }] : []),
  ];
  // A footprint we can't name (headers, odd modules) narrows by kind alone; with neither there's nothing to go on.
  if (!pkg.length && !cats.length) return null;
  return { AND: [...(pkg.length ? [{ OR: pkg }] : []), ...(cats.length ? [{ category: { slug: { in: cats } } }] : [])] };
}

/** How many catalogue parts — and how many in our stores — come in each group's footprint, for the kind it looks like. */
export async function catalogueFits(groups: FoundGroup[]): Promise<Map<string, CatalogueFit>> {
  const out = new Map<string, CatalogueFit>();
  await Promise.all(
    groups.map(async (g) => {
      const where = fitsWhere(g.package, g.passive ? "passive" : g.kind === "other" ? null : g.kind);
      if (!where) return out.set(g.key, { parts: 0, inStock: 0, href: null });
      const [parts, inStock] = await Promise.all([
        db.part.count({ where }),
        db.part.count({ where: { AND: [where, { inventoryLots: { some: { qty: { gt: 0 }, isConsigned: false } } }] } }),
      ]);
      const names = packageHint(g.package).names;
      out.set(g.key, { parts, inStock, href: names.length === 1 ? `/parts?pkg=${encodeURIComponent(names[0])}` : null });
    }),
  );
  return out;
}

// ───────────────────────────── Choose the part for a line ─────────────────────────────

export type PartChoice = {
  partId: string;
  mpn: string;
  manufacturer: string;
  description: string | null;
  pkg: string | null;
  lifecycle: Lifecycle;
  /** Free in our stores. */
  ours: number;
  /** In stock at authorised distributors. */
  distributors: number;
  /** Best offer at the line's need, display currency. */
  unit: number | null;
  /** Why the matcher proposed it (match candidates only). */
  reason: string | null;
  /** Against the part the line asks for (src/lib/bom/substitute.ts); null when the line could not be compared. */
  verdict: Verdict["verdict"] | null;
  /** The checks that passed, or why it is not a plain fit — in the page's words. */
  note: string | null;
};

export type { ChoiceMode };

const choiceSelect = {
  id: true,
  mpn: true,
  mpnNormalised: true,
  description: true,
  lifecycle: true,
  mountType: true,
  manufacturer: { select: { name: true } },
  category: { select: { slug: true } },
  package: { select: { name: true, mountType: true, pitchMm: true } },
  parameters: { select: { valueNum: true, valueText: true, parameter: { select: { key: true } } } },
  inventoryLots: { where: { qty: { gt: 0 }, isConsigned: false }, select: { qty: true, reservedQty: true } },
  offers: { select: { supplierId: true, priceBreaks: true, moq: true, currency: true, stock: true, supplier: { select: { kind: true } } } },
} satisfies Prisma.PartSelect;

type ChoiceRow = Prisma.PartGetPayload<{ select: typeof choiceSelect }>;

/** A catalogue part as the substitution rules read it. */
const factsOf = (p: ChoiceRow): PartFacts => ({
  categorySlug: p.category.slug,
  description: p.description,
  packageName: p.package?.name ?? null,
  packageMount: p.package?.mountType ?? null,
  packagePitchMm: p.package?.pitchMm ?? null,
  mountType: p.mountType,
  num: Object.fromEntries(p.parameters.map((x) => [x.parameter.key, x.valueNum])),
  text: Object.fromEntries(p.parameters.map((x) => [x.parameter.key, x.valueText])),
});

const noteOf = (v: Verdict) => (v.verdict === "fits" ? v.checked.join(" · ") : v.why.join("; "));

function toChoice(p: ChoiceRow, need: number, currency: Currency, reason: string | null = null, verdict: Verdict | null = null): PartChoice {
  return {
    verdict: verdict?.verdict ?? null,
    note: verdict ? noteOf(verdict) : null,
    partId: p.id,
    mpn: p.mpn,
    manufacturer: p.manufacturer.name,
    description: p.description,
    pkg: p.package?.name ?? null,
    lifecycle: p.lifecycle,
    ours: p.inventoryLots.reduce((s, l) => s + Math.max(0, l.qty - l.reservedQty), 0),
    distributors: p.offers.filter((o) => o.supplier.kind === "AUTHORISED" || o.supplier.kind === "MANUFACTURER").reduce((s, o) => s + o.stock, 0),
    unit: bestOffer(p.offers, need, currency)?.unit ?? null,
    reason,
  };
}

/** Ours first, then active parts in distributor stock, then the cheapest. */
const byAvailability = (a: PartChoice, b: PartChoice) =>
  Number(b.ours > 0) - Number(a.ours > 0) ||
  Number(b.lifecycle === "ACTIVE") - Number(a.lifecycle === "ACTIVE") ||
  Number(b.distributors > 0) - Number(a.distributors > 0) ||
  (a.unit ?? Infinity) - (b.unit ?? Infinity);

const NOTHING_ASKED = /not in the (?:Gerbers|files)/i;

/** The line as the substitution rules read it, with what the board shows under its designators. */
const lineSelect = {
  lineNo: true,
  refDes: true,
  rawMpn: true,
  rawPackage: true,
  rawValue: true,
  rawDescription: true,
  rawRow: true,
  placements: { select: { copper: true, footprint: true, mount: true } },
} satisfies Prisma.BomLineSelect;

type LineRead = Prisma.BomLineGetPayload<{ select: typeof lineSelect }>;

function requestOf(line: LineRead): { mode: ChoiceMode; asked: Requested; blank: boolean } {
  const asked = readRequested({
    description: line.rawDescription,
    value: line.rawValue,
    package: line.rawPackage,
    board: line.placements.length ? { coppers: line.placements.map((p) => p.copper), footprints: line.placements.map((p) => p.footprint), mounts: line.placements.map((p) => p.mount) } : null,
  });
  // A footprint read off the Gerbers asks for nothing yet: there the buyer says which part it is.
  const blank = !line.rawMpn?.trim() && !line.rawValue?.trim() && (!line.rawDescription?.trim() || line.rawDescription.includes(GUESSED_MARK) || NOTHING_ASKED.test(line.rawDescription));
  return { mode: asked.judgeable ? "judged" : blank ? "blank" : "unchecked", asked, blank };
}

/** The BoM line itself names this part number (its MPN cell, a second source or an alternates column). */
export function namedOnLine(line: Pick<LineRead, "rawMpn" | "rawRow">, mpnNormalised: string): boolean {
  if (mpnNormalised.length < 5) return false;
  const cells = [line.rawMpn, ...(Array.isArray(line.rawRow) ? line.rawRow : [])].filter((c): c is string => typeof c === "string").map(normaliseMpn);
  // Also the base number of an ordering code ("…TR", "…-T", "…TRLPBF" added by the seller), when the cell reads as a
  // part number and what it leaves off is only a packing or lead-free ending — a series name ("RC0805FR-07" for
  // RC0805FR-0710KL) names no part, however much of the number it is.
  return cells.some((c) => c.includes(mpnNormalised) || (c.length >= 6 && /[A-Z]/.test(c) && /\d/.test(c) && mpnNormalised.startsWith(c) && isOrderingTail(mpnNormalised.slice(c.length))));
}

/** The line's own part: named on it, or matched by its part number. A part once chosen by hand is not proof: it is judged again. */
const ownPart = (line: Pick<LineRead, "rawMpn" | "rawRow">, method: string, mpnNormalised: string) => method === "EXACT" || method === "NORMALISED" || namedOnLine(line, mpnNormalised);
const UNCHECKED_GUESS: Verdict = { verdict: "deviation", why: ["a near part number, not the one on the line — not checked"], checked: [] };
const NOT_NAMED: Verdict = { verdict: "deviation", why: ["not the part number on the line — not compared"], checked: [] };
const NOT_READ: Verdict = { verdict: "deviation", why: ["the line could not be read — not compared"], checked: [] };
const NAMED: Verdict = { verdict: "fits", why: [], checked: ["the part number on the BoM line"] };

/**
 * A part against a line, by the line's mode: compared with what it asks for (judged); the buyer's own choice on a
 * line that asks for nothing (blank, no verdict); on a line that could not be read, its own part number only — any
 * other part is a deviation, for nothing was checked.
 */
function verdictFor(line: Pick<LineRead, "rawMpn" | "rawRow">, mode: ChoiceMode, asked: Requested, mpnNormalised: string, facts: () => PartFacts, method?: string): Verdict | null {
  if (method ? ownPart(line, method, mpnNormalised) : namedOnLine(line, mpnNormalised)) return mode === "blank" ? null : NAMED;
  if (mode === "blank") return null;
  if (mode === "unchecked") return method === "FUZZY" ? UNCHECKED_GUESS : line.rawMpn?.trim() ? NOT_NAMED : NOT_READ;
  return judge(asked, readOffered(facts()));
}

const PRIMARY_KEY: Record<SubstituteKind, string> = { capacitor: "capacitance", resistor: "resistance", inductor: "inductance" };
const KIND_WORD: Record<SubstituteKind, string> = { capacitor: "capacitors", resistor: "resistors", inductor: "inductors" };

/** The most catalogue parts compared with one line, of those with the value on file and of those read from their words. */
export const POOL_MAX = 500;

/**
 * The catalogue parts compared with a line: its kind's categories, and unsorted imports whose words may name the kind
 * (an electrolytic taken in from a distributor is filed "uncategorised"). Those with the value on file are fetched in
 * the value's window; those without are read from their description first, so none is dropped unseen — and one whose
 * value cannot be read there is counted, not called checked.
 */
async function judgedPool(asked: Requested) {
  const kind = asked.kind!;
  const key = PRIMARY_KEY[kind];
  const w = sameValueWindow(asked)!;
  const inCategory: Prisma.PartWhereInput = { category: { slug: { in: KIND_CATEGORY_POOL[kind] } } };
  const unsorted: Prisma.PartWhereInput = { category: { slug: { in: UNSORTED_CATEGORIES } }, OR: POOL_WORDS[kind].map((word) => ({ description: { contains: word, mode: "insensitive" as const } })) };
  const valued: Prisma.PartWhereInput = { AND: [inCategory, { parameters: { some: { parameter: { key }, valueNum: { gte: w.lo, lte: w.hi } } } }] };
  const [inWindow, inWindowTotal, bare, categoryTotal] = await Promise.all([
    db.part.findMany({ where: valued, select: choiceSelect, orderBy: { id: "asc" }, take: POOL_MAX }),
    db.part.count({ where: valued }),
    db.part.findMany({
      where: { OR: [{ AND: [inCategory, { parameters: { none: { parameter: { key } } } }] }, unsorted] },
      select: { id: true, description: true, category: { select: { slug: true } }, package: { select: { name: true } }, parameters: { where: { parameter: { key } }, select: { valueNum: true } } },
      orderBy: { id: "asc" },
    }),
    db.part.count({ where: inCategory }),
  ]);
  const read = readablePool(
    asked,
    bare,
    (p) => ({ categorySlug: p.category.slug, description: p.description, packageName: p.package?.name ?? null, num: { [key]: p.parameters[0]?.valueNum ?? undefined } }),
    (p) => !UNSORTED_CATEGORIES.includes(p.category.slug),
  );
  const nearIds = read.near.map((p) => p.id);
  const nearRows = nearIds.length ? await db.part.findMany({ where: { id: { in: nearIds.slice(0, POOL_MAX) } }, select: choiceSelect, orderBy: { id: "asc" } }) : [];
  const cut = Math.max(0, inWindowTotal - POOL_MAX) + Math.max(0, nearIds.length - POOL_MAX);
  // Of the kind: the category's parts, and the unsorted ones whose words read as the kind.
  const unsortedOfKind = read.ofKind - bare.filter((p) => !UNSORTED_CATEGORIES.includes(p.category.slug)).length;
  const total = categoryTotal + unsortedOfKind;
  return { rows: [...inWindow, ...nearRows], total, unread: read.unread, cut, checked: total - read.unread - cut };
}

/**
 * Parts to choose from for a line without one: the matcher's candidates, catalogue parts compared with the part the
 * line asks for, and a free search. Only a part that passed every check is a fit; one engineering would have to
 * approve is listed as a deviation; another part is not listed at all. A line that cannot be compared gets a list
 * from its category that claims nothing.
 */
export async function partChoices(lineId: string, need: number, currency: Currency, find?: string) {
  const line = await db.bomLine.findUnique({
    where: { id: lineId },
    select: { ...lineSelect, matches: { orderBy: { confidence: "desc" }, select: { confidence: true, reason: true, method: true, part: { select: choiceSelect } } } },
  });
  if (!line) return null;
  const { mode, asked, blank } = requestOf(line);
  const kind = kindForLine(line.refDes, line.rawPackage, line.rawValue, line.rawDescription);
  const where = fitsWhere(line.rawPackage, kind);
  const hint = packageHint(line.rawPackage);
  const byPackage = hint.names.length > 0 || (!!hint.family && !!hint.pins);
  const q = find?.trim().slice(0, 60);
  const [pool, footprintRows, foundRows] = await Promise.all([
    mode === "judged" ? judgedPool(asked) : Promise.resolve(null),
    mode !== "judged" && where ? db.part.findMany({ where, select: choiceSelect, take: 60 }) : Promise.resolve([]),
    q ? db.part.findMany({ where: { OR: [{ mpn: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }] }, select: choiceSelect, take: 12 }) : Promise.resolve([]),
  ]);
  // A part number the line itself names is the line's part: it is not compared with the description beside it.
  const verdictOf = (p: ChoiceRow, method?: string): Verdict | null => verdictFor(line, mode, asked, p.mpnNormalised, () => factsOf(p), method);

  // The matcher's candidates: the line's own part number stands. Anything else — an equivalent by value, a part number
  // a character or two off, a part chosen by hand before — is compared like any other part; on a line that cannot be
  // compared it is a deviation.
  const matched = line.matches.map((m) => ({ m, v: ownPart(line, m.method, m.part.mpnNormalised) ? null : verdictOf(m.part, m.method) }));
  const matches = matched
    .filter((x) => !x.v || x.v.verdict === "fits" || mode !== "judged")
    .map((x) => toChoice(x.m.part, need, currency, `${x.m.reason ?? "Match"} · ${x.m.confidence}%`, x.v));
  const shown = new Set(matches.map((c) => c.partId));

  const judged = [...matched.filter((x) => x.v?.verdict === "deviation").map((x) => x.m.part), ...(pool?.rows ?? []).filter((p) => !line.matches.some((m) => m.part.id === p.id))]
    .map((p) => ({ p, v: verdictOf(p)! }))
    .filter((x) => !shown.has(x.p.id));
  const fits = judged.filter((x) => x.v.verdict === "fits").map((x) => toChoice(x.p, need, currency, null, x.v)).sort(byAvailability);
  const deviations = judged.filter((x) => x.v.verdict === "deviation").map((x) => toChoice(x.p, need, currency, null, x.v)).sort(byAvailability);
  const footprint = footprintRows.map((p) => toChoice(p, need, currency)).filter((c) => !shown.has(c.partId)).sort(byAvailability);
  const claim = fitClaim(asked);
  return {
    kind,
    mode,
    /** The part the line asks for, as read ("1000 µF 25 V aluminium electrolytic, through-hole 5.08 mm"). */
    asked: mode === "judged" ? asked.label : null,
    /** Why nothing may be said to fit this line (a value, voltage or package it does not give). */
    missing: mode === "judged" ? claim.missing : null,
    /** Another kind of part the line names (a thermistor, a ferrite bead) and the plain kind its value looked like: not compared. */
    otherKind: asked.otherKind,
    otherKindOf: asked.kind ?? "passive",
    footprint: line.rawPackage,
    guessed: !!line.rawDescription?.includes(GUESSED_MARK),
    refs: expandRefDes(line.refDes),
    matches,
    /** Passed every check: may be taken with one click. */
    fits: fits.slice(0, 10),
    fitsTotal: fits.length,
    /** Not a drop-in: engineering decides. Never taken with one click. */
    deviations: deviations.slice(0, 10),
    deviationsTotal: deviations.length,
    /**
     * How many catalogue parts of the line's kind there are and what they are called ("69 capacitors"); how many were
     * compared; how many could not be read from their words; how many were left out past the most compared.
     */
    pool: pool ? { total: pool.total, checked: pool.checked, unread: pool.unread, cut: pool.cut, word: KIND_WORD[asked.kind!] } : null,
    /**
     * Lines that are not compared: parts for the footprint (a blank line, package matched: one click) or just the
     * category's parts (nothing checked: no "fits", no one-click Use).
     */
    others: footprint.slice(0, 10),
    othersTotal: footprintRows.length,
    othersFit: listOffer(asked, blank, byPackage).claim === "fits" && mode === "blank",
    found: foundRows.map((p) => toChoice(p, need, currency, null, verdictOf(p))).sort(byAvailability),
    query: q ?? "",
  };
}

/**
 * May this part be written onto the line with one click? Checked again on the server, whatever the page showed: yes
 * when the BoM line itself names the part number, when the matcher found it by that part number, when the line asks
 * for nothing yet (a footprint off the Gerbers), and when the part passes every check against what the line asks for.
 * Anything else — a part on a line that could not be read, a near part number, a part chosen before as a deviation —
 * is a deviation and has to be confirmed as one. A part or line that is not there is never direct.
 */
export async function choiceCheck(lineId: string, partId: string): Promise<{ direct: boolean; asked: string | null; why: string[] }> {
  const [line, part] = await Promise.all([
    db.bomLine.findUnique({ where: { id: lineId }, select: { ...lineSelect, matches: { where: { partId }, select: { method: true } } } }),
    db.part.findUnique({ where: { id: partId }, select: choiceSelect }),
  ]);
  if (!line || !part) return { direct: false, asked: null, why: ["that line or part is not on file"] };
  const { mode, asked } = requestOf(line);
  const label = mode === "judged" ? asked.label : null;
  const methods = line.matches.map((m) => m.method);
  if (methods.some((m) => ownPart(line, m, part.mpnNormalised)) || namedOnLine(line, part.mpnNormalised)) return { direct: true, asked: label, why: [] };
  const v = verdictFor(line, mode, asked, part.mpnNormalised, () => factsOf(part), methods.includes("FUZZY") ? "FUZZY" : undefined);
  return { direct: !v || v.verdict === "fits", asked: label, why: v?.why ?? [] };
}

/**
 * A distributor's result against the part a line asks for, from its part number and description alone (it is not in
 * our catalogue yet), by the same rule as a catalogue part. Nothing for a line that asks for nothing.
 */
export async function marketVerdicts(lineId: string, rows: { key: string; mpn?: string | null; description: string | null }[]): Promise<Map<string, { verdict: Verdict["verdict"]; note: string }>> {
  const line = await db.bomLine.findUnique({ where: { id: lineId }, select: lineSelect });
  const out = new Map<string, { verdict: Verdict["verdict"]; note: string }>();
  if (!line) return out;
  const { mode, asked } = requestOf(line);
  for (const r of rows) {
    const v = verdictFor(line, mode, asked, normaliseMpn(r.mpn ?? ""), () => ({ description: r.description }));
    if (v) out.set(r.key, { verdict: v.verdict, note: noteOf(v) });
  }
  return out;
}
