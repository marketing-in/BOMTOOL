/**
 * Puts a BoM's placed parts on their own pads (Phase 44): lines the pick-and-place file up with the board's copper,
 * centres each part on its land pattern, and keeps what the copper says it is. The file's own coordinates are kept
 * (cadX / cadY / cadRotation) so running it again — new Gerbers, relinked lines — always starts from them.
 * No Next.js imports, so the seed and scripts can use it too.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { copperPads } from "@/lib/board/copper-pads";
import { onLandOfItsPins, snapPlacements, type SnapBody, type SnapIn } from "@/lib/board/placement-snap";
import { findFootprints } from "@/lib/board/footprints";
import { bodyFor, bodyForLine, packageFromFootprint } from "@/lib/board/bodies";
import { readBoardOnSilk, wordsOfAnother } from "@/lib/board/place-from-silk";
import { kicadBody } from "@/lib/board/kicad-body";
import { bodyFromFootprint, kindForLine, mountFromFootprint } from "@/lib/board/find-parts";
import { expandRefDes } from "@/lib/refdes";
import { FROM_FILES } from "@/lib/board/manual-snap";

type Db = PrismaClient;
type Layer = { type: string; side: string; svg: string };

/**
 * Which aligner made an alignment. Raise it when the aligner gets better: a board aligned by an older one (or never,
 * before Phase 44) is aligned once more the next time it is looked at, so a saved BoM gets the better placing without
 * being uploaded again. 2: a file is no longer shifted onto pads that are not its parts' lands; one-pin parts and
 * wide two-pad parts placed on pin 1 are centred. 3: a footprint KiCad's library knows is placed by its own land
 * pattern (Phase 50). 4: a part with no package name takes its body from the part rules (its part number and
 * description); a part still not on a land takes the land the silkscreen prints its designator at, when that is where
 * the file puts it (Phase 76). 5: a part whose file point stands on a pin of the land the silkscreen names for it
 * (a file that gives pin 1) is centred on that land (Phase 77). 6: the file's own pin count and SMD / THT column are
 * read; a part still on no land, or on fewer pads than it has, takes the one land of exactly its pin count that its
 * point stands on or right by (Phase 78).
 */
export const ALIGNER = 6;

export type Alignment = {
  /** The aligner that made it (ALIGNER); absent on alignments older than the version mark. */
  version?: number;
  dx: number;
  dy: number;
  checked: number;
  /** Parts with a pad within reach before and after the offset. */
  before: number;
  after: number;
  /** Which way the centre lies from a pin-1 point, per side, when the file gives pin 1. */
  prior: { TOP: { dir: number; mirrored: boolean } | null; BOTTOM: { dir: number; mirrored: boolean } | null };
  counts: { pads: number; kept: number; offCopper: number; turned: number; moved: number };
  at: string;
};

const kindOf = (ref: string, footprint: string) => {
  const k = kindForLine(ref, footprint, null, null);
  return k && k !== "passive" ? k : undefined;
};

/**
 * Re-centres every placement of a revision on its pads. Does nothing (returns null) without Gerber copper or without
 * placements. Safe to run again at any time.
 */
