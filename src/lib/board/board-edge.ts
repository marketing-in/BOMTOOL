/**
 * The board's size, from its edge (accuracy report defect 3). A board is its closed outline — the closed contour
 * its outline layer draws, or, when the set has no outline layer, the one the CAD tool drew on every layer (PADS and
 * Eagle put the board's edge on each layer they plot). It is not the outermost thing any layer draws: rails, frames,
 * fab notes, layer names and dimension text drawn outside that contour are not the board, and a bare-board quote
 * priced on them is priced high. Where the files draw no closed contour round the board's copper, the size is the
 * extent of what they draw — said so, because that may include rails or notes.
 *
 * Read off the layer drawings (gerber-to-svg output, the form a board is kept in), so a board saved before this rule
 * is measured again from what it kept. Pure; millimetres in the Gerbers' own frame, Y up.
 */
import { chainOutline } from "@/vendor/circuitflow/gerber-entry";
import { flashesFromSvg } from "./copper-pads";
import { linesFromSvg, strokesFromSvg } from "./silk-read";
import { classifyLayer, type EdgeRole } from "./layers";

/**
 * Raise when the rule changes: saved boards are measured again (src/server/up-to-date.ts).
 * 2 (Phase 87, P1·5): where the outline layers include the board's profile, the profile alone is the board — a
 * keep-out or mechanical layer beside it is not measured.
 */
export const BOARD_EDGE = 2;

export type EdgeBox = { x: number; y: number; w: number; h: number };
/**
 * - `outline`: the closed contour of the outline layer;
 * - `every-layer`: no outline layer, the closed contour the copper, mask or legend layers all draw;
 * - `extent`: no closed contour holds the board's pads: the extent of the drawing.
 */
export type EdgeFrom = "outline" | "every-layer" | "extent";

export type BoardEdge = {
  version: number;
  from: EdgeFrom;
  /** The board, mm: the closed contour's centre line, or the drawing's extent when `from` is "extent". */
  box: EdgeBox;
  /** Everything drawn, when it reaches beyond the board: what was left out of the size. */
  drawn: EdgeBox | null;
  /** How many layer drawings draw the contour (1 for an outline layer, 0 for an extent). */
  layers: number;
  /** "extent": whether the set had an outline layer (with no closed contour round the pads in it). */
  outlineLayer?: boolean;
};

/** What is kept with the board's measures (src/lib/feasibility/paste.ts FabMeasure.edge): the facts, no drawing. */
export type EdgeFacts = Omit<BoardEdge, "box"> & { w: number; h: number };

/** `edge`: what an outline layer is for (src/lib/board/layers.ts `EdgeRole`), when known. */
type Layer = { type: string; side: string; svg: string; edge?: EdgeRole };
type Loop ={ minX: number; minY: number; maxX: number; maxY: number; area: number };

/** Two contours closer than this on every side are the same contour drawn on two layers. */
const SAME = 0.3;
/** A contour inside another by less than this on every side is a keep-in line, not the board inside its rails. */
const RAIL = 2;
/** The smallest board. */
const MIN = 3;
/** Ends of an outline layer's lines closer than this meet: an outline drawn piece by piece, a little apart, is closed. */
const GAP = 0.3;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const boxOf = (l: Loop): EdgeBox => ({ x: r3(l.minX), y: r3(l.minY), w: r3(l.maxX - l.minX), h: r3(l.maxY - l.minY) });

/**
 * Every closed contour a layer drawing draws, largest first, with its box. `outline`: an outline layer, every line of
 * it — pcb-stackup draws one as hairlines (stroke width 0), some files as filled shapes. Other layers: the lines drawn
 * with a pen only; their filled shapes are pours, not the edge.
 */
