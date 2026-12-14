import "server-only";
import { placedChipSize } from "@/lib/ops/chip-size";
import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { Currency } from "@/lib/currency";
import { MECHANICAL_SHAPES, bodyFor, bodyForLine, packageFromFootprint, type BodySpec, type CopperFacts } from "@/lib/board/bodies";
import { fromDrawings, measureEdgeAgain, placeFromBoard, readByOlderReader, wasGuessed } from "@/server/board";
import { landWords } from "@/lib/board/place-from-silk";
import { drawnBody, type FiledPart } from "@/lib/board/drawn-body";
import { anglesNote, filedAt, type FileAngles, type PlacedNote } from "@/lib/board/placed-note";
import { mountFromCopper, resolveMount } from "@/lib/board/mount";
import { bomPlaced, type BomPlaced } from "@/lib/board/placement-counts";
import { bodyFromFootprint, kindLabel, mountFromFootprint, squareUp, type FoundPart, type FoundParts } from "@/lib/board/find-parts";
import { ENCLOSURES, boardFits, type EnclosureSpec } from "@/lib/board/enclosures";
import { analyseBox, type KitLine } from "@/lib/board/box";
import { EDGE_KEEPOUT, resistorCode } from "@/lib/board/artwork";
import { readFab } from "@/lib/board/fab-measure";
import { stackupOf } from "@/lib/board/stackup";
import { normaliseMpn } from "@/lib/normalise";
import { buildRoute, type RoutePart } from "@/lib/ops/route";
import { effectiveCapability } from "@/lib/ops/machines";
import { ARTICLES } from "@/knowledge";
import { dictEntry } from "@/knowledge/dictionary";
import { boardRefs } from "@/lib/refdes";
import { analyseRevision, type RevisionAnalysis } from "@/server/bom-pipeline";
import { analysePartRisk, type PartRisk } from "@/lib/part-risk";
import { fractionalYear } from "@/lib/bom/scores";
import { entryForPart } from "@/knowledge/dictionary";
import { webUrl } from "@/server/sourcing/normalise";
import type { BoardArtwork } from "@/server/board";
import type { ViewerData, ViewerPart, ViewerRouteStep } from "@/components/viewer/types";
import { slimArtwork } from "@/server/board-art";
import { alignedOnce } from "@/server/workflow";
import { kicadLook } from "@/lib/board/kicad-look";
import { MANUAL, NOT_MANUAL } from "@/lib/board/manual-snap";
import { silkRunOf } from "@/server/placement-silk";
import { buildFacts, classifyPlacements, fileMount, jobLineOf, layoutRefs, type PlacementKind } from "@/lib/board/placement-class";
import { jobInEffect, readJobSpec } from "@/lib/bom/job-spec";

type Spec = { layers?: number; thicknessMm?: number; finish?: string; mask?: string; silk?: string; sizeMm?: [number, number]; enclosure?: string; coating?: string; ipcClass?: 2 | 3 };

/** Categories that go into the box, not onto the board — never drawn as parts on the PCB. */
const OFF_BOARD = new Set(["enclosure", "fastener", "hookup-wire", "ribbon-cable", "shielded-cable", "harness-component"]);

/** Everything the 3D viewer needs for one BoM revision. */
/** The studio draws a body's width axis the other way up from the board's y (its frame is y-down): −1 turns `front` to it. */
const HOUSING_FRONT = -1;
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function getViewerData(revisionId: string, currency: Currency): Promise<ViewerData | null> {
  return (await viewerDataWithAnalysis(revisionId, currency))?.data ?? null;
}

/** The same, once per request: two sections of one page (the footprint check and the hand marks) share it. */
export const viewerDataFor = cache(getViewerData);

/**
 * The viewer data plus the BoM analysis and per-line part risk it was built from (the deep-analysis report reads all
 * three). `enclosure` puts the board in another box than the project spec's (a quote's chosen box; null = none).
 */
