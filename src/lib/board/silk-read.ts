/**
 * Reads a board's silkscreen: the lettering (reference designators, net names) and the part outlines drawn round it.
 * When a customer sends Gerbers and a BoM but no pick-and-place file, the silkscreen is the only thing that says which
 * footprint is "C21". Pure; everything in the Gerbers' own millimetres, Y up.
 */

import { SILK_GLYPHS, TRUETYPE_GLYPHS } from "./silk-font";
import { designatorByGrammar, isUsualDesignator } from "./designator-grammar";

export type SilkStroke = { pts: [number, number][]; width: number };

const NUM = String.raw`-?[\d.]+(?:e-?\d+)?`;

/** Points along an SVG arc (end-point form), one about every 15°, the end point last. */
function arcPoints(x0: number, y0: number, rx: number, ry: number, large: boolean, sweep: boolean, x1: number, y1: number): [number, number][] {
  const r = Math.max(Math.abs(rx), Math.abs(ry));
  const dx = (x0 - x1) / 2, dy = (y0 - y1) / 2;
  const half = Math.hypot(dx, dy);
  if (r <= 0 || half <= 0) return [[x1, y1]];
  const rr = Math.max(r, half);
  const off = Math.sqrt(Math.max(0, rr * rr - half * half)) * (large === sweep ? -1 : 1);
  const cx = (x0 + x1) / 2 + (off * dy) / half, cy = (y0 + y1) / 2 - (off * dx) / half;
  const a0 = Math.atan2(y0 - cy, x0 - cx);
  let da = Math.atan2(y1 - cy, x1 - cx) - a0;
  if (sweep && da < 0) da += 2 * Math.PI;
  if (!sweep && da > 0) da -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(da) / (Math.PI / 12)));
  const out: [number, number][] = [];
  for (let i = 1; i < n; i++) out.push([cx + rr * Math.cos(a0 + (da * i) / n), cy + rr * Math.sin(a0 + (da * i) / n)]);
  out.push([x1, y1]);
  return out;
}

/**
 * Every stroked line of one layer drawing (gerber-to-svg output), one stroke per pen-down, arcs followed round.
 * Knock-outs inside the `<mask>` (the solder-mask openings a CAM tool clips the legend to) and filled shapes are
 * left out: lettering is drawn with a round pen.
 */
export function strokesFromSvg(svg: string | null | undefined): SilkStroke[] {
  return pathsOf(svg)
    .filter((p) => p.stroked)
    .flatMap((p) => p.lines.map((pts) => ({ pts, width: p.width })));
}

/**
 * Every line one layer drawing draws, of any kind — pen strokes, the outlines of filled shapes, and the hairlines
 * (stroke width 0) pcb-stackup draws an outline layer with — one per pen-down, arcs followed round. For the board's
 * edge (src/lib/board/board-edge.ts); the lettering reader keeps to `strokesFromSvg`.
 */
export function linesFromSvg(svg: string | null | undefined): [number, number][][] {
  return pathsOf(svg, false, true).flatMap((p) => p.lines);
}

type DrawnPath = { lines: [number, number][][]; stroked: boolean; width: number };

/**
 * Every path of the artwork (the `<defs>` with the mask knock-outs left out), in mm: its pen-downs, arcs followed
 * round, and whether it is a stroked line (`fill="none"`, a pen width) or a filled shape (a Gerber region).
 * `clear`: the knock-outs instead — what clear polarity (%LPC) cuts out of the artwork, such as the holes of filled
 * letters a CAM tool draws as dark outlines with the counters cleared afterwards.
 */
function pathsOf(svg: string | null | undefined, clear = false, hairlines = false): DrawnPath[] {
  if (!svg) return [];
  const unit = (/<svg[^>]*\swidth="[\d.]+in"/.test(svg.slice(0, 800)) ? 25.4 : 1) / 1000;
  const end = svg.indexOf("</defs>");
  const body = !clear ? (end >= 0 ? svg.slice(end) : svg) : end >= 0 ? [...svg.slice(0, end).matchAll(/<mask\b[\s\S]*?<\/mask>/g)].map((m) => m[0]).join("") : "";
  const out: DrawnPath[] = [];
  const token = new RegExp(String.raw`[MLAZmlaz]|${NUM}`, "g");
  for (const m of body.matchAll(/<path\b[^>]*>/g)) {
    const tag = m[0];
    const stroked = /\sfill="none"/.test(tag);
    const width = Number(tag.match(new RegExp(String.raw`\sstroke-width="(${NUM})"`))?.[1] ?? 0) * unit;
    const d = tag.match(/\sd="([^"]*)"/)?.[1];
    if (!d || (stroked && !(width > 0) && !hairlines)) continue;
    const lines: [number, number][][] = [];
    const t = d.match(token) ?? [];
    let cur: [number, number][] = [];
    let cmd = "M";
    let i = 0;
    const flush = () => {
      if (cur.length && cur.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) lines.push(cur);
      cur = [];
    };
    while (i < t.length) {
      const c = t[i];
      if (/^[A-Za-z]$/.test(c)) {
        cmd = c.toUpperCase();
        i++;
        if (cmd === "Z" && cur.length > 1) cur.push([cur[0][0], cur[0][1]]);
        continue;
      }
      if (cmd === "M") {
        flush();
        cur = [[Number(t[i]) * unit, Number(t[i + 1]) * unit]];
        i += 2;
        cmd = "L";
      } else if (cmd === "A") {
        const last = cur.at(-1);
        const [rx, ry, , large, sweep, x, y] = t.slice(i, i + 7).map(Number);
        i += 7;
        if (last) cur.push(...arcPoints(last[0], last[1], rx * unit, ry * unit, large === 1, sweep === 1, x * unit, y * unit));
      } else if (cmd === "L") {
        cur.push([Number(t[i]) * unit, Number(t[i + 1]) * unit]);
        i += 2;
      } else i++;
    }
    flush();
    if (lines.length) out.push({ lines, stroked, width });
  }
  return out;
}

// ───────────────────────────── Strokes that touch: one drawn thing ─────────────────────────────

/**
 * Strokes that touch each other: a letter, or a part's outline. `filled`: the centre lines of a filled letter
 * (`filledLetters`), which is lettering or nothing — never a part's outline.
 */
type Comp = { strokes: SilkStroke[]; x0: number; y0: number; x1: number; y1: number; pen: number; filled?: boolean };

function segmentGap(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  if (side(ax, ay, bx, by, cx, cy) !== side(ax, ay, bx, by, dx, dy) && side(cx, cy, dx, dy, ax, ay) !== side(cx, cy, dx, dy, bx, by)) return 0;
  return Math.min(pointToSegment(ax, ay, cx, cy, dx, dy), pointToSegment(bx, by, cx, cy, dx, dy), pointToSegment(cx, cy, ax, ay, bx, by), pointToSegment(dx, dy, ax, ay, bx, by));
}

function pointToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax, vy = by - ay;
  const l = vx * vx + vy * vy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l)) : 0;
  return Math.hypot(px - ax - t * vx, py - ay - t * vy);
}

/** Two strokes belong together when their centre lines meet (a CAD font joins its strokes exactly), mm. */
const TOUCH = 0.02;

/**
 * A stroke that runs most of the way round one circle (over 200°): a round part's outline (a radial capacitor's can,
 * a buzzer). Designers stop it where it would cross the outline of the part beside it, so it often touches that
 * outline; it stays a thing of its own all the same.
 */
function isRoundStroke(s: SilkStroke): boolean {
  const n = s.pts.length;
  if (n < 8) return false;
  // The circle through three points a third of the way apart (a closed circle ends where it began).
  const [a, b, c] = [s.pts[0], s.pts[Math.floor(n / 3)], s.pts[Math.floor((2 * n) / 3)]];
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return false;
  const sq = (p: [number, number]) => p[0] * p[0] + p[1] * p[1];
  const cx = (sq(a) * (b[1] - c[1]) + sq(b) * (c[1] - a[1]) + sq(c) * (a[1] - b[1])) / d;
  const cy = (sq(a) * (c[0] - b[0]) + sq(b) * (a[0] - c[0]) + sq(c) * (b[0] - a[0])) / d;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  if (!(r >= 0.5) || s.pts.some(([x, y]) => Math.abs(Math.hypot(x - cx, y - cy) - r) > 0.04 * r)) return false;
  let swept = 0;
  for (let k = 1; k < n; k++) {
    let da = Math.atan2(s.pts[k][1] - cy, s.pts[k][0] - cx) - Math.atan2(s.pts[k - 1][1] - cy, s.pts[k - 1][0] - cx);
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    swept += da;
  }
  return Math.abs(swept) >= (200 * Math.PI) / 180;
}

function components(strokes: SilkStroke[]): Comp[] {
  const round = strokes.map(isRoundStroke);
  const parent = strokes.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const grid = new Map<number, number[]>();
  const segs: number[] = [];
  strokes.forEach((s, si) => {
    for (let k = 0; k < Math.max(1, s.pts.length - 1); k++) {
      const a = s.pts[k], b = s.pts[Math.min(k + 1, s.pts.length - 1)];
      const id = segs.length / 5;
      segs.push(si, a[0], a[1], b[0], b[1]);
      const gx0 = Math.floor(Math.min(a[0], b[0]) - TOUCH), gx1 = Math.floor(Math.max(a[0], b[0]) + TOUCH);
      const gy0 = Math.floor(Math.min(a[1], b[1]) - TOUCH), gy1 = Math.floor(Math.max(a[1], b[1]) + TOUCH);
      for (let gx = gx0; gx <= gx1; gx++)
        for (let gy = gy0; gy <= gy1; gy++) {
          const key = gx * 100003 + gy;
          const l = grid.get(key);
          if (l) l.push(id);
          else grid.set(key, [id]);
        }
    }
  });
  for (const l of grid.values())
    for (let i = 0; i < l.length; i++)
      for (let j = i + 1; j < l.length; j++) {
        const p = l[i] * 5, q = l[j] * 5;
        const r1 = find(segs[p]), r2 = find(segs[q]);
        // One pen draws a whole letter: a line of another pen that crosses it (an outline) stays a thing of its own.
        if (r1 !== r2 && strokes[segs[p]].width === strokes[segs[q]].width && round[segs[p]] === round[segs[q]] && segmentGap(segs[p + 1], segs[p + 2], segs[p + 3], segs[p + 4], segs[q + 1], segs[q + 2], segs[q + 3], segs[q + 4]) <= TOUCH) parent[r1] = r2;
      }
  const by = new Map<number, Comp>();
  strokes.forEach((s, i) => {
    const r = find(i);
    let c = by.get(r);
    if (!c) by.set(r, (c = { strokes: [], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, pen: s.width }));
    c.strokes.push(s);
    for (const [x, y] of s.pts) {
      if (x < c.x0) c.x0 = x;
      if (y < c.y0) c.y0 = y;
      if (x > c.x1) c.x1 = x;
      if (y > c.y1) c.y1 = y;
    }
  });
  return [...by.values()];
}

