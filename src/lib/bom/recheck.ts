/**
 * A saved BoM's line checks, brought up to what the tool knows now. Pure.
 *
 * The checks of a line (`BomLine.issues`: unknown maker, package conflict, part number against description …) are
 * worked out when the BoM is read and kept with the line. When the tool learns something — a maker's other
 * spelling, a new check — a BoM saved before still carries the old answer. This compares the saved lines with the
 * same file read again today and says which lines' checks to replace.
 *
 * A line is only touched when it is still the line the file gave: same part number, maker, description, package,
 * designators, quantity and not-fitted mark. A line someone changed in the app since (designators split off to
 * another line, say) keeps its checks, and so does a line the app added. Lines are never added or removed here.
 */
import { LINE_CHECKS_VERSION } from "./scrub";
import { DISTRIBUTOR_PNS_VERSION } from "@/knowledge/distributor-pns";

export type SavedLine = { id: string; lineNo: number; rawMpn: string | null; rawManufacturer: string | null; rawDescription: string | null; rawPackage: string | null; refDes: string | null; qtyPerBoard: number; dnp: boolean; issues: string[] };
export type ReadLine = { lineNo: number; rawMpn: string | null; rawManufacturer: string | null; description: string | null; package: string | null; refDes: string | null; qty: number; dnp: boolean; issues: string[] };

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim() === (b ?? "").trim();

/** The saved lines whose checks differ from today's reading of the same file, with the checks to keep instead. */
export function staleChecks(saved: SavedLine[], read: ReadLine[]): { id: string; lineNo: number; issues: string[] }[] {
  const today = new Map(read.map((l) => [l.lineNo, l]));
  const out: { id: string; lineNo: number; issues: string[] }[] = [];
  for (const s of saved) {
    const r = today.get(s.lineNo);
    if (!r) continue;
    const untouched = same(s.rawMpn, r.rawMpn) && same(s.rawManufacturer, r.rawManufacturer) && same(s.rawDescription, r.description) && same(s.rawPackage, r.package) && same(s.refDes, r.refDes) && s.qtyPerBoard === Math.ceil(r.qty) && s.dnp === r.dnp;
    if (!untouched) continue;
    if (s.issues.length === r.issues.length && s.issues.every((x, i) => x === r.issues[i])) continue;
    out.push({ id: s.id, lineNo: s.lineNo, issues: r.issues });
  }
  return out;
}

/**
 * What a BoM's saved checks were made with: the check rules, the distributor part-number table and how many makers
 * and spellings the database knows. A BoM whose stamp is not today's is read again, once.
 */
export const checksStamp = (makersKnown: number) => `${LINE_CHECKS_VERSION}.${DISTRIBUTOR_PNS_VERSION}.${makersKnown}`;
