/**
 * Board model + placements for the 3D viewer. No Next.js imports so the seed can import samples too.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { expandRefDes } from "@/lib/refdes";
import { classifyLayer, type LayerInfo } from "@/lib/board/layers";
import { readPlacementFile, type PlacementRow } from "@/lib/board/centroid";
import { findParts, markPlacement, type FoundMark, type FoundPart, type FoundParts } from "@/lib/board/find-parts";
import { measureFab, readFab } from "@/lib/board/fab-measure";
import { BOARD_EDGE, boardEdge, edgeFacts, reframeFace, withEdgeRoles, type BoardEdge } from "@/lib/board/board-edge";
import type { PanelFacts } from "@/lib/board/panel";
import { alignPlacements } from "@/server/placement-align";
import { NOT_MANUAL } from "@/lib/board/manual-snap";
import { SILK_READER, markSilkFailure, placeFromSilkscreen, stampOwnReading, type SilkRun } from "@/server/placement-silk";
import { foundFromSilk, placeFromLayers } from "@/lib/board/place-from-silk";

/**
 * What was measured off the files, with the panel's figures when the Gerbers were a panel and what the board's size
 * was measured on (its edge).
 */
function fabOf(files: { name: string; text: string }[], panel?: PanelFacts | null, edge?: BoardEdge | null) {
  const fab = measureFab(files);
  if (!panel && !edge) return fab;
  return { paste: fab?.paste ?? { top: null, bottom: null }, holes: fab?.holes ?? null, ...(panel ? { panel } : {}), ...(edge ? { edge: edgeFacts(edge) } : {}) };
}

type Db = PrismaClient;

export type BoardArtwork = {
  top: string | null;
  bottom: string | null;
  /** `head`: the start of a large drawing, kept when `svg` is only its address (src/server/board-art.ts). */
  /** `edge`: what an outline layer is for (profile, keep-out, mechanical), so a later measure takes the profile alone. */
  layers: { key: string; type: LayerInfo["type"]; side: LayerInfo["side"]; index?: number; edge?: LayerInfo["edge"]; svg: string; head?: string }[];
  /** The board in mm (Gerber coordinates): its closed edge (src/lib/board/board-edge.ts), else the drawing's extent. */
  box: Box | null;
  /** The frame the two faces were drawn in, when it is larger than the board (notes or rails drawn outside it). */
  drawn?: Box | null;
};

type Box = { x: number; y: number; w: number; h: number };

/** Renders Gerber/drill files with tracespace pcb-stackup into per-layer and composite SVGs. */
export async function renderGerbers(
  files: { name: string; text: string }[],
  opts: { maskColor: string; finish: string },
): Promise<{ artwork: BoardArtwork; files: (LayerInfo & { name: string })[]; edge: BoardEdge | null }> {
  const { default: pcbStackup } = (await import("pcb-stackup")) as unknown as { default: PcbStackupFn };
  const read = files.map((f) => ({ ...f, info: classifyLayer(f.name, f.text) }));
  const classified = read.filter((f) => f.info.type !== "unknown" && f.info.type !== "drawing");
  // Fabrication drawings (via plugging, drill drawings) are named among the files received but never drawn.
  const drawings = read.filter((f) => f.info.type === "drawing");
  const MASK: Record<string, string> = { green: "rgba(0, 92, 38, 0.82)", black: "rgba(18, 18, 20, 0.88)", blue: "rgba(10, 52, 120, 0.82)", red: "rgba(120, 18, 18, 0.82)", white: "rgba(235, 235, 230, 0.9)" };
  const stack = await pcbStackup(
    classified.map((f) => ({ filename: f.name, gerber: f.text, type: f.info.type === "outline" ? "outline" : f.info.type, side: f.info.side })),
    {
      color: {
        sm: MASK[opts.maskColor] ?? MASK.green,
        cf: opts.finish === "HASL" || opts.finish === "LF-HASL" ? "#c0c4c8" : "#d4a520",
        cu: "#b87333",
        fr4: "#6f6436",
        ss: opts.maskColor === "white" ? "#111" : "#f4f4f4",
        sp: "#999",
        out: "#000",
      },
      useOutline: true,
    },
  );
  const toSvg = (await import("gerber-to-svg")) as unknown as { render: (c: unknown, id: string) => string; default?: { render: (c: unknown, id: string) => string } };
  const render = toSvg.render ?? toSvg.default!.render;
  const layers = stack.layers.map((l, i) => {
    const info = classified.find((c) => c.name === l.filename)!.info;
    return { key: `${info.type}-${info.side}-${info.index ?? i}`, type: info.type, side: info.side, index: info.index, ...(info.edge ? { edge: info.edge } : {}), svg: render(l.converter, `layer-${i}`) };
  });
  const vb = stack.top.viewBox as number[] | undefined;
  const scale = stack.top.units === "in" ? 25.4 : 1;
  const drawn = vb ? { x: (vb[0] / 1000) * scale, y: (vb[1] / 1000) * scale, w: (vb[2] / 1000) * scale, h: (vb[3] / 1000) * scale } : null;
  const artwork: BoardArtwork = { top: stack.top.svg, bottom: stack.bottom.svg, layers, box: drawn };
  // The board is its closed outline, not the outermost thing a layer draws (src/lib/board/board-edge.ts).
  let edge: BoardEdge | null = null;
  try {
    edge = boardEdge(layers, drawn);
  } catch (e) {
    console.error("Measuring the board's edge failed:", e);
  }
  return { artwork: edge ? onEdge(artwork, edge) : artwork, files: [...classified, ...drawings].map((f) => ({ name: f.name, ...f.info })), edge };
}