// ───────────────────────────── Filled lettering: back to centre lines ─────────────────────────────

/**
 * Lettering in a TrueType font (Altium's "TrueType" text, KiCad 7's fonts) comes out of the CAM tool as filled
 * regions, one outline per letter, not as pen strokes. Each letter is drawn on a fine grid and thinned down to its
 * centre line (Zhang–Suen); the centre lines are then a letter like any stroke font's, and are read the same way.
 */

/** All filled letters share one made-up pen: the words they make are told apart by height and spacing alone. */
const FILLED_PEN = -1;
/** The grid: this many cells across the letter's stroke width, at least this fine and at most this coarse, mm. */
const CELLS_PER_STROKE = 8, CELL_MIN = 0.004, CELL_MAX = 0.05;
/** Filled shapes that overlap are drawn together; a group larger than this many cells is artwork, not a letter. */
const FILL_CELLS_MAX = 1_500_000;

type Fill = { rings: [number, number][][]; x0: number; y0: number; x1: number; y1: number };

function fillOf(rings: [number, number][][]): Fill {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings)
    for (const [x, y] of r) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  return { rings, x0, y0, x1, y1 };
}

/**
 * The stroke width of filled lettering, from area and outline length (a long thin shape: area ≈ length × width).
 * Counters cut out by knock-outs take their area off and add their outline.
 */
function strokeWidthOf(fills: Fill[], cuts: Fill[]): number {
  let area = 0, edge = 0;
  for (const [list, sign] of [[fills, 1], [cuts, -1]] as const)
    for (const f of list) {
      let a = 0;
      for (const r of f.rings)
        for (let k = 0; k < r.length; k++) {
          const [ax, ay] = r[k], [bx, by] = r[(k + 1) % r.length];
          a += ax * by - bx * ay;
          edge += Math.hypot(bx - ax, by - ay);
        }
      area += (sign * Math.abs(a)) / 2;
    }
  return edge > 0 && area > 0 ? (2 * area) / edge : 0;
}

/** Sets (`value` 1) or clears (0) the cells of a grid whose middles lie inside a shape, even–odd. */
function paint(img: Uint8Array, w: number, h: number, x0: number, y0: number, cell: number, f: Fill, value: 0 | 1): void {
  for (let j = Math.max(0, Math.floor((f.y0 - y0) / cell)); j < h; j++) {
    const y = y0 + (j + 0.5) * cell;
    if (y > f.y1) break;
    const xs: number[] = [];
    for (const r of f.rings)
      for (let k = 0; k < r.length; k++) {
        const [ax, ay] = r[k], [bx, by] = r[(k + 1) % r.length];
        if (ay <= y !== by <= y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let i = Math.max(0, Math.ceil((xs[k] - x0) / cell - 0.5)); i < w && x0 + (i + 0.5) * cell <= xs[k + 1]; i++) img[j * w + i] = value;
  }
}

/** Zhang–Suen thinning, in place: what is left is one cell wide and joined where the shape was. */
function thin(img: Uint8Array, w: number, h: number): void {
  const at = (i: number, j: number) => (i >= 0 && j >= 0 && i < w && j < h ? img[j * w + i] : 0);
  const gone: number[] = [];
  for (let changed = true; changed; ) {
    changed = false;
    for (const pass of [0, 1]) {
      gone.length = 0;
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          if (!img[j * w + i]) continue;
          // Neighbours clockwise from north: p2 … p9.
          const p = [at(i, j + 1), at(i + 1, j + 1), at(i + 1, j), at(i + 1, j - 1), at(i, j - 1), at(i - 1, j - 1), at(i - 1, j), at(i - 1, j + 1)];
          const b = p.reduce((s, v) => s + v, 0);
          if (b < 2 || b > 6) continue;
          let a = 0;
          for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) a++;
          if (a !== 1) continue;
          if (pass === 0 ? p[0] * p[2] * p[4] || p[2] * p[4] * p[6] : p[0] * p[2] * p[6] || p[0] * p[4] * p[6]) continue;
          gone.push(j * w + i);
        }
      for (const k of gone) img[k] = 0;
      if (gone.length) changed = true;
    }
  }
}

/** Distance of point k from the chord a–b (Douglas–Peucker). */
function simplify(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length <= 2) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
  let far = -1, at = 0;
  for (let k = 1; k < pts.length - 1; k++) {
    const d = pointToSegment(pts[k][0], pts[k][1], ax, ay, bx, by);
    if (d > far) [far, at] = [d, k];
  }
  if (far <= tol) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}

/**
 * The centre lines of one thinned shape as polylines, in cell units. Neighbours are the four sides, and a corner only
 * where neither side cell beside it is set (else a stair step would close a little triangle). A branch shorter than
 * `spur` cells that ends in the open is a stub the thinning leaves at a corner and is dropped.
 */
function traceCells(cells: Set<number>, w: number, spur: number): [number, number][][] {
  const has = (i: number, j: number) => i >= 0 && j >= 0 && i < w && cells.has(j * w + i);
  const nbrs = (k: number): number[] => {
    const i = k % w, j = (k - i) / w;
    const out: number[] = [];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (has(i + di, j + dj)) out.push((j + dj) * w + i + di);
    for (const [di, dj] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) if (has(i + di, j + dj) && !has(i + di, j) && !has(i, j + dj)) out.push((j + dj) * w + i + di);
    return out;
  };
  const chains = (): number[][] => {
    const seen = new Set<string>();
    const edge = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
    const out: number[][] = [];
    const walk = (from: number, to: number) => {
      const chain = [from, to];
      seen.add(edge(from, to));
      let [prev, cur] = [from, to];
      for (;;) {
        const n = nbrs(cur);
        if (n.length !== 2) break;
        const next = n[0] === prev ? n[1] : n[0];
        if (seen.has(edge(cur, next))) break;
        seen.add(edge(cur, next));
        chain.push(next);
        [prev, cur] = [cur, next];
      }
      out.push(chain);
    };
    for (const k of cells) {
      const n = nbrs(k);
      if (n.length === 0) out.push([k]);
      else if (n.length !== 2) for (const m of n) if (!seen.has(edge(k, m))) walk(k, m);
    }
    // Closed loops with no end or branch (an O).
    for (const k of cells) for (const m of nbrs(k)) if (!seen.has(edge(k, m))) walk(k, m);
    return out;
  };
  // Stubs off a branch point, shortest first, until none is left.
  for (let pruned = true; pruned; ) {
    pruned = false;
    for (const c of chains()) {
      const [a, b] = [nbrs(c[0]).length, nbrs(c[c.length - 1]).length];
      if (c.length - 1 >= spur || !((a === 1 && b >= 3) || (b === 1 && a >= 3))) continue;
      for (const k of a === 1 ? c.slice(0, -1) : c.slice(1)) cells.delete(k);
      pruned = true;
    }
  }
  return chains().map((c) => c.map((k) => [k % w, Math.floor(k / w)] as [number, number]));
}

/**
 * The letters of a filled grid (1 = ink; row 0 at the bottom), each as its centre lines in cell units and the box a
 * pen of its own stroke width would have run in: the filled extent less half a stroke all round. Measured on the
 * filled shape, because a centre line stops short of a pointed top (the apex of an A or a 4) and would make the
 * letter look shorter than its neighbours. The letter's stroke is its area over its centre line's length. Clears the
 * grid. Also what scripts/truetype-glyphs.ts measures a TrueType font's letters with.
 */
export function lettersInGrid(img: Uint8Array, w: number, h: number): { lines: [number, number][][]; x0: number; y0: number; x1: number; y1: number }[] {
  const label = new Int32Array(w * h).fill(-1);
  const boxes: number[][] = [];
  const area: number[] = [];
  for (let start = 0; start < img.length; start++) {
    if (!img[start] || label[start] >= 0) continue;
    const id = boxes.length;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    boxes.push(box);
    area.push(0);
    const stack = [start];
    label[start] = id;
    while (stack.length) {
      const k = stack.pop()!;
      const i = k % w, j = (k - i) / w;
      area[id]++;
      box[0] = Math.min(box[0], i);
      box[1] = Math.min(box[1], j);
      box[2] = Math.max(box[2], i);
      box[3] = Math.max(box[3], j);
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
          const n = nj * w + ni;
          if (img[n] && label[n] < 0) {
            label[n] = id;
            stack.push(n);
          }
        }
    }
  }
  thin(img, w, h);
  const skeletons = boxes.map(() => new Set<number>());
  for (let k = 0; k < img.length; k++) if (img[k]) skeletons[label[k]].add(k);
  img.fill(0);
  const out: { lines: [number, number][][]; x0: number; y0: number; x1: number; y1: number }[] = [];
  boxes.forEach(([i0, j0, i1, j1], id) => {
    const cells = skeletons[id];
    if (!cells.size) return;
    const pen = area[id] / cells.size;
    // Stubs shorter than about half a stroke width go (what thinning leaves at a square corner; the stem of a 4
    // below its bar is longer); bends are kept to a sixth of one. Both scale with the drawing.
    const lines = traceCells(cells, w, Math.max(2, 0.6 * pen)).map((line) => simplify(line, Math.max(0.5, pen / 6)));
    if (!lines.length) return;
    // Cell i covers i … i + 1; its centre line point sits at i + 0.5.
    const inset = (lo: number, hi: number): [number, number] => (hi + 1 - lo > pen ? [lo + pen / 2, hi + 1 - pen / 2] : [(lo + hi + 1) / 2, (lo + hi + 1) / 2]);
    const [x0, x1] = inset(i0, i1), [y0, y1] = inset(j0, j1);
    out.push({ lines: lines.map((l) => l.map(([i, j]) => [i, j] as [number, number])), x0: x0 - 0.5, y0: y0 - 0.5, x1: x1 - 0.5, y1: y1 - 0.5 });
  });
  return out;
}