export async function viewerDataWithAnalysis(
  revisionId: string,
  currency: Currency,
  opts: { enclosure?: EnclosureSpec | null } = {},
): Promise<{ data: ViewerData; analysis: RevisionAnalysis; riskByLine: Map<string, PartRisk> } | null> {
  const a = await analyseRevision(db, revisionId, currency);
  if (!a) return null;
  const rev = a.revision;
  // Boards saved before Phase 44, or aligned by an older aligner: their parts on their pads, once.
  await alignedOnce(revisionId);
  // Boards with Gerbers and no file that places their parts (Phase 45): read them off the silkscreen and the pads,
  // once — the board remembers it was read, so one with nothing to read is not read again on every view.
  // Parts marked by hand (screws, standoffs, a module) do not count: the board's own parts are still to be read.
  if (!(await db.placement.count({ where: { revisionId, ...NOT_MANUAL } }))) await placeFromBoard(db, revisionId, { once: true });
  const [board, placements, packages, alternates, lines] = await Promise.all([
    // The drawings separately (src/server/board-art.ts): a large board's run to tens of megabytes.
    db.boardModel.findUnique({ where: { revisionId }, omit: { artwork: true } }),
    db.placement.findMany({ where: { revisionId } }),
    db.package.findMany(),
    db.alternate.findMany({
      where: { partId: { in: a.lines.map((l) => l.partId).filter((x): x is string => !!x) } },
      include: { altPart: { select: { mpn: true } } },
      orderBy: { confidence: "desc" },
    }),
    db.line.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" }, include: { machines: { orderBy: { position: "asc" } } } }),
  ]);
  const spec = (rev.bom.project.boardSpec ?? {}) as Spec;
  const width = board?.widthMm ?? spec.sizeMm?.[0] ?? 100;
  const height = board?.heightMm ?? spec.sizeMm?.[1] ?? 80;
  // Small drawings inline, large ones by address (src/server/board-art.ts).
  const artwork = board ? await slimArtwork(revisionId) : null;
  const box = artwork?.box ?? { x: 0, y: 0, w: width, h: height };
  const pkgNames = packages.map((p) => p.name);
  const byLine = new Map(a.lines.map((l) => [l.id, l]));
  const lineByRef = new Map<string, (typeof a.lines)[number]>();
  // The designators a board can carry: a remark in the cell ("R20 - reworked") names no place (src/lib/refdes.ts).
  for (const l of a.lines) for (const r of boardRefs(l.refDes)) lineByRef.set(r, l);

  const nowYear = fractionalYear(new Date());
  // Risk for every matched line at this build's need — the panel shows it per part, the report per line.
  const riskByLine = new Map<string, PartRisk>();
  for (const line of a.lines) {
    const p = line.part;
    if (!p) continue;
    riskByLine.set(
      line.id,
      analysePartRisk({
        lifecycle: p.lifecycle,
        introducedYear: p.introducedYear,
        counterfeitRisk: p.counterfeitRisk,
        rohs: p.rohs,
        reach: p.reach,
        ownQty: line.internalQty,
        marketplaceQty: line.excessQty + line.brokerStock,
        authorisedStock: line.authorisedStock,
        authorisedSources: line.authorisedSources,
        leadWeeks: line.factoryLeadWeeks ?? p.mfrLeadTimeWeeks ?? null,
        alternates: alternates.filter((x) => x.partId === p.id && (x.type === "DROP_IN" || x.type === "PIN_TO_PIN")).length,
        priceTrendPct: line.priceTrendPct,
        need: Math.max(1, line.required),
        nowYear,
      }),
    );
  }
  // Per part, computed once even when it sits at many designators.
  const enriched = new Map<string, Pick<ViewerPart, "kind" | "supply" | "risk">>();
  const enrich = (line: NonNullable<(typeof a.lines)[number]>): Pick<ViewerPart, "kind" | "supply" | "risk"> => {
    const p = line.part!;
    const hit = enriched.get(line.id);
    if (hit) return hit;
    const entry = entryForPart({ categorySlug: p.category.slug, description: p.description, mpn: p.mpn });
    const risk = riskByLine.get(line.id)!;
    const out = {
      kind: entry ? { slug: entry.slug, name: entry.name } : null,
      supply: { ours: line.internalQty, partners: line.partnerQty, suppliers: line.authorisedStock, market: line.excessQty + line.brokerStock, sources: line.authorisedSources, leadWeeks: line.factoryLeadWeeks },
      risk: { score: risk.score, level: risk.level, summary: risk.summary, actions: risk.factors.map((f) => f.action).filter((x): x is string => !!x).slice(0, 2) },
    };
    enriched.set(line.id, out);
    return out;
  };

  // The 3D body (src/lib/board/drawn-body.ts): the same one the aligner turned the part to its pads by.
  const offBom = new Set((silkRunOf(board?.alignment)?.mismatches ?? []).map((m) => m.refDes));
  const bodyOf = (ref: string, pkg: (typeof packages)[number] | null, line: (typeof a.lines)[number] | null, footprint: string | null, copper: CopperFacts | null, file: FiledPart | null): BodySpec =>
    drawnBody({ ref, pkg, line, footprint, copper, packages, offBom: offBom.has(ref), file });

  // What the process route needs to know about each designator.
  const routeInfo = new Map<string, Omit<RoutePart, "refDes" | "side" | "dnp">>();
  // Connectors' own pin fields, as the reading of the board kept them (SilkRun.pinFields), board-centred like the parts.
  const pinFields = new Map<string, [number, number, number][]>(
    Object.entries(silkRunOf(board?.alignment)?.pinFields ?? {}).map(([ref, pins]) => [ref, pins.map(([px, py, d]) => [px - box.x - box.w / 2, py - box.y - box.h / 2, d] as [number, number, number])]),
  );
  // The BoM names the designators the placement file places (most of them): then one it leaves out is left out on
  // purpose. A BoM with no designator column, or one lettered another way, says nothing of what is fitted.
  const filed = placements.filter((pl) => pl.snap !== "silk" && pl.snap !== MANUAL);
  const bomNamesTheFile = filed.length > 0 && filed.filter((pl) => (pl.bomLineId && byLine.has(pl.bomLineId)) || lineByRef.has(pl.refDes)).length >= 0.5 * filed.length;
  // What each placement is by its own data (Phase 85): a fiducial, a test point or a bare pad is no part to fit,
  // whether or not the BoM happens to list it; a component is placed whether or not it does.
  // A designator on a fitted line and on a do-not-populate line: step 3 judges it with its fitted line (and lists the
  // contradiction), so the build fits it too — the two steps count the same parts.
  const fittedRefs = new Set(a.lines.filter((l) => !l.dnp).flatMap((l) => boardRefs(l.refDes)));
  const kinds = classifyPlacements(placements.filter((pl) => pl.snap !== MANUAL).map((pl) => ({ refDes: pl.refDes, pins: pl.pins, mount: pl.mount, footprint: pl.footprint, value: pl.value })));
  // `fromFile`: a placement file gave the part (not the silkscreen reading, not a mark made by hand).
  const toPart = (ref: string, x: number, y: number, rotation: number, side: "TOP" | "BOTTOM", footprint: string | null, lineId: string | null, copper: CopperFacts | null = null, fromFile = false, file: FiledPart | null = null, kind: PlacementKind = "component"): ViewerPart => {
    const line = (lineId && byLine.get(lineId)) || lineByRef.get(ref) || null;
    const p = line?.part ?? null;
    const extra = line && p ? enrich(line) : { kind: null, supply: null, risk: null };
    const pkg = p?.package ?? packages.find((k) => k.name === packageFromFootprint(footprint, pkgNames)) ?? null;
    // The land the part was placed on: drilled pads are through-hole, surface pads surface-mount (src/lib/board/mount.ts).
    const onPads = mountFromCopper(copper?.label);
    const scores = line?.scores ?? null;
    const body = bodyOf(ref, pkg, line, footprint, copper, file);
    // The catalogue marks every part SMD until someone says otherwise: the line's own words, the drilled pads and
    // the body decide before it does (src/lib/board/mount.ts).
    // A screw, standoff or the module the board sits on is fitted by hand at assembly, not placed on a line.
    // The placement file's own SMD / THT column says which pass the part goes through, before any of those.
    const mount = body.shape && MECHANICAL_SHAPES.has(body.shape) ? "CHASSIS" : resolveMount({ catalogue: p?.mountType ?? null, text: [line?.rawDescription, line?.rawPackage, p?.description, pkg?.name], footprint: mountFromFootprint(footprint), pads: onPads, shape: body.shape ?? null, file: fileMount(file?.mount) });
    // What the build does with it: fitted, left off by its line, a mark of the board, or placed with no line.
    // Not fitted: its line says do not populate, or it is a mark of the board (a fiducial, a test point, a bare
    // pad). Drawn dashed. A component the file places with no BoM line is still placed: dropping it from the job
    // lost its feeder, its paste and its cost without a word — it is flagged instead (noLine).
    // The line as the job sees it (jobLineOf): a marks line a person gave a part to is a line for a bought part.
    const facts = buildFacts(kind, line ? jobLineOf(line, fittedRefs.has(ref)) : null, { fromFile, bomNamesTheFile, hardware: !!body.hardware });
    // A chip's size from its package or footprint name ("CAPC1005X55N" is an 0402), else from its body when the body is
    // evidence: not a size merely assumed for its kind, and a land-sized body only on a chip designator. The route's
    // "chips down to …" follows the same rule as the line fit (Phase 85, D-32; review finding 63).
    const chip = placedChipSize({ refDes: ref, pkg: pkg?.name ?? null, footprint, body });
    routeInfo.set(ref, { mount, pkg: pkg?.name ?? null, family: pkg?.family ?? null, pitchMm: pkg?.pitchMm ?? null, category: p?.category.slug ?? null, msl: p?.msl ?? null, chip });
    // A right-angle connector's housing lies from its pins out towards the board edge: its rear stands at the pins,
    // so a housing deeper than its pin field is drawn that much nearer the edge it faces.
    const turn = squareUp(rotation);
    const over = body.shape === "housing" && copper?.width && body.width > copper.width + 3 ? (body.width - copper.width) / 2 : 0;
    const [dx, dy] = !over ? [0, 0] : turn % 180 === 0 ? [0, y < 0 ? -over : over] : [x < 0 ? -over : over, 0];
    // Which side of the body's own width that is: its +width axis lies along (−sin, cos) of its rotation.
    const rad = (turn * Math.PI) / 180;
    const front = over ? ((dx * -Math.sin(rad) + dy * Math.cos(rad)) * HOUSING_FRONT >= 0 ? 1 : -1) : null;
    // Its pins where the copper has them, in the body's own frame: along its length, and across it in the drawing's sense.
    const field = body.shape === "housing" ? pinFields.get(ref) : undefined;
    const pinsAt = field?.map(([px, py, d]) => [r2((px - x) * Math.cos(rad) + (py - y) * Math.sin(rad)), r2((-(px - x) * Math.sin(rad) + (py - y) * Math.cos(rad)) * HOUSING_FRONT), d] as [number, number, number]);
    const drawn: BodySpec = { ...body, ...(front && copper?.length && copper.width ? { front, land: [copper.length, copper.width] as [number, number], over: r2(over) } : {}), ...(pinsAt ? { pinsAt } : {}) };
    return {
      refDes: ref,
      x: x + dx,
      y: y + dy,
      rotation: turn,
      side,
      body: drawn,
      // The real model of its package, when KiCad's library has one that fits (drawn in place of the body).
      // A screw, standoff or power module is drawn from its own sizes (src/knowledge/mechanical.ts), never a land's model.
      model3d: body.shape && MECHANICAL_SHAPES.has(body.shape) ? null : kicadLook({ footprint, pkg: pkg?.name ?? line?.rawPackage ?? null, copper: copper?.label ?? null, body, category: p?.category.slug ?? null, refDes: ref }),
      lineId: line?.id ?? null,
      lineNo: line?.lineNo ?? null,
      partId: p?.id ?? null,
      mpn: p?.mpn ?? line?.rawMpn ?? null,
      pkg: pkg?.name ?? null,
      value: line?.rawValue ?? null,
      // What is printed on the part is the customer's part number when their line gives one: a catalogue match may be ours.
      marking: /resistor/.test(p?.category.slug ?? "") ? resistorCode(line?.rawValue ?? p?.description) : (line?.rawMpn?.split(/\s*\/\s*/)[0] || p?.mpn || null),
      manufacturer: p?.manufacturer.name ?? line?.rawManufacturer ?? null,
      // A part marked by hand with no BoM line is what its mark says ("Standoff M3 × 15 mm hex nylon").
      description: p?.description ?? line?.rawDescription ?? (body.hardware || body.marked ? footprint : null),
      lifecycle: p?.lifecycle ?? null,
      rohs: p?.rohs ?? null,
      reach: p?.reach ?? null,
      scores,
      worst: scores ? Math.min(scores.availability, scores.resilience, scores.quality, scores.economic, scores.sustainability) : null,
      required: line?.required ?? 0,
      available: (line?.internalQty ?? 0) + (line?.partnerQty ?? 0) + (line?.excessQty ?? 0) + (line?.authorisedStock ?? 0),
      shortfall: line?.shortfall ?? 0,
      bestUnit: line?.bestAuthorised?.unit ?? null,
      landedUnit: line?.bestAuthorised?.landedUnit ?? null,
      ...facts,
      mount,
      alternates: p ? alternates.filter((x) => x.partId === p.id).slice(0, 4).map((x) => ({ partId: x.altPartId, mpn: x.altPart.mpn, type: x.type })) : [],
      imageUrl: webUrl(p?.imageUrl),
      datasheetUrl: webUrl(p?.datasheetUrl),
      ...extra,
    };
  };

  let parts: ViewerPart[];
  // The route covers every designator, even ones an approximate layout had no room to draw.
  let routeSource: ViewerPart[];
  let approximateLayout = false;
  let placementNote: string | null = null;
  let placedOfBom: BomPlaced | null = null;
  if (placements.length) {
    // Where the placement file has each part, beside where it is drawn, and why they differ (Phase 86).
    const aligned = (board?.alignment ?? {}) as { dx?: number; dy?: number; placed?: Record<string, PlacedNote>; angles?: FileAngles };
    const registration = { dx: aligned.dx ?? 0, dy: aligned.dy ?? 0 };
    parts = placements.map((pl) => {
      const side = pl.side === "BOTTOM" ? "BOTTOM" : "TOP";
      const part = toPart(pl.refDes, pl.x - box.x - box.w / 2, pl.y - box.y - box.h / 2, pl.rotation, side, pl.footprint, pl.bomLineId, pl.copper ? { label: pl.copper, length: pl.padLength, width: pl.padWidth, pads: pl.padCount } : null, pl.snap !== "silk" && pl.snap !== MANUAL, { pins: pl.pins, mount: pl.mount }, pl.snap === MANUAL ? "component" : (kinds.get(pl.refDes.toUpperCase()) ?? "component"));
      const file = pl.snap !== "silk" && pl.snap !== MANUAL ? filedAt({ ...pl, side }, { registration, note: aligned.placed?.[pl.refDes] ?? null, angles: aligned.angles ?? null }) : null;
      return file ? { ...part, file } : part;
    });
    placementNote = anglesNote(aligned.angles);
    routeSource = parts;
    // How many of the BoM's designators the placements give (Phase 87, P1·8): the route, the joints and the paste are
    // the placed ones only, so the pages that show them say what they rest on. The bare board and off-board parts are
    // no designators a placement could give.
    placedOfBom = bomPlaced(a.lines.filter((l) => !OFF_BOARD.has(l.part?.category.slug ?? "") && l.part?.category.slug !== "pcb"), placements.map((pl) => pl.refDes));
  } else {
    // No centroid: shelf-pack every placed RefDes, biggest first, inside the board outline.
    approximateLayout = true;
    // Only designators the board can carry: a remark or a hardware word in the cell is no part to draw or route.
    const refs = layoutRefs(a.lines.filter((l) => !OFF_BOARD.has(l.part?.category.slug ?? ""))).map(({ ref, line }) => ({ r: ref, l: line }));
    const items = refs.map(({ r, l }) => ({ r, l, part: toPart(r, 0, 0, 0, "TOP", null, l.id) })).sort((p, q) => q.part.body.length * q.part.body.width - p.part.body.length * p.part.body.width);
    routeSource = items.map((it) => it.part);
    // Clear of the corner mounting holes and the edge strip the generated artwork uses.
    let cx = EDGE_KEEPOUT;
    let cy = EDGE_KEEPOUT;
    let rowH = 0;
    parts = [];
    for (const it of items) {
      const w = it.part.body.length + 1.5;
      const h = it.part.body.width + 1.5;
      if (cx + w > width - EDGE_KEEPOUT) {
        cx = EDGE_KEEPOUT;
        cy += rowH;
        rowH = 0;
      }
      if (cy + h > height - EDGE_KEEPOUT) break; // board full; remaining parts not drawn
      parts.push({ ...it.part, x: cx + w / 2 - width / 2, y: cy + h / 2 - height / 2 });
      cx += w;
      rowH = Math.max(rowH, h);
    }
  }

  const enc = opts.enclosure !== undefined ? (opts.enclosure ?? undefined) : spec.enclosure ? ENCLOSURES[spec.enclosure] : undefined;
  // The board's build, each figure with where it came from: the BoM, a fab note among the files, the Gerbers, or
  // assumed (Phase 87, P0·4) — a default is never shown as read.
  const stack = stackupOf({ spec, board, files: board?.files });
  const thickness = stack.values.thicknessMm;
  const encPart = enc
    ? await db.part.findFirst({
        where: { mpnNormalised: normaliseMpn(enc.mpn) },
        select: { id: true, parameters: { where: { parameter: { key: "ip_rating" } }, select: { valueText: true } } },
      })
    : null;
  const kitLines: KitLine[] = a.lines.map((l) => ({
    refDes: l.refDes ?? "",
    mpn: l.part?.mpn ?? l.rawMpn ?? "",
    partId: l.part?.id ?? null,
    // Catalogue wording first, then the customer's own — either may say "standoff" or "label".
    description: [l.part?.description, l.rawDescription].filter(Boolean).join(" · "),
    category: l.part?.category.slug ?? null,
    qty: l.qtyPerBoard,
  }));
  const boxInfo = enc ? analyseBox(enc, { w: box.w, h: box.h, thickness }, parts, kitLines) : null;
  const layerCount = stack.values.layers;
  const finish = stack.values.finish;
  const jobSpec = readJobSpec(rev.pack);
  const jobNow = jobInEffect(jobSpec, spec.ipcClass);
  const route = buildRoute({
    parts: routeSource.map((vp) => ({ refDes: vp.refDes, side: vp.side, dnp: vp.dnp, noLine: vp.noLine, mount: null, pkg: null, family: null, pitchMm: null, category: null, msl: null, ...routeInfo.get(vp.refDes) })),
    board: { layers: layerCount, finish, widthMm: box.w, heightMm: box.h },
    stage: rev.bom.project.stage,
    buildQty: rev.buildQty,
    coating: spec.coating ?? null,
    // The BoM's own process, class and manual operations (src/lib/bom/job-spec.ts): leaded solder, IPC class 3.
    job: { leaded: jobNow.leaded, class3: jobNow.class3, manualOps: jobSpec.manualOps },
    enclosure: enc && boxInfo ? { mpn: enc.mpn, kitGaps: boxInfo.kit.filter((k) => k.status === "missing" || k.status === "check").length } : null,
    lines: lines.map((l) => ({ code: l.code, name: l.name, type: l.type, capability: effectiveCapability(l), capacityCph: l.capacityCph, machines: l.machines.map((m) => ({ type: m.type, vendor: m.vendor, model: m.model })) })),
  }).map(nameStep);
  const data: ViewerData = {
    revisionId,
    title: `${rev.bom.name} rev ${rev.revision}`,
    currency,
    board: {
      source: board?.source === "gerber" ? "gerber" : "spec",
      width: box.w,
      height: box.h,
      thickness,
      layerCount,
      maskColor: stack.values.mask,
      silkColor: stack.values.silk,
      finish,
      copperOz: stack.values.copperOz,
      said: stack.said,
      origin: artwork?.box ? { x: artwork.box.x, y: artwork.box.y } : null,
      top: artwork?.top ?? null,
      bottom: artwork?.bottom ?? null,
      layers: artwork?.layers ?? [],
      fab: readFab(board?.fab),
    },
    parts,
    approximateLayout,
    ...(placementNote ? { placementNote } : {}),
    ...(placedOfBom ? { placedOfBom } : {}),
    product: { name: rev.bom.project.name, partNumber: rev.bom.assemblyPartNumber, revision: rev.revision, customer: rev.bom.project.customer.name },
    enclosure: enc ? { ...enc, fits: boardFits(enc, box.w, box.h).fits, partId: encPart?.id ?? null, ipRating: encPart?.parameters[0]?.valueText ?? null } : null,
    box: boxInfo,
    route,
  };
  return { data, analysis: a, riskByLine };
}

