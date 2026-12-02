/**
 * Draws what the placement reader did with a board, as one picture to look at: the top (or bottom) copper and
 * silkscreen from the Gerbers, every footprint the copper was grouped into, every designator read off the
 * silkscreen, and the tie between the two. A wrong placement is seen at a glance: a name sitting on the wrong land,
 * a land with no name, a name with no land.
 *
 *   npx tsx scripts/placement-picture.ts "<bom file>" "<gerbers zip|rar|folder>" --out <folder> [--side bottom]
 *
 * Writes <folder>/placements-<side>.html (open it in a browser, or screenshot it) and <folder>/placements.json
 * (every placement, footprint and label as data). The files are read with the app's own readers; nothing is sent
 * anywhere and no database is used. Used by the bom-verification skill. Phase 57.
 *
 * Colours: green box = placed by its printed designator · orange = placed by fit (the label was not read) · grey
 * dashed = a footprint nobody claimed · the name the reader gave is written in the box · small ink text = lettering
 * read off the silkscreen (red when it reads as a designator that was not placed).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { readJobPack } from "@/lib/bom/workbook";
import { autoMap } from "@/lib/bom/columns";
import { scrubRows } from "@/lib/bom/scrub";
import { buildAliasIndex } from "@/lib/normalise";
import { boardRefs } from "@/lib/refdes";
import { MANUFACTURERS } from "../prisma/seed-data/manufacturers";
import { loadBoard } from "./lib/board-files";
import { pictureHtml } from "./lib/board-picture";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const out = flag("--out");
const side = (flag("--side") ?? "top").toLowerCase() === "bottom" ? "bottom" : "top";
const [bomPath, boardPath] = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
if (!bomPath || !boardPath || !out) {
  console.error('Usage: npx tsx scripts/placement-picture.ts "<bom file>" "<gerbers zip|rar|folder>" --out <folder> [--side bottom]');
  process.exit(1);
}

async function main() {
  const aliases = buildAliasIndex(MANUFACTURERS.map((m) => ({ name: m.name, aliases: [...(m.shortName ? [m.shortName] : []), ...m.aliases] })));
  const pack = readJobPack(new Uint8Array(readFileSync(bomPath)), basename(bomPath));
  const mapping = autoMap(pack.rows[pack.headerRow] ?? [], pack.rows.slice(pack.headerRow + 1, pack.headerRow + 21)).mapping;
  const lines = scrubRows(pack.rows, pack.headerRow, mapping, aliases);
  const placeLines = lines.map((l) => ({ refDes: l.refDes, mpn: l.mpn, description: l.description, pkg: l.package, dnp: l.dnp }));
  const expected = new Set(lines.flatMap((l) => boardRefs(l.refDes))).size;

  const { readBoardOnSilk } = await import("@/lib/board/place-from-silk");
  const { layers, box } = await loadBoard(boardPath);
  // The application's own steps (readBoardOnSilk), each kept so it can be drawn.
  const { footprints, top, bottom, result: res } = readBoardOnSilk(layers, placeLines);

  mkdirSync(out!, { recursive: true });
  const lineOf = new Map(lines.flatMap((l) => boardRefs(l.refDes).map((r) => [r.toUpperCase(), l] as const)));
  writeFileSync(
    join(out!, "placements.json"),
    JSON.stringify(
      {
        board: box,
        placements: res.placements.map((p) => ({ ...p, bomPackage: lineOf.get(p.refDes.toUpperCase())?.package ?? null, bomLine: lineOf.get(p.refDes.toUpperCase())?.lineNo ?? null })),
        report: res.report,
        footprints: footprints.map((f) => ({ id: f.id, side: f.side, x: f.x, y: f.y, kind: f.kind, tht: f.tht, pads: f.pads.length, box: f.box, read: f.read })),
        labels: { top: top.labels, bottom: bottom.labels },
      },
      null,
      1,
    ),
  );
  writeFileSync(join(out!, `placements-${side}.html`), pictureHtml({ layers, box, footprints, top, bottom, result: res, side, title: `${basename(bomPath)} on ${basename(boardPath)}`, expected }));
  console.log(`${res.placements.length} of ${expected} placed · ${footprints.length} footprints · board ${box.w.toFixed(1)} × ${box.h.toFixed(1)} mm`);
  console.log(`by: ${JSON.stringify(res.placements.reduce((m: Record<string, number>, p) => ((m[p.how] = (m[p.how] ?? 0) + 1), m), {}))} · missing ${res.report.missing.length} · extra ${res.report.extra.length} · unclaimed ${res.report.unlettered.length} · mismatches ${res.report.mismatches.length}`);
  console.log(join(out!, `placements-${side}.html`));
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