/** Filled shapes of a drawing that are glyph-sized, as letter-like things made of their centre lines. */
function filledLetters(paths: DrawnPath[], clears: DrawnPath[] = []): Comp[] {
  const fills = paths.filter((p) => !p.stroked).map((p) => fillOf(p.lines));
  const knockouts = clears.filter((p) => !p.stroked).map((p) => fillOf(p.lines));
  // Shapes whose extents overlap are drawn together (a letter in pieces, or two letters set tight).
  const parent = fills.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const grid = new Map<string, number[]>();
  fills.forEach((f, i) => {
    if (f.x1 - f.x0 > 4 * MAX_HEIGHT || f.y1 - f.y0 > 4 * MAX_HEIGHT) return;
    for (let gx = Math.floor(f.x0); gx <= Math.floor(f.x1); gx++)
      for (let gy = Math.floor(f.y0); gy <= Math.floor(f.y1); gy++) {
        const key = `${gx},${gy}`;
        for (const o of grid.get(key) ?? []) {
          const g = fills[o];
          if (f.x0 <= g.x1 && g.x0 <= f.x1 && f.y0 <= g.y1 && g.y0 <= f.y1) parent[find(i)] = find(o);
        }
        const list = grid.get(key);
        if (list) list.push(i);
        else grid.set(key, [i]);
      }
  });
  const groups = new Map<number, Fill[]>();
  fills.forEach((f, i) => {
    if (f.x1 - f.x0 > 4 * MAX_HEIGHT || f.y1 - f.y0 > 4 * MAX_HEIGHT) return;
    const r = find(i);
    const list = groups.get(r);
    if (list) list.push(f);
    else groups.set(r, [f]);
  });

  const out: Comp[] = [];
  for (const group of groups.values()) {
    const [gx0, gy0] = [Math.min(...group.map((f) => f.x0)), Math.min(...group.map((f) => f.y0))];
    const [gx1, gy1] = [Math.max(...group.map((f) => f.x1)), Math.max(...group.map((f) => f.y1))];
    const cuts = knockouts.filter((f) => f.x0 >= gx0 && f.x1 <= gx1 && f.y0 >= gy0 && f.y1 <= gy1);
    const stroke = strokeWidthOf(group, cuts);
    if (!(stroke > 0)) continue;
    const cell = Math.min(CELL_MAX, Math.max(CELL_MIN, stroke / CELLS_PER_STROKE));
    const x0 = gx0 - cell, y0 = gy0 - cell;
    const w = Math.ceil((gx1 - x0) / cell) + 2, h = Math.ceil((gy1 - y0) / cell) + 2;
    if (w * h > FILL_CELLS_MAX) continue;
    // Each shape even–odd (a letter's hole is part of its outline), the shapes together; then what clear polarity
    // cuts out of them (counters drawn as knock-outs).
    const img = new Uint8Array(w * h);
    for (const f of group) paint(img, w, h, x0, y0, cell, f, 1);
    for (const f of knockouts) if (f.x0 < x0 + w * cell && f.x1 > x0 && f.y0 < y0 + h * cell && f.y1 > y0) paint(img, w, h, x0, y0, cell, f, 0);
    for (const l of lettersInGrid(img, w, h)) {
      const strokes: SilkStroke[] = l.lines.map((line) => {
        const pts = line.map(([i, j]) => [x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell] as [number, number]);
        return { pts: pts.length === 1 ? [pts[0], pts[0]] : pts, width: FILLED_PEN };
      });
      const at = (n: number, from: number) => from + (n + 0.5) * cell;
      const c: Comp = { strokes, x0: at(l.x0, x0), y0: at(l.y0, y0), x1: at(l.x1, x0), y1: at(l.y1, y0), pen: FILLED_PEN, filled: true };
      if (Math.max(c.x1 - c.x0, c.y1 - c.y0) <= 1.4 * MAX_HEIGHT) out.push(c);
    }
  }
  return out;
}

// ───────────────────────────── Glyph shapes and how alike two are ─────────────────────────────

/**
 * A glyph on a unit square: v runs from the baseline (0) to the capital height (1), u across the glyph's own width
 * (so a wide and a narrow cut of the same font compare alike). `dt` is how far each point of a grid over the square
 * is from the glyph's lines: comparing a glyph with a template is then two table look-ups per point.
 */
type Shape = { u: Float32Array; v: Float32Array; dt: Float32Array };

/** The grid: 1/32 of the square apart, a margin round it, and the same either way up so a turned glyph reads off it too. */
const CELL = 0.03125;
const NU = 49, NV = 53;
const U0 = -0.25, V0 = -0.3125;
/** A glyph narrower than this share of its height (I, 1) is not stretched to the full square. */
const NARROW = 0.4;
/** A glyph's lines are compared at points this far apart along them. */
const STEP = 0.05;

function shapeOf(lines: [number, number][][]): Shape {
  const us: number[] = [], vs: number[] = [];
  for (const line of lines) {
    us.push(line[0][0]);
    vs.push(line[0][1]);
    let carry = 0;
    for (let k = 1; k < line.length; k++) {
      const [ax, ay] = line[k - 1], [bx, by] = line[k];
      const len = Math.hypot(bx - ax, by - ay);
      let at = STEP - carry;
      while (at <= len) {
        us.push(ax + ((bx - ax) * at) / len);
        vs.push(ay + ((by - ay) * at) / len);
        at += STEP;
      }
      carry = len - (at - STEP);
    }
    const end = line[line.length - 1];
    us.push(end[0]);
    vs.push(end[1]);
  }
  const dt = new Float32Array(NU * NV);
  for (let j = 0; j < NV; j++)
    for (let i = 0; i < NU; i++) {
      const pu = U0 + i * CELL, pv = V0 + j * CELL;
      let best = Infinity;
      for (const line of lines)
        for (let k = 0; k < Math.max(1, line.length - 1); k++) {
          const a = line[k], b = line[Math.min(k + 1, line.length - 1)];
          const d = pointToSegment(pu, pv, a[0], a[1], b[0], b[1]);
          if (d < best) best = d;
        }
      dt[j * NU + i] = best;
    }
  return { u: Float32Array.from(us), v: Float32Array.from(vs), dt };
}

/** Distance from (u, v) to the shape's lines, read off its grid. */
function distanceAt(dt: Float32Array, u: number, v: number): number {
  const fu = Math.max(0, Math.min(NU - 1.001, (u - U0) / CELL)), fv = Math.max(0, Math.min(NV - 1.001, (v - V0) / CELL));
  const i = Math.floor(fu), j = Math.floor(fv);
  const tu = fu - i, tv = fv - j;
  const o = j * NU + i;
  return (dt[o] * (1 - tu) + dt[o + 1] * tu) * (1 - tv) + (dt[o + NU] * (1 - tu) + dt[o + NU + 1] * tu) * tv;
}

/** Puts a glyph's lines on the unit square: `width` and `height` are the glyph's and the text line's, in the lines' units. */
function onSquare(lines: [number, number][][], cx: number, width: number, base: number, height: number): [number, number][][] {
  const wide = Math.max(width, NARROW * height);
  return lines.map((line) => line.map(([x, y]) => [(x - cx) / wide + 0.5, (y - base) / height] as [number, number]));
}

/** `filled`: a TrueType letter's shape, compared with filled letters only. */
type Template = { ch: number; shape: Shape; filled: boolean };

/** Marks are told by their place beside a word (`markAt`), never by their shape: a dash is any short line. */
const MARKS = new Set(["+", "-", "_", "."]);

const CHARS: string[] = [...new Set(SILK_GLYPHS.map((g) => g.ch))];

/** The fonts' shapes on the unit square, worked out once, the first time something is read. */
let templateCache: Template[] | null = null;
function templates(): Template[] {
  if (templateCache) return templateCache;
  templateCache = [...SILK_GLYPHS.map((g) => ({ g, filled: false })), ...TRUETYPE_GLYPHS.map((g) => ({ g, filled: true }))].map(({ g, filled }) => {
    const lines = g.d.split("|").map((line) => line.split(" ").map((p) => p.split(",").map(Number) as [number, number]));
    let x0 = Infinity, x1 = -Infinity;
    for (const line of lines) for (const [x] of line) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
    }
    return { ch: CHARS.indexOf(g.ch), shape: shapeOf(onSquare(lines, (x0 + x1) / 2, x1 - x0, 0, 100)), filled };
  });
  return templateCache;
}

/**
 * How unlike each character a glyph is (0 = the same lines), the glyph read upright (`turned` false) or upside down,
 * and from the copper side (`mirrored`). Root mean square of the distances both ways, so a missing or an extra
 * stroke (F against E, P against R) counts for more than a slightly different curve. A `filled` letter (TrueType)
 * is compared with the TrueType shapes as well as the stroke fonts'.
 */
function unlikeness(g: Shape, turned: boolean, mirrored: boolean, filled: boolean): Float32Array {
  const out = new Float32Array(CHARS.length).fill(Infinity);
  for (const t of templates()) {
    if (MARKS.has(CHARS[t.ch]) || (t.filled && !filled)) continue;
    const cost = between(g, t.shape, turned !== mirrored, turned);
    if (cost < out[t.ch]) out[t.ch] = cost;
  }
  return out;
}

function between(g: Shape, t: Shape, flipU: boolean, flipV: boolean): number {
  let a = 0;
  const n = g.u.length;
  for (let k = 0; k < n; k++) {
    const d = distanceAt(t.dt, flipU ? 1 - g.u[k] : g.u[k], flipV ? 1 - g.v[k] : g.v[k]);
    a += d * d;
  }
  let b = 0;
  const m = t.u.length;
  for (let k = 0; k < m; k++) {
    const d = distanceAt(g.dt, flipU ? 1 - t.u[k] : t.u[k], flipV ? 1 - t.v[k] : t.v[k]);
    b += d * d;
  }
  return Math.sqrt((a / n + b / m) / 2);
}

// ───────────────────────────── Lines of lettering ─────────────────────────────

/** Lettering is looked for along x (frame 0) and along y (frame 90: the board turned so that text reads along x). */
type Frame = 0 | 90;
type Box = { comp: Comp; x0: number; y0: number; x1: number; y1: number; mark?: boolean };
type Line = {
  frame: Frame;
  /** Left to right in the frame. */
  boxes: Box[];
  base: number;
  height: number;
  /** Small letters after a capital ("Pin"): lettering, but not what this reader reads. */
  lower?: boolean;
};

const inFrame = (f: Frame, x: number, y: number): [number, number] => (f === 0 ? [x, y] : [y, -x]);
const boxIn = (f: Frame, c: Comp): Box => (f === 0 ? { comp: c, x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 } : { comp: c, x0: c.y0, y0: -c.x1, x1: c.y1, y1: -c.x0 });

/** Silkscreen lettering is 0.5 – 5 mm tall; anything else is not looked at as a glyph. */
const MIN_HEIGHT = 0.35, MAX_HEIGHT = 6;
/** Widest gap between two letters of one word, as a share of the letter height. */
const LETTER_GAP = 0.75;
const samePen = (a: Comp, b: Comp) => Math.abs(a.pen - b.pen) < 1e-6;

/**
 * Glyph-sized things standing on one baseline, the same height and pen, a letter space apart: one word each.
 * Marks (+ - . _) are too small to stand in that row; they join the word they sit beside, and bridge two words
 * they sit between ("3" "." "3V").
 */
