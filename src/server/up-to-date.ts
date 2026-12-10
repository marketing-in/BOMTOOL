import "server-only";
import type { PrismaClient } from "@prisma/client";
import { scrubRows } from "@/lib/bom/scrub";
import { boardNoteLines, checksStamp, staleChecks } from "@/lib/bom/recheck";
import type { ColumnMapping } from "@/lib/bom/fields";
import { normaliseManufacturerKey } from "@/lib/normalise";
import { loadAliasIndex, scoreRevision } from "@/server/bom-pipeline";
import { syncManufacturers } from "@/server/knowledge-sync";
import { SILK_READER, marksFromBoard, placeFromSilkscreen, silkRunOf } from "@/server/placement-silk";
import { ALIGNER, ensureAligned } from "@/server/placement-align";
import { measureEdgeAgain } from "@/server/board";
import { BOARD_EDGE } from "@/lib/board/board-edge";
import { getCache } from "@/server/sourcing/cache";
import { MANUFACTURERS } from "../../prisma/seed-data/manufacturers";

/**
 * A saved BoM brought up to what the tool knows today, by the application itself (Phase 59).
 *
 * What a BoM keeps from the day it was read goes stale when the tool gets better: its lines' checks (a maker that was
 * unknown then), the placing of its parts off the silkscreen, their seat on the pads. Each of those carries the
 * version it was made with; this routine compares, and redoes only what is behind:
 *
 *   1. the makers and spellings the code knows are in the database (they reach it here, not by a hand-run script);
 *   2. the lines' checks are worked out again from the file as it was uploaded, and replaced on the lines that are
 *      still what the file gave — a line is never added or re-matched, so every choice made on it stays. One kind
 *      of line goes: a row an older reader took for a part that is a note about the bare board, while it is still
 *      bare (no designators, no quantity, no part chosen, nothing placed);
 *   3. parts placed off the silkscreen by an older reader are placed again (placements a file gave are not touched).
 *      A BoM that was itself made from its board (Gerbers only) keeps its lines and its parts as they are — they are
 *      the BoM — and gets only the board's marks from today's reader: fiducials, test points and bare pads, which are
 *      on no line (src/server/placement-silk.ts `marksFromBoard`);
 *   4. parts a file placed are set on their pads by the current aligner;
 *   5. the board's size is measured again on its closed edge, from the layer drawings it kept, when the edge rule
 *      (src/lib/board/board-edge.ts `BOARD_EDGE`) is newer than the one it was measured with — rails, notes and
 *      dimension text drawn outside the board come out of its size, and so out of the bare-board price.
 *
 * It is plain code with fixed rules: nothing is asked of an AI, and nothing in it knows one board from another.
 * A BoM with nothing behind costs one small read. Run twice, the second run changes nothing.
 */

type Db = PrismaClient;

const DAY = 24 * 3600;
const stampKey = (revisionId: string) => `bom-up-to-date:${revisionId}`;
const ALL_KEY = "bom-up-to-date:all";
/** What a BoM was last gone over with: the line checks and makers, the board reader (with the part knowledge), the aligner and the board-edge rule. */
const stampNow = (makers: number) => `${checksStamp(makers)}|${SILK_READER}.${ALIGNER}.e${BOARD_EDGE}`;

/** Every maker and spelling the code knows, as the alias table holds them. */
const SPELLINGS_IN_CODE = new Set(MANUFACTURERS.flatMap((m) => [m.name, ...(m.shortName ? [m.shortName] : []), ...m.aliases].map(normaliseManufacturerKey).filter(Boolean))).size;

const g = globalThis as unknown as { __emsMakers?: { at: number; known: number } };

/**
 * How many spellings the database knows, after making sure it has the code's own. Asked at most once a minute a
 * process: the answer is part of every BoM's stamp.
 */
async function makersKnown(db: Db): Promise<number> {
  if (g.__emsMakers && Date.now() - g.__emsMakers.at < 60_000) return g.__emsMakers.known;
  let known = await db.manufacturerAlias.count();
  if (known < SPELLINGS_IN_CODE) {
    await syncManufacturers(db);
    known = await db.manufacturerAlias.count();
  }
  g.__emsMakers = { at: Date.now(), known };
  return known;
}

/**
 * `marks`: fiducials, test points and bare pads given to a BoM made from its own board (0 when none were, or it is no
 * such BoM). `resized`: the board's size changed when measured again on its edge.
 */
export type UpToDate = { revisionId: string; ran: boolean; lines: number; notes: number; placedAgain: boolean; marks: number; resized: boolean };

