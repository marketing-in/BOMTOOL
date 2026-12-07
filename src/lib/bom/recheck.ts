/**
 * A saved BoM's line checks, brought up to what the tool knows now. Pure.
 *
 * The checks of a line (`BomLine.issues`: unknown maker, package conflict, part number against description …) are
 * worked out when the BoM is read and kept with the line. When the tool learns something — a maker's other
 * spelling, a new check — a BoM saved before still carries the old answer. This compares the saved lines with the
 * same file read again today and says which lines' checks to replace.
 *
 * A line is only touched when it is still the line the file gave: same part number, maker, description, package,
 * designators and quantity. A line someone changed in the app since (designators split off to another line, say)
 * keeps its checks, and so does a line the app added. No line is added. Its not-fitted mark is the file's own
 * reading (nothing in the app sets it by hand): a row today's reader knows is not fitted ("NOT INSTALLED
 * COMPONENTS") is marked so (Phase 79). The one line that can go
 * is a row an older reader took for a part and today's reader knows is a note about the bare board — and only while
 * it is still bare: no designators, no quantity, no part chosen, nothing placed (`boardNoteLines`).
 */
import type { ColumnMapping } from "./fields";
import { isBoardNoteRow, LINE_CHECKS_VERSION } from "./scrub";
import { DISTRIBUTOR_PNS_VERSION } from "@/knowledge/distributor-pns";

export type SavedLine = { id: string; lineNo: number; rawMpn: string | null; rawManufacturer: string | null; rawDescription: string | null; rawPackage: string | null; refDes: string | null; qtyPerBoard: number; dnp: boolean; issues: string[] };
export type ReadLine = { lineNo: number; rawMpn: string | null; rawManufacturer: string | null; description: string | null; package: string | null; refDes: string | null; qty: number; dnp: boolean; issues: string[] };

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim() === (b ?? "").trim();

/**
 * The saved lines whose checks differ from today's reading of the same file, with the checks to keep instead — and
 * `dnp` when the not-fitted mark differs too.
 */
export function staleChecks(saved: SavedLine[], read: ReadLine[]): { id: string; lineNo: number; issues: string[]; dnp?: boolean }[] {
  const today = new Map(read.map((l) => [l.lineNo, l]));
  const untouchedBy = (s: SavedLine, r: ReadLine) => same(s.rawMpn, r.rawMpn) && same(s.rawManufacturer, r.rawManufacturer) && same(s.rawDescription, r.description) && same(s.rawPackage, r.package) && same(s.refDes, r.refDes) && s.qtyPerBoard === Math.ceil(r.qty);
  // A row that is no longer read as a line shifts the numbers after it: such a line is found by what it says, when
  // only one line of the file says it.
  const saying = (mpn: string | null, maker: string | null, description: string | null, pkg: string | null, refDes: string | null, qty: number) => [mpn, maker, description, pkg, refDes].map((v) => (v ?? "").trim()).join("\u0001") + "\u0001" + qty;
  const byWords = new Map<string, ReadLine | null>();
  for (const r of read) {
    const k = saying(r.rawMpn, r.rawManufacturer, r.description, r.package, r.refDes, Math.ceil(r.qty));
    byWords.set(k, byWords.has(k) ? null : r);
  }
  const out: { id: string; lineNo: number; issues: string[]; dnp?: boolean }[] = [];
  for (const s of saved) {
    const there = today.get(s.lineNo);
    const r = there && untouchedBy(s, there) ? there : byWords.get(saying(s.rawMpn, s.rawManufacturer, s.rawDescription, s.rawPackage, s.refDes, s.qtyPerBoard));
    if (!r) continue;
    const untouched = untouchedBy(s, r);
    if (!untouched) continue;
    const fitted = s.dnp === r.dnp;
    if (fitted && s.issues.length === r.issues.length && s.issues.every((x, i) => x === r.issues[i])) continue;
    out.push({ id: s.id, lineNo: s.lineNo, issues: r.issues, ...(fitted ? {} : { dnp: r.dnp }) });
  }
  return out;
}

export type KeptLine = { id: string; rawRow: unknown; refDes: string | null; qtyPerBoard: number; partId: string | null; placements: number };

/**
 * Saved lines that are no part at all: the row each was read from is, to today's reader, a note about the bare board
 * ("PCB LAYERS" under the part numbers, "4" under the makers). Only a line still as bare as the day it was read is
 * named — no designators, no quantity, no part chosen, nothing placed on it — so nothing anybody did can be lost;
 * the row itself stays in the uploaded file as kept.
 */
export function boardNoteLines(saved: KeptLine[], mapping: ColumnMapping): string[] {
  return saved
    .filter((l) => !l.refDes?.trim() && l.qtyPerBoard === 0 && !l.partId && l.placements === 0)
    .filter((l) => Array.isArray(l.rawRow) && l.rawRow.every((c) => typeof c === "string" || c === null) && isBoardNoteRow((l.rawRow as (string | null)[]).map((c) => c ?? ""), mapping))
    .map((l) => l.id);
}

/**
 * What a BoM's saved checks were made with: the check rules, the distributor part-number table and how many makers
 * and spellings the database knows. A BoM whose stamp is not today's is read again, once.
 */
export const checksStamp = (makersKnown: number) => `${LINE_CHECKS_VERSION}.${DISTRIBUTOR_PNS_VERSION}.${makersKnown}`;