function linesIn(frame: Frame, comps: Comp[]): Line[] {
  const boxes = comps.map((c) => boxIn(frame, c));
  const tall = boxes
    .filter((b) => {
      const h = b.y1 - b.y0;
      return h >= MIN_HEIGHT && h <= MAX_HEIGHT && b.x1 - b.x0 <= 1.4 * h;
    })
    .sort((a, b) => a.y0 - b.y0);
  const parent = tall.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < tall.length; i++) {
    const a = tall[i];
    const h = a.y1 - a.y0;
    const tol = 0.08 * h + 0.02;
    for (let j = i + 1; j < tall.length && tall[j].y0 - a.y0 <= tol; j++) {
      const b = tall[j];
      if (!samePen(a.comp, b.comp) || Math.abs(b.y1 - b.y0 - h) > tol) continue;
      const gap = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
      if (gap >= -0.15 * h && gap <= LETTER_GAP * h) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, Box[]>();
  tall.forEach((b, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(b);
    else groups.set(r, [b]);
  });
  const median = (v: number[]) => v.sort((p, q) => p - q)[v.length >> 1];
  const lines: Line[] = [...groups.values()].map((group) => {
    group.sort((p, q) => p.x0 - q.x0);
    const base = median(group.map((b) => b.y0));
    return { frame, boxes: group, base, height: median(group.map((b) => b.y1)) - base };
  });

  // Small letters: a clearly taller glyph of the same pen stands a letter space away, on exactly the same baseline
  // (a capital, a d) or hanging from exactly the same top line (a p). Exactly, because a small designator beside a
  // large one ("L3" next to "E1") is placed by hand and sits a little off.
  // Only glyphs whose foot or head is level with the line's can be that neighbour: they are looked up by height on
  // the board, not searched for among every glyph of the drawing.
  const byTop = [...tall].sort((p, q) => p.y1 - q.y1);
  const within = (sorted: Box[], at: (b: Box) => number, lo: number, hi: number): Box[] => {
    let [a, b] = [0, sorted.length];
    while (a < b) {
      const mid = (a + b) >> 1;
      if (at(sorted[mid]) < lo) a = mid + 1;
      else b = mid;
    }
    const out: Box[] = [];
    for (let k = a; k < sorted.length && at(sorted[k]) <= hi; k++) out.push(sorted[k]);
    return out;
  };
  for (const line of lines) {
    const first = line.boxes[0], last = line.boxes[line.boxes.length - 1];
    // "Level" is at most 3 % of a glyph twice the line's height.
    const reach = 0.06 * line.height + 0.01;
    const taller = (t: Box) => {
      const h = t.y1 - t.y0;
      const level = 0.03 * h + 0.01;
      if (h < 1.2 * line.height || h > 2 * line.height || !samePen(t.comp, first.comp)) return false;
      if (Math.abs(t.y0 - line.base) > level && Math.abs(t.y1 - line.base - line.height) > level) return false;
      const gap = Math.max(first.x0, t.x0) - Math.min(last.x1, t.x1);
      return gap >= -0.15 * h && gap <= LETTER_GAP * h;
    };
    line.lower = within(tall, (t) => t.y0, line.base - reach, line.base + reach).some(taller) || within(byTop, (t) => t.y1, line.base + line.height - reach, line.base + line.height + reach).some(taller);
  }

  // Marks: small, inside the band of a word, a letter space from it.
  const words = lines.filter((l) => l.boxes.length >= 2 && !l.lower);
  const letters = new Set(words.flatMap((l) => l.boxes.map((b) => b.comp)));
  const small = boxes.filter((b) => !letters.has(b.comp) && Math.max(b.x1 - b.x0, b.y1 - b.y0) <= MAX_HEIGHT);
  const joined = words.map((_, i) => i);
  const top = (i: number): number => {
    while (joined[i] !== i) i = joined[i] = joined[joined[i]];
    return i;
  };
  const marksOf = new Map<number, Box[]>();
  for (const m of small) {
    const beside: number[] = [];
    words.forEach((line, i) => {
      const h = line.height;
      if (m.y1 - m.y0 > 0.75 * h || m.x1 - m.x0 > 0.95 * h || !samePen(m.comp, line.boxes[0].comp)) return;
      if (m.y0 < line.base - 0.25 * h || m.y1 > line.base + 1.15 * h) return;
      const gap = Math.max(line.boxes[0].x0, m.x0) - Math.min(line.boxes[line.boxes.length - 1].x1, m.x1);
      if (gap <= LETTER_GAP * h) beside.push(i);
    });
    if (!beside.length || beside.length > 2) continue;
    if (beside.length === 2) {
      const a = words[beside[0]], b = words[beside[1]];
      if (Math.abs(a.base - b.base) > 0.08 * a.height + 0.02 || Math.abs(a.height - b.height) > 0.08 * a.height + 0.02) continue;
      joined[top(beside[0])] = top(beside[1]);
    }
    const list = marksOf.get(beside[0]);
    if (list) list.push({ ...m, mark: true });
    else marksOf.set(beside[0], [{ ...m, mark: true }]);
  }
  const merged = new Map<number, Line>();
  words.forEach((line, i) => {
    const r = top(i);
    const into = merged.get(r);
    if (!into) merged.set(r, { ...line, boxes: [...line.boxes, ...(marksOf.get(i) ?? [])] });
    else into.boxes.push(...line.boxes, ...(marksOf.get(i) ?? []));
  });
  for (const line of merged.values()) line.boxes.sort((p, q) => p.x0 - q.x0);
  return [...merged.values(), ...lines.filter((l) => l.boxes.length < 2 || l.lower)];
}

// ───────────────────────────── Reading a word ─────────────────────────────

const DESIGNATOR = /^[A-Z]{1,3}[0-9]{1,4}$/;

type Spelling = {
  text: string;
  /** What the strokes alone say, character by character. */
  raw: string;
  /** Mean unlikeness of the glyphs to the characters of `text`, and the worst one. */
  cost: number;
  worst: number;
  how: "lexicon" | "pattern" | "raw";
  /** What the two reading directions are compared by: the cost, less what the kind of word is worth. */
  rank: number;
};

/**
 * A spelling and the drawn things its characters are, in reading order. `fallbacks` are what else the row could
 * say, best first: other lexicon words, then the reading without a lexicon.
 */
type Reading = Spelling & { boxes: Box[]; fallbacks: Spelling[]; costs?: Float32Array[] };

/** A glyph may be read as a lexicon word's character when it is no more unlike it than this … */
const LEXICON_MAX = 0.1;
/**
 * … and not much further from it than from the character it looks most like: a glyph that matches a known font
 * exactly (a clear 5) is not bent into a 6 because the BoM has an R26; a glyph of an unknown font gets more room.
 */
const lexiconSlack = (best: number) => Math.max(0.012, Math.min(0.035, 0.7 * best));
/**
 * What being in the lexicon is worth when the two directions of a word are compared: enough to beat an equally good
 * reading that is not, never enough to beat a clearly better one (C60 upside down is not the BoM's O90).
 */
const LEXICON_BONUS = 0.012;

/**
 * What a kind of word costs, so that look-alikes (0 / O / D, 1 / I, 5 / S, 8 / B, 2 / Z) fall the way silkscreen
 * text is written: a designator (C10) before a plain word or number (BOARD, 100), before a value (3V3, 12V), before
 * a jumble (C1O, B0ARD). Small against the cost of a wrong character: it only settles what the strokes leave open.
 */
function kindCost(text: string): number {
  if (/^[A-Z]{1,2}[0-9]{1,4}$/.test(text)) return 0;
  const plain = text.replace(/[^A-Z0-9]/g, "");
  if (/^[A-Z]*$/.test(plain) || /^[0-9]*$/.test(plain)) return 0.01;
  let changes = 0;
  for (let i = 1; i < plain.length; i++) if (plain[i] <= "9" !== plain[i - 1] <= "9") changes++;
  return 0.02 + 0.015 * (changes - 1);
}

/**
 * What a row of glyphs says, best first: the lexicon words its strokes support, then the reading without a lexicon
 * (always there, always last). `costs[i][k]` is how unlike glyph i is to character k.
 */
function readWord(costs: Float32Array[], lexicon: Map<number, string[]>): Spelling[] {
  const n = costs.length;
  const best = costs.map((c) => {
    let k = 0;
    for (let i = 1; i < c.length; i++) if (c[i] < c[k]) k = i;
    return k;
  });
  const raw = best.map((k) => CHARS[k]).join("");

  const fits: Spelling[] = [];
  for (const w of lexicon.get(n) ?? []) {
    let sum = 0, worst = 0, ok = true;
    for (let i = 0; i < n && ok; i++) {
      const k = CHARS.indexOf(w[i]);
      const c = k < 0 ? Infinity : costs[i][k];
      const least = costs[i][best[i]];
      if (c > LEXICON_MAX || c > least + lexiconSlack(least)) ok = false;
      sum += c;
      if (c > worst) worst = c;
    }
    if (ok) fits.push({ text: w, raw, cost: sum / n, worst, how: "lexicon", rank: sum / n - LEXICON_BONUS });
  }
  fits.sort((p, q) => p.cost - q.cost);

  // Without a lexicon: every way of swapping look-alikes that the kind of word could pay for; the cheapest wins.
  // How far a look-alike may be from the best character grows with how unsure the best is: a glyph that matches a
  // known font exactly is only swapped for a character drawn the same (O and 0).
  const options = costs.map((c, i) => {
    const least = c[best[i]];
    const reach = least + Math.min(0.036, Math.max(0.008, 0.5 * least));
    const list: number[] = [];
    if (n <= 8) for (let k = 0; k < c.length; k++) if (k !== best[i] && c[k] <= reach) list.push(k);
    return [best[i], ...list.sort((p, q) => c[p] - c[q]).slice(0, 3)];
  });
  let plain: Spelling = { text: raw, raw, cost: Infinity, worst: Infinity, how: "raw", rank: Infinity };
  const pick: number[] = [];
  const walk = (i: number, sum: number, worst: number) => {
    if (sum >= plain.rank * n) return;
    if (i === n) {
      const text = pick.map((k) => CHARS[k]).join("");
      const total = sum + kindCost(text);
      if (total < plain.rank * n) plain = { text, raw, cost: sum / n, worst, how: text === raw ? "raw" : "pattern", rank: total / n };
      return;
    }
    for (const k of options[i]) {
      pick[i] = k;
      walk(i + 1, sum + costs[i][k], Math.max(worst, costs[i][k]));
    }
  };
  walk(0, 0, 0);
  return [...fits, plain];
}

/** How a board writes its designators: prefix and number of digits ("R 3" for R016), with how many say so. */
export function designatorStyles(designators: Iterable<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of designators) {
    const m = t.match(/^([A-Z]{1,3})([0-9]{1,4})$/);
    if (m) out.set(`${m[1]} ${m[2].length}`, (out.get(`${m[1]} ${m[2].length}`) ?? 0) + 1);
  }
  return out;
}