function loopsOf(svg: string, outline = false): Loop[] {
  const segs: [number, number][][] = [];
  for (const pts of outline ? linesFromSvg(svg) : strokesFromSvg(svg).map((s) => s.pts)) for (let i = 1; i < pts.length; i++) segs.push([pts[i - 1], pts[i]]);
  if (!segs.length) return [];
  // An outline layer is chained twice: ends that meet, and ends a little apart. The second closes an outline drawn
  // piece by piece; the first keeps a board's edge whole where tabs or lettering come near it.
  const tight = chainOutline(segs, 0.05);
  const loose = outline ? chainOutline(segs, GAP) : [];
  // Where two ends a little apart were joined, the chain keeps one of them: the other is still the edge, and counts.
  const ends = new Map<string, [number, number][]>();
  const cell = (x: number, y: number) => `${Math.floor(x / GAP)},${Math.floor(y / GAP)}`;
  if (loose.length) for (const s of segs) for (const p of [s[0], s[s.length - 1]]) ends.set(cell(p[0], p[1]), [...(ends.get(cell(p[0], p[1])) ?? []), p]);
  const near = (x: number, y: number) => {
    const out: [number, number][] = [];
    const [cx, cy] = [Math.floor(x / GAP), Math.floor(y / GAP)];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const p of ends.get(`${cx + dx},${cy + dy}`) ?? []) if (Math.hypot(p[0] - x, p[1] - y) <= GAP) out.push(p);
    return out;
  };
  const loopOf = (pts: [number, number][], joined: boolean): Loop => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, a = 0;
    const take = ([x, y]: [number, number]) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      const [nx, ny] = pts[(i + 1) % pts.length];
      a += x * ny - nx * y;
      take(pts[i]);
      if (joined) near(x, y).forEach(take);
    }
    return { minX, minY, maxX, maxY, area: Math.abs(a) / 2 };
  };
  return [...tight.map((pts) => loopOf(pts, false)), ...loose.map((pts) => loopOf(pts, true))].filter((l) => l.maxX - l.minX >= MIN && l.maxY - l.minY >= MIN).sort((a, b) => b.area - a.area);
}

const within = (inner: Loop, outer: Loop, tol: number) => inner.minX >= outer.minX - tol && inner.minY >= outer.minY - tol && inner.maxX <= outer.maxX + tol && inner.maxY <= outer.maxY + tol;
const same = (a: Loop, b: Loop) => Math.max(Math.abs(a.minX - b.minX), Math.abs(a.minY - b.minY), Math.abs(a.maxX - b.maxX), Math.abs(a.maxY - b.maxY)) <= SAME;

/**
 * The board among closed contours that might be it (largest first): the largest that holds the board's pads, and
 * inside it, as long as there is one, a smaller contour that also holds them and the copper's tracks and lies at
 * least `RAIL` inside on some side — the board within its rails or within a drawing sheet. A line a little inside the
 * edge (a keep-in) is not taken for the board, nor one with tracks running outside it (a can, an area of parts), nor
 * any inner contour when the board has no pads to say where it is (a cut-out would pass for the board).
 */
function boardAmong(loops: Loop[], holds: (l: Loop) => boolean, stepIn: ((l: Loop) => boolean) | null): Loop | null {
  const holding = loops.filter(holds);
  let board = holding[0] ?? null;
  for (;;) {
    const outer = board;
    if (!outer || !stepIn) return outer;
    const inner = holding.find((l) => l !== outer && l.area < outer.area && within(l, outer, 0.05) && Math.max(l.minX - outer.minX, l.minY - outer.minY, outer.maxX - l.maxX, outer.maxY - l.maxY) >= RAIL && stepIn(l));
    if (!inner) return outer;
    board = inner;
  }
}

/**
 * The board's edge from its layer drawings. `drawn`: the extent of the whole drawing as it was framed (pcb-stackup's
 * box) — the answer when no closed contour holds the board.
 */