export async function alignPlacements(db: Db, revisionId: string): Promise<Alignment | null> {
  // Nothing a file placed (no placements, or only parts placed on their pads from the silkscreen): the drawings,
  // megabytes of them, are not fetched at all.
  if (!(await db.placement.count({ where: { revisionId, ...FROM_FILES } }))) return null;
  // One plain read, the layers picked here: picking them in SQL makes the database unpack the whole artwork per
  // expression, and a small one (Neon) runs out of memory on a large board.
  const row = await db.boardModel.findUnique({ where: { revisionId }, select: { source: true, artwork: true, alignment: true, updatedAt: true } });
  const all = ((row?.artwork as { layers?: Layer[] } | null)?.layers ?? []) as Layer[];
  const board = row ? { source: row.source, layers: all.filter((l) => ((l.type === "copper" || l.type === "soldermask") && (l.side === "top" || l.side === "bottom")) || l.type === "drill") } : null;
  if (!board || board.source !== "gerber" || !board.layers.length) return null;
  const [placements, lines, packages] = await Promise.all([
    // Parts placed from the silkscreen and the pads (Phase 45) already sit on their footprint's centre: not touched.
    db.placement.findMany({ where: { revisionId, ...FROM_FILES } }),
    db.bomLine.findMany({
      where: { revisionId },
      select: { id: true, refDes: true, rawPackage: true, rawMpn: true, rawDescription: true, dnp: true, part: { select: { mpn: true, description: true, category: { select: { slug: true } }, package: true } } },
    }),
    db.package.findMany({ select: { name: true, family: true, lengthMm: true, widthMm: true, heightMm: true, pinCount: true, pitchMm: true } }),
  ]);
  if (!placements.length) return null;
  const pads = copperPads(board.layers);
  if (!pads.top.length && !pads.bottom.length) return null;

  const names = packages.map((p) => p.name);
  // Lines whose description tells of a neighbouring line's part (rows slipped): their words are not used.
  const placeLines = lines.map((l) => ({ id: l.id, refDes: l.refDes, mpn: l.rawMpn ?? l.part?.mpn, description: l.rawDescription ?? l.part?.description, pkg: l.rawPackage ?? l.part?.package?.name, dnp: l.dnp }));
  const off = wordsOfAnother(placeLines);
  const slipped = new Set(placeLines.filter((l) => off.has(l)).map((l) => l.id));
  const byId = new Map(lines.map((l) => [l.id, l]));
  const byRef = new Map<string, (typeof lines)[number]>();
  for (const l of lines) for (const r of expandRefDes(l.refDes)) byRef.set(r.toUpperCase(), l);
  // The body the part is: the MPN's package, else the package the BoM line names, else the footprint's own name.
  const bodyOf = (ref: string, footprint: string | null, line: (typeof lines)[number] | null): SnapBody | null => {
    if (line?.part?.package) return bodyFor(line.part.package, { category: line.part.category.slug, mpn: line.part.mpn });
    const named = packageFromFootprint(line?.rawPackage, names);
    const pkg = named ? packages.find((p) => p.name === named) : null;
    if (pkg) return bodyFor(pkg, { category: line?.part?.category.slug ?? null });
    if (footprint) return bodyFromFootprint(footprint, kindOf(ref, footprint));
    if (line?.rawPackage) return bodyFromFootprint(line.rawPackage, kindOf(ref, line.rawPackage));
    // No package named anywhere (a BoM with no package column, a position file with no footprints): what the part
    // rules make of the line's own part number and description — unless the description is another line's.
    return line ? bodyForLine({ mpn: line.rawMpn ?? line.part?.mpn, description: slipped.has(line.id) ? null : (line.rawDescription ?? line.part?.description), refDes: ref }) : null;
  };

  const input: SnapIn[] = placements.map((p) => {
    const line = (p.bomLineId && byId.get(p.bomLineId)) || byRef.get(p.refDes.toUpperCase()) || null;
    const said = bodyOf(p.refDes, p.footprint, line);
    // The file's own pin count is the footprint's: it is what the copper has, whatever the line's words say.
    const body: SnapBody | null = p.pins && p.pins >= 1 ? (said ? { ...said, pins: p.pins } : { kind: "generic", length: 0, width: 0, pins: p.pins }) : said;
    return {
      refDes: p.refDes,
      // Always from the file's own coordinates: a second run must not start from the first run's answer.
      x: p.cadX ?? p.x,
      y: p.cadY ?? p.y,
      rotation: p.cadRotation ?? p.rotation,
      side: p.side === "BOTTOM" ? "BOTTOM" : "TOP",
      // The land is the footprint's, whatever part the line names: the copper was drawn from the footprint.
      body: body ? { kind: body.kind, length: body.length, width: body.width, pins: body.pins, pitch: body.pitch, land: kicadBody(p.footprint)?.land ?? body.land ?? null } : null,
      tht: mountFromFootprint(p.footprint) === "THT" || p.mount === "THT",
      exactPins: !!p.pins && p.pins >= 1,
      dnp: line?.dnp ?? false,
      unlisted: !line,
    };
  });
  const res = snapPlacements(input, pads);
  // A part the file places but no land was found for: the silkscreen prints its designator at a land. Where that land
  // is where the file puts the part (within the land's own size), the part stands on it — the file says where, the
  // board says on which pads. The file's rotation is kept: it knows which way round.
  if (all.some((l) => l.type === "silkscreen")) {
    try {
      const silk = readBoardOnSilk(all.filter((l) => ((l.type === "copper" || l.type === "soldermask" || l.type === "silkscreen") && (l.side === "top" || l.side === "bottom")) || l.type === "drill"), placeLines);
      const printed = new Map(silk.result.placements.map((p) => [p.refDes.toUpperCase(), p]));
      const lands = new Map(silk.footprints.map((f) => [f.id, f]));
      const given = new Map(input.map((p) => [p.refDes, p]));
      res.parts = res.parts.map((s) => {
        const at = printed.get(s.refDes.toUpperCase());
        if (!at) return s;
        const apart = Math.hypot(at.x - s.x, at.y - s.y);
        const reach = Math.max(2, 0.6 * Math.max(at.length, at.width));
        // Not on a land yet, and the silkscreen's land is where the file puts it.
        const beside = s.how !== "pads" && apart <= reach;
        // Or the file gives a pin, not the middle: its own point stands on a pin of the land the silkscreen names
        // (through-hole parts in many position files are given by pin 1). Two witnesses for one land.
        const file = given.get(s.refDes);
        const pins = lands.get(at.footprintId)?.pads ?? [];
        const onPin = !!file && apart > 0.5 && at.pads >= 2 && pins.some((q) => Math.hypot(q.x - (file.x + res.registration.dx), q.y - (file.y + res.registration.dy)) <= 0.4);
        if (!beside && !onPin) return s;
        return { ...s, x: at.x, y: at.y, how: "pads" as const, moved: apart, copper: { pads: at.pads, length: at.length, width: at.width, pitch: null, ep: false, tht: at.tht, label: at.copper, kind: at.tht ? ("tht" as const) : ("other" as const) } };
      });
      // The lands as the copper alone groups them as well: an outline drawn round two parts can join their pads.
      res.parts = onLandOfItsPins(res.parts, placements, [...silk.footprints, ...findFootprints(pads)], res.registration);
    } catch (e) {
      console.error(`[align] reading the silkscreen of ${revisionId} failed`, e);
    }
  }
  const byRefOut = new Map(res.parts.map((s) => [s.refDes, s]));

  // One statement per few hundred rows: a board of 700 parts is one round trip, not 700.
  const rowsOut = placements.map((p) => {
    const s = byRefOut.get(p.refDes)!;
    return Prisma.sql`(${p.id}, ${p.cadX ?? p.x}::float8, ${p.cadY ?? p.y}::float8, ${p.cadRotation ?? p.rotation}::float8, ${s.x}::float8, ${s.y}::float8, ${s.rotation}::float8, ${s.how}::text, ${s.copper?.label ?? null}::text, ${s.copper?.pads ?? null}::int, ${s.copper?.length ?? null}::float8, ${s.copper?.width ?? null}::float8)`;
  });
  for (let i = 0; i < rowsOut.length; i += 400) {
    await db.$executeRaw`
      UPDATE "Placement" AS t SET "cadX" = v.cadx, "cadY" = v.cady, "cadRotation" = v.cadrot, x = v.x, y = v.y, rotation = v.rot,
        snap = v.snap, copper = v.copper, "padCount" = v.pads, "padLength" = v.plen, "padWidth" = v.pwid
      FROM (VALUES ${Prisma.join(rowsOut.slice(i, i + 400))}) AS v(id, cadx, cady, cadrot, x, y, rot, snap, copper, pads, plen, pwid)
      WHERE t.id = v.id`;
  }
  const alignment: Alignment = {
    version: ALIGNER,
    ...res.registration,
    prior: res.prior,
    counts: {
      pads: res.parts.filter((s) => s.how === "pads").length,
      kept: res.parts.filter((s) => s.how === "kept").length,
      offCopper: res.parts.filter((s) => s.how === "off-copper").length,
      turned: res.parts.filter((s) => s.turned).length,
      moved: res.parts.filter((s) => s.moved >= 0.05).length,
    },
    at: new Date().toISOString(),
  };
  // Beside whatever else the board's alignment holds (a silkscreen reading's note). The board's own date is kept: it
  // is the version its split drawings are cached under (src/server/board-art.ts), and the drawings have not changed.
  await db.boardModel.update({ where: { revisionId }, data: { alignment: { ...record(row?.alignment), ...alignment } as unknown as Prisma.InputJsonValue, updatedAt: row?.updatedAt } });
  return alignment;
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * Aligns a board's file-placed parts when the current aligner has not done so yet: boards saved before Phase 44, and
 * boards aligned by an older aligner. Cheap when there is nothing to do (two small reads), so every page of a BoM
 * may ask. A board that cannot be aligned (no pads) is marked, so its drawings are not read again on every view.
 */
export async function ensureAligned(db: Db, revisionId: string): Promise<void> {
  const board = await db.boardModel.findUnique({ where: { revisionId }, select: { source: true, alignment: true, updatedAt: true } });
  if (!board || board.source !== "gerber") return;
  const kept = record(board.alignment);
  if (kept.version === ALIGNER) return;
  if (!(await db.placement.count({ where: { revisionId, ...FROM_FILES } }))) return;
  if (!(await alignPlacements(db, revisionId))) await db.boardModel.update({ where: { revisionId }, data: { alignment: { ...kept, version: ALIGNER } as unknown as Prisma.InputJsonValue, updatedAt: board.updatedAt } });
}
