/**
 * Puts a BoM's placed parts on their own pads (Phase 44): lines the pick-and-place file up with the board's copper,
 * centres each part on its land pattern, and keeps what the copper says it is. The file's own coordinates are kept
 * (cadX / cadY / cadRotation) so running it again — new Gerbers, relinked lines — always starts from them.
 * No Next.js imports, so the seed and scripts can use it too.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { copperPads } from "@/lib/board/copper-pads";
import { applyAngle, onLandOfItsPins, onPrintedLand, readFileAngles, snapPlacements, turnToPins, type PinsAt, type SnapBody, type SnapIn, type Snapped } from "@/lib/board/placement-snap";
import type { FileAngles, PlacedNote } from "@/lib/board/placed-note";
import { findFootprints } from "@/lib/board/footprints";
import { bodyFor, bodyForLine, packageFromFootprint } from "@/lib/board/bodies";
import { readBoardOnSilk, wordsOfAnother } from "@/lib/board/place-from-silk";
import { kicadBody } from "@/lib/board/kicad-body";
import { bodyFromFootprint, kindForLine, mountFromFootprint } from "@/lib/board/find-parts";
import { expandRefDes } from "@/lib/refdes";
import { FROM_FILES } from "@/lib/board/manual-snap";
import { drawnBody } from "@/lib/board/drawn-body";
import { pinsOf } from "@/lib/board/lands";
import { silkRunOf } from "@/server/placement-silk";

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
 * point stands on or right by (Phase 78). 7: a part the file says is SMD takes no drilled pad; the silkscreen's land
 * does not take a part off a land of exactly its pin count, nor stand it on a land another part's point is the middle
 * of (Phase 79). 8: last, a part whose own pins miss its land's pads is turned (any quarter turn) and seated until
 * they stand on them — the file's rotation is in its CAD library's frame, not ours (Phase 80). 9: a part that seats
 * either way round is turned only by a sign — the square pad, a polarity mark the silkscreen reading read (never its
 * bare axis), or the file's own point on pin 1; the bottom side's angles are read the way the file's pin-1 points say
 * (a CAD tool that mirrors bottom parts about the other axis); what was drawn other than the file has it is noted for
 * the viewer (Phase 86). 10: the lands are grouped again — a SOT-23 whose third pad is longer, a SOT-23-5's two
 * leads, a leaded crystal's case pad, a connector's hold-downs — so the land and pad count kept under each part are
 * taken again (Phase 87).
 */
export const ALIGNER = 10;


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
  /**
   * How the file's angles were read (Phase 86): the bottom side as written, or a half-turn round or negated where the
   * file's own pin-1 points say so; `pin1` — the file's points are pin 1. `none`: every angle in the file is 0°, which
   * is a file whose angle column was not read (or had none), not a board of parts all one way round.
   */
  angles?: FileAngles;
  /** The parts drawn other than their file has them, and why (Phase 86): what the viewer says of each. */
  placed?: Record<string, PlacedNote>;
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
  const plan = await planAlignment(db, revisionId);
  if (!plan) return null;
  const { placements, res, row, angles, placed } = plan;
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
    angles,
    placed,
    at: new Date().toISOString(),
  };
  // Beside whatever else the board's alignment holds (a silkscreen reading's note). The board's own date is kept: it
  // is the version its split drawings are cached under (src/server/board-art.ts), and the drawings have not changed.
  await db.boardModel.update({ where: { revisionId }, data: { alignment: { ...record(row?.alignment), ...alignment } as unknown as Prisma.InputJsonValue, updatedAt: row?.updatedAt } });
  return alignment;
}

/**
 * What the aligner makes of a revision's file-placed parts, worked out and not written: every part where it is drawn,
 * and the copper it stands on. `alignPlacements` writes it; a script may read it to measure the aligner on a saved
 * board without changing that board. Null without Gerber copper or without placements a file gave.
 */
