/**
 * Reads KiCad's official footprint library (the .pretty folders of kicad-footprints) into the compact table the app
 * keeps as knowledge: for every footprint its library, how it is mounted, its pin count, the extent of its land
 * pattern, its pad pitch and its body size (Phase 50).
 *
 *   npx tsx scripts/kicad-footprints.ts "<folder of kicad-footprints>" --tag 10.0.8
 *
 * The library is downloaded by hand (https://gitlab.com/kicad/libraries/kicad-footprints, mirrored at
 * https://github.com/KiCad/kicad-footprints) and is not kept in this repository: only the table made from it is
 * (src/knowledge/data/kicad-footprints.data.ts), under the library's own licence, CC-BY-SA 4.0 with KiCad's exception.
 * The files are read as text; nothing in them is run.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const tagAt = args.indexOf("--tag");
const tag = tagAt >= 0 ? args[tagAt + 1] : "unknown";
const root = args.find((a, i) => !a.startsWith("--") && (tagAt < 0 || i !== tagAt + 1));
if (!root) {
  console.error('Usage: npx tsx scripts/kicad-footprints.ts "<folder of kicad-footprints>" --tag <release>');
  process.exit(1);
}

/** Libraries that hold no part a line assembles: drawings, holes, board features. */
const SKIP = new Set(["Symbol", "Calibration_Scale", "Panelization", "NetTie", "MountingHole", "Mounting_Wuerth", "MountingEquipment", "Fiducial"]);

type Node = string | Node[];

/** An s-expression as nested lists of atoms; quoted strings keep their text. */
function parse(text: string): Node[] {
  const stack: Node[][] = [[]];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "(") {
      const list: Node[] = [];
      stack[stack.length - 1].push(list);
      stack.push(list);
      i++;
    } else if (c === ")") {
      if (stack.length > 1) stack.pop();
      i++;
    } else if (c === '"') {
      let s = "";
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < text.length) i++;
        s += text[i++];
      }
      i++;
      stack[stack.length - 1].push(s);
    } else if (/\s/.test(c)) {
      i++;
    } else {
      let j = i;
      while (j < text.length && !/[\s()]/.test(text[j])) j++;
      stack[stack.length - 1].push(text.slice(i, j));
      i = j;
    }
  }
  return stack[0];
}

const head = (n: Node) => (Array.isArray(n) && typeof n[0] === "string" ? n[0] : null);
const child = (n: Node[], name: string) => n.find((c) => head(c) === name) as Node[] | undefined;
const children = (n: Node[], name: string) => n.filter((c) => head(c) === name) as Node[][];
const nums = (n: Node[] | undefined) => (n ?? []).slice(1).map(Number).filter((v) => Number.isFinite(v));
const r2 = (v: number) => Math.round(v * 100) / 100;

type Box = { x0: number; y0: number; x1: number; y1: number };
const grow = (b: Box | null, x: number, y: number): Box => (b ? { x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) } : { x0: x, y0: y, x1: x, y1: y });

/** The box of everything drawn on one layer (lines, rectangles, polygons, circles, arcs). */
function drawnBox(fp: Node[], layer: string): Box | null {
  let b: Box | null = null;
  for (const g of fp) {
    const h = head(g);
    if (!h || !/^fp_(line|rect|poly|circle|arc)$/.test(h)) continue;
    const n = g as Node[];
    if ((child(n, "layer")?.[1] as string | undefined) !== layer) continue;
    if (h === "fp_circle") {
      const [cx, cy] = nums(child(n, "center"));
      const [ex, ey] = nums(child(n, "end"));
      const r = Math.hypot(ex - cx, ey - cy);
      b = grow(grow(b, cx - r, cy - r), cx + r, cy + r);
      continue;
    }
    for (const key of ["start", "mid", "end"]) {
      const p = nums(child(n, key));
      if (p.length >= 2) b = grow(b, p[0], p[1]);
    }
    for (const xy of children(child(n, "pts") ?? [], "xy")) {
      const p = nums(xy);
      if (p.length >= 2) b = grow(b, p[0], p[1]);
    }
  }
  return b;
}

type Pad = { n: string; x: number; y: number; w: number; h: number; tht: boolean };

function padsOf(fp: Node[]): Pad[] {
  const out: Pad[] = [];
  for (const p of children(fp, "pad")) {
    const number = typeof p[1] === "string" ? p[1] : "";
    const type = p[2];
    // Mounting holes and paste-only apertures are no pins.
    if (type === "np_thru_hole" || !number) continue;
    const layers = (child(p, "layers") ?? []).slice(1).join(" ");
    if (!/Cu/.test(layers)) continue;
    const at = nums(child(p, "at"));
    const size = nums(child(p, "size"));
    if (at.length < 2 || size.length < 2) continue;
    const turned = Math.abs(((at[2] ?? 0) % 180) - 90) < 1;
    out.push({ n: number, x: at[0], y: at[1], w: turned ? size[1] : size[0], h: turned ? size[0] : size[1], tht: type === "thru_hole" });
  }
  return out;
}

