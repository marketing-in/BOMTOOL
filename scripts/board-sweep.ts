/**
 * How well does the placement reader do on boards it has never seen? Runs the application's own reader over every
 * board of the corpus (public open-hardware boards, fetched by scripts/board-corpus.ts) and scores each one:
 *
 * - a board whose project publishes a position file is SCORED against it: the reader is given the designators and
 *   must put each on the land the position file's point lies on. Right / wrong land / missing, and for the missing
 *   why — lettering stands by the land but was not read as its name, the name was read but tied to nothing, the
 *   copper under the point was not grouped into a land, that side has no silkscreen at all, or nothing is printed
 *   by the land (many dense boards hide their designators: nobody can read those off the silkscreen);
 * - a board with no position file is read on its own, and only its health is told: how many printed designators
 *   got a land, how many lands of two pads or more got no name.
 *
 *   npm run corpus:sweep                         every board on disk
 *   npm run corpus:sweep -- <text>               boards whose id has the text
 *   npm run corpus:sweep -- --pictures           also draw every board (placement pictures with the truth marked)
 *   npm run corpus:sweep -- --compare <json>     and say what changed against an earlier sweep.json
 *   npm run corpus:sweep -- --out <folder>       where sweep.md / sweep.json / pictures go (default .corpus/_sweep)
 *
 * Pure reading: no database, nothing sent anywhere. The summary by cause says what to fix in the reader — a rule
 * for every board, never a patch for one. Used by the board-sweep skill.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJobPack } from "@/lib/bom/workbook";
import { autoMap } from "@/lib/bom/columns";
import { scrubRows } from "@/lib/bom/scrub";
import { boardRefs } from "@/lib/refdes";
import { readPlacementFile } from "@/lib/board/centroid";
import type { Footprint } from "@/lib/board/footprints";
import type { PlaceLine } from "@/lib/board/place-from-silk";
import type { SnapIn } from "@/lib/board/placement-snap";
import { corpusDir, readManifest, type CorpusBoard } from "./board-corpus";
import { loadBoard } from "./lib/board-files";
import { pictureHtml, type TruthPoint } from "./lib/board-picture";

type Side = "TOP" | "BOTTOM";
type Truth = { refDes: string; x: number; y: number; side: Side; value: string | null; footprint: string | null };
type Cause = "not read" | "read, not tied" | "no land" | "no silkscreen" | "nothing printed";
export type BoardScore = {
  id: string;
  cad: string;
  kind: string;
  error?: string;
  footprints?: number;
  /** Designators the reader read off the silkscreen. */
  printed?: number;
  scored?: {
    truth: number;
    /** Share of the position file's points that lie on a land once the file is lined up: below 0.85 the file is another revision's and the board is not scored. */
    onLand: number;
    right: number;
    wrong: string[];
    missing: Record<Cause, string[]>;
  };
  alone?: { placed: number; unnamed: number };
  /** The board's size as the application measures it, mm, and what it was measured from (src/lib/board/board-edge.ts). */
  board?: { w: number; h: number; from?: string };
  seconds: number;
};

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const only = args.find((a, i) => !a.startsWith("--") && !(i > 0 && ["--out", "--compare"].includes(args[i - 1])))?.toLowerCase();

/** Every position file of the board, read with the application's own reader, one row a designator. */
function readPositions(dir: string): Truth[] {
  const out = new Map<string, Truth>();
  if (!existsSync(dir)) return [];
  for (const name of readdirSync(dir).sort()) {
    try {
      for (const r of readPlacementFile(new Uint8Array(readFileSync(join(dir, name))), name).placements) if (!out.has(r.refDes)) out.set(r.refDes, { refDes: r.refDes, x: r.x, y: r.y, side: r.side, value: r.value, footprint: r.footprint });
    } catch {
      // A file the application cannot read as placements: the board is then read on its own, and the report says so.
    }
  }
  return [...out.values()];
}

function readBom(dir: string): PlaceLine[] {
  if (!existsSync(dir)) return [];
  for (const name of readdirSync(dir)) {
    try {
      const pack = readJobPack(new Uint8Array(readFileSync(join(dir, name))), name);
      const mapping = autoMap(pack.rows[pack.headerRow] ?? [], pack.rows.slice(pack.headerRow + 1, pack.headerRow + 21)).mapping;
      const lines = scrubRows(pack.rows, pack.headerRow, mapping, new Map()).map((l) => ({ refDes: l.refDes, mpn: l.mpn, description: [l.value, l.description].filter(Boolean).join(" ") || null, pkg: l.package, dnp: l.dnp }));
      if (lines.flatMap((l) => boardRefs(l.refDes)).length >= 3) return lines;
    } catch {
      // Not a BoM this reader takes: the position file's own columns describe the parts instead.
    }
  }
  return [];
}