/**
 * A row of glyphs spelt the way the board writes its designators (a style three or more of them share), when each
 * glyph may be that character by the lexicon's rule and the designator is not on the board already; the cheapest
 * such spelling. `costs` holds each glyph's unlikeness to every character, in reading order.
 */
export function spellByStyle(costs: Float32Array[], styles: Map<string, number>, taken: Set<string>): { text: string; cost: number; worst: number } | null {
  let best: { text: string; cost: number; worst: number } | null = null;
  for (const [style, count] of styles) {
    const [prefix, digits] = [style.split(" ")[0], Number(style.split(" ")[1])];
    if (count < 3 || prefix.length + digits !== costs.length) continue;
    let text = "", sum = 0, worst = 0, ok = true;
    for (let i = 0; i < costs.length && ok; i++) {
      const c = costs[i];
      let least = 0;
      for (let k = 1; k < c.length; k++) if (c[k] < c[least]) least = k;
      const ks = i < prefix.length ? [CHARS.indexOf(prefix[i])] : DIGITS;
      const k = ks.reduce((a, b) => (c[b] < c[a] ? b : a));
      if (k < 0 || !(c[k] <= LEXICON_MAX && c[k] <= c[least] + lexiconSlack(c[least]))) ok = false;
      text += CHARS[k];
      sum += c[k];
      worst = Math.max(worst, c[k]);
    }
    if (ok && !taken.has(text) && (!best || sum / costs.length < best.cost)) best = { text, cost: sum / costs.length, worst };
  }
  return best;
}

/** The characters' places among the glyph costs: the alphabet the templates know, and the digits in it. */
export const GLYPH_CHARS: readonly string[] = CHARS;
const DIGITS = [..."0123456789"].map((d) => CHARS.indexOf(d)).filter((k) => k >= 0);

export type SilkLabel = {
  /** As read, upper case ("C21", "U3", "+24V", "GND"). */
  text: string;
  /** Centre of the lettering, Gerber mm. */
  x: number;
  y: number;
  /**
   * The way the characters run, first to last, in degrees counter-clockwise seen from the top side. Bottom-side
   * lettering is given as the drawing shows it, from the top: a word read left to right on the bottom runs right to
   * left here (180).
   */
  rotation: 0 | 90 | 180 | 270;
  /**
   * Lettering set at an angle (beside a part mounted at 30° or 45°): the way its characters run, degrees
   * counter-clockwise, as `rotation` is for upright lettering — which is then the nearest quarter turn.
   */
  angle?: number;
  /** Character height, mm. */
  height: number;
  /** True for bottom-side lettering (drawn mirrored when seen from the top). */
  mirrored: boolean;
  /** 0 – 1: how closely the strokes match the characters. */
  confidence: number;
  /** Looks like a reference designator (letters then digits) or is in the lexicon. */
  designator: boolean;
};

/**
 * A part's drawn outline (box, circle, corner marks): its extent, whether the line closes on itself, whether it is a
 * circle. `edges` (x0, y0, x1, y1 of each straight piece, flat) is kept for a closed outline that is not a plain box
 * (an L-shaped relay, a box with a notch), so what lies in its extent but outside the line can be told apart.
 */
export type SilkOutline = { x0: number; y0: number; x1: number; y1: number; closed: boolean; round: boolean; strokes: number; edges?: number[] };

/** A word is taken as lettering when its glyphs are, on average, no more unlike their characters than this. */
const WORD_MAX = 0.075;
/** A word whose glyphs are this near their characters (mean and worst together) is read surely: a known font's lettering. */
const SURE_WORD = 0.024;
/**
 * A legend is taken the other way round from how its side is usually drawn (a bottom legend not mirrored, a top one
 * mirrored) only when that way reads at least this many designators surely, and this many times what the usual way does.
 */
const OTHER_WAY_MIN = 3, OTHER_WAY_TIMES = 3;
/** The fewest usual designators a legend with no 1 of its own must show before its bar is taken for its 1. */
const BAR_IS_ONE_MIN = 10;
/** Readings this close in both directions (SOMI / IWOS, 69 / 96) are settled by the way the rest of the board reads. */
const EITHER_WAY = 0.004;

type Glyph = { shape: Shape; costs: (Float32Array | undefined)[] };
type Read = { line: Line; turned: boolean; reading: Reading; other: Reading };

/**
 * What a mark beside a word is, from where it sits in the word's band and how big it is (all as shares of the letter
 * height, the word upright): a dot on the baseline, a dash at half height, a line under the word, a cross. Shape
 * matching cannot tell a dash from an underscore; their place can. Null: not a mark, the word is read without it.
 */
function markAt(low: number, high: number, wide: number, cross: boolean): string | null {
  const tall = high - low, mid = (low + high) / 2;
  if (tall <= 0.3 && wide <= 0.3) return low <= 0.2 && low >= -0.15 ? "." : null;
  if (tall <= 0.12 && wide >= 0.2) return mid >= 0.3 && mid <= 0.7 ? "-" : mid <= 0.1 ? "_" : null;
  if (cross && tall >= 0.3 && wide >= 0.3 && Math.abs(tall - wide) <= 0.3 && mid >= 0.3 && mid <= 0.7) return "+";
  return null;
}

/** Two straight strokes, one along x and one along y: a plus sign whichever way the text runs. */
function isCross(c: Comp): boolean {
  if (c.strokes.length !== 2 || c.strokes.some((s) => s.pts.length !== 2)) return false;
  const along = c.strokes.map((s) => Math.abs(s.pts[1][0] - s.pts[0][0]) > Math.abs(s.pts[1][1] - s.pts[0][1]) * 8);
  const up = c.strokes.map((s) => Math.abs(s.pts[1][1] - s.pts[0][1]) > Math.abs(s.pts[1][0] - s.pts[0][0]) * 8);
  return (along[0] && up[1]) || (along[1] && up[0]);
}

/** A mark placed by `markAt` counts as this unlike its character: about what a letter of a known font does. */
const MARK_COST = 0.012;

/** The lexicon by word length: only words as long as the glyph row can be what it says. */
function byLength(words: string[] | undefined): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const w of new Set((words ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean))) {
    const l = out.get(w.length);
    if (l) l.push(w);
    else out.set(w.length, [w]);
  }
  return out;
}

/** Reads every word of the lines both ways up and keeps the better; `mirrored` reads them from the copper side. */
function readLines(lines: Line[], mirrored: boolean, lexicon: Map<number, string[]>, cache: Map<string, Glyph>): Read[] {
  // A letter fills its own box: fonts differ in how far a 4 or a J reaches, so each glyph is measured on its own.
  const glyph = (frame: Frame, b: Box): Glyph => {
    const strokes = b.comp.strokes.map((s) => s.pts.map(([x, y]) => inFrame(frame, x, y)));
    const sq = onSquare(strokes, (b.x0 + b.x1) / 2, b.x1 - b.x0, b.y0, b.y1 - b.y0);
    const key = (b.comp.filled ? "F" : "") + sq.map((l) => l.map(([u, v]) => `${Math.round(u * 48)},${Math.round(v * 48)}`).join(" ")).join("|");
    let hit = cache.get(key);
    if (!hit) cache.set(key, (hit = { shape: shapeOf(sq), costs: [] }));
    return hit;
  };
  const way = (turned: boolean) => (turned ? 1 : 0) + (mirrored ? 2 : 0);
  return lines.map((line) => {
    const both = [false, true].map((turned): Reading => {
      const costs: Float32Array[] = [];
      const boxes: Box[] = [];
      for (const b of line.boxes) {
        if (!b.mark) {
          const g = glyph(line.frame, b);
          costs.push((g.costs[way(turned)] ??= unlikeness(g.shape, turned, mirrored, !!b.comp.filled)));
          boxes.push(b);
          continue;
        }
        const low = (b.y0 - line.base) / line.height, high = (b.y1 - line.base) / line.height;
        const mark = turned ? markAt(1 - high, 1 - low, (b.x1 - b.x0) / line.height, isCross(b.comp)) : markAt(low, high, (b.x1 - b.x0) / line.height, isCross(b.comp));
        if (!mark) continue;
        costs.push(new Float32Array(CHARS.length).fill(Infinity).fill(MARK_COST, CHARS.indexOf(mark), CHARS.indexOf(mark) + 1));
        boxes.push(b);
      }
      // Upright text seen from the top runs left to right; turned or mirrored (not both) it runs right to left.
      if (turned !== mirrored) {
        costs.reverse();
        boxes.reverse();
      }
      const [first, ...fallbacks] = readWord(costs, lexicon);
      return { ...first, boxes, fallbacks, costs };
    });
    const turned = both[1].rank < both[0].rank;
    return { line, turned, reading: both[turned ? 1 : 0], other: both[turned ? 0 : 1] };
  });
}

// ───────────────────────────── Outlines ─────────────────────────────

/** Whether a drawn thing closes on itself (every stroke end meets another) and whether it is a circle. */
function outlineOf(c: Comp): SilkOutline {
  const ends = c.strokes.flatMap((s) => [s.pts[0], s.pts[s.pts.length - 1]]);
  const area = Math.min(c.x1 - c.x0, c.y1 - c.y0) > 3 * TOUCH;
  const closed = area && ends.every((e, i) => ends.some((o, k) => k !== i && Math.hypot(o[0] - e[0], o[1] - e[1]) <= TOUCH));
  // A circle: every point of the line (corners and the middles of its segments) is as far from the middle.
  const cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
  let near = Infinity, far = 0, n = 0;
  const reach = (x: number, y: number) => {
    const r = Math.hypot(x - cx, y - cy);
    if (r < near) near = r;
    if (r > far) far = r;
    n++;
  };
  for (const s of c.strokes)
    for (let k = 0; k < s.pts.length; k++) {
      reach(s.pts[k][0], s.pts[k][1]);
      if (k) reach((s.pts[k][0] + s.pts[k - 1][0]) / 2, (s.pts[k][1] + s.pts[k - 1][1]) / 2);
    }
  const round = n >= 12 && area && (far - near) / far < 0.12;
  const out: SilkOutline = { x0: r3(c.x0), y0: r3(c.y0), x1: r3(c.x1), y1: r3(c.y1), closed, round, strokes: c.strokes.length };
  // Its shape, when a corner of the line stands well inside the extent: the box alone would take in what is outside.
  const margin = Math.max(0.5, 0.08 * Math.min(c.x1 - c.x0, c.y1 - c.y0));
  const notched = c.strokes.some((s) => s.pts.some(([x, y]) => x > c.x0 + margin && x < c.x1 - margin && y > c.y0 + margin && y < c.y1 - margin));
  const pieces = c.strokes.reduce((k, s) => k + s.pts.length - 1, 0);
  if (closed && !round && notched && pieces <= 600) out.edges = c.strokes.flatMap((s) => s.pts.slice(1).flatMap((p, i) => [r3(s.pts[i][0]), r3(s.pts[i][1]), r3(p[0]), r3(p[1])]));
  return out;
}

