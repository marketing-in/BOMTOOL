import { normaliseMpn } from "@/lib/normalise";
import type { ColumnMapping } from "@/lib/bom/fields";
import { makerInMpnCell, mpnInText, readAlternates, splitMpns } from "@/lib/bom/scrub";

/** One part number a BoM line offers for its places, with the maker it names (null: the line's own maker). */
export type MpnOption = { mpn: string; maker: string | null; from: "cell" | "alternates" | "description" };

/**
 * Every part number a BoM line offers for the same places, in the customer's order: the MPN cell (several written
 * as "A / B", "A; B", "A or B"), then the alternates column ("MPN (Maker)" entries), then a number written into the
 * description ("MPN: …") — as the upload reads them (src/lib/bom/scrub.ts). Each once. One or none: nothing to choose.
 */
export function lineMpnOptions(line: { rawMpn: string | null; rawDescription: string | null; rawRow: unknown }, mapping: ColumnMapping | null): MpnOption[] {
  const out: MpnOption[] = [];
  const seen = new Set<string>();
  const add = (mpn: string | null | undefined, maker: string | null, from: MpnOption["from"]) => {
    const key = mpn ? normaliseMpn(mpn) : "";
    if (!mpn || !key || seen.has(key)) return;
    seen.add(key);
    out.push({ mpn, maker, from });
  };
  const row = Array.isArray(line.rawRow) ? (line.rawRow as unknown[]).map((c) => (c == null ? "" : String(c))) : null;
  const cell = (f: "mpn" | "manufacturer" | "alternates") => {
    const at = mapping ? mapping.indexOf(f) : -1;
    return row && at >= 0 ? row[at]?.trim() || null : null;
  };
  // The maker the part-number cell names is its own; the maker column's, when another, is the second part's (as the
  // upload reads them: src/lib/bom/scrub.ts).
  const cellMaker = makerInMpnCell(cell("mpn"));
  const makerColumn = cell("manufacturer");
  const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, "") === b.toLowerCase().replace(/[^a-z0-9]/g, "");
  const otherMaker = cellMaker && makerColumn && !same(cellMaker, makerColumn) ? makerColumn : null;
  for (const m of splitMpns(line.rawMpn)) add(m, cellMaker, "cell");
  for (const a of readAlternates(cell("alternates"))) add(a.mpn, a.maker ?? otherMaker, "alternates");
  const written = mpnInText(line.rawDescription);
  if (written.mpn) add(written.mpn, written.maker, "description");
  return out;
}
