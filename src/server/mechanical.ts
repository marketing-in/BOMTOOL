import "server-only";
import { db } from "@/lib/db";
import { fullArtwork, boardHead, slimArtwork } from "@/server/board-art";
import { getCache } from "@/server/sourcing/cache";
import { holesFromSvg } from "@/lib/board/copper-pads";
import { circlesFromSvg } from "@/lib/board/mount-holes";
import { boardRefs } from "@/lib/refdes";
import { MANUAL, fromStudio, toStudio, type Box } from "@/lib/board/manual-snap";
import { MECHANICAL_PREFIX } from "@/knowledge/mechanical";

/**
 * Parts marked on the board by hand (Phase 67): screws, standoffs, nuts and washers, and parts the board's files do not
 * place — a power module the board sits on. Each is a placement with `snap: "manual"`, in the board's own millimetres
 * like every other; the page works in the studio's frame (centred on the board, y down) and this file turns one into
 * the other.
 */


/** The studio's frame for a revision: the box the viewer centres the board in (src/server/board-view.ts). */
export async function boardBox(revisionId: string): Promise<Box | null> {
  const board = await db.boardModel.findUnique({ where: { revisionId }, select: { widthMm: true, heightMm: true } });
  if (!board) return null;
  const art = await slimArtwork(revisionId).catch(() => null);
  return art?.box ?? { x: 0, y: 0, w: board.widthMm, h: board.heightMm };
}


const HOLES = new Map<string, { x: number; y: number; d: number }[]>();

/**
 * The board's mounting holes, in board millimetres: holes from 2.2 to 8.5 mm (an M2 to an M8 clearance), drilled or drawn on the outline,
 * where a screw or a standoff goes. Read once per Gerber upload and kept (memory, then the shared cache).
 */
export async function mountingHoles(revisionId: string): Promise<{ x: number; y: number; d: number }[]> {
  const head = await boardHead(revisionId);
  if (!head || head.source !== "gerber") return [];
  const key = `holes2:${revisionId}:${new Date(head.updatedAt).getTime()}`;
  const mem = HOLES.get(key);
  if (mem) return mem;
  const cache = await getCache(db).catch(() => null);
  const shared = await cache?.get<{ x: number; y: number; d: number }[]>(key).catch(() => null);
  if (Array.isArray(shared)) {
    HOLES.set(key, shared);
    return shared;
  }
  const full = await fullArtwork(revisionId);
  // Drilled, or drawn as circles on the outline (many CAD tools draw mounting holes there, not in the drill file).
  const all = [
    ...(full?.layers ?? []).filter((l) => l.type === "drill").flatMap((l) => holesFromSvg(l.svg)),
    ...(full?.layers ?? []).filter((l) => l.type === "outline").flatMap((l) => circlesFromSvg(l.svg)),
  ];
  const holes: { x: number; y: number; d: number }[] = [];
  for (const h of all) {
    if (h.d < 2.2 || h.d > 8.5) continue;
    if (holes.some((q) => Math.hypot(q.x - h.x, q.y - h.y) < 0.5)) continue;
    holes.push({ x: Math.round(h.x * 1000) / 1000, y: Math.round(h.y * 1000) / 1000, d: Math.round(h.d * 100) / 100 });
  }
  await cache?.set(key, holes, 30 * 86_400).catch(() => undefined);
  if (HOLES.size > 24) HOLES.delete(HOLES.keys().next().value!);
  HOLES.set(key, holes);
  return holes;
}

/** A BoM line that can be marked: one with designators the board does not place, or one that gives none (eight standoffs). */
export type MarkLine = {
  id: string;
  lineNo: number;
  mpn: string | null;
  description: string | null;
  /** Its designators not placed yet, in order (empty for a line that names none). */
  open: string[];
  /** How many a board takes, and how many are on the board (placed or marked). */
  qty: number;
  placed: number;
};

export type Mark = { id: string; refDes: string; x: number; y: number; rotation: number; side: "TOP" | "BOTTOM"; lineId: string | null; lineNo: number | null; words: string | null };

export type MechanicalData = { marks: Mark[]; lines: MarkLine[]; holes: { x: number; y: number; d: number }[] };

/** What the marking panel needs: the marks, the lines left to mark, the mounting holes — all in the studio's frame. */
export async function mechanicalFor(revisionId: string): Promise<MechanicalData | null> {
  const box = await boardBox(revisionId);
  if (!box) return null;
  const [lines, placements, holes] = await Promise.all([
    db.bomLine.findMany({ where: { revisionId, dnp: false }, orderBy: { lineNo: "asc" }, select: { id: true, lineNo: true, refDes: true, qtyPerBoard: true, rawMpn: true, rawDescription: true } }),
    db.placement.findMany({ where: { revisionId }, select: { id: true, refDes: true, x: true, y: true, rotation: true, side: true, bomLineId: true, snap: true, footprint: true } }),
    mountingHoles(revisionId).catch(() => []),
  ]);
  const placedRefs = new Set(placements.map((p) => p.refDes.toUpperCase()));
  const lineNo = new Map(lines.map((l) => [l.id, l.lineNo]));
  const marks: Mark[] = placements
    .filter((p) => p.snap === MANUAL)
    .map((p) => ({ id: p.id, refDes: p.refDes, ...toStudio(box, p.x, p.y), rotation: p.rotation, side: p.side === "BOTTOM" ? "BOTTOM" : "TOP", lineId: p.bomLineId, lineNo: p.bomLineId ? (lineNo.get(p.bomLineId) ?? null) : null, words: p.footprint }));
  const markable: MarkLine[] = [];
  for (const l of lines) {
    const refs = boardRefs(l.refDes);
    const open = refs.filter((r) => !placedRefs.has(r.toUpperCase()));
    const byLine = placements.filter((p) => p.bomLineId === l.id && !refs.some((r) => r.toUpperCase() === p.refDes.toUpperCase())).length;
    const placed = refs.length ? refs.length - open.length : byLine;
    const qty = refs.length || l.qtyPerBoard;
    if (qty <= 0 || (refs.length && !open.length)) continue;
    markable.push({ id: l.id, lineNo: l.lineNo, mpn: l.rawMpn, description: l.rawDescription, open, qty, placed });
  }
  return { marks, lines: markable, holes: holes.map((h) => ({ ...toStudio(box, h.x, h.y), d: h.d })) };
}