/** A corner mark: two straight arms at a right angle. `dx`, `dy` say which way the arms run from the corner. */
type Corner = { comp: Comp; x: number; y: number; dx: number; dy: number; /** A bracket's corner: how long the bracket's long side is, and whether that side lies along x. */ span?: number; lying?: boolean };

function cornerOf(c: Comp): Corner | null {
  const segs = c.strokes.flatMap((s) => s.pts.slice(1).map((p, i) => [s.pts[i], p] as const));
  if (segs.length !== 2) return null;
  const flat = segs.find(([a, b]) => Math.abs(a[1] - b[1]) <= TOUCH && Math.abs(a[0] - b[0]) > TOUCH);
  const up = segs.find(([a, b]) => Math.abs(a[0] - b[0]) <= TOUCH && Math.abs(a[1] - b[1]) > TOUCH);
  if (!flat || !up) return null;
  const x = up[0][0], y = flat[0][1];
  const far = (v: number, a: number, b: number) => (Math.abs(a - v) > Math.abs(b - v) ? a : b);
  // The arms must start at the corner, not cross there (a plus sign is no corner).
  if (Math.min(Math.abs(flat[0][0] - x), Math.abs(flat[1][0] - x)) > TOUCH || Math.min(Math.abs(up[0][1] - y), Math.abs(up[1][1] - y)) > TOUCH) return null;
  return { comp: c, x, y, dx: Math.sign(far(x, flat[0][0], flat[1][0]) - x), dy: Math.sign(far(y, up[0][1], up[1][1]) - y) };
}

/**
 * The corners a drawn thing marks. A corner mark is two arms at a right angle (one corner); a bracket — "[" or "]",
 * or the same lying down — is a long side with a short arm at each end, and marks two corners of the part it stands
 * beside. Two brackets facing each other are a part's outline as much as four corner marks are.
 */
function cornersOf(c: Comp): Corner[] {
  const one = cornerOf(c);
  if (one) return [one];
  const segs = c.strokes.flatMap((s) => s.pts.slice(1).map((p, i) => [s.pts[i], p] as const));
  if (segs.length !== 3) return [];
  const flats = segs.filter(([a, b]) => Math.abs(a[1] - b[1]) <= TOUCH && Math.abs(a[0] - b[0]) > TOUCH);
  const ups = segs.filter(([a, b]) => Math.abs(a[0] - b[0]) <= TOUCH && Math.abs(a[1] - b[1]) > TOUCH);
  const far = (v: number, a: number, b: number) => (Math.abs(a - v) > Math.abs(b - v) ? a : b);
  if (flats.length === 2 && ups.length === 1) {
    // "[" or "]": the arms leave the long side's two ends the same way.
    const [x, ya, yb] = [ups[0][0][0], ups[0][0][1], ups[0][1][1]];
    const out: Corner[] = [];
    for (const f of flats) {
      const y = f[0][1];
      if (Math.min(Math.abs(f[0][0] - x), Math.abs(f[1][0] - x)) > TOUCH || Math.min(Math.abs(y - ya), Math.abs(y - yb)) > TOUCH) return [];
      out.push({ comp: c, x, y, dx: Math.sign(far(x, f[0][0], f[1][0]) - x), dy: Math.sign(far(y, ya, yb) - y), span: Math.abs(ya - yb), lying: false });
    }
    return out[0].dx === out[1].dx && out[0].dy === -out[1].dy ? out : [];
  }
  if (ups.length === 2 && flats.length === 1) {
    // The same lying down: the arms run up or down from the two ends of the long side.
    const [y, xa, xb] = [flats[0][0][1], flats[0][0][0], flats[0][1][0]];
    const out: Corner[] = [];
    for (const u of ups) {
      const x = u[0][0];
      if (Math.min(Math.abs(u[0][1] - y), Math.abs(u[1][1] - y)) > TOUCH || Math.min(Math.abs(x - xa), Math.abs(x - xb)) > TOUCH) return [];
      out.push({ comp: c, x, y, dx: Math.sign(far(x, xa, xb) - x), dy: Math.sign(far(y, u[0][1], u[1][1]) - y), span: Math.abs(xa - xb), lying: true });
    }
    return out[0].dy === out[1].dy && out[0].dx === -out[1].dx ? out : [];
  }
  return [];
}

/** Corner marks further apart than this are not one part's, mm. */
const FRAME_MAX = 60;

/**
 * Corner marks round one part (a QFN, a BGA) are three or four separate little angles; together they are one
 * outline. Groups the angles that sit on the corners of one rectangle, arms along its sides; the smallest
 * rectangle a mark fits wins.
 *
 * A board can carry thousands of such marks, all on one placement grid, so every pair of them looks like two
 * corners of some rectangle. Corners are found by position in a table, a lower corner is paired only with upper
 * corners within a part's size, and each lower corner offers one rectangle at a time, smallest first: time and
 * memory follow the number of marks near each other, not the square of all of them.
 */
function cornerFrames(comps: Comp[]): { outlines: SilkOutline[]; used: Set<Comp> } {
  const corners = comps.flatMap(cornersOf);
  const CELL = 0.1;
  const key = (i: number, j: number, dx: number, dy: number) => `${i},${j},${dx},${dy}`;
  const table = new Map<string, Corner[]>();
  for (const c of corners) {
    const k = key(Math.round(c.x / CELL), Math.round(c.y / CELL), c.dx, c.dy);
    const list = table.get(k);
    if (list) list.push(c);
    else table.set(k, [c]);
  }
  const at = (x: number, y: number, dx: number, dy: number): Corner | undefined => {
    const [i, j] = [Math.round(x / CELL), Math.round(y / CELL)];
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++) for (const c of table.get(key(a, b, dx, dy)) ?? []) if (Math.abs(c.x - x) <= 0.05 && Math.abs(c.y - y) <= 0.05) return c;
    return undefined;
  };
  // Upper corners by where they are, to find the ones across a part from a lower corner.
  const GRID = 10;
  const upper = new Map<string, Corner[]>();
  for (const c of corners) {
    if (c.dy !== -1) continue;
    const k = `${Math.floor(c.x / GRID)},${Math.floor(c.y / GRID)}`;
    const list = upper.get(k);
    if (list) list.push(c);
    else upper.set(k, [c]);
  }
  type Frame = { from: Corner; members: Corner[]; area: number };
  const used = new Set<Comp>();
  // The upper corners across from a lower one, nearest rectangle first; `next` walks them as they are needed.
  const across = new Map<Corner, { list: Corner[]; i: number }>();
  const next = (a: Corner): Frame | null => {
    let state = across.get(a);
    if (!state) {
      const list: Corner[] = [];
      const [x0, x1] = a.dx > 0 ? [a.x, a.x + FRAME_MAX] : [a.x - FRAME_MAX, a.x];
      for (let i = Math.floor(x0 / GRID); i <= Math.floor(x1 / GRID); i++)
        for (let j = Math.floor(a.y / GRID); j <= Math.floor((a.y + FRAME_MAX) / GRID); j++)
          for (const b of upper.get(`${i},${j}`) ?? []) {
            // a is a lower corner, b the upper corner across the rectangle from it.
            if (a.dx !== -b.dx || (b.x - a.x) * a.dx <= 0.3 || b.y - a.y <= 0.3 || Math.abs(b.x - a.x) > FRAME_MAX || b.y - a.y > FRAME_MAX || !samePen(a.comp, b.comp)) continue;
            // Two brackets are one part's only when the part between them is no wider than a few bracket lengths:
            // on a crowded board every bracket faces some other part's bracket further off.
            if (a.span !== undefined && b.span !== undefined && (a.lying !== b.lying || (a.lying ? b.y - a.y : Math.abs(b.x - a.x)) > Math.min(15, 4 * Math.min(a.span, b.span)))) continue;
            list.push(b);
          }
      const area = (b: Corner) => Math.abs(b.x - a.x) * (b.y - a.y);
      state = { list: list.sort((p, q) => area(p) - area(q)), i: 0 };
      across.set(a, state);
    }
    while (state.i < state.list.length) {
      const b = state.list[state.i++];
      const members = [a, b, at(b.x, a.y, b.dx, 1), at(a.x, b.y, a.dx, -1)].filter((c): c is Corner => !!c && samePen(c.comp, a.comp));
      if (members.length >= 3) return { from: a, members, area: Math.abs(b.x - a.x) * (b.y - a.y) };
    }
    return null;
  };
  // Smallest rectangle first over the whole drawing. A rectangle that lost a corner to a smaller one gives way to
  // the next its lower corner fits, which is no smaller, so the order holds.
  const queue: Frame[] = [];
  const offer = (f: Frame | null) => {
    if (!f) return;
    let [lo, hi] = [0, queue.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (queue[mid].area > f.area) lo = mid + 1;
      else hi = mid;
    }
    queue.splice(lo, 0, f);
  };
  for (const a of corners) if (a.dy === 1) offer(next(a));
  const outlines: SilkOutline[] = [];
  while (queue.length) {
    const f = queue.pop()!;
    if (f.members.some((m) => used.has(m.comp))) {
      if (!used.has(f.from.comp)) offer(next(f.from));
      continue;
    }
    for (const m of f.members) used.add(m.comp);
    const xs = f.members.map((m) => m.x), ys = f.members.map((m) => m.y);
    outlines.push({ x0: r3(Math.min(...xs)), y0: r3(Math.min(...ys)), x1: r3(Math.max(...xs)), y1: r3(Math.max(...ys)), closed: false, round: false, strokes: f.members.reduce((n, m) => n + m.comp.strokes.length, 0) });
  }
  return { outlines, used };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ───────────────────────────── The whole drawing ─────────────────────────────

/** The smallest drawn thing that can be a part's outline, mm (its longer side): an 0201's bracket is about this. */
const OUTLINE_MIN = 0.8;
/** Below this a reading is noise (two brackets that look like "II"), not a label worth passing on. */
const CONFIDENCE_MIN = 0.3;

/**
 * Two designators printed end to end ("R293FB14") come out as one row of glyphs. They are two labels when the
 * lexicon knows every part, or when the letter space where one ends and the next begins is clearly the widest of the
 * row (a net name such as "I2C4" is spaced evenly and stays whole).
 */
