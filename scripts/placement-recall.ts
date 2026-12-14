/**
 * How many of a board's parts does the silkscreen reader find, measured against the customer's own placement file?
 * The reader is run on the Gerbers alone, as the application runs it when no pick-and-place file came with the
 * board (src/lib/board/place-from-silk.ts `readBoardOnSilk`), told the BoM's designators when a BoM is given (else
 * the placement file's). The placement file is then lined up with the Gerbers and every one of its rows judged:
 *
 *   npx tsx scripts/placement-recall.ts "<gerbers zip|rar|folder>" "<placement file>" ["<bom file>"] [--list] [--json <file>]
 *
 * Prints, per board:
 * - found: the file's designators the reader put on the land the file's point lies on, of those in the file;
 * - false placements: a designator put on a land the file does not put it on, and names read off the silkscreen
 *   at a land of their own that the file does not have at all (each would become an "add a BoM line" request);
 * - the misses by designator prefix and by cause — no land under the point (a lone pad or hole, or pads not grouped),
 *   the land given to another name, the name read but not tied, lettering by the land not read, nothing printed;
 * - the pad count of the land under each point against the file's own pin count ("Pins"), where the file gives one;
 * - the BoM designators the reader reports "not on the board", and how many of them the file places.
 *
 * `--list` names the designators under each cause; `--json` writes every row. Pure reading: no database, nothing
 * sent anywhere. The placement file can be any the application reads (src/lib/board/centroid.ts): a PADS / Allegro
 * report ("RefDes, Pins, Layer, Orient., X, Y, SMD"), a KiCad .pos, an Altium pick-and-place, a CSV.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { readJobPack } from "@/lib/bom/workbook";
import { autoMap } from "@/lib/bom/columns";
import { scrubRows } from "@/lib/bom/scrub";
import { boardRefs } from "@/lib/refdes";
import { readPlacementFile } from "@/lib/board/centroid";
import type { Footprint } from "@/lib/board/footprints";
import type { PlaceLine, SilkPlacement } from "@/lib/board/place-from-silk";
import type { SnapIn } from "@/lib/board/placement-snap";
import { loadBoard } from "./lib/board-files";

type Side = "TOP" | "BOTTOM";
type Truth = { refDes: string; x: number; y: number; side: Side; pins: number | null; mount: "SMD" | "THT" | null };
type Cause =
  | "no land (1 pin)"
  | "no land"
  | "land split or merged"
  | "land given to another name"
  | "name printed far from its land"
  | "read, not tied"
  | "not read"
  | "nothing printed"
  | "not asked (not in the BoM)";
/**
 * In the order they are told: no copper grouped under the point; a land whose pad count is not the file's pin count
 * (pins too far apart to group, or two parts' pads taken as one land: scripts/placement-recall.ts is how the pad
 * grouping is measured); the land tied to another name; the name read, but printed further from its land than a
 * label is looked for (6 mm); read and near, and still not tied (the line's words reject the land, or the
 * assignment gave it away); lettering by the land that was not read; nothing printed there at all.
 */
const CAUSES: Cause[] = ["no land (1 pin)", "no land", "land split or merged", "land given to another name", "name printed far from its land", "read, not tied", "not read", "nothing printed", "not asked (not in the BoM)"];
/** How far from its land the reader looks for a label (place-from-silk.ts REACH), mm. */
const REACH = 6;

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const jsonOut = flag("--json");
const list = args.includes("--list");
const [boardPath, xyPath, bomPath] = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1] === "--json"));
if (!boardPath || !xyPath) {
  console.error('Usage: npx tsx scripts/placement-recall.ts "<gerbers>" "<placement file>" ["<bom file>"] [--list] [--json <file>]');
  process.exit(1);
}