/** The usual distance between neighbouring pins: the most common nearest-neighbour spacing. */
function pitchOf(pads: Pad[]): number {
  if (pads.length < 2) return 0;
  const near: number[] = [];
  for (const a of pads) {
    let best = Infinity;
    for (const b of pads) if (b !== a && b.n !== a.n) best = Math.min(best, Math.hypot(a.x - b.x, a.y - b.y));
    if (Number.isFinite(best)) near.push(r2(best));
  }
  const count = new Map<number, number>();
  for (const v of near) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

const libs: string[] = [];
const table: Record<string, (number | string)[]> = {};
const seen = new Set<string>();
let read = 0, kept = 0, twice = 0, noPads = 0, noModel = 0, movedModels = 0;

for (const dir of readdirSync(root).filter((d) => d.endsWith(".pretty")).sort()) {
  const lib = dir.replace(/\.pretty$/, "");
  if (SKIP.has(lib)) continue;
  let li = -1;
  for (const file of readdirSync(join(root, dir)).filter((f) => f.endsWith(".kicad_mod")).sort()) {
    read++;
    const fp = parse(readFileSync(join(root, dir, file), "utf8"))[0];
    if (!Array.isArray(fp) || (fp[0] !== "footprint" && fp[0] !== "module") || typeof fp[1] !== "string") continue;
    const pads = padsOf(fp);
    if (!pads.length) {
      noPads++;
      continue;
    }
    // Under the library's own spelling (a model's file is asked for by it); looked up without regard to case.
    const key = fp[1];
    if (table[key] || seen.has(key.toUpperCase())) {
      twice++;
      continue;
    }
    let land: Box | null = null;
    for (const p of pads) land = grow(grow(land, p.x - p.w / 2, p.y - p.h / 2), p.x + p.w / 2, p.y + p.h / 2);
    const [lx, ly] = [land!.x1 - land!.x0, land!.y1 - land!.y0];
    // The body: what is drawn on the fabrication layer; else the courtyard less its clearance; else the land.
    const fab = drawnBox(fp, "F.Fab") ?? drawnBox(fp, "B.Fab");
    const yard = drawnBox(fp, "F.CrtYd") ?? drawnBox(fp, "B.CrtYd");
    const [bx, by] = fab ? [fab.x1 - fab.x0, fab.y1 - fab.y0] : yard ? [Math.max(0.2, yard.x1 - yard.x0 - 0.5), Math.max(0.2, yard.y1 - yard.y0 - 0.5)] : [lx, ly];
    // Length along the body's longer side; the land's extent is given along the same two axes.
    const alongX = bx >= by;
    const pins = new Set(pads.map((p) => p.n)).size;
    const tht = pads.filter((p) => p.tht).length * 2 >= pads.length;
    // An exposed pad: one pad far larger than the usual one, in the middle of the land.
    const areas = pads.map((p) => p.w * p.h).sort((a, b) => a - b);
    const usual = areas[Math.floor(areas.length / 2)];
    const [cx, cy] = [(land!.x0 + land!.x1) / 2, (land!.y0 + land!.y1) / 2];
    const ep = pins >= 4 && pads.some((p) => p.w * p.h >= usual * 4 && Math.abs(p.x - cx) <= lx * 0.15 + 0.05 && Math.abs(p.y - cy) <= ly * 0.15 + 0.05);
    seen.add(key.toUpperCase());
    if (li < 0) li = libs.push(lib) - 1;
    // Its 3D model in kicad-packages3D: "" when it is the footprint's own name in the library's own folder (the
    // usual case), "Folder/Name" when another, "-" when there is none or it is turned, moved or scaled on the footprint.
    const m = child(fp, "model");
    const path = typeof m?.[1] === "string" ? m[1].match(/([^/]+)\.3dshapes\/(.+)\.(?:step|stp|wrl)$/i) : null;
    const moved = m ? [...nums((child(child(m, "offset") ?? [], "xyz") ?? []) as Node[]), ...nums((child(child(m, "rotate") ?? [], "xyz") ?? []) as Node[])].some((v) => Math.abs(v) > 0.001) || nums((child(child(m, "scale") ?? [], "xyz") ?? []) as Node[]).some((v) => Math.abs(v - 1) > 0.001) : false;
    if (!path) noModel++;
    else if (moved) movedModels++;
    const model = !path || moved ? "-" : path[1] === lib && path[2] === fp[1] ? "" : `${path[1]}/${path[2]}`;
    table[key] = [li, tht ? 1 : 0, pins, r2(alongX ? lx : ly), r2(alongX ? ly : lx), pitchOf(pads), r2(Math.max(bx, by)), r2(Math.min(bx, by)), ep ? 1 : 0, r2(cx), r2(cy), alongX ? 1 : 0, model];
    kept++;
  }
}

const out = {
  version: tag,
  source: "KiCad footprint library — https://gitlab.com/kicad/libraries/kicad-footprints (mirror: https://github.com/KiCad/kicad-footprints)",
  licence: "CC-BY-SA 4.0 with the KiCad library exception — https://www.kicad.org/libraries/license/",
  columns: ["library", "throughHole", "pins", "landLength", "landWidth", "pitch", "bodyLength", "bodyWidth", "exposedPad", "landCentreX", "landCentreY", "longAlongX", "model"],
  libraries: libs,
  footprints: table,
};
// Kept as one string in a module, read on first use (src/knowledge/kicad-footprints.ts): a JSON import of fifteen
// thousand keys makes the type checker infer every one of them.
const file = join(process.cwd(), "src", "knowledge", "data", "kicad-footprints.data.ts");
const json = JSON.stringify(out);
writeFileSync(
  file,
  `// Generated by scripts/kicad-footprints.ts from the KiCad footprint library ${tag} — do not edit.\n// ${out.licence}\nexport const KICAD_FOOTPRINTS_JSON = ${JSON.stringify(json)};\n`,
);
console.log(`${read} footprint files read · ${kept} kept from ${libs.length} libraries · ${twice} names already taken by an earlier library · ${noPads} without pins`);
console.log(`${noModel} without a 3D model · ${movedModels} with a model turned, moved or scaled on the footprint (left out)`);
console.log(`${file} · ${(json.length / 1024).toFixed(0)} KB`);
