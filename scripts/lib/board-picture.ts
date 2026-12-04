/**
 * One picture of what the placement reader did with a board: copper, drills and silkscreen from the Gerbers, every
 * footprint boxed and named, every designator read off the silkscreen. Shared by placement-picture.ts and
 * board-sweep.ts. Colours: green box = placed by its printed designator · orange = placed by fit · grey dashed = a
 * footprint nobody claimed · small text = lettering read (red when it reads as a designator that was not placed).
 * With `truth` (where a position file says each part is): a cross at each point, red where the reader put the
 * designator somewhere else or nowhere.
 */
import type { Footprint } from "@/lib/board/footprints";
import type { PlaceResult, SilkSide } from "@/lib/board/place-from-silk";
import { layerPlace } from "@/lib/board/layer-place";
import type { BoardBox, Layer } from "./board-files";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export type TruthPoint = { refDes: string; x: number; y: number; side: "TOP" | "BOTTOM"; ok: boolean };

export function pictureHtml(a: { layers: Layer[]; box: BoardBox; footprints: Footprint[]; top: SilkSide; bottom: SilkSide; result: PlaceResult; side: "top" | "bottom"; title: string; expected: number; truth?: TruthPoint[] }): string {
  const { layers, box, footprints, result: res, side } = a;
  const S = side === "top" ? a.top : a.bottom;
  const boardSide = side === "top" ? "TOP" : "BOTTOM";
  const svgOf = (type: string, s: string) => layers.find((l) => l.type === type && l.side === s)?.svg ?? null;
  const X = (gx: number) => gx - box.x;
  const Y = (gy: number) => box.y + box.h - gy;
  const layer = (type: string, s: string, color: string, opacity: number) => {
    const svg = svgOf(type, s);
    if (!svg) return "";
    const p = layerPlace(svg, { width: box.w, height: box.h, origin: { x: box.x, y: box.y } });
    return svg.replace(/<svg\b([^>]*)>/, (_m, attrs: string) => `<svg${attrs.replace(/\s(width|height|x|y)="[^"]*"/g, "")} x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" preserveAspectRatio="none" style="color:${color};opacity:${opacity}">`);
  };
  const joinedBoxes: { p: (typeof res.placements)[number]; box: { x0: number; y0: number; x1: number; y1: number }; tht: boolean }[] = [];
  const placedBy = new Map(res.placements.map((p) => [p.footprintId, p]));
  // A land the placer joined from several pin groups (a connector, a tactile switch): "id+id+id". Its members are
  // drawn as one box, the part's.
  for (const p of res.placements) {
    const ids = p.footprintId.split("+");
    if (ids.length < 2) continue;
    const members = footprints.filter((f) => ids.includes(f.id));
    if (!members.length) continue;
    const box = { x0: Math.min(...members.map((f) => f.box.x0)), y0: Math.min(...members.map((f) => f.box.y0)), x1: Math.max(...members.map((f) => f.box.x1)), y1: Math.max(...members.map((f) => f.box.y1)) };
    for (const f of members) placedBy.set(f.id, { ...p, footprintId: "" });
    joinedBoxes.push({ p, box, tht: members.every((f) => f.tht) });
  }
  const placedRefs = new Set(res.placements.map((p) => p.refDes.toUpperCase()));
  const marks: string[] = [];
  for (const f of [...footprints, ...joinedBoxes.map(({ p, box, tht }) => ({ id: p.footprintId, side: p.side, tht, box }))]) {
    const p = placedBy.get(f.id);
    // A member of a joined land is drawn with the whole.
    if (p && p.footprintId === "") continue;
    // Through-hole footprints are found once, as "TOP": drawn on both sides.
    if (!f.tht && f.side !== boardSide) continue;
    if (p && p.side !== boardSide && !f.tht) continue;
    const [x0, y0, w, h] = [X(f.box.x0), Y(f.box.y1), f.box.x1 - f.box.x0, f.box.y1 - f.box.y0];
    const colour = !p ? "#8a8a86" : p.side !== boardSide ? "#9aa7b5" : p.how === "label" ? "#128a3c" : p.how === "fit" ? "#d97706" : "#6d28d9";
    marks.push(`<rect x="${x0.toFixed(3)}" y="${y0.toFixed(3)}" width="${w.toFixed(3)}" height="${h.toFixed(3)}" fill="${p ? colour : "none"}" fill-opacity="0.16" stroke="${colour}" stroke-width="0.12"${p ? "" : ' stroke-dasharray="0.5 0.35"'}/>`);
    if (p) {
      const size = Math.max(0.7, Math.min(1.6, Math.min(w, h) * 0.55, (Math.max(w, h) / Math.max(2, p.refDes.length)) * 1.3));
      marks.push(`<text x="${(x0 + w / 2).toFixed(3)}" y="${(y0 + h / 2).toFixed(3)}" font-size="${size.toFixed(2)}" fill="${p.side !== boardSide ? "#5b6b7c" : "#111"}" stroke="#fff" stroke-width="0.08" paint-order="stroke" text-anchor="middle" dominant-baseline="central" font-weight="700">${esc(p.refDes)}</text>`);
    }
  }
  for (const l of S.labels) {
    const isRef = !!l.designator;
    const lost = isRef && !placedRefs.has(l.text.toUpperCase());
    marks.push(`<text x="${X(l.x).toFixed(3)}" y="${(Y(l.y) - l.height * 0.75).toFixed(3)}" font-size="${Math.max(0.55, l.height * 0.55).toFixed(2)}" fill="${lost ? "#c81e1e" : "#1f3fae"}" text-anchor="middle" font-style="italic">${esc(l.text)}${lost ? " ×" : ""}</text>`);
  }
  for (const t of a.truth ?? []) {
    if (t.side !== boardSide) continue;
    const [x, y, c] = [X(t.x), Y(t.y), t.ok ? "#0b6b2e" : "#d0021b"];
    marks.push(`<path d="M${(x - 0.5).toFixed(3)} ${y.toFixed(3)}H${(x + 0.5).toFixed(3)}M${x.toFixed(3)} ${(y - 0.5).toFixed(3)}V${(y + 0.5).toFixed(3)}" stroke="${c}" stroke-width="${t.ok ? 0.08 : 0.16}"/>`);
    if (!t.ok) marks.push(`<text x="${(x + 0.6).toFixed(3)}" y="${(y - 0.3).toFixed(3)}" font-size="0.8" fill="${c}" font-weight="700" stroke="#fff" stroke-width="0.06" paint-order="stroke">${esc(t.refDes)}</text>`);
  }
  const pad = 4;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Placements — ${esc(a.title)} — ${side}</title>
<style>html,body{margin:0;background:#f6f5f1;font:13px/1.4 system-ui,sans-serif;color:#1a1a18}svg.board{display:block;width:100%;height:auto;background:#fff}p{margin:8px 12px}</style></head><body>
<p><b>${esc(a.title)}</b> · ${side} side · ${res.placements.length} of ${a.expected} designators placed · ${footprints.length} footprints · missing: ${esc(res.report.missing.join(", ") || "none")}</p>
<svg class="board" xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${box.w + pad * 2} ${box.h + pad * 2}" data-w="${box.w}" data-h="${box.h}">
<rect x="0" y="0" width="${box.w}" height="${box.h}" fill="#fbfaf6" stroke="#444" stroke-width="0.15"/>
${layer("copper", side, "#c98a4b", 0.55)}
${layer("drill", "all", "#222", 0.8)}${layer("drill", side, "#222", 0.8)}
${layer("silkscreen", side, "#3d3d3a", 0.75)}
${marks.join("\n")}
</svg></body></html>`;
}