function splitDesignators(r: Reading, known: Set<string>): Reading[] {
  const parts = r.text.match(/[A-Z]{1,3}[0-9]{1,4}/g) ?? [];
  if (parts.length < 2 || parts.join("") !== r.text || known.has(r.text)) return [r];
  const gaps = r.boxes.slice(1).map((b, i) => Math.max(b.x0, r.boxes[i].x0) - Math.min(b.x1, r.boxes[i].x1));
  const cuts: number[] = [];
  for (let at = 0, k = 0; k < parts.length - 1; k++) cuts.push((at += parts[k].length));
  const within = Math.max(...gaps.filter((_, i) => !cuts.includes(i + 1)));
  if (!parts.every((p) => known.has(p)) && !cuts.every((c) => gaps[c - 1] >= 1.25 * within)) return [r];
  let at = 0;
  return parts.map((text) => ({ ...r, text, raw: text, boxes: r.boxes.slice(at, (at += text.length)) }));
}

// ───────────────────────────── Lettering at an angle ─────────────────────────────

/** A word whose line runs within this many degrees of an axis is read along that axis, not here. */
const SLANT_MIN = 8;
/** The most glyphs one slanted word is looked for in. */
const SLANT_GLYPHS = 12;

/** A drawn thing turned by −θ about the origin (cos θ, sin θ given): the board turned so that a slanted word runs along x. */
function turned(c: Comp, cos: number, sin: number): Comp {
  const strokes = c.strokes.map((s) => ({ width: s.width, pts: s.pts.map(([x, y]) => [x * cos + y * sin, -x * sin + y * cos] as [number, number]) }));
  const out: Comp = { strokes, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, pen: c.pen, filled: c.filled };
  for (const st of strokes)
    for (const [x, y] of st.pts) {
      if (x < out.x0) out.x0 = x;
      if (y < out.y0) out.y0 = y;
      if (x > out.x1) out.x1 = x;
      if (y > out.y1) out.y1 = y;
    }
  return out;
}

/**
 * Designators printed at an angle, beside a part mounted askew (a fuse, a varistor, a capacitor turned 30° or 45° to
 * fit). Glyph-sized things of one pen standing a letter apart are taken as one word; the line through their centres
 * is the way it runs. The board is turned so that the word runs along x and the word read as any other. Only a word
 * that reads as a designator (or a lexicon word) is kept: a slanted logo or slogan stays unread.
 */
