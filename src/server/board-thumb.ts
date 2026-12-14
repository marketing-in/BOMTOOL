import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { bodyFor, packageFromFootprint, type BodySpec } from "@/lib/board/bodies";
import { bodyFromFootprint, kindForLine, squareUp } from "@/lib/board/find-parts";
import { buildSheets, layerPlace, type Sheet } from "@/lib/board/layer-place";
import { expandRefDes } from "@/lib/refdes";
import { boardFrameFor } from "@/server/workflow";
import { slimArtwork, SVG_HEAD } from "@/server/board-art";
import { filedAt, type FiledAt, type FileAngles, type PlacedNote } from "@/lib/board/placed-note";
import { MANUAL } from "@/lib/board/manual-snap";
import { stackupOf } from "@/lib/board/stackup";

/** A placed part as the small board picture needs it: where it sits and what its body looks like from above. */
export type ThumbPart = {
  refDes: string;
  x: number;
  y: number;
  rotation: number;
  side: "TOP" | "BOTTOM";
  body: BodySpec;
  dnp: boolean;
  /** What is printed on the body. */
  mark: string | null;
  /** Where its placement file has it, beside where it is drawn, and why they differ (Phase 86). */
  file?: FiledAt;
};
export type BoardThumb = { width: number; height: number; thickness: number; artwork: boolean; maskColor: string; parts: ThumbPart[] };

const loadPackages = cache(() => db.package.findMany());

/**
 * The board of one BoM revision for a small picture (Phase 26): the placed parts with their bodies, board-centred,
 * and whether the Gerber drawing of the top side is on file. It reads the placements, the frame of the drawing and
 * the package sizes — never the drawing itself or the BoM analysis — so a list of BoMs can ask for one per card.
 * Null when nothing was placed: without a pick-and-place file or Gerber components there is no real board to draw.
 */
export const boardThumbFor = cache(async (revisionId: string): Promise<BoardThumb | null> => {
  const [board, frame, placements, lines, packages] = await Promise.all([
    db.boardModel.findUnique({ where: { revisionId }, select: { widthMm: true, heightMm: true, thicknessMm: true, maskColor: true, alignment: true } }),
    boardFrameFor(revisionId).catch(() => null),
    db.placement.findMany({ where: { revisionId }, select: { refDes: true, x: true, y: true, rotation: true, side: true, footprint: true, bomLineId: true, cadX: true, cadY: true, cadRotation: true, snap: true } }),
    db.bomLine.findMany({ where: { revisionId }, select: { id: true, refDes: true, dnp: true, part: { select: { mpn: true, category: { select: { slug: true } }, package: true } } } }),
    loadPackages(),
  ]);
  if (!board || !placements.length) return null;
  const box = frame?.box ?? { x: 0, y: 0, w: board.widthMm, h: board.heightMm };
  const names = packages.map((p) => p.name);
  const byId = new Map(lines.map((l) => [l.id, l]));
  const byRef = new Map<string, (typeof lines)[number]>();
  for (const l of lines) for (const r of expandRefDes(l.refDes)) byRef.set(r, l);

  // Where the placement file has each part (Phase 86): the offset the aligner lined the file up by, and its notes.
  const aligned = (board.alignment ?? {}) as { dx?: number; dy?: number; placed?: Record<string, PlacedNote>; angles?: FileAngles };
  const registration = { dx: aligned.dx ?? 0, dy: aligned.dy ?? 0 };
  const parts = placements.map((pl): ThumbPart => {
    const line = (pl.bomLineId && byId.get(pl.bomLineId)) || byRef.get(pl.refDes) || null;
    const p = line?.part ?? null;
    const pkg = p?.package ?? packages.find((k) => k.name === packageFromFootprint(pl.footprint, names)) ?? null;
    // No part yet (a footprint read off the Gerbers): size the body from the footprint's own name.
    const kind = pl.footprint ? kindForLine(pl.refDes, pl.footprint, null, null) : null;
    const body = !pkg && !p && pl.footprint ? bodyFromFootprint(pl.footprint, kind && kind !== "passive" ? kind : undefined) : bodyFor(pkg, { category: p?.category.slug ?? null, mpn: p?.mpn });
    const side = pl.side === "BOTTOM" ? "BOTTOM" : "TOP";
    const file = pl.snap !== "silk" && pl.snap !== MANUAL ? filedAt({ ...pl, side }, { registration, note: aligned.placed?.[pl.refDes] ?? null, angles: aligned.angles ?? null }) : null;
    return { refDes: pl.refDes, x: pl.x - box.x - box.w / 2, y: pl.y - box.y - box.h / 2, rotation: squareUp(pl.rotation), side, body, dnp: line?.dnp ?? false, mark: p?.mpn ?? null, ...(file ? { file } : {}) };
  });
  return { width: box.w, height: box.h, thickness: board.thicknessMm, artwork: !!frame?.hasTop, maskColor: board.maskColor, parts };
});

