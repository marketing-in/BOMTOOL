/**
 * A KiCad 3D model (VRML 2, as kicad-packages3D ships it) as a compact mesh in the board view's own frame (Phase 51).
 *
 * KiCad's models are in tenths of an inch, X to the right, Y to the board's top edge, Z up from the board, with the
 * footprint's origin at 0. Ours: millimetres, x along the body's length, y up from the board, z across the body, the
 * origin at the middle of the land pattern on the board's face — where a placed part's point is. Faces are grouped
 * by material; coordinates are whole numbers of `q` millimetres, base64. Pure.
 */

export type PartMesh = {
  v: 1;
  /** Millimetres per unit of the coordinates. */
  q: number;
  /** One per material: colour, whether it is metal, opacity when not solid; positions (int16 x, y, z) and triangles. */
  parts: { c: string; m: 0 | 1; o?: number; p: string; i: string; wide?: 1 }[];
  /** Extent along x, y (height above the board's face is `top`) and z, mm. */
  size: [number, number, number];
  /** The highest point above the board's face, and the lowest (below zero: leads through the board), mm. */
  top: number;
  bottom: number;
  triangles: number;
};

const INCH_TENTH = 2.54;
/** A model larger than this is left to the drawn body: a board of them would not turn. */
export const MAX_TRIANGLES = 120_000;

const hex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
const floats = (s: string) => (s.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number);

type Material = { color: string; metal: boolean; opacity: number };

function material(name: string, body: string): Material {
  const [r = 0.5, g = 0.5, b = 0.5] = floats(body.match(/diffuseColor([^\n\r]*)/)?.[1] ?? "");
  const transparency = floats(body.match(/transparency([^\n\r]*)/)?.[1] ?? "")[0] ?? 0;
  return { color: hex(r, g, b), metal: /^(PIN|MET|GOLD)|COPPER|SILVER|ALUMIN|BRONZE|TIN\b/i.test(name), opacity: Math.round((1 - Math.max(0, Math.min(0.9, transparency))) * 100) / 100 };
}

/**
 * The mesh of a model. `centre`: the middle of the footprint's land pattern in the footprint's own coordinates (y
 * down), which becomes the origin; `turn`: the body's longer side lies along the footprint's y, so the model is
 * turned a quarter to lie along our x. Null when the text holds no faces, or too many.
 */
export function meshFromVrml(text: string, opts: { centre?: [number, number]; turn?: boolean } = {}): PartMesh | null {
  const named = new Map<string, Material>();
  for (const m of text.matchAll(/DEF\s+(\S+)\s+Material\s*\{([^}]*)\}/g)) named.set(m[1], material(m[1], m[2]));
  const [cx, cy] = opts.centre ?? [0, 0];
  const groups = new Map<string, { mat: Material; pos: number[]; idx: number[] }>();
  let triangles = 0;
  const shape = /coordIndex\s*\[([^\]]*)\][\s\S]*?point\s*\[([^\]]*)\][\s\S]*?material\s+(?:USE\s+([^\s}]+)|(?:DEF\s+(\S+)\s+)?Material\s*\{([^}]*)\})/g;
  for (const s of text.matchAll(shape)) {
    const mat = s[3] ? named.get(s[3]) : material(s[4] ?? "", s[5] ?? "");
    if (!mat) continue;
    const key = `${mat.color}|${mat.metal ? 1 : 0}|${mat.opacity}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { mat, pos: [], idx: [] }));
    const base = g.pos.length / 3;
    const pts = floats(s[2]);
    for (let k = 0; k + 2 < pts.length; k += 3) {
      // To millimetres about the land's middle, then to our axes: x right, y up, z towards the board's bottom edge.
      const X = pts[k] * INCH_TENTH - cx, Y = pts[k + 1] * INCH_TENTH + cy, Z = pts[k + 2] * INCH_TENTH;
      if (opts.turn) g.pos.push(Y, Z, X);
      else g.pos.push(X, Z, -Y);
    }
    const count = g.pos.length / 3 - base;
    let face: number[] = [];
    for (const v of floats(s[1])) {
      if (v >= 0) {
        if (v < count) face.push(base + v);
        continue;
      }
      for (let k = 1; k + 1 < face.length; k++) g.idx.push(face[0], face[k], face[k + 1]);
      triangles += Math.max(0, face.length - 2);
      face = [];
    }
    for (let k = 1; k + 1 < face.length; k++) g.idx.push(face[0], face[k], face[k + 1]);
    if (triangles > MAX_TRIANGLES) return null;
  }
  const all = [...groups.values()].filter((g) => g.idx.length);
  if (!all.length) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const g of all) for (let k = 0; k < g.pos.length; k++) {
    lo[k % 3] = Math.min(lo[k % 3], g.pos[k]);
    hi[k % 3] = Math.max(hi[k % 3], g.pos[k]);
  }
  const reach = Math.max(...lo.map(Math.abs), ...hi.map(Math.abs));
  const q = reach < 160 ? 0.005 : reach < 640 ? 0.02 : 0.1;
  const b64 = (a: Int16Array | Uint16Array | Uint32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    v: 1,
    q,
    parts: all.map((g) => {
      const wide = g.pos.length / 3 > 65535;
      return { c: g.mat.color, m: g.mat.metal ? 1 : 0, ...(g.mat.opacity < 1 ? { o: g.mat.opacity } : {}), p: b64(Int16Array.from(g.pos, (v) => Math.round(v / q))), i: b64(wide ? Uint32Array.from(g.idx) : Uint16Array.from(g.idx)), ...(wide ? { wide: 1 as const } : {}) };
    }),
    size: [r3(hi[0] - lo[0]), r3(hi[1] - lo[1]), r3(hi[2] - lo[2])],
    top: r3(hi[1]),
    bottom: r3(lo[1]),
    triangles,
  };
}