/** Puts names on a route step's machine and article for display. */
function nameStep(s: ReturnType<typeof buildRoute>[number]): ViewerRouteStep {
  return { ...s, machineName: s.machine ? dictEntry(s.machine)?.name ?? null : null, articleTitle: s.article ? ARTICLES.find((a) => a.slug === s.article)?.title ?? null : null };
}

/**
 * A body for a part read off the Gerbers: our package when the footprint names one; else what its designator and its
 * land say between them (a C on two long pads is an aluminium can), read through the body table; else sized from the
 * footprint's name, or from the pads when the name gives no size.
 */
function foundBody(f: FoundPart, packages: { name: string; family: string; lengthMm: number | null; widthMm: number | null; heightMm: number | null; pinCount: number | null; pitchMm: number | null }[]): BodySpec {
  const pkg = packages.find((k) => k.name === packageFromFootprint(f.package, packages.map((x) => x.name)));
  if (pkg) return bodyFor(pkg, { category: f.kind === "capacitor" ? "mlcc" : f.kind === "led" ? "led" : null });
  const land = landWords(f);
  const said = bodyForLine({ refDes: f.ref, description: land?.description, pkg: land ? land.pkg : f.package });
  if (said) return said;
  const fromName = f.package && !/^\d+-pad part$/.test(f.package) ? bodyFromFootprint(f.package, f.kind) : null;
  if (fromName && !(fromName.kind === "generic" && fromName.length === 3 && fromName.width === 3)) return fromName;
  return { ...bodyFor(null), length: Math.max(0.6, f.w), width: Math.max(0.6, f.d) };
}