/** One sheet of the board pulled apart, with where each of its drawings sits (mm from the board's top-left). */
export type StackSheet = Sheet & { images: { href: string; x: number; y: number; w: number; h: number }[] };
export type BoardStack = {
  width: number;
  height: number;
  thickness: number;
  layerCount: number;
  /** True when the layers come from uploaded Gerbers; false when only the layer count is known. */
  gerbers: boolean;
  maskColor: string;
  /** The finished faces on file (the whole top or bottom side as one drawing). */
  faces: { top: boolean; bottom: boolean };
  sheets: StackSheet[];
  parts: ThumbPart[];
};

/**
 * The board of one BoM revision pulled apart, layer by layer (Phase 27): the sheets top to bottom, each with the
 * address and place of its layer drawings, and the placed parts. Only the head of each drawing is used here (its
 * frame, kept with the slim artwork); the drawings themselves are fetched by the picture as images.
 */
export const boardStackFor = cache(async (revisionId: string): Promise<BoardStack | null> => {
  const [board, thumb, art, rev] = await Promise.all([
    db.boardModel.findUnique({ where: { revisionId }, select: { source: true, widthMm: true, heightMm: true, thicknessMm: true, layerCount: true, finish: true, maskColor: true, silkColor: true, files: true } }),
    boardThumbFor(revisionId).catch(() => null),
    // The slim artwork (src/server/board-art.ts): asking the database for parts of the drawings unpacks all of
    // them each time, and a small database runs out of memory on a large board.
    slimArtwork(revisionId).catch(() => null),
    db.bomRevision.findUnique({ where: { id: revisionId }, select: { bom: { select: { project: { select: { boardSpec: true } } } } } }),
  ]);
  if (!board) return null;
  // The build as the bare-board step has it, with the figures nobody said marked assumed (src/lib/board/stackup.ts).
  const stack = stackupOf({ spec: (rev?.bom.project.boardSpec ?? null) as Parameters<typeof stackupOf>[0]["spec"], board, files: board.files });
  const assumed = (k: keyof typeof stack.said) => stack.said[k].by === "assumed";
  const layers = (art?.layers ?? []).map((l) => ({ key: l.key, type: l.type as string, side: l.side as string, index: l.index ?? null, head: l.head ?? l.svg?.slice(0, SVG_HEAD) ?? null }));
  const box = art?.box ?? { x: 0, y: 0, w: board.widthMm, h: board.heightMm };
  const frame = { width: box.w, height: box.h, origin: { x: box.x, y: box.y } };
  // A drawing with nothing in it (an empty silkscreen file) has no size: leave it out.
  // (The attribute after a space: every drawing also carries stroke-width="0".)
  const drawn = layers.filter((l) => l.key && l.head && !/\swidth="0"/.test(l.head));
  const head = new Map(drawn.map((l) => [l.key, l.head!]));
  const sheets = buildSheets({
    layerCount: board.layerCount,
    thicknessMm: stack.values.thicknessMm,
    maskColor: stack.values.mask,
    finish: stack.values.finish,
    copperOz: stack.values.copperOz,
    assumed: { thickness: assumed("thicknessMm"), finish: assumed("finish"), copper: assumed("copperOz"), mask: assumed("mask") },
    layers: drawn.map((l) => ({ key: l.key, type: l.type, side: l.side, index: l.index })),
  }).map((s): StackSheet => ({
    ...s,
    images: s.draw.map((d) => ({ href: `/boms/${revisionId}/picture?layer=${encodeURIComponent(d.layer)}&color=${d.color}`, ...layerPlace(head.get(d.layer) ?? "", frame) })),
  }));
  return {
    width: box.w,
    height: box.h,
    thickness: stack.values.thicknessMm,
    layerCount: board.layerCount,
    gerbers: board.source === "gerber" && drawn.length > 0,
    maskColor: stack.values.mask,
    faces: { top: !!art?.top, bottom: !!art?.bottom },
    sheets,
    parts: thumb?.parts ?? [],
  };
});