/**
 * The artwork framed on the board's edge: its box is the board, and the two faces are cut to it. The frame the faces
 * were drawn in is kept (`drawn`), so a later edge can frame them again. Unchanged when the edge is the frame.
 */
export function onEdge(artwork: BoardArtwork, edge: BoardEdge): BoardArtwork {
  const frame = artwork.drawn ?? artwork.box;
  if (!frame) return artwork;
  // No closed edge: the board is the drawing's frame (as it was before any edge was found).
  const b = edge.from === "extent" ? frame : edge.box;
  const same = (p: Box, q: Box) => Math.abs(p.x - q.x) < 1e-3 && Math.abs(p.y - q.y) < 1e-3 && Math.abs(p.w - q.w) < 1e-3 && Math.abs(p.h - q.h) < 1e-3;
  if (artwork.box && same(artwork.box, b)) return artwork;
  const { drawn: _old, ...rest } = artwork;
  void _old;
  return { ...rest, top: reframeFace(artwork.top, frame, b, "top"), bottom: reframeFace(artwork.bottom, frame, b, "bottom"), box: b, ...(same(frame, b) ? {} : { drawn: frame }) };
}

type PcbStackupFn = (
  layers: { filename: string; gerber: string; type?: string; side?: string }[],
  options: Record<string, unknown>,
) => Promise<{ top: { svg: string; viewBox?: number[]; units?: string }; bottom: { svg: string }; layers: { filename: string; converter: unknown }[] }>;

/**
 * Links each placement to its BoM line by expanding the line RefDes lists, then puts the parts on their pads with
 * the lines' bodies known. `align: false` when the lines were made from where the parts already stand.
 */
export async function linkPlacements(db: Db, revisionId: string, opts: { align?: boolean } = {}) {
  const lines = await db.bomLine.findMany({ where: { revisionId }, select: { id: true, refDes: true } });
  const byRef = new Map<string, string>();
  for (const l of lines) for (const r of expandRefDes(l.refDes)) byRef.set(r, l.id);
  // A part marked by hand keeps the line it was marked for (a standoff "MP3" on the line of eight standoffs).
  const placements = await db.placement.findMany({ where: { revisionId, ...NOT_MANUAL }, select: { id: true, refDes: true } });
  let linked = 0;
  for (const p of placements) {
    const lineId = byRef.get(p.refDes) ?? null;
    if (lineId) linked++;
    await db.placement.update({ where: { id: p.id }, data: { bomLineId: lineId } });
  }
  // With the lines known, each part's body is known: put the parts on their pads (Phase 44).
  if (opts.align !== false) await alignPlacements(db, revisionId).catch((e) => console.error(`Aligning placements of ${revisionId} failed:`, e));
  return { linked, total: placements.length };
}

/** Placements already read (a job pack's placement sheet), linked to BoM lines. */
export async function savePlacements(db: Db, revisionId: string, placements: PlacementRow[]) {
  await db.$transaction([db.placement.deleteMany({ where: { revisionId, ...NOT_MANUAL } }), db.placement.createMany({ data: placements.map((p) => ({ revisionId, ...p })), skipDuplicates: true })]);
  return linkPlacements(db, revisionId);
}