export function boardEdge(layers: Layer[], drawn: EdgeBox | null): BoardEdge | null {
  const copper = layers.filter((l) => l.type === "copper");
  // The board's pads: no pad is off the board. A few may be (a fiducial on a rail): up to 2 %, at least 4.
  const marks = copper.flatMap((l) => flashesFromSvg(l.svg).map((f) => [f.x, f.y] as const));
  const share = (pts: readonly (readonly [number, number])[], l: Loop, few: number, part: number) => {
    let out = 0;
    for (const [x, y] of pts) if (x < l.minX - 0.3 || x > l.maxX + 0.3 || y < l.minY - 0.3 || y > l.maxY + 0.3) out++;
    return out <= Math.max(few, pts.length * part);
  };
  const holds = (l: Loop) => !marks.length || share(marks, l, 4, 0.02);
  // The copper's lines, read only when a contour inside another is weighed. No track crosses the board's edge: a
  // rail carries fiducials, lettering or a copper frame of its own, all outside the board, but a contour that tracks
  // run across (a can, an area of parts) is not the edge.
  let lines: [number, number][][] | null = null;
  const crossed = (l: Loop) => {
    const out = (x: number, y: number) => x < l.minX - 0.3 || x > l.maxX + 0.3 || y < l.minY - 0.3 || y > l.maxY + 0.3;
    lines ??= copper.flatMap((c) => strokesFromSvg(c.svg).map((st) => st.pts));
    let n = 0;
    for (const pts of lines) {
      const o = pts.map(([x, y]) => out(x, y));
      if (o.includes(true) && o.includes(false)) n++;
    }
    return n > Math.max(2, lines.length * 0.002);
  };
  const stepIn = marks.length >= 8 ? (l: Loop) => !crossed(l) : null;
  const result = (from: EdgeFrom, l: Loop, n: number): BoardEdge => {
    const box = boxOf(l);
    const beyond = drawn && (box.x - drawn.x > 0.05 || box.y - drawn.y > 0.05 || drawn.x + drawn.w - (box.x + box.w) > 0.05 || drawn.y + drawn.h - (box.y + box.h) > 0.05);
    return { version: BOARD_EDGE, from, box, drawn: beyond ? drawn : null, layers: n };
  };

  // 1 · The outline layer's closed contour: the profile's alone where the set has one (a keep-out or mechanical layer
  // beside it draws the edge and more — keep-out lines, dimensions, a frame), else every outline layer's.
  const outline = layers.filter((l) => l.type === "outline");
  const profile = outline.filter((l) => l.edge === "profile");
  const among = (ls: Layer[]) => boardAmong(ls.flatMap((l) => loopsOf(l.svg, true)).sort((a, b) => b.area - a.area), holds, stepIn);
  const fromOutline = (profile.length && profile.length < outline.length ? among(profile) : null) ?? among(outline);
  if (fromOutline) return result("outline", fromOutline, 1);

  // 2 · No outline layer (or none closed): the closed contour drawn on several layers, a mask or legend among them —
  // a contour on the copper alone may be a ground ring inside the edge.
  const groups: { loop: Loop; layers: number; kinds: Set<string> }[] = [];
  for (const l of layers) {
    if (l.type === "drill" || l.type === "outline" || l.type === "drawing") continue;
    for (const loop of loopsOf(l.svg).slice(0, 3)) {
      const g = groups.find((x) => same(x.loop, loop));
      if (g) {
        g.layers++;
        g.kinds.add(l.type);
      } else groups.push({ loop, layers: 1, kinds: new Set([l.type]) });
    }
  }
  const shared = groups.filter((g) => g.layers >= 2 && [...g.kinds].some((k) => k !== "copper")).sort((a, b) => b.loop.area - a.loop.area);
  const fromLayers = boardAmong(shared.map((g) => g.loop), holds, stepIn);
  if (fromLayers) return result("every-layer", fromLayers, shared.find((g) => g.loop === fromLayers)!.layers);

  // 3 · No closed contour round the board: the drawing's extent, said so.
  return drawn ? { version: BOARD_EDGE, from: "extent", box: drawn, drawn: null, layers: 0, outlineLayer: outline.length > 0 } : null;
}

/**
 * A saved board's layer drawings with what each outline layer is for, for measuring it again: from the role kept with
 * the drawing, else from the name of its file in the board's kept file list (the drawings and the outline files are in
 * the same order — both follow the files as they were drawn). Layers it cannot pair are left as they are.
 */