/** A quick-look board: the bare PCB from its Gerbers, with the components read off them. */
export async function getPreviewViewerData(
  id: string,
): Promise<(ViewerData & { createdAt: Date; files: { name: string; type: string; side: string }[]; found: FoundParts | null }) | null> {
  // A quick look measured by an older board-edge rule: its size on its closed edge, once (src/lib/board/board-edge.ts).
  await measureEdgeAgain(db, { previewId: id });
  const b = await db.boardPreview.findUnique({ where: { id } });
  if (!b) return null;
  const artwork = (b.artwork ?? null) as BoardArtwork | null;
  let found = (b.components ?? null) as FoundParts | null;
  // A quick look saved when parts were still guessed from the pads, or read by an older silkscreen reader (one that
  // did not yet keep fiducials and test points, Phase 85): read its silkscreen and pads now, once, and keep the
  // result, stamped with this reader's version (also when it found nothing better), so it is not read again.
  if (found && ((wasGuessed(found) && found.reader !== "silk") || readByOlderReader(found))) {
    found = fromDrawings(found, artwork?.layers);
    await db.boardPreview.update({ where: { id }, data: { components: found as unknown as Prisma.InputJsonValue } }).catch((e) => console.error(`Keeping the parts read for quick look ${id} failed:`, e));
  }
  const packages = found?.parts.length ? await db.package.findMany({ select: { name: true, family: true, lengthMm: true, widthMm: true, heightMm: true, pinCount: true, pitchMm: true } }) : [];
  const box = artwork?.box ?? { x: 0, y: 0, w: b.widthMm, h: b.heightMm };
  const parts: ViewerPart[] = (found?.parts ?? []).map((f) => ({
    refDes: f.ref,
    x: f.x - box.x - box.w / 2,
    y: f.y - box.y - box.h / 2,
    rotation: squareUp(f.rotation),
    side: f.side,
    body: foundBody(f, packages),
    lineId: null,
    lineNo: null,
    partId: null,
    mpn: f.mpn,
    pkg: f.package || null,
    value: f.value,
    marking: f.value ?? f.mpn,
    manufacturer: null,
    description: `${kindLabel(f)}${f.package ? ` · ${f.package}` : ""}`,
    lifecycle: null,
    rohs: null,
    reach: null,
    scores: null,
    worst: null,
    required: 0,
    available: 0,
    shortfall: 0,
    bestUnit: null,
    landedUnit: null,
    dnp: false,
    alternates: [],
    imageUrl: null,
    datasheetUrl: null,
    kind: null,
    supply: null,
    risk: null,
  }));
  // A quick look has no BoM: its figures are the form's, a fab note's among its files, or assumed.
  const stack = stackupOf({ spec: null, board: { ...b, source: "gerber" }, files: b.files });
  return {
    revisionId: null,
    title: b.name,
    currency: "INR",
    board: {
      source: "gerber",
      width: artwork?.box?.w ?? b.widthMm,
      height: artwork?.box?.h ?? b.heightMm,
      thickness: stack.values.thicknessMm,
      layerCount: stack.values.layers,
      maskColor: stack.values.mask,
      silkColor: stack.values.silk,
      finish: stack.values.finish,
      copperOz: stack.values.copperOz,
      said: stack.said,
      origin: artwork?.box ? { x: artwork.box.x, y: artwork.box.y } : null,
      top: artwork?.top ?? null,
      bottom: artwork?.bottom ?? null,
      layers: artwork?.layers ?? [],
      fab: readFab(b.fab),
    },
    parts,
    approximateLayout: false,
    product: null,
    enclosure: null,
    box: null,
    route: [],
    createdAt: b.createdAt,
    files: (b.files ?? []) as { name: string; type: string; side: string }[],
    found,
  };
}

