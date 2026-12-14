/**
 * Places a BoM's parts from the board itself (Phase 45): when no pick-and-place file, placement sheet or component
 * data came with the Gerbers, the silkscreen's designators and the copper's footprints still say where every part
 * sits (src/lib/board/place-from-silk.ts). The placements are stored as "silk": they are made on their pads, so the
 * pad alignment of Phase 44 leaves them alone. No Next.js imports, so the seed and scripts can use it too.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { placeFromLayers, type BoardMark, type PlaceReport, type PlaceResult } from "@/lib/board/place-from-silk";
import { isReaderMark, madeFromBoard, markPlacement } from "@/lib/board/find-parts";
import { boardRefs } from "@/lib/refdes";
import { FROM_FILES } from "@/lib/board/manual-snap";
import { PART_BODIES_VERSION } from "@/knowledge/part-bodies";

type Db = PrismaClient;
type Layer = { type: string; side: string; svg: string };

/**
 * Which reader made a reading: the reader's own version (raise it when the reader gets better) together with the
 * version of what is known about parts (src/knowledge/part-bodies.ts), because a part is seated on its pads by its
 * pins. Raise either and a board read before is read once more the next time it is looked at, so a saved BoM gets
 * the better placing without being uploaded again. That holds for a BoM uploaded with its own BoM file, whose
 * reading is kept (`alignment.silk`). A BoM made from the board itself (Gerbers only) has no kept reading and its
 * lines are what was read: it is not read again for its parts, only for its marks (`marksFromBoard`).
 *
 * 11: a bottom legend drawn to be read from above, a 1 drawn as a bar, fiducials and test points kept as marks.
 * 12: a mark is called only what the board says it is (a test point by its name alone; a pad drawn on its own and
 *     named nothing is a bare pad; made-up names are written as no designator is), a two-pad part with a test point's
 *     name at each end stays whole, and a board read with its BoM keeps its marks as placements too.
 * 13: footprints of three pads and more stay whole: a SOT-23 whose lone pin's pad is longer, every SOT-23-5 of a
 *     board, a crystal with its can's pad, a connector with its two hold-downs (Phase 87).
 *     Also: names printed in a block with a leader arrow go to the parts ahead of its tip, in the block's order; a
 *     run of BoM rows slipped against their part numbers (told by the values) tied by each row's own words; a socket
 *     whose pins come in groups is one land inside its drawn body; names the BoM's numbering rules out (R0, TP03, a
 *     pin-1 "1" run on: U181) take no land (Phase 87, P0·1 / P2·9 / P2·12).
 */
const READER = 13;
export const SILK_READER = READER * 1000 + PART_BODIES_VERSION;

/** What one reading gave, kept on the board (`BoardModel.alignment.silk`) so it is said once and not read again on every view. */
export type SilkRun = {
  /** The reader that made it (SILK_READER); absent on readings older than the version mark. */
  version?: number;
  /** Parts placed: designators of the BoM. The board's marks are counted apart (`marks`). */
  placed: number;
  /** Fiducials, test points and bare pads kept as placements with no BoM line. Absent on readings before reader 12. */
  marks?: number;
  /** Lone pads nothing names or draws on their own: counted, not placed. */
  lonePads?: number;
  /** Designators the BoM lists. */
  designators: number;
  footprints: number;
  /** Designators read off the silkscreen. */
  labels: number;
  missing: string[];
  extra: string[];
  /** The same names with the land each is printed at: on the board, in no BoM line (not fitted, or left out of the BoM). */
  unlisted?: PlaceReport["extra"];
  unlettered: number;
  mismatches: PlaceReport["mismatches"];
  /** Placed designators whose line says nothing the land could be checked against. */
  unchecked: string[];
  /** Placed designators whose rotation is only the footprint's axis: nothing on the board says which way round. */
  axisOnly: string[];
  /** BoM designators the board prints with a look-alike character (DO1 printed D01): placed, and worth saying. */
  respelt?: PlaceReport["respelt"];
  /** Connectors whose land is no plain row or grid: every pin's place, pad diameter and drill (SilkPlacement.pins). */
  pinFields?: Record<string, [number, number, number, number][]>;
  /** Why the board could not be read, when the reading failed: kept so a board that fails is not read on every view. */
  error?: string;
  at: string;
};

const noRun = (error?: string): SilkRun => ({ version: SILK_READER, placed: 0, designators: 0, footprints: 0, labels: 0, missing: [], extra: [], unlettered: 0, mismatches: [], unchecked: [], axisOnly: [], ...(error ? { error } : {}), at: new Date().toISOString() });

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The reading kept on a board (`BoardModel.alignment`), or null when the board was never read this way. */
export function silkRunOf(alignment: unknown): SilkRun | null {
  const run = record(alignment).silk;
  if (!run || typeof run !== "object") return null;
  const r = run as Partial<SilkRun>;
  return { ...noRun(), version: r.version, ...r, mismatches: r.mismatches ?? [], unchecked: r.unchecked ?? [], axisOnly: r.axisOnly ?? [] };
}

