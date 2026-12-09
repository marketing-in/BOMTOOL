/**
 * How long a BoM's material takes to arrive (fix workbook RC-7). One rule for every step: a part on our shelf is
 * here, a part a seller holds ships in about a week, a partner or excess listing quotes its own lead, and a part
 * nobody holds waits for the factory. The longest wait is named, with the part that drives it — and kept apart from
 * the time the lot spends on our lines, which is another figure (src/lib/feasibility/capacity). "Shortest lead time"
 * ranks sources by the same rule (`sourceWeeks`, src/lib/costing/strategy.ts), so its card is measured as it is
 * ranked. What was never checked — a line with no part, a bare board with no source — is said, never read as "on
 * the shelf". Pure.
 */

/** A distributor's stock ships in about a week, whatever its factory lead. */
export const SELLER_SHIP_WEEKS = 1;
/** A part nobody holds and no seller gives a lead for: the usual factory lead, shown as an assumption. */
export const ASSUMED_FACTORY_WEEKS = 12;

export type WaitIn = {
  id: string;
  /** "C9 ZZ-TANT-1U" — the first designator and the part. */
  label: string;
  /** Parts of the need no source holds. */
  shortfall: number;
  /** Shortest factory lead an authorised seller quotes, weeks. */
  factoryLeadWeeks: number | null;
  /** The maker's standard lead, weeks. */
  mfrLeadWeeks: number | null;
  /** Where the plan takes the parts from (`qty`: parts taken there). */
  allocations: { tier: number; offerId: string | null; leadWeeks: number | null; qty?: number }[];
};

export type LineWait = {
  id: string;
  label: string;
  weeks: number;
  /** Where the slowest part of the line comes from. */
  from: "shelf" | "seller" | "factory";
  /** Parts waiting for the factory. */
  shortQty: number;
  /** Parts of the line sources do hold. */
  heldQty: number;
  /** The factory lead is not on file: `weeks` is the usual lead, not a quoted one. */
  assumed: boolean;
};

/**
 * How long one source takes to deliver what a plan takes from it: our shelf now, a seller's stock in about a week
 * (whatever its factory lead — the factory is only waited for by parts nobody holds), a partner or excess listing
 * its own lead. The wait of a line and the order "Shortest lead time" fills it in both come from here.
 */
export function sourceWeeks(s: { tier: number; offerId: string | null; leadWeeks: number | null }): number {
  if (s.tier <= 2) return 0;
  if (s.offerId) return SELLER_SHIP_WEEKS;
  return Math.max(SELLER_SHIP_WEEKS, s.leadWeeks ?? SELLER_SHIP_WEEKS);
}

export function lineWait(l: WaitIn): LineWait {
  const heldQty = l.allocations.reduce((s, a) => s + (a.qty ?? 0), 0);
  if (l.shortfall > 0) {
    // A lead of 0 (a seller's "0 days") for parts nobody holds is no lead: they cannot be here now. Not on file.
    const quoted = [l.factoryLeadWeeks, l.mfrLeadWeeks].find((x): x is number => x !== null && x > 0) ?? null;
    return { id: l.id, label: l.label, weeks: quoted ?? ASSUMED_FACTORY_WEEKS, from: "factory", shortQty: l.shortfall, heldQty, assumed: quoted === null };
  }
  const weeks = Math.max(0, ...l.allocations.map(sourceWeeks));
  return { id: l.id, label: l.label, weeks, from: weeks > 0 ? "seller" : "shelf", shortQty: 0, heldQty, assumed: false };
}

export type MaterialWait = {
  /** The longest wait over every line, weeks. */
  weeks: number;
  /** The line that sets it — a quoted lead before an assumed one at the same weeks; null when everything is on our shelf. */
  driver: LineWait | null;
  /** Other lines that wait as long as the driver. */
  tied: number;
  /** The longest wait among lines a source holds in full — what a way of sourcing can change. */
  stockWeeks: number;
  stockDriver: LineWait | null;
  /** The longest wait for the factory — the same under every way of sourcing, since nobody holds those parts. */
  factory: LineWait | null;
  /** Lines waiting for the factory. */
  factoryLines: number;
};

