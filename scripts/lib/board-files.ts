/**
 * Reading a board's fabrication files from disk with the application's own readers: for the tools that draw or score
 * a reading (placement-picture.ts, board-sweep.ts). Nothing is sent anywhere and no database is used.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

export type Layer = { type: string; side: string; svg: string };
export type BoardBox = { x: number; y: number; w: number; h: number };

export const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));

/** The outer layers of a board as drawings, and the board's extent, from a Gerber zip / rar / folder / list of files. */
export async function loadBoard(path: string | string[]): Promise<{ layers: Layer[]; box: BoardBox; edge?: { from: string } | null; files: string[]; notes: string[] }> {
  const { openArchives } = await import("@/lib/board/archive");
  const { sortBoardFiles } = await import("@/lib/board/upload");
  const { renderGerbers } = await import("@/server/board");
  const paths = (Array.isArray(path) ? path : [path]).flatMap((p) => (statSync(p).isDirectory() ? walk(p) : [p]));
  const files = await openArchives(paths.map((p) => ({ name: basename(p), bytes: new Uint8Array(readFileSync(p)) })));
  const sorted = sortBoardFiles(files);
  if (!sorted.gerbers.length) throw new Error("No Gerber or drill layers among the files.");
  const { artwork, edge } = await renderGerbers(sorted.gerbers, { maskColor: "green", finish: "ENIG" });
  if (!artwork.box) throw new Error("The Gerbers gave no board outline or extent.");
  return { layers: (artwork.layers as Layer[]).filter((l) => l.side !== "inner"), box: artwork.box, edge, files: sorted.gerbers.map((g) => g.name), notes: sorted.notes };
}