const inBox = (f: Footprint, x: number, y: number, grow: number) => x >= f.box.x0 - grow && x <= f.box.x1 + grow && y >= f.box.y0 - grow && y <= f.box.y1 + grow;
const prefixOf = (ref: string) => ref.match(/^[A-Z]+/)?.[0] ?? ref;
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)} %` : "—");
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

function readBom(path: string): PlaceLine[] {
  const pack = readJobPack(new Uint8Array(readFileSync(path)), basename(path));
  const mapping = autoMap(pack.rows[pack.headerRow] ?? [], pack.rows.slice(pack.headerRow + 1, pack.headerRow + 21)).mapping;
  return scrubRows(pack.rows, pack.headerRow, mapping, new Map()).map((l) => ({ refDes: l.refDes, mpn: l.mpn, description: l.description, pkg: l.package, dnp: l.dnp }));
}

async function main() {
  const { readBoardOnSilk } = await import("@/lib/board/place-from-silk");
  const { copperPads } = await import("@/lib/board/copper-pads");
  const { registerPlacements } = await import("@/lib/board/placement-snap");

  const { layers } = await loadBoard(boardPath);
  const file = readPlacementFile(new Uint8Array(readFileSync(xyPath)), basename(xyPath));
  const seen = new Set<string>();
  const truth: Truth[] = [];
  for (const r of file.placements) {
    if (seen.has(r.refDes)) continue;
    seen.add(r.refDes);
    truth.push({ refDes: r.refDes, x: r.x, y: r.y, side: r.side, pins: r.pins ?? null, mount: r.mount ?? null });
  }
  const bom = bomPath ? readBom(bomPath) : null;
  const lines: PlaceLine[] = bom ?? truth.map((t) => ({ refDes: t.refDes }));
  const asked = new Set(lines.flatMap((l) => boardRefs(l.refDes)));

  const { footprints, top, bottom, result } = readBoardOnSilk(layers, lines);
  const landOf = new Map(footprints.map((f) => [f.id, f]));
  // Every land the reader gave a name to: the BoM's parts, the board's marks, and the names it prints that no line
  // lists ("on the board, not in the BoM").
  type Named = { refDes: string; f: Footprint | undefined; kind: "placed" | "mark" | "extra"; p?: SilkPlacement };
  const named: Named[] = [
    ...result.placements.map((p) => ({ refDes: p.refDes.toUpperCase(), f: landOf.get(p.footprintId), kind: "placed" as const, p })),
    ...(result.marks ?? []).filter((m) => !/\(/.test(m.refDes)).map((m) => ({ refDes: m.refDes.toUpperCase(), f: landOf.get(m.footprintId), kind: "mark" as const })),
    ...result.report.extra.map((e) => ({ refDes: e.refDes.toUpperCase(), f: footprints.find((f) => f.x === e.x && f.y === e.y), kind: "extra" as const })),
  ];
  const nameOf = new Map<string, Named>();
  for (const n of named) if (!nameOf.has(n.refDes)) nameOf.set(n.refDes, n);
  const holder = new Map<Footprint, Named>();
  for (const n of named) if (n.f && !holder.has(n.f)) holder.set(n.f, n);

  // The file in the Gerbers' frame (as scripts/board-sweep.ts lines it up): Y up or down, the bottom mirrored or
  // not, and a shift — the one that puts most points on copper, or the one the reader's own placements agree on.
  const pads = copperPads(layers);
  const small = footprints.filter((f) => (f.box.x1 - f.box.x0) * (f.box.y1 - f.box.y0) <= 60);
  const onLands = (pts: Truth[], among: Footprint[]) => pts.filter((p) => among.some((f) => (f.tht || f.side === p.side) && inBox(f, p.x, p.y, 1))).length;
  const agree = (pts: Truth[]) => pts.filter((t) => {
    const n = nameOf.get(t.refDes);
    return !!n?.f && inBox(n.f, t.x, t.y, 1);
  }).length;
  let best: { pts: Truth[]; score: number } | null = null;
  for (const sy of [1, -1])
    for (const mirrorBottom of [false, true]) {
      const turned = truth.map((t) => ({ ...t, x: mirrorBottom && t.side === "BOTTOM" ? -t.x : t.x, y: sy * t.y }));
      const reg = registerPlacements(turned.map((t) => ({ refDes: t.refDes, x: t.x, y: t.y, rotation: 0, side: t.side }) satisfies SnapIn), pads);
      const shifts: [number, number][] = [[reg.dx, reg.dy]];
      const both = turned.filter((t) => nameOf.get(t.refDes)?.f);
      if (both.length >= 3) shifts.push([median(both.map((t) => nameOf.get(t.refDes)!.f!.x - t.x)), median(both.map((t) => nameOf.get(t.refDes)!.f!.y - t.y))]);
      for (const [dx, dy] of shifts) {
        const pts = turned.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy }));
        const score = agree(pts) * 1000 + onLands(pts, small);
        if (!best || score > best.score) best = { pts, score };
      }
    }
  const pts = best!.pts;
  const fileAt = new Map(pts.map((t) => [t.refDes, t]));

  /** The land under a point: of the lands on its side that hold it, the one whose middle is nearest. */
  const landUnder = (t: Truth) =>
    footprints
      .filter((f) => (f.tht || f.side === t.side) && inBox(f, t.x, t.y, 1))
      .sort((a, b) => Number(!inBox(a, t.x, t.y, 0)) - Number(!inBox(b, t.x, t.y, 0)) || Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0];

  // Lettering by a land (as the sweep tells "not read" from "nothing printed"): a word read that is nobody's name
  // here, or letter-sized strokes standing in a row.
  const names = new Set(truth.map((t) => t.refDes));
  const read = new Map<string, Side[]>();
  for (const [s, S] of [["TOP", top], ["BOTTOM", bottom]] as const) for (const l of S.labels) read.set(l.text.toUpperCase(), [...(read.get(l.text.toUpperCase()) ?? []), s]);
  const lettering = (side: Side) => {
    const S = side === "TOP" ? top : bottom;
    const out = S.labels.filter((l) => !names.has(l.text.toUpperCase())).map((l) => ({ x: l.x, y: l.y }));
    const heights = S.labels.filter((l) => names.has(l.text.toUpperCase())).map((l) => l.height).sort((a, b) => a - b);
    const usual = heights.length ? heights[heights.length >> 1] : 0;
    const glyphs = S.outlines.map((o) => ({ ...o, w: o.x1 - o.x0, h: o.y1 - o.y0 })).filter((g) => !usual || Math.abs(Math.max(g.w, g.h) - usual) <= 0.22 * usual);
    for (const g of glyphs) if (Math.max(g.w, g.h) >= 0.4 && Math.max(g.w, g.h) <= 3) out.push({ x: (g.x0 + g.x1) / 2, y: (g.y0 + g.y1) / 2 });
    return out;
  };
  const marksBy = { TOP: lettering("TOP"), BOTTOM: lettering("BOTTOM") };
  const printedBy = (f: Footprint, side: Side) => (f.tht ? [...marksBy.TOP, ...marksBy.BOTTOM] : marksBy[side]).filter((m) => inBox(f, m.x, m.y, 3.5)).length >= 2;

  /**
   * A through-hole part's point is often its pin 1 or its body's middle, off its pads (a connector's housing, a
   * relay's body): with no land under the point, the nearest land within 10 mm is taken as the file's.
   */
  const boxGapTo = (f: Footprint, x: number, y: number) => Math.hypot(Math.max(f.box.x0 - x, x - f.box.x1, 0), Math.max(f.box.y0 - y, y - f.box.y1, 0));
  const landNear = (t: Truth) =>
    landUnder(t) ??
    footprints
      .filter((f) => (f.tht || f.side === t.side) && f.kind !== "mount-hole" && boxGapTo(f, t.x, t.y) <= 10)
      .sort((a, b) => boxGapTo(a, t.x, t.y) - boxGapTo(b, t.x, t.y))[0];
  /** The label read with this text on the part's side (either side for a through-hole land), nearest the land. */
  const labelsOf = new Map<string, { side: Side; x0: number; y0: number; x1: number; y1: number }[]>();
  for (const [s, S] of [["TOP", top], ["BOTTOM", bottom]] as const)
    for (const l of S.labels) {
      const along = (l.text.length * l.height * 0.85) / 2;
      const [hx, hy] = l.rotation % 180 === 0 ? [along, l.height / 2] : [l.height / 2, along];
      const key = l.text.toUpperCase();
      labelsOf.set(key, [...(labelsOf.get(key) ?? []), { side: s, x0: l.x - hx, y0: l.y - hy, x1: l.x + hx, y1: l.y + hy }]);
    }
  const labelGap = (ref: string, f: Footprint, side: Side) => {
    const gaps = (labelsOf.get(ref) ?? []).filter((b) => f.tht || b.side === side).map((b) => Math.hypot(Math.max(b.x0 - f.box.x1, f.box.x0 - b.x1, 0), Math.max(b.y0 - f.box.y1, f.box.y0 - b.y1, 0)));
    return gaps.length ? Math.min(...gaps) : null;
  };

  type Row = Truth & { found: boolean; wrong?: string; cause?: Cause; land?: { pads: number; tht: boolean; label: string }; holder?: string; labelGap?: number };
  const rows: Row[] = [];
  for (const t of pts) {
    const n = nameOf.get(t.refDes);
    const f = landNear(t);
    const land = f ? { pads: f.pads.length, tht: f.tht, label: f.read.label } : undefined;
    if (n?.f && (inBox(n.f, t.x, t.y, 1) || n.f === f)) {
      rows.push({ ...t, found: true, land });
      continue;
    }
    if (n?.f) {
      rows.push({ ...t, found: false, wrong: `${n.f.read.label} ${Math.hypot(n.f.x - t.x, n.f.y - t.y).toFixed(1)} mm away`, land });
      continue;
    }
    const other = f ? holder.get(f) : undefined;
    const isRead = !!f && (read.get(t.refDes)?.includes(t.side) || (f.tht && read.has(t.refDes)));
    const gap = f && isRead ? labelGap(t.refDes, f, t.side) : null;
    const cause: Cause = bom && !asked.has(t.refDes) && !read.has(t.refDes)
      ? "not asked (not in the BoM)"
      : !f
        ? t.pins === 1 ? "no land (1 pin)" : "no land"
        : t.pins !== null && t.pins !== f.pads.length && t.pins > 1
          ? "land split or merged"
          : other
            ? "land given to another name"
            : isRead
              ? gap !== null && gap > REACH
                ? "name printed far from its land"
                : "read, not tied"
              : printedBy(f, t.side)
                ? "not read"
                : "nothing printed";
    rows.push({ ...t, found: false, cause, land, ...(other ? { holder: other.refDes } : {}), ...(gap !== null ? { labelGap: Math.round(gap * 10) / 10 } : {}) });
  }

  // ── The report
  const found = rows.filter((r) => r.found).length;
  const wrong = rows.filter((r) => r.wrong);
  const missed = rows.filter((r) => r.cause);
  // Names put on a land the file does not have at all: read off the silkscreen, or made up by the reader.
  const invented = named.filter((n) => n.kind !== "mark" && !fileAt.has(n.refDes));
  const multi = (r: Truth) => (r.pins ?? 2) >= 2;
  console.log(`# Placement recall — ${basename(boardPath)} against ${basename(xyPath)}${bomPath ? ` (BoM ${basename(bomPath)})` : ""}`);
  console.log("");
  console.log(`File: ${truth.length} placements (${file.unit}) · ${pct(onLands(pts, footprints), truth.length)} of its points lie on a land once lined up · reader: ${footprints.length} lands, ${result.placements.length} placed, ${(result.marks ?? []).length} marks`);
  console.log(`Found on their own land: **${found} of ${truth.length} (${pct(found, truth.length)})** · of the file's parts with 2 pins or more: ${rows.filter((r) => r.found && multi(r)).length} of ${rows.filter(multi).length} (${pct(rows.filter((r) => r.found && multi(r)).length, rows.filter(multi).length)})`);
  console.log(`False placements: ${wrong.length + invented.length} — ${wrong.length} on a land the file does not put them on${wrong.length ? ` (${wrong.map((r) => r.refDes).join(", ")})` : ""} · ${invented.length} names the file does not have${invented.length ? ` (${invented.map((n) => `${n.refDes} [${n.kind === "extra" ? "not in the BoM" : "placed"}${n.f ? `, ${n.f.read.label}` : ""}]`).join(", ")})` : ""}`);
  // Where, whatever the name: the file's part has a named land at its point; a named land holds no part of the file.
  const fileLands = new Set(rows.map((r) => landNear(r)).filter((f): f is Footprint => !!f));
  const atAll = rows.filter((r) => {
    const f = landNear(r);
    return !!f && holder.has(f);
  }).length;
  const nowhere = [...holder].filter(([f, n]) => n.kind !== "mark" && !fileLands.has(f));
  console.log(`Where, whatever the name: ${atAll} of ${truth.length} of the file's parts (${pct(atAll, truth.length)}) have a named land at their point · ${nowhere.length} named lands hold no part of the file${nowhere.length ? ` (${nowhere.map(([f, n]) => `${n.refDes} at ${f.read.label}`).join(", ")})` : ""}`);
  console.log("");
  console.log("## Misses by cause");
  console.log("");
  console.log("| Cause | All | 2+ pins | Designators |");
  console.log("| --- | ---: | ---: | --- |");
  for (const c of CAUSES) {
    const of = missed.filter((r) => r.cause === c);
    if (!of.length) continue;
    const say = (r: Row) => (r.holder ? `${r.refDes}→${r.holder}` : c === "land split or merged" ? `${r.refDes} (${r.pins}→${r.land?.pads})` : c === "name printed far from its land" ? `${r.refDes} (${r.labelGap} mm)` : r.refDes);
    const show = list ? of.map(say).join(", ") : of.slice(0, 12).map(say).join(", ") + (of.length > 12 ? ", …" : "");
    console.log(`| ${c} | ${of.length} | ${of.filter(multi).length} | ${show} |`);
  }
  console.log("");
  console.log("## Misses by prefix");
  console.log("");
  const byPrefix = new Map<string, Row[]>();
  for (const r of rows) byPrefix.set(prefixOf(r.refDes), [...(byPrefix.get(prefixOf(r.refDes)) ?? []), r]);
  console.log("| Prefix | In the file | Found | Missed | Wrong land | Causes |");
  console.log("| --- | ---: | ---: | ---: | ---: | --- |");
  for (const [p, of] of [...byPrefix].sort((a, b) => b[1].filter((r) => !r.found).length - a[1].filter((r) => !r.found).length || a[0].localeCompare(b[0]))) {
    const miss = of.filter((r) => r.cause);
    if (!miss.length && !of.some((r) => r.wrong)) continue;
    const causes = CAUSES.map((c) => [c, miss.filter((r) => r.cause === c).length] as const).filter(([, n]) => n).map(([c, n]) => `${c} ${n}`).join(" · ");
    console.log(`| ${p} | ${of.length} | ${of.filter((r) => r.found).length} | ${miss.length} | ${of.filter((r) => r.wrong).length} | ${causes} |`);
  }
  console.log("");
  console.log("## Pad count of the land under each point against the file's Pins");
  console.log("");
  const withPins = rows.filter((r) => r.pins !== null && r.land);
  const same = withPins.filter((r) => r.land!.pads === r.pins);
  console.log(`${same.length} of ${withPins.length} lands have the file's pin count (${pct(same.length, withPins.length)}); ${rows.filter((r) => r.pins !== null && !r.land).length} points have no land.`);
  const pairs = new Map<string, Row[]>();
  for (const r of withPins) if (r.land!.pads !== r.pins) pairs.set(`${r.pins} → ${r.land!.pads}`, [...(pairs.get(`${r.pins} → ${r.land!.pads}`) ?? []), r]);
  if (pairs.size) {
    console.log("");
    console.log("| File pins → pads read | Parts | Designators |");
    console.log("| --- | ---: | --- |");
    for (const [k, of] of [...pairs].sort((a, b) => b[1].length - a[1].length)) console.log(`| ${k} | ${of.length} | ${(list ? of : of.slice(0, 10)).map((r) => r.refDes).join(", ")}${!list && of.length > 10 ? ", …" : ""} |`);
  }
  console.log("");
  console.log("## \"Not on the board\" against the file");
  console.log("");
  const missing = result.report.missing;
  const placedByFile = missing.filter((r) => fileAt.has(r.toUpperCase()));
  console.log(`The reader reports ${missing.length} BoM designators not found on the board; the file places ${placedByFile.length} of them${list && placedByFile.length ? `: ${placedByFile.join(", ")}` : ""}.`);
  const rowOf = new Map(rows.map((r) => [r.refDes, r]));
  const why = new Map<string, string[]>();
  for (const ref of placedByFile) {
    const r = rowOf.get(ref.toUpperCase())!;
    const c = r.cause ?? (r.wrong ? "placed elsewhere" : "found");
    why.set(c, [...(why.get(c) ?? []), ref]);
  }
  if (why.size) console.log(`By cause: ${[...why].map(([c, refs]) => `${c} ${refs.length}${list ? ` (${refs.join(", ")})` : ""}`).join(" · ")}.`);
  const extra = result.report.extra;
  const notInFile = extra.filter((e) => !fileAt.has(e.refDes.toUpperCase()));
  console.log(`On the board, not in the BoM: ${extra.length}${extra.length ? ` (${extra.map((e) => e.refDes).join(", ")})` : ""}; of those the file does not have ${notInFile.length}${notInFile.length ? ` (${notInFile.map((e) => `${e.refDes} at ${e.copper}`).join(", ")})` : ""}.`);

  if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ rows, invented: invented.map((n) => ({ refDes: n.refDes, kind: n.kind, land: n.f?.read.label ?? null })), missing, extra }, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
