/**
 * What the app's own reader sees in a set of Gerbers, as plain numbers: the board's size, and per layer how many
 * pads are flashed and how many holes are drilled. The other half of the gerbonara cross-check
 * (.claude/skills/gerbonara-crosscheck): an independent parser prints the same facts for the same files, and a
 * difference between the two is a reading fault to look into — in the reader, by a general rule.
 *
 *   npx tsx scripts/gerber-facts.ts "<gerbers zip|rar|folder>" [--json]
 *
 * Reads local files only; no database, nothing sent anywhere.
 */
import { copperPads, flashesFromSvg, holesFromSvg } from "@/lib/board/copper-pads";
import { loadBoard } from "./lib/board-files";

async function main() {
  const args = process.argv.slice(2);
  const path = args.find((a) => !a.startsWith("--"));
  if (!path) {
    console.error('Usage: npx tsx scripts/gerber-facts.ts "<gerbers zip|rar|folder>" [--json]');
    process.exit(1);
  }
  const board = await loadBoard(path);
  const layers = board.layers.map((l) => ({
    type: l.type,
    side: l.side,
    flashes: l.type === "drill" ? 0 : flashesFromSvg(l.svg).length,
    holes: l.type === "drill" ? holesFromSvg(l.svg).length : 0,
  }));
  const pads = copperPads(board.layers);
  const facts = {
    files: board.files,
    notes: board.notes,
    boardMm: { width: Math.round(board.box.w * 100) / 100, height: Math.round(board.box.h * 100) / 100 },
    // What the size was measured on: the closed outline, the edge drawn on every layer, or the drawing's extent.
    boardFrom: board.edge?.from ?? null,
    layers,
    copperPads: { top: pads.top.length, bottom: pads.bottom.length, drilledTop: pads.top.filter((p) => p.hole > 0).length },
  };
  if (args.includes("--json")) {
    console.log(JSON.stringify(facts, null, 1));
    return;
  }
  console.log(`board ${facts.boardMm.width} x ${facts.boardMm.height} mm${facts.boardFrom ? ` (${facts.boardFrom})` : ""} · ${board.files.length} files read`);
  for (const l of layers) console.log(`${(l.type + " " + l.side).padEnd(22)} ${l.type === "drill" ? `${l.holes} holes` : `${l.flashes} flashes`}`);
  console.log(`copper pads (as the placer uses them): top ${facts.copperPads.top} (${facts.copperPads.drilledTop} drilled), bottom ${facts.copperPads.bottom}`);
  for (const n of board.notes) console.log(`note: ${n}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