/** Brings one BoM revision up to date. Never throws: a BoM that cannot be refreshed is shown as it is. */
export async function bringUpToDate(db: Db, revisionId: string): Promise<UpToDate> {
  const out: UpToDate = { revisionId, ran: false, lines: 0, notes: 0, placedAgain: false, marks: 0, resized: false };
  try {
    const cache = await getCache(db);
    const stamp = stampNow(await makersKnown(db));
    if ((await cache.get<string>(stampKey(revisionId))) === stamp) return out;
    out.ran = true;

    // 2 ── The lines' checks, from the file as uploaded.
    const rev = await db.bomRevision.findUnique({ where: { id: revisionId }, select: { status: true, headerRow: true, rawRows: true, columnMapping: true } });
    if (!rev) return out;
    const rows = (rev.rawRows ?? []) as string[][];
    const mapping = (rev.columnMapping ?? []) as ColumnMapping;
    // Columns not mapped yet: there are no lines to check.
    if (rev.status !== "DRAFT" && rows.length && mapping.length) {
      const [kept, aliases] = await Promise.all([
        db.bomLine.findMany({
          where: { revisionId },
          orderBy: { lineNo: "asc" },
          select: { id: true, lineNo: true, rawMpn: true, rawManufacturer: true, rawDescription: true, rawPackage: true, refDes: true, qtyPerBoard: true, dnp: true, issues: true, rawRow: true, partId: true, _count: { select: { placements: true } } },
        }),
        loadAliasIndex(db),
      ]);
      // Rows an older reader took for parts that are notes about the bare board: gone, while still bare.
      const notes = new Set(boardNoteLines(kept.map((l) => ({ id: l.id, rawRow: l.rawRow, refDes: l.refDes, qtyPerBoard: l.qtyPerBoard, partId: l.partId, placements: l._count.placements })), mapping));
      const saved = kept.filter((l) => !notes.has(l.id));
      const stale = staleChecks(saved, scrubRows(rows, rev.headerRow, mapping, aliases));
      if (stale.length || notes.size) {
        await db.$transaction([...(notes.size ? [db.bomLine.deleteMany({ where: { id: { in: [...notes] }, revisionId } })] : []), ...stale.map((l) => db.bomLine.update({ where: { id: l.id }, data: { issues: l.issues, ...(l.dnp === undefined ? {} : { dnp: l.dnp }) } }))]);
        out.lines = stale.length;
        out.notes = notes.size;
        // The BoM's scores count its lines' checks.
        await scoreRevision(db, revisionId).catch((e) => console.error(`[up-to-date] scoring ${revisionId} failed`, e));
      }
    }

    // 3, 4 ── The board: each keeps the version of the reader and of the aligner that placed its parts.
    const board = await db.boardModel.findUnique({ where: { revisionId }, select: { source: true, alignment: true } });
    if (board?.source === "gerber") {
      // 5 ── The board's size, on its edge (first: the parts are read and aligned in the frame it gives).
      out.resized = await measureEdgeAgain(db, { revisionId });
      const run = silkRunOf(board.alignment);
      if (run && !run.error && run.version !== SILK_READER) out.placedAgain = !!(await placeFromSilkscreen(db, revisionId, { once: true }).catch((e) => (console.error(`[up-to-date] placing ${revisionId} again failed`, e), null)));
      // No kept reading: a BoM made from its own board. Its marks follow the reader; its lines and parts stay.
      else if (!run) out.marks = (await marksFromBoard(db, revisionId).catch((e) => (console.error(`[up-to-date] reading the marks of ${revisionId} failed`, e), null))) ?? 0;
      await ensureAligned(db, revisionId).catch((e) => console.error(`[up-to-date] aligning ${revisionId} failed`, e));
    }

    await cache.set(stampKey(revisionId), stamp, 400 * DAY);
  } catch (e) {
    console.error(`[up-to-date] ${revisionId} could not be brought up to date`, e);
  }
  return out;
}

/** Every BoM revision, one after another. For the administrator's run and for the list of BoMs. */
export async function bringAllUpToDate(db: Db): Promise<{ revisions: number; refreshed: number; lines: number; notes: number; placedAgain: number; marks: number; resized: number }> {
  const revs = await db.bomRevision.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } });
  const sum = { revisions: revs.length, refreshed: 0, lines: 0, notes: 0, placedAgain: 0, marks: 0, resized: 0 };
  for (const r of revs) {
    const res = await bringUpToDate(db, r.id);
    if (res.ran) sum.refreshed++;
    sum.lines += res.lines;
    sum.notes += res.notes;
    if (res.placedAgain) sum.placedAgain++;
    sum.marks += res.marks;
    if (res.resized) sum.resized++;
  }
  return sum;
}

/**
 * Whether the whole set of BoMs was brought up to date with what the tool knows now; when not, says so once (the
 * caller then runs `bringAllUpToDate` after its page is sent) — a second caller within ten minutes is told it is
 * already under way.
 */
export async function allBehind(db: Db): Promise<boolean> {
  try {
    const cache = await getCache(db);
    const stamp = stampNow(await makersKnown(db));
    const seen = await cache.get<string>(ALL_KEY);
    if (seen === stamp || seen === `running:${stamp}`) return false;
    await cache.set(ALL_KEY, `running:${stamp}`, 600);
    return true;
  } catch {
    return false;
  }
}

/** Marks the whole set as brought up to date (after `bringAllUpToDate`). */
export async function allDone(db: Db): Promise<void> {
  const cache = await getCache(db);
  await cache.set(ALL_KEY, stampNow(await makersKnown(db)), 400 * DAY);
}