/** Keeps a reading on the board, beside whatever else its alignment holds. */
async function keepRun(db: Db, revisionId: string, kept: Record<string, unknown>, run: SilkRun) {
  await db.boardModel.update({ where: { revisionId }, data: { alignment: { ...kept, silk: run } as unknown as Prisma.InputJsonValue } });
}

/** Notes on the board that reading it failed, so the viewer does not fetch and read megabytes of drawings on every view. */
export async function markSilkFailure(db: Db, revisionId: string, error: string) {
  const board = await db.boardModel.findUnique({ where: { revisionId }, select: { alignment: true } });
  if (board) await keepRun(db, revisionId, record(board.alignment), noRun(error.slice(0, 300)));
}

/** Placements a file gave (a pick-and-place file, a placement sheet, the Gerbers' own component data): not ours to replace. */
const fromFiles: Prisma.PlacementWhereInput = FROM_FILES;

/**
 * Places the revision's parts from its silkscreen and pads. Does nothing (null) without a Gerber board or BoM lines,
 * when a file already says where the parts sit, or when the placed parts came with a quick look's own components.
 * `once`: also nothing when the board was read before — for the viewer, which asks on every view.
 * Run again after the lines or the Gerbers change: it replaces only what it placed itself.
 */
export async function placeFromSilkscreen(db: Db, revisionId: string, opts: { once?: boolean } = {}): Promise<SilkRun | null> {
  const board = await db.boardModel.findUnique({ where: { revisionId }, select: { source: true, alignment: true } });
  if (!board || board.source !== "gerber") return null;
  const kept = record(board.alignment);
  const ran = !!kept.silk;
  // Read once per reader: a reading by an older reader is replaced by the next view.
  const current = record(kept.silk).version === SILK_READER;
  if (opts.once && ran && current) return null;
  const [given, own, lines] = await Promise.all([
    db.placement.count({ where: { revisionId, ...fromFiles } }),
    db.placement.count({ where: { revisionId, snap: "silk" } }),
    db.bomLine.findMany({
      where: { revisionId },
      select: {
        id: true,
        refDes: true,
        rawMpn: true,
        rawDescription: true,
        rawPackage: true,
        dnp: true,
        part: { select: { mpn: true, description: true, package: { select: { name: true } }, parameters: { where: { parameter: { key: "body" } }, select: { valueText: true } } } },
      },
    }),
  ]);
  // "silk" placements this never made are a quick look's parts, saved with the BoM that was made from them.
  if (given || (own && !ran)) return null;
  if (!lines.some((l) => l.refDes?.trim())) {
    // Nothing to place: said once, so the viewer does not ask again on every view.
    if (opts.once) await keepRun(db, revisionId, kept, noRun());
    return null;
  }

  // One plain read, the layers picked here, as the pad alignment does: picking them in SQL makes the database unpack
  // the whole artwork per expression, and a small one (Neon) runs out of memory on a large board.
  const row = await db.boardModel.findUnique({ where: { revisionId }, select: { artwork: true } });
  const all = ((row?.artwork as { layers?: Layer[] } | null)?.layers ?? []) as Layer[];
  const layers = all.filter(readerLayer);
  // The customer's own words first: a part we matched to the line may still be our guess.
  const res = placeFromLayers(
    layers,
    lines.map((l) => ({ refDes: l.refDes, mpn: l.rawMpn ?? l.part?.mpn, description: l.rawDescription ?? l.part?.description, pkg: l.rawPackage ?? l.part?.package?.name, dnp: l.dnp, facts: l.part?.parameters[0]?.valueText ?? null })),
  );
  const lineOf = new Map<string, string>();
  for (const l of lines) for (const ref of boardRefs(l.refDes)) if (!lineOf.has(ref)) lineOf.set(ref, l.id);
  const rows = rowsOfReading(res, lineOf);
  const run: SilkRun = {
    version: SILK_READER,
    placed: res.placements.length,
    marks: rows.length - res.placements.length,
    ...(res.lonePads ? { lonePads: res.lonePads } : {}),
    designators: lineOf.size,
    footprints: res.footprints,
    labels: res.labels,
    missing: res.report.missing,
    extra: res.report.extra.map((e) => e.refDes),
    ...(res.report.extra.length ? { unlisted: res.report.extra } : {}),
    unlettered: res.report.unlettered.length,
    mismatches: res.report.mismatches,
    unchecked: res.report.unchecked,
    axisOnly: res.placements.filter((p) => !p.turn).map((p) => p.refDes),
    ...(res.report.respelt?.length ? { respelt: res.report.respelt } : {}),
    ...(res.placements.some((p) => p.pins) ? { pinFields: Object.fromEntries(res.placements.filter((p) => p.pins).map((p) => [p.refDes, p.pins!])) } : {}),
    at: new Date().toISOString(),
  };
  await db.$transaction([
    db.placement.deleteMany({ where: { revisionId, snap: "silk" } }),
    // Linked to their lines as they are made: the designator is the BoM's own. A name a person gave a part marked by
    // hand stays that part's (`skipDuplicates`): only what this reader placed was removed above.
    db.placement.createMany({ data: rows.map((r) => ({ revisionId, ...r })), skipDuplicates: true }),
    db.boardModel.update({ where: { revisionId }, data: { alignment: { ...kept, silk: run } as unknown as Prisma.InputJsonValue } }),
  ]);
  return run;
}