export async function savePlacementsFromFile(db: Db, revisionId: string, name: string, bytes: Uint8Array) {
  // Whatever tool wrote it: a workbook (any sheet), a CSV, a table lined up with spaces, UTF-16, Eagle's mount files.
  const { placements, unit, skipped } = readPlacementFile(bytes, name);
  await db.$transaction([
    db.placement.deleteMany({ where: { revisionId, ...NOT_MANUAL } }),
    db.placement.createMany({ data: placements.map((p) => ({ revisionId, ...p })), skipDuplicates: true }),
  ]);
  const link = await linkPlacements(db, revisionId);
  return { count: placements.length, unit, skipped, ...link };
}

/**
 * Placements from parts read off the Gerbers (Gerber millimetres, like a pick-and-place file), linked to BoM lines.
 * `onPads`: the parts were read off the silkscreen and the pads (Phase 45) and sit on their footprints' centres —
 * stored as "silk" with what the pads are, so the pad alignment does not move them.
 */
export async function savePlacementsFromFound(db: Db, revisionId: string, parts: FoundPart[], opts: { onPads?: boolean; marks?: FoundMark[]; readerVersion?: number } = {}) {
  const rows = placementsOfFound(parts, opts);
  await db.$transaction([
    db.placement.deleteMany({ where: { revisionId, ...NOT_MANUAL } }),
    db.placement.createMany({ data: rows.map((p) => ({ revisionId, ...p })), skipDuplicates: true }),
  ]);
  // `readerVersion` (FoundParts.readerVersion): the parts and marks were read off the board by that reader. When it
  // is today's, that is noted on the board, so it is not read again for its marks until the reader changes
  // (src/server/placement-silk.ts `marksFromBoard`). Without it — a caller that does not say, a quick look kept by an
  // older reader — nothing is noted and the board's marks are gone over once on its first visit: to the same result
  // for today's reading, and with the marks an older one did not have.
  if (opts.onPads && opts.readerVersion === SILK_READER) await stampOwnReading(db, revisionId, rows.length - parts.length).catch((e) => console.error(`Noting the reader on board ${revisionId} failed:`, e));
  return linkPlacements(db, revisionId);
}

/**
 * The placements a board read on its own is saved with: its parts, and after them its fiducials, test points and
 * bare pads (`marks`, Phase 85). A mark is a placement like any a pick-and-place file lists — it is on the board —
 * under its own name (FID2, TP14; one with no name printed has a made-up one no designator can be, "FID(3)") and with
 * what it is as its footprint (`markPlacement`), so it is told from a part wherever placements are classified
 * (src/lib/board/placement-class.ts) and no BoM line is made or missed for it. A name a part already has stays the
 * part's. Pure.
 */
export function placementsOfFound(parts: FoundPart[], opts: { onPads?: boolean; marks?: FoundMark[] } = {}) {
  const onPads = (p: FoundPart) => (opts.onPads ? { snap: "silk", copper: p.tht ? null : p.package || null, padCount: p.pads, padLength: p.w, padWidth: p.d } : {});
  const taken = new Set(parts.map((p) => p.ref.toUpperCase()));
  return [
    ...parts.map((p) => ({ refDes: p.ref, x: p.x, y: p.y, rotation: p.rotation, side: p.side, footprint: p.package || null, value: p.value, ...onPads(p) })),
    ...(opts.marks ?? []).filter((m) => !taken.has(m.ref.toUpperCase())).map((m) => markPlacement(m, { onPads: opts.onPads })),
  ];
}

/**
 * Found parts whose designators came from the files or the board's own lettering (not numbered by the guesser), so
 * they can meet a BoM's RefDes.
 */
export const hasRealDesignators = (found: FoundParts | null | undefined): found is FoundParts =>
  !!found && found.parts.length > 0 && found.source !== "guessed" && found.source !== "none";

/**
 * A BoM with Gerbers and no file that says where its parts sit: they are placed from the silkscreen designators and
 * the pads (Phase 45). Call it once the BoM's lines exist, and again when the lines or the Gerbers change. Never
 * throws: a board that cannot be read stays without placements, as before, and is marked as tried.
 */
export async function placeFromBoard(db: Db, revisionId: string, opts: { once?: boolean } = {}): Promise<SilkRun | null> {
  try {
    return await placeFromSilkscreen(db, revisionId, opts);
  } catch (e) {
    console.error(`Placing the parts of ${revisionId} from the silkscreen failed:`, e);
    // Remembered on the board: one that cannot be read is not read again on every view.
    await markSilkFailure(db, revisionId, e instanceof Error ? e.message : "unknown error").catch(() => undefined);
    return null;
  }
}

type Layer = { type: string; side: string; svg: string };