/** The longest wait of a list, a quoted lead before an assumed one at the same weeks, and how many others wait as long. */
function longest(list: LineWait[]): { w: LineWait | null; tied: number } {
  let best: LineWait | null = null;
  for (const w of list) {
    // A line on our shelf waits for nothing; a line for the factory always waits.
    if (w.weeks <= 0 && w.from !== "factory") continue;
    if (!best || w.weeks > best.weeks || (w.weeks === best.weeks && best.assumed && !w.assumed)) best = w;
  }
  const b = best;
  return { w: b, tied: b ? list.filter((w) => w !== b && w.weeks === b.weeks && (w.weeks > 0 || w.from === "factory")).length : 0 };
}

export function materialWait(lines: LineWait[]): MaterialWait {
  const short = lines.filter((w) => w.from === "factory");
  const held = lines.filter((w) => w.from !== "factory");
  const all = longest(lines);
  const stock = longest(held);
  return { weeks: all.w?.weeks ?? 0, driver: all.w, tied: all.tied, stockWeeks: stock.w?.weeks ?? 0, stockDriver: stock.w, factory: longest(short).w, factoryLines: short.length };
}

/** "101 pcs from the factory, 98 wk" / "from a seller's stock, 2 wk". */
export function waitText(w: LineWait): string {
  const wk = `${w.weeks} wk${w.assumed ? " assumed (no lead time on file)" : ""}`;
  return w.from === "factory" ? `${w.shortQty.toLocaleString("en-IN")} pcs from the factory, ${wk}` : w.from === "seller" ? `from a seller's stock, ${wk}` : "on our shelf";
}

/**
 * Why no way of sourcing shortens a factory wait, said of what is really short: "nobody holds this part" only when
 * no source holds any of it, else "no source holds the last 150 pcs".
 */
export function shortSaid(w: { qty: number; held: number }): string {
  return w.held > 0 ? `no source holds the last ${w.qty.toLocaleString("en-IN")} pcs` : "nobody holds this part";
}

export type MaterialIn = {
  /** The wait of every line that needs parts and has a catalogue part. */
  parts: LineWait[];
  /** The bare board: days until it is here, null when it has no source (no fab on file, no stock). */
  board: { days: number | null; name: string } | null;
  box: { days: number; name: string } | null;
  /** Lines that need parts and have no catalogue part: where they come from, and when, was never checked. */
  unknownLines: number;
};

export type Material = {
  /** The longest wait known, in days and in whole weeks. */
  days: number;
  weeks: number;
  /** What sets it: the bare board, the box or a part. A tie goes to the board, then the box, then the parts. */
  driver: { what: "board" | "box" | "part"; name: string; text: string; assumed: boolean } | null;
  /** Others that wait as long as the driver: parts, the board, the box. */
  tied: number;
  /** Set when the driver is a part waiting for the factory. */
  unsourced: { lineId: string; qty: number; held: number; assumed: boolean } | null;
  /** What no wait is known for. While either is set the wait is "at least", never "on the shelf". */
  notKnown: { lines: number; board: boolean };
  /** The lines that set the longest wait — every one tied at it — when that wait is longer than a seller's shipping. */
  drivers: string[];
  parts: MaterialWait;
};

