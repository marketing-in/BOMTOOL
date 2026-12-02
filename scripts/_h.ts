import { loadBoard } from "./lib/board-files";
async function main() {
  const { readBoardOnSilk } = await import("@/lib/board/place-from-silk");
  const { layers, box } = await loadBoard(".corpus/hellen154/gerbers");
  const { footprints, top } = readBoardOnSilk(layers, undefined);
  // The area of the picture: x 40..56 mm from the left, 26..37 mm from the top.
  const [x0, x1] = [box.x + 40, box.x + 56];
  const [y1, y0] = [box.y + box.h - 26, box.y + box.h - 37];
  const f = (n: number) => n.toFixed(1);
  console.log("outlines in area:");
  for (const o of top.outlines.filter((o) => o.x1 > x0 && o.x0 < x1 && o.y1 > y0 && o.y0 < y1)) console.log("  ", f(o.x0 - box.x), f(box.y + box.h - o.y1), "size", f(o.x1 - o.x0) + "×" + f(o.y1 - o.y0), o.closed ? "closed" : "open", "n" + o.strokes, o.edges ? "edges" + o.edges.length / 4 : "");
  console.log("footprints in area:");
  for (const fp of footprints.filter((p) => p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1)) console.log("  ", fp.kind, fp.pads.length, "pads", fp.read.label, "at", f(fp.x - box.x), f(box.y + box.h - fp.y), "box", f(fp.box.x1 - fp.box.x0) + "×" + f(fp.box.y1 - fp.box.y0), "holes", fp.pads.map((p) => p.hole).join(","));
}
main().then(() => process.exit(0));