function slantedWords(
  comps: Comp[],
  mirrored: boolean,
  lexicon: Map<number, string[]>,
  known: Set<string>,
  cache: Map<string, Glyph>,
  said: Set<string>,
): { labels: SilkLabel[]; used: Set<Comp> } {
  const size = (c: Comp) => Math.max(c.x1 - c.x0, c.y1 - c.y0);
  // A glyph turned 45° takes up to √2 its height each way.
  const glyphs = comps.filter((c) => size(c) >= MIN_HEIGHT * 0.6 && size(c) <= MAX_HEIGHT * 1.45 && c.strokes.length <= 40);
  const centre = (c: Comp): [number, number] => [(c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2];
  const parent = glyphs.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const grid = new Map<string, number[]>();
  glyphs.forEach((c, i) => {
    const [cx, cy] = centre(c);
    const key = `${Math.floor(cx / 2)},${Math.floor(cy / 2)}`;
    const list = grid.get(key);
    if (list) list.push(i);
    else grid.set(key, [i]);
  });
  glyphs.forEach((a, i) => {
    const [ax, ay] = centre(a);
    for (let gx = Math.floor(ax / 2) - 1; gx <= Math.floor(ax / 2) + 1; gx++)
      for (let gy = Math.floor(ay / 2) - 1; gy <= Math.floor(ay / 2) + 1; gy++)
        for (const j of grid.get(`${gx},${gy}`) ?? []) {
          if (j <= i) continue;
          const b = glyphs[j];
          const [sa, sb] = [size(a), size(b)];
          if (!samePen(a, b) || sa > 1.7 * sb || sb > 1.7 * sa) continue;
          const [bx, by] = centre(b);
          if (Math.hypot(bx - ax, by - ay) <= 1.25 * Math.max(sa, sb)) parent[find(i)] = find(j);
        }
  });
  const groups = new Map<number, Comp[]>();
  glyphs.forEach((c, i) => {
    const r = find(i);
    const list = groups.get(r);
    if (list) list.push(c);
    else groups.set(r, [c]);
  });

  const labels: SilkLabel[] = [];
  const used = new Set<Comp>();
  for (const group of groups.values()) {
    if (group.length < 2 || group.length > SLANT_GLYPHS) continue;
    // The way the word runs: the long axis of its glyphs' centres.
    const pts = group.map(centre);
    const [mx, my] = [pts.reduce((n, p) => n + p[0], 0) / pts.length, pts.reduce((n, p) => n + p[1], 0) / pts.length];
    let [sxx, syy, sxy] = [0, 0, 0];
    for (const [x, y] of pts) {
      sxx += (x - mx) ** 2;
      syy += (y - my) ** 2;
      sxy += (x - mx) * (y - my);
    }
    // The centres of slanted glyphs' boxes give the way only roughly (a C and a 7 are not alike about their middles):
    // the way the word runs is where its band is narrowest, letters of one height standing on one line.
    const rough = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const ink = group.flatMap((c) => c.strokes.flatMap((st) => st.pts));
    const band = (t: number) => {
      const [c, sn] = [Math.cos(t), Math.sin(t)];
      let lo = Infinity, hi = -Infinity;
      for (const [x, y] of ink) {
        const v = -x * sn + y * c;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      return hi - lo;
    };
    let theta = rough;
    for (let k = -30; k <= 30; k++) {
      const t = rough + (k * 0.5 * Math.PI) / 180;
      if (band(t) < band(theta) - 1e-9) theta = t;
    }
    theta = Math.atan2(Math.sin(theta), Math.cos(theta));
    if (theta > Math.PI / 2) theta -= Math.PI;
    if (theta <= -Math.PI / 2) theta += Math.PI;
    const deg = (theta * 180) / Math.PI;
    const offAxis = Math.min(...[-90, 0, 90].map((a) => Math.abs(deg - a)));
    if (offAxis < SLANT_MIN) continue;
    const [cos, sin] = [Math.cos(theta), Math.sin(theta)];
    const back = new Map<Comp, Comp>();
    const level = group.map((c) => {
      const t = turned(c, cos, sin);
      back.set(t, c);
      return t;
    });
    const words = linesIn(0, level).filter((l) => l.boxes.length >= 2 && !l.lower);
    for (const r of readLines(words, mirrored, lexicon, cache)) {
      const { cost, worst, how, raw, text } = r.reading;
      if (cost > WORD_MAX || said.has(text) || !(DESIGNATOR.test(text) || known.has(text))) continue;
      const fit = Math.max(0, Math.min(1, 1.1 - (cost + worst) / 2 / 0.08));
      const confidence = Math.round(fit * (how === "lexicon" && raw !== text ? 0.9 : 1) * 100) / 100;
      if (confidence < CONFIDENCE_MIN) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const { comp } of r.line.boxes) {
        x0 = Math.min(x0, comp.x0);
        y0 = Math.min(y0, comp.y0);
        x1 = Math.max(x1, comp.x1);
        y1 = Math.max(y1, comp.y1);
      }
      // The word's middle, turned back onto the board.
      const [lx, ly] = [(x0 + x1) / 2, (y0 + y1) / 2];
      const angle = (((deg + (r.turned !== mirrored ? 180 : 0)) % 360) + 360) % 360;
      labels.push({
        text,
        x: r3(lx * cos - ly * sin),
        y: r3(lx * sin + ly * cos),
        rotation: ((Math.round(angle / 90) * 90) % 360) as SilkLabel["rotation"],
        angle: Math.round(angle * 10) / 10,
        height: r3(r.line.height),
        mirrored,
        confidence,
        designator: true,
      });
      said.add(text);
      for (const b of r.line.boxes) used.add(back.get(b.comp)!);
    }
  }
  return { labels, used };
}

/**
 * The lettering and the part outlines of one silkscreen drawing. `lexicon` is what the board is expected to say
 * (the BoM's designators): a word the strokes support is read as its lexicon spelling. `mirrored` says the drawing is
 * a bottom side seen from the top; left out, it is found from which way the lettering reads better.
 *
 * `usual` is for a legend whose side is known: how such a side is usually drawn (a bottom legend mirrored, as seen
 * through the board; a top one not). CAD tools draw it so, but not every file does — a bottom legend drawn to be read
 * from above, a layer exported mirrored. The usual way is kept unless the lettering clearly reads the other way.
 */
export function readSilk(svg: string | null | undefined, opts?: { lexicon?: string[]; mirrored?: boolean; usual?: boolean }): { labels: SilkLabel[]; outlines: SilkOutline[] } {
  return openSilk(svg, opts).finish();
}

/**
 * What one legend shows of how the board writes its designators — what the rule "a bar is this board's 1" goes by.
 * It is a fact about the board's lettering, not about one side of it: a bottom side whose ten designators happen to
 * have no 1 in them (C20 … C29) is no legend without a 1 when the top prints R1 with a flagged 1, and a side whose
 * every name has a 1 in it has no usual designator of its own to count. So each side gives its evidence, and both
 * are weighed together (`openSilk`, src/lib/board/place-from-silk.ts `readBoardOnSilk`).
 */
export type LegendEvidence = {
  /** A glyph of this legend reads best as the figure 1: the font has a 1 of its own. */
  ownOne: boolean;
  /** Words that are designators as usually written ("C10", "TP3"). */
  usualNames: number;
  /** Every word the legend says, as read. */
  texts: string[];
  /** The letters its usual designators start with. */
  letters: string[];
  /** Words that are a designator once a bar in the number is read as a 1 ("CI0", "R2I"). */
  barWords: number;
};

/**
 * `readSilk` in two steps, for a board whose two legends are read together: the strokes are read and the legend's
 * evidence given; `finish` then settles the look-alikes — with the other side's evidence (`others`) and the words the
 * other side has already been settled to say (`said`), so that no name is made twice — and gives the labels and
 * outlines. `finish` is called once. `readSilk` is the two steps for a drawing on its own.
 */
export function openSilk(
  svg: string | null | undefined,
  opts?: { lexicon?: string[]; mirrored?: boolean; usual?: boolean },
): { evidence: LegendEvidence; finish: (board?: { others?: LegendEvidence[]; said?: string[] }) => { labels: SilkLabel[]; outlines: SilkOutline[] } } {
  const paths = pathsOf(svg);
  const comps = [...components(paths.filter((p) => p.stroked).flatMap((p) => p.lines.map((pts) => ({ pts, width: p.width })))), ...filledLetters(paths, pathsOf(svg, true))];
  const lexicon = byLength(opts?.lexicon);
  const known = new Set([...lexicon.values()].flat());
  const all = [...linesIn(0, comps), ...linesIn(90, comps)];
  const words = all.filter((l) => l.boxes.length >= 2 && !l.lower);
  const cache = new Map<string, Glyph>();

  let mirrored = opts?.mirrored ?? opts?.usual ?? false;
  let reads = readLines(words, mirrored, lexicon, cache);
  if (opts?.mirrored === undefined) {
    const flipped = readLines(words, !mirrored, lexicon, cache);
    const sum = (list: Read[]) => list.reduce((n, r) => n + Math.min(r.reading.cost, WORD_MAX), 0);
    // Designators read surely: the strokes are a known font's, or near it.
    const sure = (list: Read[]) => list.filter((r) => (r.reading.cost + r.reading.worst) / 2 <= SURE_WORD && (DESIGNATOR.test(r.reading.text) || known.has(r.reading.text))).length;
    // With no side given, the way that reads better. With one, the side's usual way stands unless the other way
    // reads clearly better: names that are their own mirror image (H8, U8) and stray strokes prove nothing.
    const other = opts?.usual === undefined ? sum(flipped) < sum(reads) - 1e-9 : sure(flipped) >= OTHER_WAY_MIN && sure(flipped) >= OTHER_WAY_TIMES * sure(reads) && sum(flipped) < sum(reads);
    if (other) {
      mirrored = !mirrored;
      reads = flipped;
    }
  }

  // Lettering has more to it than a row of bare lines: two bars of an outline are not "II".
  const lettering = (r: Read) => r.reading.cost <= WORD_MAX && r.reading.boxes.some((b) => !b.mark && b.comp.strokes.reduce((n, k) => n + k.pts.length - 1, 0) >= 2);
  // A glyph can stand in a row along x and in one along y; the better reading has it.
  const taken = new Set<Comp>();
  const kept: Read[] = [];
  for (const r of reads.filter(lettering).sort((a, b) => a.reading.rank - b.reading.rank)) {
    if (r.line.boxes.some((b) => taken.has(b.comp))) continue;
    for (const b of r.line.boxes) taken.add(b.comp);
    kept.push(r);
  }

  // Words that read as well either way up go the way most of the board's lettering along that axis goes.
  const sure = (r: Read) => r.other.rank - r.reading.rank > EITHER_WAY;
  const votes = new Map<string, number>();
  for (const r of kept) if (sure(r)) votes.set(`${r.line.frame}${r.turned}`, (votes.get(`${r.line.frame}${r.turned}`) ?? 0) + 1);
  const settled = new Set<Read>();
  for (const r of kept) {
    if (sure(r)) continue;
    settled.add(r);
    const turned = (votes.get(`${r.line.frame}true`) ?? 0) > (votes.get(`${r.line.frame}false`) ?? 0);
    if (turned !== r.turned) [r.turned, r.reading, r.other] = [turned, r.other, r.reading];
  }

  // A BoM names each designator once. Where two rows read as the same lexicon word, the better one has it; the other
  // takes the next lexicon word its strokes support and nobody has (an 8 an unknown font draws like a 6), or keeps
  // the word when the strokes alone say it too (the board prints it twice), or falls back to its own reading.
  const places = new Map<string, Read[]>();
  for (const r of kept) if (r.reading.how === "lexicon") places.set(r.reading.text, [...(places.get(r.reading.text) ?? []), r]);
  for (const list of places.values())
    for (const r of list.sort((p, q) => p.reading.cost - q.reading.cost).slice(1)) {
      const next = r.reading.fallbacks.find((f) => f.how !== "lexicon" || !places.has(f.text));
      if (!next || (next.how !== "lexicon" && r.reading.raw === r.reading.text)) continue;
      r.reading = { ...next, boxes: r.reading.boxes, fallbacks: [] };
      if (next.how === "lexicon") places.set(next.text, [r]);
    }

  // A legend that never draws a 1 of its own draws it as a plain bar, which the strokes read as the letter I: there
  // the way a designator is written says which it is — letters, then figures — so "CI0" is C10 and "R2I" R21. Once
  // two words have shown it, a bare "RI" is R1 too — where the board numbers parts with an R: "HI" on a board with
  // no H1 … is a word. A legend with a 1 of its own means its I: "DI1" and "SPI2" stay the pin names they are.
  // "Never" needs lettering enough to tell: a board with ten designators numbers one of them with a 1, so ten read
  // with no 1 among all its words is a legend whose 1 is the bar. All of it is weighed over the whole board — both
  // sides are one font and one numbering — when the other side's evidence is given.
  const figureOne = CHARS.indexOf("1");
  const usual = kept.filter((r) => isUsualDesignator(r.reading.text));
  const barWord = (r: Read) => r.reading.how !== "lexicon" && !known.has(r.reading.text) && !r.reading.boxes.some((b) => b.mark);
  const evidence: LegendEvidence = {
    ownOne: kept.some((r) => r.reading.costs?.some((c) => Number.isFinite(c[figureOne]) && c.every((v) => v >= c[figureOne]))),
    usualNames: usual.length,
    texts: kept.map((r) => r.reading.text),
    letters: [...new Set(usual.map((r) => r.reading.text.replace(/[0-9]+$/, "")))],
    barWords: kept.filter((r) => barWord(r) && !!designatorByGrammar(r.reading.text)).length,
  };

  const finish = (board?: { others?: LegendEvidence[]; said?: string[] }) => {
    const others = board?.others ?? [];
    const ownOne = evidence.ownOne || others.some((e) => e.ownOne);
    const usualNames = evidence.usualNames + others.reduce((n, e) => n + e.usualNames, 0);
    const respelt = new Set<Read>();
    if (!ownOne && usualNames >= BAR_IS_ONE_MIN) {
      const spoken = new Set([...kept.map((r) => r.reading.text), ...others.flatMap((e) => e.texts), ...(board?.said ?? [])]);
      const letters = new Set([evidence, ...others].flatMap((e) => e.letters));
      const respell = (bare: boolean) => {
        for (const r of kept) {
          if (respelt.has(r) || !barWord(r)) continue;
          const as = designatorByGrammar(r.reading.text, { bare });
          if (!as || spoken.has(as) || (bare && !letters.has(as.replace(/[0-9]+$/, "")))) continue;
          spoken.add(as);
          respelt.add(r);
          r.reading = { ...r.reading, text: as, how: "pattern", fallbacks: [] };
        }
      };
      respell(false);
      if (respelt.size + others.reduce((n, e) => n + e.barWords, 0) >= 2) respell(true);
    }

    // The board's own way of writing designators settles look-alikes the strokes leave open, as a BoM would: on a board
    // of R016, R051 and R066, a row read ROOS is R005 when each of its glyphs may be that character (the lexicon's rule)
    // and no other row says R005.
    const said = new Set(kept.map((r) => r.reading.text).filter((t) => DESIGNATOR.test(t) || known.has(t)));
    const styles = designatorStyles(said);
    for (const r of kept) {
      const { text, costs } = r.reading;
      if (!costs || costs.length !== text.length || DESIGNATOR.test(text) || known.has(text)) continue;
      const best = spellByStyle(costs, styles, said);
      if (!best) continue;
      said.add(best.text);
      r.reading = { ...best, raw: r.reading.raw, how: "lexicon", rank: best.cost - LEXICON_BONUS, boxes: r.reading.boxes, fallbacks: [], costs };
    }

    const labels: SilkLabel[] = [];
    const doubtful = new Set<Comp>();
    for (const r of kept) {
      const { cost, worst, how, raw, text } = r.reading;
      // 1 at a match with a known font (which still costs about 0.01: the grid is not exact), 0 where a word stops
      // being taken as lettering; less when the lexicon or the rest of the board had to decide what the strokes left open.
      const fit = Math.max(0, Math.min(1, 1.1 - (cost + worst) / 2 / 0.08));
      const confidence = Math.round(fit * (how === "lexicon" && raw !== text ? 0.9 : 1) * (settled.has(r) ? 0.85 : 1) * (respelt.has(r) ? 0.85 : 1) * 100) / 100;
      // A shaky reading that is no designator may as well be two brackets of an outline: they stay outlines too.
      if (confidence < CONFIDENCE_MIN || (confidence < 0.75 && !DESIGNATOR.test(text) && !known.has(text))) for (const b of r.line.boxes) doubtful.add(b.comp);
      if (confidence < CONFIDENCE_MIN) continue;
      // A short line that happens to lie beside a designator (a polarity bar, the end of an outline) is not part of it.
      let whole = r.reading;
      const core = text.replace(/^[-_.+]+|[-_.+]+$/g, "");
      if (core !== text && (DESIGNATOR.test(core) || known.has(core))) {
        const from = text.indexOf(core);
        for (const b of [...whole.boxes.slice(0, from), ...whole.boxes.slice(from + core.length)]) doubtful.add(b.comp);
        whole = { ...whole, text: core, boxes: whole.boxes.slice(from, from + core.length) };
      }
      for (const part of splitDesignators(whole, known)) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const { comp } of part.boxes) {
          x0 = Math.min(x0, comp.x0);
          y0 = Math.min(y0, comp.y0);
          x1 = Math.max(x1, comp.x1);
          y1 = Math.max(y1, comp.y1);
        }
        labels.push({
          text: part.text,
          x: r3((x0 + x1) / 2),
          y: r3((y0 + y1) / 2),
          rotation: ((r.line.frame + (r.turned !== mirrored ? 180 : 0)) % 360) as SilkLabel["rotation"],
          height: r3(r.line.height),
          mirrored,
          confidence,
          designator: DESIGNATOR.test(part.text) || known.has(part.text),
        });
      }
    }

    // Everything else that is big enough is an outline: the two brackets of a chip stand in a row like letters do,
    // so a row that did not read counts. Small letters are lettering, read or not.
    const text = new Set<Comp>();
    for (const c of taken) if (!doubtful.has(c)) text.add(c);
    for (const l of all) if (l.lower) for (const b of l.boxes) text.add(b.comp);
    // Then lettering set at an angle, among what is left.
    // A glyph that stands in a level row of lettering, read or not, is part of that row: two level words beside each
    // other must not be read across, corner to corner, as one slanted word.
    const inRows = new Set(all.filter((l) => l.boxes.filter((b) => !b.mark).length >= 2).flatMap((l) => l.boxes.map((b) => b.comp)));
    const slanted = slantedWords(
      comps.filter((c) => !text.has(c) && !inRows.has(c)),
      mirrored,
      lexicon,
      known,
      cache,
      new Set(labels.map((l) => l.text)),
    );
    labels.push(...slanted.labels);
    for (const c of slanted.used) text.add(c);
    const free = comps.filter((c) => !text.has(c) && !c.filled);
    const frames = cornerFrames(free);
    const outlines = [...frames.outlines, ...free.filter((c) => !frames.used.has(c) && Math.max(c.x1 - c.x0, c.y1 - c.y0) >= OUTLINE_MIN).map(outlineOf)];
    return { labels, outlines };
  };
  return { evidence, finish };
}