/** The wait for a build's material: the bare board, the box and the parts by the one rule, and what was not checked. */
export function materialFor(m: MaterialIn): Material {
  const parts = materialWait(m.parts);
  const boardDays = m.board?.days ?? 0;
  const waiters = [
    ...(m.board && boardDays > 0 ? [{ days: boardDays, what: "board" as const, name: `bare board from ${m.board.name}`, text: `bare board from ${m.board.name} — ${boardDays} d`, assumed: false }] : []),
    ...(m.box && m.box.days > 0 ? [{ days: m.box.days, what: "box" as const, name: m.box.name, text: `${m.box.name} — ${m.box.days} d`, assumed: false }] : []),
    ...(parts.driver ? [{ days: parts.driver.weeks * 7, what: "part" as const, name: parts.driver.label, text: `${parts.driver.label} — ${waitText(parts.driver)}`, assumed: parts.driver.assumed }] : []),
  ];
  const days = Math.max(0, ...waiters.map((w) => w.days));
  const first = days > 0 ? waiters.find((w) => w.days === days)! : null;
  const waitsAsLong = (w: LineWait) => (w.weeks > 0 || w.from === "factory") && w.weeks * 7 === days;
  const tiedParts = m.parts.filter(waitsAsLong);
  const tied = days > 0 ? waiters.filter((w) => w.what !== "part" && w.days === days).length + tiedParts.length - 1 : 0;
  const long = (w: LineWait) => w.from === "factory" || w.weeks > SELLER_SHIP_WEEKS;
  const f = parts.driver;
  return {
    days,
    weeks: Math.ceil(days / 7),
    driver: first ? { what: first.what, name: first.name, text: first.text, assumed: first.assumed } : null,
    tied: Math.max(0, tied),
    unsourced: first?.what === "part" && f?.from === "factory" ? { lineId: f.id, qty: f.shortQty, held: f.heldQty, assumed: f.assumed } : null,
    notKnown: { lines: m.unknownLines, board: !!m.board && m.board.days === null },
    drivers: days > 0 ? tiedParts.filter(long).map((w) => w.id) : [],
    parts,
  };
}

type Said = Pick<Material, "weeks" | "driver" | "tied" | "notKnown">;

/** "5 lines with no part and the bare board (no source)" — what no wait is known for; "" when everything was checked. */
export function notKnownText(n: Material["notKnown"]): string {
  return [n.lines ? `${n.lines.toLocaleString("en-IN")} line${n.lines === 1 ? "" : "s"} with no part` : null, n.board ? "the bare board (no source)" : null].filter(Boolean).join(" and ");
}

const longestOf = (m: Said) => (m.driver ? `${m.driver.name}${m.tied ? ` and ${m.tied} more` : ""}` : "");

/**
 * The wait for material in a few words, never more than was checked: "material to 67 wk (longest: C9 ZZ-TANT-1U)",
 * "material to at least 3 wk (longest: …; not known for 5 lines with no part)", "material to 12 wk assumed (longest:
 * A and 2 more)", "material: wait not known for 5 lines with no part", and "material on the shelf" only when every
 * line, the board and the box were checked and are here.
 */
export function materialText(m: Said): string {
  const unknown = notKnownText(m.notKnown);
  if (!m.driver) return unknown ? `material: wait not known for ${unknown}` : "material on the shelf";
  return `material to ${unknown ? "at least " : ""}${m.weeks} wk${m.driver.assumed ? " assumed" : ""} (longest: ${longestOf(m)}${unknown ? `; not known for ${unknown}` : ""})`;
}

/** The Estimate's tile for the material wait: the same words as the headline, cut to a value, a unit and a note. */
export function materialTile(m: Said): { value: string; unit?: string; note?: string; known: boolean } {
  const unknown = notKnownText(m.notKnown);
  if (!m.driver) return unknown ? { value: "Not known", note: `no source for ${unknown}`, known: false } : { value: "In stock", known: true };
  return { value: `${unknown ? "at least " : "to "}${m.weeks}`, unit: m.driver.assumed ? "wk, assumed" : "wk", note: `longest: ${longestOf(m)}${unknown ? ` · not known for ${unknown}` : ""}`, known: !unknown };
}

/**
 * The delivery headline's two halves, never added into one number: time on our lines, and the wait for material with
 * the part that drives it. "11 working days on the line · material to 67 wk (longest: C9 ZZ-TANT-1U)".
 */
export function deliveryText(lineDays: number, material: Said): string {
  const days = Math.max(1, Math.ceil(lineDays));
  return `${days} working day${days === 1 ? "" : "s"} on the line · ${materialText(material)}`;
}