/** The layers the reader reads: both outer sides' copper, mask, paste and legend, and the drills. */
const readerLayer = (l: Layer) => ((l.type === "copper" || l.type === "soldermask" || l.type === "solderpaste" || l.type === "silkscreen") && (l.side === "top" || l.side === "bottom")) || l.type === "drill";

/** A placement as this reader saves it: a part on its BoM line, or a mark on none. */
export type SavedRow = { refDes: string; x: number; y: number; rotation: number; side: string; bomLineId: string | null; snap: string; copper: string | null; padCount: number; padLength?: number; padWidth?: number; footprint?: string; value?: null };

const markRow = (m: BoardMark): SavedRow => ({ ...markPlacement({ ref: m.refDes, kind: m.kind, x: m.x, y: m.y, side: m.side }, { onPads: true }), snap: "silk", padCount: 1, copper: m.copper, bomLineId: null });

/**
 * The placements one reading of a board against its BoM is saved as: its parts, each on its BoM line, and after them
 * the board's marks — fiducials, test points and bare pads — the same way a board read on its own keeps them
 * (src/server/board.ts `placementsOfFound`), so the same Gerbers count the same placements with or without a BoM.
 * A mark is on no BoM line, and a name a part already has stays the part's. `lineOf`: BoM line by designator. Pure.
 */
export function rowsOfReading(res: Pick<PlaceResult, "placements" | "marks">, lineOf: Map<string, string>): SavedRow[] {
  const taken = new Set(res.placements.map((p) => p.refDes.toUpperCase()));
  const parts: SavedRow[] = res.placements.map((p) => ({ refDes: p.refDes, x: p.x, y: p.y, rotation: p.rotation, side: p.side, bomLineId: lineOf.get(p.refDes) ?? null, snap: "silk", copper: p.copper, padCount: p.pads, padLength: p.length, padWidth: p.width }));
  return [...parts, ...(res.marks ?? []).filter((m) => !taken.has(m.refDes.toUpperCase())).map(markRow)];
}

// ───────────────────────────── A BoM made from its board: the marks, brought up to date ─────────────────────────────

/** What a board-made BoM keeps of the reader that last went over its marks (`BoardModel.alignment.own`). */
export type OwnReading = { version: number; marks: number; at: string };

/** The note `stampOwnReading` / `marksFromBoard` left on a board, or null: a page can say which reader went over a board-made BoM. */
export function ownReadingOf(alignment: unknown): OwnReading | null {
  const own = record(alignment).own;
  return own && typeof own === "object" && typeof (own as OwnReading).version === "number" ? (own as OwnReading) : null;
}

/** A stored placement, as far as `marksForBoard` needs it. */
export type StoredPlacement = { id: string; refDes: string; x: number; y: number; side: string; rotation?: number | null; snap?: string | null; footprint?: string | null; bomLineId?: string | null; padLength?: number | null; padWidth?: number | null };

/** Two readings name the same land when their centres are this near, mm (a part is seated on its pads by its pins). */
const SAME_LAND = 0.3;

/**
 * A board-made BoM read before the reader knew marks, or by a reader since improved: which stored rows go and which
 * marks of a fresh reading are added. Fixed rules, the same for every board:
 *
 *  - Only marks the reader itself made go (`isReaderMark`: read off the board, a mark's word as footprint, no BoM
 *    line). A part, a placement a file gave, one marked by hand and a mark a BoM line has since taken are never
 *    removed, moved or renamed — the BoM's lines are its parts, and every choice made on them stays.
 *  - A fresh mark is added unless its name is taken by a row that stays, or it stands on a part the BoM already has
 *    that today's reader no longer finds there (two test points an older reader paired into one "two-pad part" which
 *    has a BoM line): that land is spoken for, and counting it twice would be worse than leaving it as it was.
 */