const inBox = (f: Footprint, x: number, y: number, grow: number) => x >= f.box.x0 - grow && x <= f.box.x1 + grow && y >= f.box.y0 - grow && y <= f.box.y1 + grow;

async function scoreBoard(b: CorpusBoard, root: string, out: string, pictures: boolean): Promise<BoardScore> {
  const started = Date.now();
  const score: BoardScore = { id: b.id, cad: b.cad, kind: b.kind, seconds: 0 };
  try {
    const { readBoardOnSilk } = await import("@/lib/board/place-from-silk");
    const { copperPads } = await import("@/lib/board/copper-pads");
    const { registerPlacements } = await import("@/lib/board/placement-snap");
    const dir = join(root, b.id);
    const { layers, box, edge } = await loadBoard(join(dir, "gerbers"));
    score.board = { w: Math.round(box.w * 100) / 100, h: Math.round(box.h * 100) / 100, ...(edge ? { from: edge.from } : {}) };
    const truth = readPositions(join(dir, "positions"));
    const bom = readBom(join(dir, "bom"));

    // What the reader is told. Scored: the position file's designators, each described by its BoM line when the BoM
    // lists it, else by the position file's own value and footprint columns. Not scored: the BoM, or nothing.
    const byRef = new Map<string, PlaceLine>();
    for (const l of bom) for (const ref of boardRefs(l.refDes)) if (!byRef.has(ref)) byRef.set(ref, l);
    const lines: PlaceLine[] | undefined = truth.length
      ? truth.map((t) => {
          const l = byRef.get(t.refDes);
          return l ? { ...l, refDes: t.refDes, dnp: false } : { refDes: t.refDes, description: t.value, pkg: t.footprint };
        })
      : bom.length
        ? bom
        : undefined;

    const { footprints, top, bottom, result } = readBoardOnSilk(layers, lines);
    score.footprints = footprints.length;
    score.printed = [...top.labels, ...bottom.labels].filter((l) => l.designator).length;
    const marks: TruthPoint[] = [];

    if (truth.length) {
      // The position file in the Gerbers' frame: Y up or down, the bottom side mirrored or not, and a shift. Two
      // shifts are tried — the one that puts the most points on copper, and the one the reader's own placements
      // agree on (the median of placement minus point) — and the frame is the one in which the most designators lie
      // on the land the reader named for them. A wrong frame cannot agree with the reader by chance; where the
      // reader placed too little to tell, points on small lands decide.
      const pads = copperPads(layers);
      const placedAt = new Map(result.placements.map((p) => [p.refDes.toUpperCase(), p]));
      const landOf = new Map(footprints.map((f) => [f.id, f]));
      const small = footprints.filter((f) => (f.box.x1 - f.box.x0) * (f.box.y1 - f.box.y0) <= 60);
      const onLands = (pts: Truth[], among: Footprint[]) => pts.filter((p) => among.some((f) => (f.tht || f.side === p.side) && inBox(f, p.x, p.y, 1))).length;
      const agree = (pts: Truth[]) =>
        pts.filter((t) => {
          const p = placedAt.get(t.refDes);
          const f = p ? landOf.get(p.footprintId) : undefined;
          return !!f && inBox(f, t.x, t.y, 1);
        }).length;
      const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
      let best: { pts: Truth[]; on: number; score: number } | null = null;
      for (const sy of [1, -1])
        for (const mirrorBottom of [false, true]) {
          const turned = truth.map((t) => ({ ...t, x: mirrorBottom && t.side === "BOTTOM" ? -t.x : t.x, y: sy * t.y }));
          const reg = registerPlacements(turned.map((t) => ({ refDes: t.refDes, x: t.x, y: t.y, rotation: 0, side: t.side }) satisfies SnapIn), pads);
          const shifts: [number, number][] = [[reg.dx, reg.dy]];
          const both = turned.filter((t) => placedAt.has(t.refDes));
          if (both.length >= 3) shifts.push([median(both.map((t) => placedAt.get(t.refDes)!.x - t.x)), median(both.map((t) => placedAt.get(t.refDes)!.y - t.y))]);
          for (const [dx, dy] of shifts) {
            const pts = turned.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy }));
            const score = agree(pts) * 1000 + onLands(pts, small);
            if (!best || score > best.score) best = { pts, on: onLands(pts, footprints), score };
          }
        }
      const onLand = best!.on / truth.length;
      const placed = placedAt;
      const fpOf = landOf;
      const read = new Set([...top.labels, ...bottom.labels].map((l) => l.text.toUpperCase()));
      const silkOn = { TOP: layers.some((l) => l.type === "silkscreen" && l.side === "top"), BOTTOM: layers.some((l) => l.type === "silkscreen" && l.side === "bottom") };
      const s = { truth: truth.length, onLand: Math.round(onLand * 1000) / 1000, right: 0, wrong: [] as string[], missing: { "not read": [], "read, not tied": [], "no land": [], "no silkscreen": [], "nothing printed": [] } as Record<Cause, string[]> };
      // Lettering by a land: a word that was read and is nobody's name here, or two or more letter-sized strokes the
      // reader could not read. Without either, nothing is printed there for anybody to read.
      const names = new Set(truth.map((t) => t.refDes));
      // A board that prints (almost) none of its names hides its designators: then nothing is "not read".
      const boardPrints = truth.filter((t) => read.has(t.refDes)).length >= 0.15 * truth.length;
      type Mark = { x: number; y: number };
      const lettering = (side: Side): Mark[] => {
        const S = side === "TOP" ? top : bottom;
        const out: Mark[] = S.labels.filter((l) => !names.has(l.text.toUpperCase())).map((l) => ({ x: l.x, y: l.y }));
        // Unread letters: two letter-sized strokes of one height standing side by side on one line, either way up —
        // and of the height this board prints its designators in (the middle height of the names that were read),
        // so that the ends of outlines and polarity marks beside a part are not taken for lettering.
        const heights = S.labels.filter((l) => names.has(l.text.toUpperCase())).map((l) => l.height).sort((a, b) => a - b);
        const usual = heights.length ? heights[heights.length >> 1] : 0;
        const glyphs = S.outlines.map((o) => ({ ...o, w: o.x1 - o.x0, h: o.y1 - o.y0 })).filter((g) => !usual || Math.abs(Math.max(g.w, g.h) - usual) <= 0.22 * usual);
        for (const [along, across] of [["x", "y"], ["y", "x"]] as const) {
          const tall = (g: (typeof glyphs)[number]) => (across === "y" ? g.h : g.w);
          const wide = (g: (typeof glyphs)[number]) => (across === "y" ? g.w : g.h);
          const foot = (g: (typeof glyphs)[number]) => (across === "y" ? g.y0 : g.x0);
          const [lo, hi] = along === "x" ? (["x0", "x1"] as const) : (["y0", "y1"] as const);
          const letters = glyphs.filter((g) => tall(g) >= 0.4 && tall(g) <= 3 && wide(g) <= 1.3 * tall(g)).sort((a, b) => a[lo] - b[lo]);
          for (let a = 0; a < letters.length; a++)
            for (let b = a + 1; b < letters.length && letters[b][lo] - letters[a][hi] <= tall(letters[a]); b++) {
              const [p, q] = [letters[a], letters[b]];
              if (Math.abs(tall(p) - tall(q)) <= 0.15 * tall(p) && Math.abs(foot(p) - foot(q)) <= 0.12 * tall(p) && q[lo] - p[hi] >= -0.2 * tall(p)) out.push({ x: (p.x0 + q.x1) / 2, y: (p.y0 + q.y1) / 2 });
            }
        }
        return out;
      };
      const marksBy = { TOP: lettering("TOP"), BOTTOM: lettering("BOTTOM") };
      const printedBy = (f: Footprint, side: Side) => boardPrints && (f.tht ? [...marksBy.TOP, ...marksBy.BOTTOM] : marksBy[side]).some((m) => inBox(f, m.x, m.y, 3.5));
      for (const t of best!.pts) {
        const p = placed.get(t.refDes);
        const f = p ? fpOf.get(p.footprintId) : undefined;
        let ok = false;
        if (p && f) {
          ok = inBox(f, t.x, t.y, 1);
          if (ok) s.right++;
          else s.wrong.push(t.refDes);
        } else {
          const land = footprints.find((g) => (g.tht || g.side === t.side) && inBox(g, t.x, t.y, 1));
          const cause: Cause = !land ? "no land" : read.has(t.refDes) ? "read, not tied" : !silkOn[t.side] && !(land.tht && silkOn.TOP) ? "no silkscreen" : printedBy(land, t.side) ? "not read" : "nothing printed";
          s.missing[cause].push(t.refDes);
        }
        marks.push({ refDes: t.refDes, x: t.x, y: t.y, side: t.side, ok });
      }
      score.scored = s;
    } else {
      score.alone = { placed: result.placements.filter((p) => p.how === "label").length, unnamed: result.report.unlettered.filter((u) => !/^1 /.test(u.copper)).length };
    }

    if (pictures) {
      mkdirSync(out, { recursive: true });
      const expected = lines ? new Set(lines.flatMap((l) => boardRefs(l.refDes))).size : (score.printed ?? 0);
      for (const side of ["top", "bottom"] as const) {
        if (side === "bottom" && !result.placements.some((p) => p.side === "BOTTOM") && !marks.some((m) => m.side === "BOTTOM")) continue;
        writeFileSync(join(out, `${b.id}-${side}.html`), pictureHtml({ layers, box, footprints, top, bottom, result, side, title: `${b.id} (${b.cad}, ${b.kind})`, expected, truth: marks }));
      }
    }
  } catch (e) {
    score.error = (e as Error).message.split("\n")[0].slice(0, 200);
  }
  score.seconds = Math.round((Date.now() - started) / 100) / 10;
  return score;
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : "—");