/**
 * The parts of a board read on its own from its layer drawings: every footprint, with the designator the silkscreen
 * prints at it. Null when nothing could be read, so the caller keeps what it had.
 */
function partsFromDrawings(layers: Layer[] | null | undefined): FoundParts | null {
  try {
    const found = foundFromSilk(placeFromLayers(layers));
    return found.parts.length ? found : null;
  } catch (e) {
    console.error("Reading the parts off the layer drawings failed:", e);
    return null;
  }
}

/** A board measured on its edge by today's rule (`BOARD_EDGE`), as its kept measures say. */
export const edgeIsCurrent = (fab: unknown) => readFab(fab)?.edge?.version === BOARD_EDGE;

/**
 * A saved board measured again on its edge, from the layer drawings it kept (the raw files are not kept), when its
 * measures were taken by an older rule or none: its box, its two faces and its size follow today's rule, and the rule's
 * version is kept with its measures, so it is measured once. `which` is a BoM revision's board or a quick look.
 * Returns whether the size changed. Never throws.
 */
export async function measureEdgeAgain(db: Db, which: { revisionId: string } | { previewId: string }): Promise<boolean> {
  try {
    // The small measures first: a board measured by today's rule costs no read of its drawings.
    const head =
      "revisionId" in which
        ? await db.boardModel.findUnique({ where: { revisionId: which.revisionId }, select: { source: true, fab: true, updatedAt: true } })
        : await db.boardPreview.findUnique({ where: { id: which.previewId }, select: { fab: true } }).then((r) => (r ? { ...r, source: "gerber", updatedAt: null } : null));
    if (!head || head.source !== "gerber" || edgeIsCurrent(head.fab)) return false;
    const drawings =
      "revisionId" in which
        ? await db.boardModel.findUnique({ where: { revisionId: which.revisionId }, select: { artwork: true, files: true } })
        : await db.boardPreview.findUnique({ where: { id: which.previewId }, select: { artwork: true, files: true } });
    const row = { ...head, artwork: drawings?.artwork ?? null };
    const art = row.artwork as BoardArtwork | null;
    if (!art?.layers?.length) return false;
    // Each outline layer's role, kept with it or read off its file's name: the profile alone where there is one.
    const edge = boardEdge(withEdgeRoles(art.layers, drawings?.files), art.drawn ?? art.box);
    if (!edge) return false;
    const next = onEdge(art, edge);
    const kept = readFab(row.fab);
    const fab = { paste: kept?.paste ?? { top: null, bottom: null }, holes: kept?.holes ?? null, ...(kept?.panel ? { panel: kept.panel } : {}), edge: edgeFacts(edge) } as unknown as Prisma.InputJsonValue;
    const changed = next !== art && !!next.box;
    const size = changed ? { artwork: next as unknown as Prisma.InputJsonValue, widthMm: next.box!.w, heightMm: next.box!.h } : {};
    if ("revisionId" in which) {
      // Only the measures: the drawings' version (updatedAt) stays, so nothing cached of them is thrown away.
      await db.boardModel.update({ where: { revisionId: which.revisionId }, data: { ...size, fab, ...(changed || !row.updatedAt ? {} : { updatedAt: row.updatedAt }) } });
    } else await db.boardPreview.update({ where: { id: which.previewId }, data: { ...size, fab } });
    return changed;
  } catch (e) {
    console.error(`Measuring the edge of board ${JSON.stringify(which)} again failed:`, e);
    return false;
  }
}

export async function saveGerbers(db: Db, revisionId: string, files: { name: string; text: string }[], opts: { panel?: PanelFacts | null } = {}) {
  const rev = await db.bomRevision.findUniqueOrThrow({ where: { id: revisionId }, include: { bom: { include: { project: true } } } });
  const spec = (rev.bom.project.boardSpec ?? {}) as { layers?: number; thicknessMm?: number; finish?: string; mask?: string; silk?: string; sizeMm?: [number, number] };
  const maskColor = spec.mask ?? "green";
  const finish = spec.finish ?? "ENIG";
  const { artwork, files: info, edge } = await renderGerbers(files, { maskColor, finish });
  const copper = info.filter((f) => f.type === "copper").length;
  const data = {
    source: "gerber",
    widthMm: artwork.box?.w ?? spec.sizeMm?.[0] ?? 100,
    heightMm: artwork.box?.h ?? spec.sizeMm?.[1] ?? 80,
    layerCount: copper || spec.layers || 2,
    thicknessMm: spec.thicknessMm ?? 1.6,
    finish,
    maskColor,
    silkColor: spec.silk ?? "white",
    files: info as unknown as Prisma.InputJsonValue,
    artwork: artwork as unknown as Prisma.InputJsonValue,
    // Paste apertures and drill counts, measured now because the raw files are not kept.
    fab: (fabOf(files, opts.panel, edge) ?? Prisma.JsonNull) as Prisma.InputJsonValue,
  };
  await db.boardModel.upsert({ where: { revisionId }, create: { revisionId, ...data }, update: data });
  // New copper under placements already saved: put the parts on these pads.
  if (await db.placement.count({ where: { revisionId } })) await alignPlacements(db, revisionId).catch((e) => console.error(`Aligning placements of ${revisionId} failed:`, e));
  return { layers: info.filter((f) => f.type !== "drawing").length, copper, width: data.widthMm, height: data.heightMm };
}

