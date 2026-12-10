import { normaliseMpn } from "@/lib/normalise";
import type { ColumnMapping } from "@/lib/bom/fields";
import type { AliasIndex } from "@/lib/normalise";
import { mpnInText, partNumbersOfRow, readAlternates, readPartNumberCell } from "@/lib/bom/scrub";
import { sameMakerName } from "@/lib/bom/part-sources";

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
  // upload reads them: src/lib/bom/scrub.ts). A cell of words ("Size: …", "no specific part number") offers none.
  const read = readPartNumberCell(cell("mpn") ?? line.rawMpn);
  const makerColumn = cell("manufacturer");
  const otherMaker = read.maker && makerColumn && !sameMakerName(read.maker, makerColumn) ? makerColumn : null;
  for (const m of read.mpns) add(m, read.maker, "cell");
  for (const a of readAlternates(cell("alternates"))) add(a.mpn, a.maker ?? otherMaker, "alternates");
  const written = mpnInText(line.rawDescription);
  if (written.mpn) add(written.mpn, written.maker, "description");
  return out;
}

/**
 * The part number a saved line is bought by, read from its row as the upload reads it (src/lib/bom/scrub.ts
 * `partNumbersOfRow`): the part-number cell when it is one, else the row's other part-number column; the number most
 * of the row gives when two conflict. `header`: the BoM's header row, which says whether the other column is approved
 * alternates (`revisionHeader`). Null when the row gives none — "custom / no part number" — and `custom` when
 * the part is made to the customer's drawing: neither is looked for at a distributor. A line with no row kept (added
 * in the app) is read from its part-number cell alone.
 */
export function linePartNumber(
  line: { rawMpn: string | null; rawRow: unknown },
  mapping: ColumnMapping | null,
  opts: { aliases?: AliasIndex; header?: string[] } = {},
): { mpn: string | null; custom: boolean } {
  const row = Array.isArray(line.rawRow) ? (line.rawRow as unknown[]).map((c) => (c == null ? "" : String(c))) : null;
  if (row && mapping?.includes("mpn")) {
    const r = partNumbersOfRow(row, mapping, opts);
    return { mpn: r.mpn, custom: r.custom };
  }
  const c = readPartNumberCell(line.rawMpn);
  return { mpn: c.mpns[0] ?? null, custom: c.custom };
}

/** The header row a revision's lines were read under, from what the revision keeps of the file. */
export function revisionHeader(rev: { rawRows: unknown; headerRow: number } | null | undefined): string[] | undefined {
  const rows = rev && Array.isArray(rev.rawRows) ? (rev.rawRows as unknown[]) : null;
  const row = rows?.[rev!.headerRow];
  return Array.isArray(row) ? row.map((c) => (c == null ? "" : String(c))) : undefined;
}