function report(scores: BoardScore[]): string {
  const scored = scores.filter((s) => s.scored && s.scored.onLand >= 0.85);
  const off = scores.filter((s) => s.scored && s.scored.onLand < 0.85);
  const alone = scores.filter((s) => s.alone);
  const failed = scores.filter((s) => s.error);
  const sum = (f: (s: NonNullable<BoardScore["scored"]>) => number) => scored.reduce((n, s) => n + f(s.scored!), 0);
  const [truth, right, wrong] = [sum((s) => s.truth), sum((s) => s.right), sum((s) => s.wrong.length)];
  const causes: Cause[] = ["not read", "read, not tied", "no land", "no silkscreen", "nothing printed"];
  const out: string[] = ["# Board sweep", ""];
  out.push(`${scores.length} boards · ${scored.length} scored against their position file · ${alone.length} read on their own · ${off.length} with a position file that does not fit its Gerbers · ${failed.length} could not be read`, "");
  out.push(`**Scored boards: ${right} of ${truth} designators on the right land (${pct(right, truth)})** · ${wrong} on a wrong land · ${causes.map((c) => `${sum((s) => s.missing[c].length)} ${c}`).join(" · ")}`, "");
  // What the reader could have read: everything but the parts with nothing printed by them and those on a side with no silkscreen.
  const readable = truth - sum((s) => s.missing["nothing printed"].length + s.missing["no silkscreen"].length);
  out.push(`Of the ${readable} designators that are printed on a board: **${pct(right, readable)} on the right land**.`, "");
  out.push("## Scored against the position file", "", "| Board | Tool | Parts | Printed | Right | Wrong land | Not read | Read, not tied | No land | Lands |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  const printedOf = (v: NonNullable<BoardScore["scored"]>) => v.truth - v.missing["nothing printed"].length - v.missing["no silkscreen"].length;
  for (const s of [...scored].sort((a, b) => a.scored!.right / Math.max(1, printedOf(a.scored!)) - b.scored!.right / Math.max(1, printedOf(b.scored!)))) {
    const v = s.scored!;
    out.push(`| ${s.id} | ${s.cad} | ${v.truth} | ${printedOf(v)} | ${v.right} (${pct(v.right, printedOf(v))}) | ${v.wrong.length} | ${v.missing["not read"].length} | ${v.missing["read, not tied"].length} | ${v.missing["no land"].length} | ${s.footprints} |`);
  }
  if (alone.length) {
    out.push("", "## Read on their own (no position file to score against)", "", "| Board | Tool | Designators printed | Given a land | Lands of 2+ pads with no name | Lands |", "| --- | --- | ---: | ---: | ---: | ---: |");
    for (const s of [...alone].sort((a, b) => a.alone!.placed / Math.max(1, a.printed!) - b.alone!.placed / Math.max(1, b.printed!))) out.push(`| ${s.id} | ${s.cad} | ${s.printed} | ${s.alone!.placed} (${pct(s.alone!.placed, s.printed!)}) | ${s.alone!.unnamed} | ${s.footprints} |`);
  }
  const sized = scores.filter((s) => s.board);
  if (sized.length) {
    const from = new Map<string, number>();
    for (const s of sized) from.set(s.board!.from ?? "not said", (from.get(s.board!.from ?? "not said") ?? 0) + 1);
    out.push("", "## Board sizes", "", `Measured from: ${[...from].map(([k, n]) => `${k} ${n}`).join(" · ")}`, "", "| Board | Size, mm | From |", "| --- | --- | --- |");
    for (const s of [...sized].sort((a, b) => a.id.localeCompare(b.id))) out.push(`| ${s.id} | ${s.board!.w} × ${s.board!.h} | ${s.board!.from ?? "—"} |`);
  }
  if (off.length) out.push("", "## Position file does not fit the Gerbers (another revision, or a frame this tool cannot line up)", "", ...off.map((s) => `- ${s.id}: ${Math.round(s.scored!.onLand * 100)} % of its points on a land`));
  if (failed.length) out.push("", "## Could not be read", "", ...failed.map((s) => `- ${s.id}: ${s.error}`));
  return out.join("\n") + "\n";
}

function compare(now: BoardScore[], before: BoardScore[]): string[] {
  const was = new Map(before.map((s) => [s.id, s]));
  const out: string[] = [];
  for (const s of now) {
    const b = was.get(s.id);
    if (!b) continue;
    if (s.scored && b.scored && (s.scored.right !== b.scored.right || s.scored.wrong.length !== b.scored.wrong.length)) out.push(`${s.id}: right ${b.scored.right} → ${s.scored.right} of ${s.scored.truth} · wrong land ${b.scored.wrong.length} → ${s.scored.wrong.length}`);
    else if (s.alone && b.alone && (s.alone.placed !== b.alone.placed || s.alone.unnamed !== b.alone.unnamed)) out.push(`${s.id}: given a land ${b.alone.placed} → ${s.alone.placed} · unnamed lands ${b.alone.unnamed} → ${s.alone.unnamed}`);
    else if (!!s.error !== !!b.error) out.push(`${s.id}: ${b.error ? "now reads" : `now fails — ${s.error}`}`);
    // The board's size: a change of more than a twentieth of a millimetre either way.
    if (s.board && b.board && (Math.abs(s.board.w - b.board.w) > 0.05 || Math.abs(s.board.h - b.board.h) > 0.05)) out.push(`${s.id}: board ${b.board.w} × ${b.board.h} → ${s.board.w} × ${s.board.h} mm${s.board.from ? ` (${s.board.from})` : ""}`);
  }
  return out;
}

async function main() {
  const root = corpusDir();
  const out = flag("--out") ?? join(root, "_sweep");
  const boards = readManifest().filter((b) => existsSync(join(root, b.id, "SOURCE.txt")) && (!only || b.id.toLowerCase().includes(only)));
  if (!boards.length) throw new Error(`No corpus boards on disk in ${root}: run "npm run corpus:fetch" first.`);
  const scores: BoardScore[] = [];
  for (const b of boards) {
    const s = await scoreBoard(b, root, out, args.includes("--pictures"));
    scores.push(s);
    const v = s.scored;
    console.log(`${s.id.padEnd(34)} ${s.error ? `FAILED ${s.error}` : v ? `${v.right}/${v.truth} right · ${v.wrong.length} wrong · ${Object.values(v.missing).flat().length} missing · on land ${Math.round(v.onLand * 100)} %` : `${s.alone!.placed}/${s.printed} printed names on a land · ${s.alone!.unnamed} unnamed`} · ${s.seconds}s`);
  }
  mkdirSync(out, { recursive: true });
  const md = report(scores);
  if (!only) {
    writeFileSync(join(out, "sweep.json"), JSON.stringify(scores, null, 1));
    writeFileSync(join(out, "sweep.md"), md);
  }
  console.log("\n" + md.split("\n").slice(2, 7).join("\n"));
  const earlier = flag("--compare");
  if (earlier) {
    const changed = compare(scores, JSON.parse(readFileSync(earlier, "utf8")) as BoardScore[]);
    console.log(changed.length ? `Changed against ${earlier}:\n  ${changed.join("\n  ")}` : `Nothing changed against ${earlier}.`);
  }
  if (!only) console.log(join(out, "sweep.md"));
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