/** The files gave no parts of their own: they were guessed from the pads, or none were found at all. */
export const wasGuessed = (found: FoundParts) => found.source === "guessed" || (found.source === "none" && !found.parts.length);

/** What the guesser, or an earlier reading of the drawings, said about its own result: replaced with the reading. */
const OWN_NOTE = /inferred|could not be read from these files|carry the designator printed beside them|^No designators could be read off the silkscreen|^Also on the board, and no parts to fit|^\d+ lone pads? (?:was|were) left out/i;

/**
 * What the old guesser made of a board, replaced by the reading of its silkscreen and pads. The files' own warnings
 * are kept; what the guesser — or an earlier reading — said about its own result is not. Marked as read, with the
 * reader's version, so a stored quick look is read once per reader (`readByOlderReader`).
 */
export function fromDrawings(guess: FoundParts, layers: Layer[] | null | undefined): FoundParts {
  const read = partsFromDrawings(layers);
  if (!read) return { ...guess, reader: "silk", readerVersion: SILK_READER };
  return { ...read, readerVersion: SILK_READER, notes: [...guess.notes.filter((n) => !OWN_NOTE.test(n)), ...read.notes] };
}

/**
 * A stored quick look whose parts were read off its drawings by a reader older than today's (or before the version
 * was written down): `fromDrawings` over it reads it once more. Parts a file named (a component layer, a
 * pick-and-place file, X2 designators) were never the reader's and are not read again.
 */
export const readByOlderReader = (found: FoundParts | null | undefined): found is FoundParts => !!found && found.reader === "silk" && found.readerVersion !== SILK_READER;

/** Renders a Gerber set that has no BoM yet into a shareable quick-look board. */
export async function saveBoardPreview(
  db: Db,
  input: {
    name: string;
    createdById: string | null;
    files: { name: string; text: string }[];
    centroid?: { name: string; text: string } | null;
    maskColor: string;
    finish: string;
    thicknessMm: number;
    panel?: PanelFacts | null;
  },
) {
  const { artwork, files: info, edge } = await renderGerbers(input.files, { maskColor: input.maskColor, finish: input.finish });
  if (!artwork.layers.length) throw new Error("None of the files could be drawn — are they RS-274X Gerbers?");
  const copper = info.filter((f) => f.type === "copper").length;
  // Raw files aren't kept, so the components are read now: designators from the files when they carry any (a
  // component layer, a pick-and-place file, X2 pad designators), else from the silkscreen and the pads.
  // Finding parts must never block the upload: a board that draws is still worth showing.
  let components: ReturnType<typeof findParts>;
  try {
    components = findParts(input.files, input.centroid);
  } catch (e) {
    components = { source: "none", parts: [], notes: [`The components could not be read from these files (${e instanceof Error ? e.message : "unknown error"}).`] };
  }
  if (wasGuessed(components)) components = fromDrawings(components, artwork.layers);
  return db.boardPreview.create({
    data: {
      name: input.name,
      createdById: input.createdById,
      widthMm: artwork.box?.w ?? 100,
      heightMm: artwork.box?.h ?? 80,
      layerCount: copper || 2,
      thicknessMm: input.thicknessMm,
      finish: input.finish,
      maskColor: input.maskColor,
      silkColor: input.maskColor === "white" ? "black" : "white",
      files: info as unknown as Prisma.InputJsonValue,
      artwork: artwork as unknown as Prisma.InputJsonValue,
      components: components as unknown as Prisma.InputJsonValue,
      fab: (fabOf(input.files, input.panel, edge) ?? Prisma.JsonNull) as Prisma.InputJsonValue,
    },
  });
}

