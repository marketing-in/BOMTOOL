import { normaliseMpn } from "@/lib/normalise";
import type { ColumnMapping } from "@/lib/bom/fields";
import { mpnInText, readAlternates, splitMpns } from "@/lib/bom/scrub";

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
  for (const m of splitMpns(line.rawMpn)) add(m, null, "cell");
  const row = Array.isArray(line.rawRow) ? (line.rawRow as unknown[]).map((c) => (c == null ? "" : String(c))) : null;
  const at = mapping ? mapping.indexOf("alternates") : -1;
  if (row && at >= 0) for (const a of readAlternates(row[at]?.trim() || null)) add(a.mpn, a.maker, "alternates");
  const written = mpnInText(line.rawDescription);
  if (written.mpn) add(written.mpn, written.maker, "description");
  return out;
}
