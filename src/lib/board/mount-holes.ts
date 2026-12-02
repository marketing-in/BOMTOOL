import { pathPoints } from "./copper-pads";

/**
 * Holes a board draws on its outline layer as circles: CAD tools often draw mounting holes there (milled or drilled
 * by the fab from the outline) and not in the drill file. A circle is a closed sub-path of arcs of one radius whose
 * ends all lie that far from their middle. In mm, in the same frame as the drill reader (src/lib/board/copper-pads.ts).
 */
export function circlesFromSvg(svg: string | null | undefined): { x: number; y: number; d: number }[] {
  if (!svg) return [];
  const unit = (/<svg[^>]*\swidth="[\d.]+in"/.test(svg.slice(0, 800)) ? 25.4 : 1) / 1000;
  const out: { x: number; y: number; d: number }[] = [];
  for (const tag of svg.match(/<path\b[^>]*>/g) ?? []) {
    const d = tag.match(/\sd="([^"]*)"/)?.[1] ?? "";
    for (const sub of d.match(/M[^M]*/g) ?? []) {
      // Arcs only, every one of the same radius ("A r r 0 0 1 x y r r 0 0 1 x y …").
      const body = sub.replace(/^M\s*[-\d.e]+[\s,]+[-\d.e]+\s*/, "");
      if (!/^A/.test(body.trim()) || /[LHVlhv]/.test(body)) continue;
      const nums = (body.replace(/[Aa]/g, " ").match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
      if (nums.length < 14 || nums.length % 7) continue;
      const radii = nums.filter((_, i) => i % 7 === 0);
      const r = radii[0];
      if (!(r > 0) || radii.some((v, i) => Math.abs(v - r) > r * 0.02 || Math.abs(nums[i * 7 + 1] - r) > r * 0.02)) continue;
      const pts = pathPoints(sub)[0] ?? [];
      // The ends, the closing one (back at the start) once.
      const ends = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) > r * 0.01);
      const last = pts.at(-1);
      if (!last || Math.hypot(last[0] - pts[0][0], last[1] - pts[0][1]) > r * 0.05 || ends.length < 2) continue;
      const cx = ends.reduce((s, p) => s + p[0], 0) / ends.length;
      const cy = ends.reduce((s, p) => s + p[1], 0) / ends.length;
      if (ends.some((p) => Math.abs(Math.hypot(p[0] - cx, p[1] - cy) - r) > r * 0.1)) continue;
      out.push({ x: Math.round(cx * unit * 1000) / 1000, y: Math.round(cy * unit * 1000) / 1000, d: Math.round(2 * r * unit * 100) / 100 });
    }
  }
  return out;
}
