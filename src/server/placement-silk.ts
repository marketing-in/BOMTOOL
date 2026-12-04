/**
 * Places a BoM's parts from the board itself (Phase 45): when no pick-and-place file, placement sheet or component
 * data came with the Gerbers, the silkscreen's designators and the copper's footprints still say where every part
 * sits (src/lib/board/place-from-silk.ts). The placements are stored as "silk": they are made on their pads, so the
 * pad alignment of Phase 44 leaves them alone. No Next.js imports, so the seed and scripts can use it too.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { placeFromLayers, type PlaceReport } from "@/lib/board/place-from-silk";
import { boardRefs } from "@/lib/refdes";
import { FROM_FILES } from "@/lib/board/manual-snap";
import { PART_BODIES_VERSION } from "@/knowledge/part-bodies";

type Db = PrismaClient;
type Layer = { type: string; side: string; svg: string };

/**
 * Which reader made a reading: the reader's own version (raise it when the reader gets better) together with the
 * version of what is known about parts (src/knowledge/part-bodies.ts), because a part is seated on its pads by its
 * pins. Raise either and a board read before is read once more the next time it is looked at, so a saved BoM gets
 * the better placing without being uploaded again.
 */
const READER = 10;
export const SILK_READER = READER * 1000 + PART_BODIES_VERSION;

/** What one reading gave, kept on the board (`BoardModel.alignment.silk`) so it is said once and not read again on every view. */
export type SilkRun = {
  /** The reader that made it (SILK_READER); absent on readings older than the version mark. */
  version?: number;
  placed: number;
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
  const layers = all.filter((l) => ((l.type === "copper" || l.type === "soldermask" || l.type === "silkscreen") && (l.side === "top" || l.side === "bottom")) || l.type === "drill");
  // The customer's own words first: a part we matched to the line may still be our guess.
  const res = placeFromLayers(
    layers,
    lines.map((l) => ({ refDes: l.refDes, mpn: l.rawMpn ?? l.part?.mpn, description: l.rawDescription ?? l.part?.description, pkg: l.rawPackage ?? l.part?.package?.name, dnp: l.dnp, facts: l.part?.parameters[0]?.valueText ?? null })),
  );
  const lineOf = new Map<string, string>();
  for (const l of lines) for (const ref of boardRefs(l.refDes)) if (!lineOf.has(ref)) lineOf.set(ref, l.id);
  const run: SilkRun = {
    version: SILK_READER,
    placed: res.placements.length,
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
    // Linked to their lines as they are made: the designator is the BoM's own.
    db.placement.createMany({
      data: res.placements.map((p) => ({ revisionId, refDes: p.refDes, x: p.x, y: p.y, rotation: p.rotation, side: p.side, bomLineId: lineOf.get(p.refDes) ?? null, snap: "silk", copper: p.copper, padCount: p.pads, padLength: p.length, padWidth: p.width })),
      skipDuplicates: true,
    }),
    db.boardModel.update({ where: { revisionId }, data: { alignment: { ...kept, silk: run } as unknown as Prisma.InputJsonValue } }),
  ]);
  return run;
}