export async function planAlignment(db: Db, revisionId: string) {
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
    // In a set order: where two parts fit a pad alike, the first takes it — the same one on every run, not whichever
    // row the database happens to return first after the last run rewrote them.
    db.placement.findMany({ where: { revisionId, ...FROM_FILES }, orderBy: [{ refDes: "asc" }, { id: "asc" }] }),
    db.bomLine.findMany({
      where: { revisionId },
      orderBy: [{ lineNo: "asc" }, { id: "asc" }],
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
      // The file's own SMD column: such a part solders to no drilled pad.
      smd: p.mount === "SMD",
      exactPins: !!p.pins && p.pins >= 1,
      dnp: line?.dnp ?? false,
      unlisted: !line,
    };
  });
  const res = snapPlacements(input, pads);
  // The way round the silkscreen reading set each part it placed, where that is where the part ends up.
  const hints = new Map<string, number>();
  // A part the file places but no land was found for: the land the silkscreen prints its designator at, where that is
  // where the file puts it (onPrintedLand).
  if (all.some((l) => l.type === "silkscreen")) {
    try {
      const silk = readBoardOnSilk(all.filter((l) => ((l.type === "copper" || l.type === "soldermask" || l.type === "silkscreen") && (l.side === "top" || l.side === "bottom")) || l.type === "drill"), placeLines);
      const lands = new Map(silk.footprints.map((f) => [f.id, f]));
      const printed = new Map(silk.result.placements.map((p) => [p.refDes.toUpperCase(), { x: p.x, y: p.y, length: p.length, width: p.width, pads: p.pads, tht: p.tht, copper: p.copper, pins: lands.get(p.footprintId)?.pads ?? [], rotation: p.rotation, turn: p.turn }]));
      res.parts = onPrintedLand(res.parts, input, printed, res.registration);
      // The lands as the copper alone groups them as well: an outline drawn round two parts can join their pads.
      res.parts = onLandOfItsPins(res.parts, placements, [...silk.footprints, ...findFootprints(pads)], res.registration);
      for (const s of res.parts) {
        const at = printed.get(s.refDes.toUpperCase());
        // Only a turn the reading settled by a sign (a "+", a dot, a diode's bar, a square pad): one it set by the
        // land's axis alone may be half a turn off, and is no word on which way round the part lies.
        if (at?.turn && Math.hypot(at.x - s.x, at.y - s.y) <= Math.max(1, 0.25 * Math.max(at.length, at.width))) hints.set(s.refDes, at.rotation);
      }
    } catch (e) {
      console.error(`[align] reading the silkscreen of ${revisionId} failed`, e);
    }
  }
  // Last (Phase 80): each part's own pins on its land's pads. The body is the one the 3D view draws
  // (src/lib/board/drawn-body.ts), so what is turned here is what is seen there.
  const offBom = new Set((silkRunOf(row?.alignment)?.mismatches ?? []).map((m) => m.refDes));
  const filed = new Map(placements.map((p) => [p.refDes, p]));
  const pinsAt: PinsAt = (ref, copper) => {
    const p = filed.get(ref);
    if (!p) return null;
    const line = (p.bomLineId && byId.get(p.bomLineId)) || byRef.get(ref.toUpperCase()) || null;
    const pkg = line?.part?.package ?? packages.find((k) => k.name === packageFromFootprint(p.footprint, names)) ?? null;
    const body = drawnBody({ ref, pkg, line, footprint: p.footprint, copper: copper ? { label: copper.label, length: copper.length, width: copper.width, pads: copper.pads } : null, packages, offBom: offBom.has(ref), file: { pins: p.pins, mount: p.mount } });
    const pins = pinsOf(body);
    return pins.length ? { pins, key: body.shape ?? body.kind } : null;
  };
  // How the file writes its angles, as its own pin-1 points show: a bottom side mirrored about the other axis is read
  // the other way round, before any part is turned by them. A file whose angles are all 0° gave none.
  const read = readFileAngles(res.parts, input, res.registration);
  const none = input.length >= 10 && input.every((p) => p.rotation === 0);
  const asRead = read.BOTTOM === "as-is" ? input : input.map((p) => (p.side === "BOTTOM" ? { ...p, rotation: applyAngle(read.BOTTOM, p.rotation) } : p));
  if (read.BOTTOM !== "as-is") {
    // Each bottom part keeps whatever quarter turn the snap gave it to lie along its land, on the angle read anew.
    const under = new Map(input.filter((p) => p.side === "BOTTOM").map((p) => [p.refDes, p.rotation]));
    res.parts = res.parts.map((s) => {
      const was = under.get(s.refDes);
      return was === undefined ? s : { ...s, rotation: applyAngle("as-is", applyAngle(read.BOTTOM, was) + s.rotation - was) };
    });
  }
  // The file's points, lined up with the board, where they are pin 1.
  const pin1At = read.pin1 ? new Map(input.map((p) => [p.refDes, { x: p.x + res.registration.dx, y: p.y + res.registration.dy }])) : undefined;
  res.parts = turnToPins(res.parts, asRead, pinsAt, hints, { pin1At });
  const angles = { ...read, none };
  return { placements, input: asRead, res, row, pads, hints, pinsAt, angles, placed: placedNotes(res.parts, asRead, res.registration) };
}

/**
 * What the viewer says of each part drawn other than its file has it (Phase 86): drawn half a millimetre or more from
 * the file's point — on a pad of its land (the file gives pin 1, the part is drawn on its land's middle) or off them
 * (the footprint's own origin) — and turned from the file's angle, by what.
 */
export function placedNotes(parts: Snapped[], input: SnapIn[], registration: { dx: number; dy: number }): Record<string, PlacedNote> {
  const given = new Map(input.map((p) => [p.refDes, p]));
  const out: Record<string, PlacedNote> = {};
  const gap = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
  for (const s of parts) {
    const p = given.get(s.refDes);
    if (!p || s.how !== "pads") continue;
    const at = { x: p.x + registration.dx, y: p.y + registration.dy };
    const note: PlacedNote = {};
    if (Math.hypot(at.x - s.x, at.y - s.y) >= 0.5 && s.land?.length) note.point = s.land.some((q) => Math.abs(at.x - q.x) <= (q.w ?? 1) / 2 + 0.05 && Math.abs(at.y - q.y) <= (q.h ?? 1) / 2 + 0.05) ? "pin" : "origin";
    if (gap(s.rotation, p.rotation) >= 1) note.turn = s.by ?? "pins";
    if (note.point || note.turn) out[s.refDes] = note;
  }
  return out;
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
