import "server-only";
import { db } from "@/lib/db";
import { normaliseMpn } from "@/lib/normalise";
import { boardRefs } from "@/lib/refdes";
import type { ColumnMapping } from "@/lib/bom/fields";
import { lineMpnOptions } from "@/lib/bom/mpn-options";

/** A line that offers more than one part number for its places, each option with what our catalogue knows of it. */
export type LineChoice = {
  lineId: string;
  lineNo: number;
  refs: string[];
  /** `chosen`: the part the line carries; `placed`: the one the board draws — the chosen one, else the first (the default). */
  options: { mpn: string; maker: string | null; from: string; partId: string | null; pkg: string | null; chosen: boolean; placed: boolean }[];
};

/** The lines of a revision that offer several part numbers, for the footprint check's "Choose the part". */
export async function mpnChoicesFor(revisionId: string): Promise<LineChoice[]> {
  const rev = await db.bomRevision.findUnique({ where: { id: revisionId }, select: { columnMapping: true } });
  if (!rev) return [];
  const mapping = Array.isArray(rev.columnMapping) ? (rev.columnMapping as ColumnMapping) : null;
  const lines = await db.bomLine.findMany({
    where: { revisionId, dnp: false },
    orderBy: { lineNo: "asc" },
    select: { id: true, lineNo: true, refDes: true, rawMpn: true, rawDescription: true, rawRow: true, partId: true, part: { select: { mpnNormalised: true } } },
  });
  const withOptions = lines.map((l) => ({ l, options: lineMpnOptions(l, mapping) })).filter((x) => x.options.length > 1);
  if (!withOptions.length) return [];
  const keys = [...new Set(withOptions.flatMap((x) => x.options.map((o) => normaliseMpn(o.mpn))))];
  const parts = await db.part.findMany({ where: { mpnNormalised: { in: keys } }, select: { id: true, mpnNormalised: true, package: { select: { name: true } } } });
  const byKey = new Map<string, (typeof parts)[number]>();
  for (const p of parts) if (!byKey.has(p.mpnNormalised)) byKey.set(p.mpnNormalised, p);
  return withOptions.map(({ l, options }) => {
    const chosenKey = l.part?.mpnNormalised ?? null;
    const chosenAt = chosenKey ? options.findIndex((o) => normaliseMpn(o.mpn) === chosenKey) : -1;
    const placedAt = chosenAt >= 0 ? chosenAt : 0;
    return {
      lineId: l.id,
      lineNo: l.lineNo,
      refs: boardRefs(l.refDes),
      options: options.map((o, i) => {
        const p = byKey.get(normaliseMpn(o.mpn)) ?? null;
        return { mpn: o.mpn, maker: o.maker, from: o.from, partId: p?.id ?? null, pkg: p?.package?.name ?? null, chosen: i === chosenAt, placed: i === placedAt };
      }),
    };
  });
}