/** The next free "MP" number on a revision. */
async function nextMp(revisionId: string): Promise<string> {
  const rows = await db.placement.findMany({ where: { revisionId, refDes: { startsWith: MECHANICAL_PREFIX } }, select: { refDes: true } });
  const used = new Set(rows.map((r) => r.refDes.toUpperCase()));
  let n = 1;
  while (used.has(`${MECHANICAL_PREFIX}${n}`)) n++;
  return `${MECHANICAL_PREFIX}${n}`;
}

const clampAngle = (a: number) => (((Math.round(a / 90) * 90) % 360) + 360) % 360;

/**
 * Marks one part on the board at a point of the studio's frame. For a BoM line: its next designator not on the board,
 * or a new "MP" number for a line that names none. Without a line: the words say what it is ("Standoff M3 × 15 mm hex
 * nylon"), under a new "MP" number. Returns the designator given.
 */
export async function addMark(
  revisionId: string,
  input: { x: number; y: number; side: "TOP" | "BOTTOM"; rotation: number; lineId?: string | null; words?: string | null },
): Promise<{ refDes: string } | { error: string }> {
  const box = await boardBox(revisionId);
  if (!box) return { error: "This BoM has no board to mark on." };
  if (!Number.isFinite(input.x) || !Number.isFinite(input.y) || Math.abs(input.x) > box.w || Math.abs(input.y) > box.h) return { error: "That point is off the board." };
  const at = fromStudio(box, input.x, input.y);
  let refDes: string;
  let lineId: string | null = null;
  let words: string | null = null;
  if (input.lineId) {
    const line = await db.bomLine.findFirst({ where: { id: input.lineId, revisionId }, select: { id: true, refDes: true, rawDescription: true } });
    if (!line) return { error: "That BoM line is not on this revision." };
    lineId = line.id;
    const refs = boardRefs(line.refDes);
    if (refs.length) {
      const taken = new Set((await db.placement.findMany({ where: { revisionId, refDes: { in: refs } }, select: { refDes: true } })).map((p) => p.refDes.toUpperCase()));
      const next = refs.find((r) => !taken.has(r.toUpperCase()));
      if (!next) return { error: `Every designator of line ${refs.join(", ")} is already on the board.` };
      refDes = next;
    } else {
      refDes = await nextMp(revisionId);
      // Its line's own words go with it: should the BoM file be replaced, the mark still says what it is.
      words = line.rawDescription?.trim().slice(0, 120) || null;
    }
  } else {
    words = (input.words ?? "").trim().slice(0, 120) || null;
    if (!words) return { error: "Say what the part is, or pick its BoM line." };
    refDes = await nextMp(revisionId);
  }
  await db.placement.create({
    data: { revisionId, refDes, x: Math.round(at.x * 1000) / 1000, y: Math.round(at.y * 1000) / 1000, rotation: clampAngle(input.rotation), side: input.side, bomLineId: lineId, footprint: words, snap: MANUAL },
  });
  return { refDes };
}

/** Turns a hand mark a quarter, moves it, or puts it on the other side. Only hand marks: the board's own parts stay as read. */
export async function changeMark(revisionId: string, id: string, change: { rotation?: number; side?: "TOP" | "BOTTOM"; x?: number; y?: number }): Promise<{ error?: string }> {
  const p = await db.placement.findFirst({ where: { id, revisionId, snap: MANUAL }, select: { id: true } });
  if (!p) return { error: "That mark is gone." };
  const box = change.x !== undefined && change.y !== undefined ? await boardBox(revisionId) : null;
  const at = box && change.x !== undefined && change.y !== undefined ? fromStudio(box, change.x, change.y) : null;
  await db.placement.update({
    where: { id },
    data: {
      ...(change.rotation !== undefined ? { rotation: clampAngle(change.rotation) } : {}),
      ...(change.side ? { side: change.side } : {}),
      ...(at ? { x: at.x, y: at.y } : {}),
    },
  });
  return {};
}

/** Takes hand marks off the board (all of them when no ids are given). */
export async function removeMarks(revisionId: string, ids?: string[]): Promise<number> {
  const r = await db.placement.deleteMany({ where: { revisionId, snap: MANUAL, ...(ids ? { id: { in: ids } } : {}) } });
  return r.count;
}