export function withEdgeRoles<L extends { type: string; edge?: EdgeRole }>(layers: L[], files: unknown): L[] {
  if (layers.every((l) => l.type !== "outline" || l.edge)) return layers;
  const named = Array.isArray(files) ? files.filter((f): f is { name: string; type: string; edge?: EdgeRole } => !!f && typeof f === "object" && (f as { type?: unknown }).type === "outline" && typeof (f as { name?: unknown }).name === "string") : [];
  const drawn = layers.filter((l) => l.type === "outline");
  if (named.length !== drawn.length) return layers;
  let k = 0;
  return layers.map((l) => {
    if (l.type !== "outline") return l;
    const f = named[k++];
    const edge = l.edge ?? f.edge ?? classifyLayer(f.name).edge;
    return edge ? { ...l, edge } : l;
  });
}

/** The facts kept with the board's measures. */
export const edgeFacts =(e: BoardEdge): EdgeFacts => {
  const { box, ...rest } = e;
  return { ...rest, w: box.w, h: box.h };
};

const mm = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

/**
 * What the size was measured on, for step 2 and step 5: a few words beside the figure (`note`) and a sentence under
 * it (`text`). `warn` when the size may include more than the board. Null when nothing is known.
 */
export function edgeSaid(e: Pick<EdgeFacts, "from" | "layers" | "drawn" | "outlineLayer"> | null | undefined): { note: string; text: string; warn: boolean } | null {
  if (!e) return null;
  const left = e.drawn ? ` What is drawn outside it — notes, rails or marks, to ${mm(e.drawn.w)} × ${mm(e.drawn.h)} mm — is not counted.` : "";
  if (e.from === "outline") return { note: "on the board outline", text: `Measured on the closed board outline of the outline layer.${left}`, warn: false };
  if (e.from === "every-layer") return { note: "on the board edge", text: `Measured on the closed board edge drawn on ${e.layers} layers (the files have no outline layer).${left}`, warn: false };
  return {
    note: "outer extent — may include rails",
    text: `No closed board outline round the copper in these files: the size is the extent of what ${e.outlineLayer ? "the outline layer draws" : "the copper, mask and legend layers draw"}, and may include rails, tabs or notes drawn outside the board.`,
    warn: true,
  };
}

/**
 * A composite drawing (pcb-stackup's top or bottom face) framed on the board instead of the whole drawing: its
 * viewBox and size cut to `to`. `from` is the frame it was drawn in, whose flip it keeps (Y up for both faces, and X
 * mirrored for the bottom). Both in mm. Unchanged when its root cannot be read.
 */
export function reframeFace(svg: string | null, from: EdgeBox, to: EdgeBox, side: "top" | "bottom"): string | null {
  if (!svg) return svg;
  const root = svg.match(/^<svg\b[^>]*>/)?.[0];
  if (!root) return svg;
  const unit = /\swidth="[\d.]+in"/.test(root) ? "in" : "mm";
  const k = (unit === "in" ? 25.4 : 1) / 1000;
  const [fx, fy, fw, fh] = [from.x / k, from.y / k, from.w / k, from.h / k];
  const [tx, ty, tw, th] = [to.x / k, to.y / k, to.w / k, to.h / k];
  // The drawing flips about its own frame: y' = 2·fy + fh − y, and for the bottom x' = 2·fx + fw − x.
  const vx = side === "bottom" ? 2 * fx + fw - (tx + tw) : tx;
  const vy = 2 * fy + fh - (ty + th);
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  const next = root
    .replace(/\sviewBox="[^"]*"/, ` viewBox="${n(vx)} ${n(vy)} ${n(tw)} ${n(th)}"`)
    .replace(/\swidth="[^"]*"/, ` width="${n(tw / 1000)}${unit}"`)
    .replace(/\sheight="[^"]*"/, ` height="${n(th / 1000)}${unit}"`);
  return next + svg.slice(root.length);
}