export function marksForBoard(stored: StoredPlacement[], fresh: Pick<PlaceResult, "placements" | "marks">): { remove: string[]; add: SavedRow[] } {
  const remove = stored.filter(isReaderMark);
  const going = new Set(remove.map((p) => p.id));
  const kept = stored.filter((p) => !going.has(p.id));
  const names = new Set(kept.map((p) => p.refDes.toUpperCase()));
  // Parts on file that today's reading does not have: lands the older reader grouped another way.
  const gone = kept.filter((p) => !fresh.placements.some((q) => q.side === p.side && Math.abs(q.x - p.x) <= SAME_LAND && Math.abs(q.y - p.y) <= SAME_LAND));
  const on = (m: BoardMark, p: StoredPlacement) => {
    const turned = Math.round((((p.rotation ?? 0) % 180) + 180) % 180) === 90;
    const [l, w] = [p.padLength ?? 1, p.padWidth ?? 1];
    const [hx, hy] = turned ? [w / 2, l / 2] : [l / 2, w / 2];
    return m.side === p.side && Math.abs(m.x - p.x) <= hx + SAME_LAND && Math.abs(m.y - p.y) <= hy + SAME_LAND;
  };
  const add = (fresh.marks ?? []).filter((m) => !names.has(m.refDes.toUpperCase()) && !gone.some((p) => on(m, p))).map(markRow);
  return { remove: remove.map((p) => p.id), add };
}

/** Notes on the board which reader last went over a board-made BoM's marks. The board's own date is kept: its drawings did not change. */
export async function stampOwnReading(db: Db, revisionId: string, marks: number): Promise<void> {
  const board = await db.boardModel.findUnique({ where: { revisionId }, select: { alignment: true, updatedAt: true } });
  if (!board) return;
  const own: OwnReading = { version: SILK_READER, marks, at: new Date().toISOString() };
  await db.boardModel.update({ where: { revisionId }, data: { alignment: { ...record(board.alignment), own } as unknown as Prisma.InputJsonValue, updatedAt: board.updatedAt } });
}

/**
 * The marks of a BoM that was made from its own board (Gerbers only, or a quick look's parts), brought up to the
 * current reader: such a board has no kept reading (`alignment.silk`), so `placeFromSilkscreen` leaves it alone, and
 * one saved before the reader kept fiducials and test points has none. Here the board is read on its own once more
 * and only its marks are settled (`marksForBoard`) — no line and no part is touched, so nothing chosen on the BoM is
 * lost. What this cannot do is rename the parts an older reader numbered (P1 … P13 where the legend prints R12 …):
 * those names are the BoM's own lines. For that the Gerbers are uploaded again as a new revision.
 *
 * Returns the marks now on the board, or null when there was nothing to do: no Gerber board, a BoM that came with its
 * own file, parts a file placed, or marks already gone over by this reader. Run twice, the second run reads nothing.
 */
export async function marksFromBoard(db: Db, revisionId: string): Promise<number | null> {
  const board = await db.boardModel.findUnique({ where: { revisionId }, select: { source: true, alignment: true } });
  if (!board || board.source !== "gerber") return null;
  const kept = record(board.alignment);
  if (kept.silk || record(kept.own).version === SILK_READER) return null;
  const [rev, given, stored] = await Promise.all([
    db.bomRevision.findUnique({ where: { id: revisionId }, select: { sourceFileName: true } }),
    db.placement.count({ where: { revisionId, ...fromFiles } }),
    db.placement.findMany({ where: { revisionId }, select: { id: true, refDes: true, x: true, y: true, side: true, rotation: true, snap: true, footprint: true, bomLineId: true, padLength: true, padWidth: true } }),
  ]);
  if (!madeFromBoard(rev?.sourceFileName) || given || !stored.some((p) => p.snap === "silk")) return null;
  const row = await db.boardModel.findUnique({ where: { revisionId }, select: { artwork: true, updatedAt: true } });
  const layers = (((row?.artwork as { layers?: Layer[] } | null)?.layers ?? []) as Layer[]).filter(readerLayer);
  const { remove, add } = marksForBoard(stored, placeFromLayers(layers));
  const own: OwnReading = { version: SILK_READER, marks: add.length, at: new Date().toISOString() };
  await db.$transaction([
    db.placement.deleteMany({ where: { revisionId, id: { in: remove } } }),
    db.placement.createMany({ data: add.map((r) => ({ revisionId, ...r })), skipDuplicates: true }),
    db.boardModel.update({ where: { revisionId }, data: { alignment: { ...kept, own } as unknown as Prisma.InputJsonValue, updatedAt: row?.updatedAt } }),
  ]);
  return add.length;
}
