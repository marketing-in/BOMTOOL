/**
 * After a change to the board reader (src/lib/board/copper-pads.ts, footprints.ts, silk-read.ts, place-from-silk.ts):
 * reads every Gerber board on file again with the reader as it is now, from the layer drawings and BoM lines kept in
 * the database, and compares with the placements stored — how many designators are placed, how many moved, which
 * were lost. Read-only: nothing is written.
 *
 *   npx tsx --conditions=react-server scripts/placement-regress.ts [text in the BoM's name]
 *
 * Run it before and after the change (git stash) and compare the two lists: a board whose "now" count drops, or
 * whose parts move, is a regression to look at with scripts/placement-picture.ts. Boards placed by a pick-and-place
 * file show few "now" placements here — the silkscreen reader is not what placed them — so only the before / after
 * difference counts. Used by the bom-verification skill. Phase 57.
 */
import { db } from "@/lib/db";
import { placeFromLayers } from "@/lib/board/place-from-silk";

async function main() {
  const only = process.argv[2]?.toLowerCase();
  const revs = await db.bomRevision.findMany({ where: { board: { source: "gerber" } }, select: { id: true, bom: { select: { name: true } } }, orderBy: { createdAt: "asc" } });
  for (const r of revs) {
    if (only && !r.bom.name.toLowerCase().includes(only)) continue;
    const [board, lines, stored] = await Promise.all([
      db.boardModel.findUnique({ where: { revisionId: r.id }, select: { artwork: true } }),
      db.bomLine.findMany({ where: { revisionId: r.id }, select: { refDes: true, rawMpn: true, rawDescription: true, rawPackage: true, dnp: true } }),
      db.placement.findMany({ where: { revisionId: r.id }, select: { refDes: true, x: true, y: true } }),
    ]);
    const art = board?.artwork as { layers?: { type: string; side: string; svg: string }[] } | null;
    const layers = (art?.layers ?? []).filter((l) => l.side !== "inner");
    const name = r.bom.name.slice(0, 36).padEnd(36);
    if (!layers.length || layers.some((l) => l.svg.startsWith("art:"))) {
      console.log(name, "· drawings kept elsewhere, skipped");
      continue;
    }
    const t = Date.now();
    const res = placeFromLayers(layers, lines.map((l) => ({ refDes: l.refDes, mpn: l.rawMpn, description: l.rawDescription, pkg: l.rawPackage, dnp: l.dnp })));
    const was = new Map(stored.map((p) => [p.refDes.toUpperCase(), p]));
    const moved = res.placements.filter((p) => {
      const o = was.get(p.refDes.toUpperCase());
      return o && Math.hypot(o.x - p.x, o.y - p.y) > 0.6;
    });
    const gained = res.placements.filter((p) => !was.has(p.refDes.toUpperCase()));
    const now = new Set(res.placements.map((p) => p.refDes.toUpperCase()));
    const lost = stored.filter((o) => !now.has(o.refDes.toUpperCase()));
    const list = (refs: string[]) => (refs.length ? ` (${refs.slice(0, 10).join(", ")}${refs.length > 10 ? " …" : ""})` : "");
    console.log(name, `stored ${stored.length} · now ${res.placements.length} · missing ${res.report.missing.length} · moved ${moved.length}${list(moved.map((p) => p.refDes))} · gained ${gained.length} · lost ${lost.length}${list(lost.map((p) => p.refDes))} · ${Date.now() - t} ms`);
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
