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
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { readJobPack } from "@/lib/bom/workbook";
import { autoMap } from "@/lib/bom/columns";
import { scrubRows } from "@/lib/bom/scrub";
import { buildAliasIndex } from "@/lib/normalise";
import { boardRefs as expandRefDes } from "@/lib/refdes";
import { layerPlace } from "@/lib/board/layer-place";
import { MANUFACTURERS } from "../prisma/seed-data/manufacturers";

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

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function main() {
  const aliases = buildAliasIndex(MANUFACTURERS.map((m) => ({ name: m.name, aliases: [...(m.shortName ? [m.shortName] : []), ...m.aliases] })));
  const pack = readJobPack(new Uint8Array(readFileSync(bomPath)), basename(bomPath));
  const mapping = autoMap(pack.rows[pack.headerRow] ?? [], pack.rows.slice(pack.headerRow + 1, pack.headerRow + 21)).mapping;
  const lines = scrubRows(pack.rows, pack.headerRow, mapping, aliases);
  const placeLines = lines.map((l) => ({ refDes: l.refDes, mpn: l.mpn, description: l.description, pkg: l.package, dnp: l.dnp }));
  const lexicon = [...new Set(lines.flatMap((l) => expandRefDes(l.refDes)))];

  const { openArchives } = await import("@/lib/board/archive");
  const { sortBoardFiles } = await import("@/lib/board/upload");
  const { renderGerbers } = await import("@/server/board");
  const { placeFromSilk, silkMarks } = await import("@/lib/board/place-from-silk");
  const { readSilk, strokesFromSvg } = await import("@/lib/board/silk-read");
  const { copperPads } = await import("@/lib/board/copper-pads");
  const { findFootprints, enclosedBy } = await import("@/lib/board/footprints");

  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const paths = statSync(boardPath).isDirectory() ? walk(boardPath) : [boardPath];
  const files = await openArchives(paths.map((p) => ({ name: basename(p), bytes: new Uint8Array(readFileSync(p)) })));
  const { gerbers } = sortBoardFiles(files);
  const { artwork } = await renderGerbers(gerbers, { maskColor: "green", finish: "ENIG" });
  const layers = artwork.layers.filter((l) => l.side !== "inner");
  const box = artwork.box;
  if (!box) throw new Error("The Gerbers gave no board outline or extent.");

  // The same steps as placeFromLayers (src/lib/board/place-from-silk.ts), kept apart so each step's result can be drawn.
  const svgOf = (type: string, s: string) => layers.find((l) => l.type === type && l.side === s)?.svg ?? null;
  const read = (s: "top" | "bottom") => {
    const drawing = svgOf("silkscreen", s);
    if (!drawing) return { labels: [], outlines: [], marks: [] };
    return { ...readSilk(drawing, { lexicon, mirrored: s === "bottom" }), marks: silkMarks(strokesFromSvg(drawing)) };
  };
  const [top, bottom] = [read("top"), read("bottom")];
  const partOutlines = (s: typeof top) => s.outlines.filter((o) => s.labels.filter((l) => l.designator && enclosedBy(o, l.x, l.y)).length <= 1);
  const footprints = findFootprints(copperPads(layers), { outlines: { top: partOutlines(top), bottom: partOutlines(bottom) } });
  const res = placeFromSilk({ footprints, top, bottom, lines: placeLines });

  mkdirSync(out!, { recursive: true });
  const lineOf = new Map(lines.flatMap((l) => expandRefDes(l.refDes).map((r) => [r.toUpperCase(), l] as const)));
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

  // ── The picture: board millimetres, origin at the top-left, y down.
  const S = side === "top" ? top : bottom;
  const boardSide = side === "top" ? "TOP" : "BOTTOM";
  const X = (gx: number) => gx - box.x;
  const Y = (gy: number) => box.y + box.h - gy;
  const layer = (type: string, s: string, color: string, opacity: number) => {
    const svg = svgOf(type, s);
    if (!svg) return "";
    const p = layerPlace(svg, { width: box.w, height: box.h, origin: { x: box.x, y: box.y } });
    return svg.replace(/<svg\b([^>]*)>/, (_m, attrs: string) => `<svg${attrs.replace(/\s(width|height|x|y)="[^"]*"/g, "")} x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" preserveAspectRatio="none" style="color:${color};opacity:${opacity}">`);
  };
  const placedBy = new Map(res.placements.map((p) => [p.footprintId, p]));
  const placedRefs = new Set(res.placements.map((p) => p.refDes.toUpperCase()));
  const marks: string[] = [];
  for (const f of footprints) {
    const p = placedBy.get(f.id);
    // Through-hole footprints are found once, as "TOP": drawn on both sides.
    if (!f.tht && f.side !== boardSide) continue;
    if (p && p.side !== boardSide && !f.tht) continue;
    const [x0, y0, w, h] = [X(f.box.x0), Y(f.box.y1), f.box.x1 - f.box.x0, f.box.y1 - f.box.y0];
    const colour = !p ? "#8a8a86" : p.side !== boardSide ? "#9aa7b5" : p.how === "label" ? "#128a3c" : p.how === "fit" ? "#d97706" : "#6d28d9";
    marks.push(`<rect x="${x0.toFixed(3)}" y="${y0.toFixed(3)}" width="${w.toFixed(3)}" height="${h.toFixed(3)}" fill="${p ? colour : "none"}" fill-opacity="0.16" stroke="${colour}" stroke-width="0.12"${p ? "" : ' stroke-dasharray="0.5 0.35"'}><title>${esc(`${p?.refDes ?? "(nobody)"} · ${f.kind} · ${f.read.label ?? ""} · ${f.pads.length} pads${f.tht ? " · through-hole" : ""}`)}</title></rect>`);
    if (p) {
      const size = Math.max(0.7, Math.min(1.6, Math.min(w, h) * 0.55, (Math.max(w, h) / Math.max(2, p.refDes.length)) * 1.3));
      marks.push(`<text x="${(x0 + w / 2).toFixed(3)}" y="${(y0 + h / 2).toFixed(3)}" font-size="${size.toFixed(2)}" fill="${p.side !== boardSide ? "#5b6b7c" : "#111"}" stroke="#fff" stroke-width="0.08" paint-order="stroke" text-anchor="middle" dominant-baseline="central" font-weight="700">${esc(p.refDes)}</text>`);
    }
  }
  for (const l of S.labels) {
    const isRef = !!l.designator;
    const lost = isRef && !placedRefs.has(l.text.toUpperCase());
    marks.push(`<text x="${X(l.x).toFixed(3)}" y="${(Y(l.y) - l.height * 0.75).toFixed(3)}" font-size="${Math.max(0.55, l.height * 0.55).toFixed(2)}" fill="${lost ? "#c81e1e" : "#1f3fae"}" text-anchor="middle" font-style="italic">${esc(l.text)}${lost ? " ✗" : ""}</text>`);
  }
  const pad = 4;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Placements — ${esc(basename(boardPath))} — ${side}</title>
<style>html,body{margin:0;background:#f6f5f1;font:13px/1.4 system-ui,sans-serif;color:#1a1a18}svg.board{display:block;width:100%;height:auto;background:#fff}p{margin:8px 12px}</style></head><body>
<p><b>${esc(basename(bomPath))}</b> on <b>${esc(basename(boardPath))}</b> · ${side} side · ${res.placements.length} of ${lexicon.length} designators placed · ${footprints.length} footprints · missing: ${esc(res.report.missing.join(", ") || "none")}</p>
<svg class="board" xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${box.w + pad * 2} ${box.h + pad * 2}" data-w="${box.w}" data-h="${box.h}">
<rect x="0" y="0" width="${box.w}" height="${box.h}" fill="#fbfaf6" stroke="#444" stroke-width="0.15"/>
${layer("copper", side, "#c98a4b", 0.55)}
${layer("drill", "all", "#222", 0.8)}${layer("drill", side, "#222", 0.8)}
${layer("silkscreen", side, "#3d3d3a", 0.75)}
${marks.join("\n")}
</svg></body></html>`;
  writeFileSync(join(out!, `placements-${side}.html`), html);
  console.log(`${res.placements.length} of ${lexicon.length} placed · ${footprints.length} footprints · board ${box.w.toFixed(1)} × ${box.h.toFixed(1)} mm`);
  console.log(`by: ${JSON.stringify(res.placements.reduce((m: Record<string, number>, p) => ((m[p.how] = (m[p.how] ?? 0) + 1), m), {}))} · missing ${res.report.missing.length} · extra ${res.report.extra.length} · unclaimed ${res.report.unlettered.length} · mismatches ${res.report.mismatches.length}`);
  console.log(join(out!, `placements-${side}.html`));
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
