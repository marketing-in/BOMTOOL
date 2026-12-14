import "server-only";
import { cache } from "react";
import type { CustomerQuote, SupplierKind } from "@prisma/client";
import { db } from "@/lib/db";
import { convert, getActiveFx, isCurrency, priceAtQty, type Currency } from "@/lib/currency";
import { readBreaks } from "@/lib/pricing";
import { landedCost, type DutyRate } from "@/lib/landed-cost";
import { normaliseMpn } from "@/lib/normalise";
import { DEFAULT_RATES, PCB_COST, BOX_COST } from "@/data/costing";
import { estimatePcb, type PcbFacts } from "@/lib/costing/pcb";
import { priceLines, processCosts, type NreItem, type ProcessCost } from "@/lib/costing/process";
import { customBoxSpec, estimateCustomBox, machiningCost, type MakerStyle } from "@/lib/costing/box";
import { componentsCost, type LineCost } from "@/lib/costing/components";
import { lineWait, materialFor, type LineWait, type WaitIn } from "@/lib/costing/lead";
import { defaultQuantities, quoteForQty, readRates, type QtyQuote, quantitiesWith } from "@/lib/costing/quote";
import { ENCLOSURES, boardFits, type EnclosureSpec } from "@/lib/board/enclosures";
import { analyseBox, boxVerdict, type KitLine } from "@/lib/board/box";
import { matchFabs, type BoardCapabilities, type BoxCapabilities } from "@/lib/supply-chain";
import { classifyBox, classifyPcb } from "@/lib/directory/recognise";
import { pcbTechnology } from "@/knowledge/pcb-technologies";
import { BOX_TYPES } from "@/knowledge/box-types";
import { FALLBACK_DUTY, analyseRevisionAt, loadDutyRates, type AnalysedLine, type LinePin } from "@/server/bom-pipeline";
import { viewerDataWithAnalysis } from "@/server/board-view";
import { ensureFx } from "@/server/fx";
import type { PartRisk } from "@/lib/part-risk";
import type { ViewerData } from "@/components/viewer/types";
import { asmParts } from "@/lib/feasibility/parts";
import { estimatePaste } from "@/lib/feasibility/paste";
import { STRATEGY, fixedWait, isStrategy, summarisePlan, type OrderKey, type PlanLine } from "@/lib/costing/strategy";
import { blockedByLine, jobInEffect, readJobSpec, type BlockFlag } from "@/lib/bom/job-spec";
import { readIssue } from "@/lib/bom/issues";
import { linePartNumber, revisionHeader } from "@/lib/bom/mpn-options";
import type { ColumnMapping } from "@/lib/bom/fields";
import type { LineCapability } from "@/lib/ops/planning";
import { routeLineAnswers } from "@/lib/ops/route";

/**
 * The build (Phase 13; the customer quotation was removed in Phase 53): everything the build steps show for one BoM revision — the bare-board options and their
 * prices per quantity, each line's cost and chosen source, the boxes that fit, the process cost and the quote.
 * All money in INR; pages convert for display.
 */

export type BoardChoice = { supplierId?: string; stockPartId?: string; quotedUnit?: number; quotedNre?: number; quotedLeadDays?: number };
export type BoxChoice = { kind: "catalogue"; mpn: string } | { kind: "custom"; style: MakerStyle; supplierId: string } | { kind: "none" };

/** `class3Extra`: the part of `unit` that is there because the board is IPC class 3 (an estimate; 0 on a fab's own quote). */
export type PricePoint = { qty: number; unit: number | null; nre: number; class3Extra?: number };

export type FabOption = {
  id: string;
  name: string;
  country: string | null;
  online: boolean;
  fits: boolean;
  gaps: string[];
  leadDays: number;
  certifications: string[];
  /** Landed estimate per quoted quantity. */
  prices: PricePoint[];
  /** The fab's own quote, typed in — replaces the estimate. */
  quoted: { unit: number; nre: number; leadDays: number | null } | null;
  minLot: boolean;
};

export type BoxSourceTiers = { ours: number; oursUnit: number | null; partners: number; distributors: number; distributorUnit: number | null; market: number; marketUnit: number | null; mock: boolean };

export type BoxOption = {
  key: string;
  kind: "catalogue" | "custom";
  spec: EnclosureSpec;
  /** Box type slug (src/knowledge/box-types.ts). */
  type: string | null;
  ipRating: string | null;
  fits: boolean;
  fitText: string;
  cutouts: number;
  leadDays: number;
  prices: PricePoint[];
  /** Catalogue boxes: the part and its stock by tier. */
  partId: string | null;
  tiers: BoxSourceTiers | null;
  /** Made to fit: who makes it. */
  maker: { id: string; name: string; country: string | null } | null;
};

export type LineRow = {
  id: string;
  lineNo: number;
  refDes: string;
  partId: string | null;
  mpn: string | null;
  manufacturer: string | null;
  description: string | null;
  /** The footprint as uploaded (or read off the Gerbers), for lines that have no part yet. */
  footprint: string | null;
  category: string | null;
  qtyPerBoard: number;
  dnp: boolean;
  /** Priced in step 1 or 3 instead. */
  excluded: "board" | "box" | null;
  required: number;
  cost: LineCost;
  perBoard: number;
  sourceLabel: string | null;
  pinned: boolean;
  pin: LinePin | null;
  /** How the waterfall covers this line at the reference quantity (landed INR for bought parts). */
  plan: { tier: number; kind: string; source: string; qty: number; orderQty: number; unit: number | null; offerId: string | null; excessListingId: string | null }[];
  /**
   * Weeks until the whole line is here from the sources the quote uses (src/lib/costing/lead.ts): 0 on our shelf,
   * about a week from a seller's stock, the factory's lead for parts nobody holds; null when that lead is not on file.
   */
  leadWeeks: number | null;
  /** The same, with where it comes from — and whether this line sets the BoM's longest wait. */
  wait: LineWait | null;
  drivesWait: boolean;
  risk: Pick<PartRisk, "score" | "level" | "summary"> | null;
  riskFactors: PartRisk["factors"];
  /** Detail fields the catalogue still lacks. */
  missing: string[];
  stock: { ours: number; partners: number; distributors: number; market: number };
  /** Batches of this line's part that must not be used (a date code, lot code or top marking), with the designators concerned (src/lib/bom/job-spec.ts). */
  blocked: BlockFlag[];
  /** Where the BoM contradicts itself on this line in a way that bears on what is bought, worst first (`buyingFlags`). */
  flags?: LineFlag[];
  /** The BoM gives no maker's part number for the line: words in its part-number cell, nothing in its other columns. */
  noPartNumber?: boolean;
};

/** One of a line's findings, as step 6 shows it beside the line. */
export type LineFlag = { code: string; level: "red" | "amber"; label: string; detail: string };

/**
 * The line's findings that change what is bought (accuracy report, defects 4 – 6): two part numbers or makers for one
 * line, no part number to buy by, a quantity that is not its designators' count or "J3 to J5" read two ways.
 */
const BUYING = ["MPN_CONFLICT", "MAKER_CONFLICT", "GENERIC_MPN", "REFDES_TO_RANGE", "QTY_REFDES_MISMATCH"];
export function buyingFlags(issues: string[]): LineFlag[] {
  return issues
    .map(readIssue)
    .filter((i) => BUYING.includes(i.code) && i.info)
    .sort((a, b) => BUYING.indexOf(a.code) - BUYING.indexOf(b.code))
    .map((i) => ({ code: i.code, level: i.info!.level === "red" ? "red" : "amber", label: i.info!.label, detail: i.detail ?? i.info!.help }));
}

const TIER_LABEL: Record<number, string> = { 1: "Our stores", 2: "Consigned", 3: "Partner / excess", 4: "Distributor", 5: "Broker" };
const isEnclosure = (l: AnalysedLine) => l.part?.category.slug === "enclosure";
const isBareBoard = (l: AnalysedLine) =>
  l.part?.category.slug === "pcb" || (!l.part && /\b(bare\s+)?pcb\b|printed circuit board|bare board/i.test(`${l.rawDescription ?? ""} ${l.rawValue ?? ""}`) && !/pcba|assembly/i.test(l.rawDescription ?? ""));

const labelOf = (l: AnalysedLine) => `${l.refDes?.split(/[,\s]+/)[0] || `line ${l.lineNo}`} ${l.part?.mpn ?? l.rawMpn ?? ""}`.trim();
/** A line as the one rule for material waits reads it (src/lib/costing/lead.ts). */
const waitIn = (l: AnalysedLine): WaitIn => ({
  id: l.id,
  label: labelOf(l),
  shortfall: l.shortfall,
  factoryLeadWeeks: l.factoryLeadWeeks,
  mfrLeadWeeks: l.part?.mfrLeadTimeWeeks ?? null,
  allocations: l.allocations.map((a) => ({ tier: a.tier, offerId: a.offerId, leadWeeks: a.leadWeeks, qty: a.qty })),
});

export async function loadDraft(revisionId: string) {
  return db.customerQuote.findFirst({ where: { revisionId, status: "DRAFT" }, orderBy: { createdAt: "desc" } });
}

/** The open draft for a revision, made with defaults the first time a choice is saved. */
export async function ensureDraft(revisionId: string, userId?: string): Promise<CustomerQuote> {
  const d = await loadDraft(revisionId);
  if (d) return d;
  const rev = await db.bomRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { buildQty: true } });
  return db.customerQuote.create({ data: { revisionId, quantities: defaultQuantities(rev.buildQty), createdById: userId } });
}

/** Key in a draft quote's `lines` JSON that holds the sourcing strategy; every other key is a BoM line id. */
export const STRATEGY_FIELD = "__strategy";

function readPins(raw: unknown): Map<string, LinePin> {
  const out = new Map<string, LinePin>();
  if (!raw || typeof raw !== "object") return out;
  for (const [lineId, v] of Object.entries(raw as Record<string, unknown>)) {
    const p = v as LinePin;
    if (p && (typeof p.offerId === "string" || typeof p.excessListingId === "string" || p.ours === true)) out.set(lineId, p);
  }
  return out;
}

const readBoardChoice = (raw: unknown): BoardChoice => (raw && typeof raw === "object" ? (raw as BoardChoice) : {});
function readBoxChoice(raw: unknown): BoxChoice | null {
  const b = raw as BoxChoice | null;
  if (b?.kind === "none") return b;
  if (b?.kind === "catalogue" && ENCLOSURES[b.mpn]) return b;
  if (b?.kind === "custom" && typeof b.supplierId === "string" && b.style in BOX_COST.unit) return b;
  return null;
}

/** Landed INR per unit for an INR-equivalent price bought from `country`. */
function landed(unitInr: number, qty: number, country: string | null, freightPct: number, hsn: string, rates: DutyRate[]) {
  return landedCost({ unitPrice: unitInr, currency: "INR", qty, originCountry: country, hsn, rates, freightPct, fallback: FALLBACK_DUTY }).netPerUnit;
}

type VendorRow = { id: string; code: string; name: string; country: string | null; freightPct: unknown; supplies: string[]; capabilities: unknown };

/** Every PCB fab on file for this board: fit, lead and the landed price per quantity (their typed-in quote, else the estimate). */
function fabOptionsFor(facts: PcbFacts, quantities: number[], refQty: number, production: boolean, boardChoice: BoardChoice, vendors: VendorRow[], dutyRates: DutyRate[]): FabOption[] {
  const tech = classifyPcb({ layers: facts.layers, thicknessMm: facts.thicknessMm, copperOz: facts.copperOz, material: facts.material, finish: facts.finish });
  const fabRows = vendors.filter((v) => v.supplies.includes("pcb-fab") && v.capabilities);
  const fits = matchFabs(
    { layers: facts.layers, thicknessMm: facts.thicknessMm, finish: facts.finish, ipcClass: facts.ipcClass ?? 2, production },
    fabRows.map((v) => ({ id: v.id, code: v.code, name: v.name, country: v.country, capabilities: v.capabilities as BoardCapabilities })),
  );
  return fits.map((f) => {
    const v = fabRows.find((x) => x.id === f.id)!;
    const caps = f.capabilities;
    const quoted = boardChoice.supplierId === f.id && boardChoice.quotedUnit ? { unit: boardChoice.quotedUnit, nre: boardChoice.quotedNre ?? 0, leadDays: boardChoice.quotedLeadDays ?? null } : null;
    // Special processes (HDI, flex …) are a fit only where the fab lists them.
    const needTech = pcbTechnology(tech.primary)?.needs.technology;
    const gaps = needTech && !caps.technologies?.includes(needTech) ? [...f.gaps, `no ${pcbTechnology(tech.primary)?.name ?? needTech}`] : f.gaps;
    const prices = quantities.map((q) => {
      if (quoted) return { qty: q, unit: quoted.unit, nre: quoted.nre };
      const e = estimatePcb(facts, q, caps.pricing ?? { factor: 1 });
      const unit = Math.round(landed(e.unit, q, v.country, Number(v.freightPct), PCB_COST.hsn, dutyRates) * 100) / 100;
      // What class 3 adds: the same board, same fab, same quantity, estimated at class 2 (0 where the minimum lot sets both).
      const class3Extra = facts.ipcClass === 3 ? Math.max(0, unit - Math.round(landed(estimatePcb({ ...facts, ipcClass: 2 }, q, caps.pricing ?? { factor: 1 }).unit, q, v.country, Number(v.freightPct), PCB_COST.hsn, dutyRates) * 100) / 100) : 0;
      return { qty: q, unit, nre: e.tooling, class3Extra };
    });
    return {
      id: f.id,
      name: f.name,
      country: f.country,
      online: !!caps.online,
      fits: gaps.length === 0,
      gaps,
      leadDays: quoted?.leadDays ?? f.leadDays,
      certifications: caps.certifications,
      prices,
      quoted,
      minLot: estimatePcb(facts, refQty, caps.pricing ?? { factor: 1 }).minLot,
    };
  });
}

/** Bare-board prices for a board that has no BoM yet (a Gerber quick look). */
export async function boardPricesFor(facts: PcbFacts, quantities: number[]) {
  await ensureFx();
  const [vendors, dutyRates] = await Promise.all([db.supplier.findMany({ where: { active: true, supplies: { has: "pcb-fab" } }, orderBy: { name: "asc" } }), loadDutyRates(db)]);
  return fabOptionsFor(facts, quantities, quantities[0], false, {}, vendors, dutyRates);
}

export const getBuild = cache(async (revisionId: string) => {
  // Live exchange rates before any price is converted (a fresh server starts on the offline table).
  await ensureFx();
  const draft = await loadDraft(revisionId);
  const rev = await db.bomRevision.findUnique({ where: { id: revisionId }, select: { buildQty: true, pack: true, bom: { select: { project: { select: { boardSpec: true, stage: true } } } } } });
  if (!rev) return null;
  const rates = readRates(draft?.rates, DEFAULT_RATES);
  // One build quantity for the whole BoM (BomRevision.buildQty): every step prices at it, so it is always among the
  // quantities priced side by side — also for a draft saved when the build quantity was another.
  const quantities = draft?.quantities.length ? quantitiesWith(draft.quantities, rev.buildQty) : defaultQuantities(rev.buildQty);
  const refQty = quantities.includes(rev.buildQty) ? rev.buildQty : quantities[0];
  const pins = readPins(draft?.lines);
  // The whole-BoM sourcing choice sits beside the per-line pins (src/lib/costing/strategy.ts).
  const strategyRaw = (draft?.lines as Record<string, unknown> | null | undefined)?.[STRATEGY_FIELD];
  const strategy: OrderKey = isStrategy(strategyRaw) ? strategyRaw : "order";
  const boardChoice = readBoardChoice(draft?.board);
  const spec = (rev.bom.project.boardSpec ?? {}) as { copperOz?: number; material?: string; enclosure?: string; coating?: string; ipcClass?: 2 | 3 };
  // The BoM's process and IPC class (src/lib/bom/job-spec.ts): one class for the bare board, the route and the price.
  const jobSpec = readJobSpec(rev.pack);
  const jobNow = jobInEffect(jobSpec, spec.ipcClass);

  const [vendors, dutyRates, smtLines, enclosureParts] = await Promise.all([
    db.supplier.findMany({ where: { active: true, OR: [{ supplies: { has: "pcb-fab" } }, { supplies: { has: "enclosure" } }] }, orderBy: { name: "asc" } }),
    loadDutyRates(db),
    // With each line's machines: the price times placement at the rate measured on the line, as steps 4 and 7 do.
    db.line.findMany({ where: { active: true }, select: { code: true, capacityCph: true, type: true, capability: true, machines: { select: { type: true, specs: true } } } }),
    db.part.findMany({
      where: { mpnNormalised: { in: Object.keys(ENCLOSURES).map(normaliseMpn) }, category: { slug: "enclosure" } },
      include: {
        inventoryLots: true,
        offers: { include: { supplier: true } },
        excessListings: { include: { supplier: true } },
        parameters: { where: { parameter: { key: "ip_rating" } }, select: { valueText: true } },
      },
    }),
  ]);

  // The box this quote puts the product in: the chosen one, else the project's spec enclosure.
  const boxChoice: BoxChoice | null = readBoxChoice(draft?.box) ?? (spec.enclosure && ENCLOSURES[spec.enclosure] ? { kind: "catalogue", mpn: spec.enclosure } : null);
  const makers = vendors.filter((v) => v.supplies.includes("enclosure") && v.capabilities);
  // A made-to-fit box needs the board's size and parts first; a first pass without a box gives them.
  const first = await viewerDataWithAnalysis(revisionId, "INR", { enclosure: boxChoice?.kind === "catalogue" ? ENCLOSURES[boxChoice.mpn] : null });
  if (!first) return null;
  const tallestTop = Math.max(0, ...first.data.parts.filter((p) => p.side === "TOP").map((p) => p.body.height));
  const boardSize = { w: first.data.board.width, h: first.data.board.height, thickness: first.data.board.thickness };
  const customSpec = (style: MakerStyle) => customBoxSpec(style, boardSize, tallestTop);
  const chosenEnclosure: EnclosureSpec | null =
    boxChoice?.kind === "catalogue" ? ENCLOSURES[boxChoice.mpn] : boxChoice?.kind === "custom" ? customSpec(boxChoice.style) : null;
  const viewer = boxChoice?.kind === "custom" ? await viewerDataWithAnalysis(revisionId, "INR", { enclosure: chosenEnclosure }) : first;
  if (!viewer) return null;
  const { data, analysis, riskByLine } = viewer;

  const at = await analyseRevisionAt(db, revisionId, "INR", quantities, pins, undefined, strategy === "order" ? undefined : strategy, refQty);
  if (!at) return null;

  // ── Step 1: the bare board
  const facts: PcbFacts & { mask: string; silk: string; source: "gerber" | "spec"; /** False: nobody set the class — it is the default. */ ipcClassSet: boolean; /** Where each figure of the build came from (src/lib/board/stackup.ts). */ said?: ViewerData["board"]["said"] } = {
    widthMm: data.board.width,
    heightMm: data.board.height,
    layers: data.board.layerCount,
    thicknessMm: data.board.thickness,
    finish: data.board.finish,
    copperOz: data.board.copperOz ?? spec.copperOz ?? 1,
    material: spec.material ?? null,
    // The BoM's class drives the bare board: not a second default of its own.
    ipcClass: jobNow.ipcClass,
    ipcClassSet: jobNow.classSet,
    mask: data.board.maskColor,
    silk: data.board.silkColor,
    source: data.board.source,
    said: data.board.said,
  };
  const tech = classifyPcb({ layers: facts.layers, thicknessMm: facts.thicknessMm, copperOz: facts.copperOz, material: facts.material, finish: facts.finish });
  const production = rev.bom.project.stage === "PRODUCTION";
  const fabOptions = fabOptionsFor(facts, quantities, refQty, production, boardChoice, vendors, dutyRates);
  const bareLines = analysis.lines.filter(isBareBoard);
  const bareStock = bareLines
    .filter((l) => l.part)
    .map((l) => ({ partId: l.part!.id, mpn: l.part!.mpn, qty: l.internalQty, unit: l.allocations.find((a) => a.tier <= 2)?.unit ?? null }))
    .find((s) => s.qty > 0) ?? null;
  const lotCost = (o: FabOption, q: number) => {
    const p = o.prices.find((x) => x.qty === q)!;
    return (p.unit ?? Infinity) * q + p.nre;
  };
  const cheapest = [...fabOptions].filter((o) => o.fits).sort((a, b) => lotCost(a, refQty) - lotCost(b, refQty))[0] ?? [...fabOptions].sort((a, b) => lotCost(a, refQty) - lotCost(b, refQty))[0] ?? null;
  const chosenFab = fabOptions.find((o) => o.id === boardChoice.supplierId) ?? null;
  const useStock = !!boardChoice.stockPartId && bareStock?.partId === boardChoice.stockPartId;
  const boardFab = chosenFab ?? cheapest;
  const boardAt = (q: number): { unit: number; nre: number; class3Extra: number } | null => {
    const fab = boardFab?.prices.find((x) => x.qty === q) ?? null;
    if (useStock && bareStock) {
      const take = Math.min(bareStock.qty, q);
      const stockUnit = bareStock.unit ?? fab?.unit ?? 0;
      const rest = q - take;
      // Boards from our own stock carry no class 3 estimate: only the ones still to be bought do.
      return { unit: (take * stockUnit + rest * (fab?.unit ?? stockUnit)) / q, nre: rest > 0 ? (fab?.nre ?? 0) : 0, class3Extra: (rest * (fab?.class3Extra ?? 0)) / q };
    }
    return fab?.unit === null || !fab ? null : { unit: fab.unit, nre: fab.nre, class3Extra: fab.class3Extra ?? 0 };
  };
  const board = {
    facts,
    areaCm2: (facts.widthMm * facts.heightMm) / 100,
    technology: { slug: tech.primary, name: pcbTechnology(tech.primary)?.name ?? tech.primary, also: tech.also.map((x) => pcbTechnology(x)?.name ?? x) },
    fabs: fabOptions.filter((o) => !o.online),
    online: fabOptions.filter((o) => o.online),
    stock: bareStock,
    chosen: useStock ? { kind: "stock" as const, id: bareStock!.partId, auto: false } : boardFab ? { kind: "fab" as const, id: boardFab.id, auto: !chosenFab } : null,
    chosenName: useStock ? `Our stock (${bareStock!.mpn})` : (boardFab?.name ?? null),
    /** Days until the bare boards are here: none from our stock when it covers the lot, else the fab's lead; null with no source. */
    leadDays: useStock && bareStock && bareStock.qty >= refQty ? 0 : (boardFab?.leadDays ?? null),
  };

  // ── Step 2: the components, at the reference quantity
  const kitLines: KitLine[] = analysis.lines.map((l) => ({
    refDes: l.refDes ?? "",
    mpn: l.part?.mpn ?? l.rawMpn ?? "",
    partId: l.part?.id ?? null,
    description: [l.part?.description, l.rawDescription].filter(Boolean).join(" · "),
    category: l.part?.category.slug ?? null,
    qty: l.qtyPerBoard,
  }));
  const costIn = (l: AnalysedLine) => ({
    id: l.id,
    dnp: l.dnp,
    matched: !!l.part,
    excluded: isEnclosure(l) || isBareBoard(l),
    required: l.required,
    shortfall: l.shortfall,
    allocations: l.allocations,
    // No authorised offer at all: a shortfall is priced at the dearest source this line already buys from.
    marketUnit: l.bestAuthorised?.landedUnit ?? l.bestAuthorised?.unit ?? (Math.max(0, ...l.allocations.filter((a) => a.tier >= 3).map((a) => a.landedUnit ?? a.unit ?? 0)) || null),
  });
  const costsByQty = new Map(quantities.map((q) => [q, componentsCost(at.byQty.get(q)!.map(costIn), q)]));
  const refLines = at.byQty.get(refQty)!;
  const refCosts = costsByQty.get(refQty)!;
  // The wait for material: one rule, for the lines the quote buys (src/lib/costing/lead.ts). A line with no catalogue
  // part has no wait anyone checked: it is counted as not known, never as on the shelf.
  const isSourced = (l: AnalysedLine) => !l.dnp && !!l.part && !isEnclosure(l) && !isBareBoard(l);
  const waits = new Map(refLines.filter(isSourced).map((l) => [l.id, lineWait(waitIn(l))]));
  const unknownLines = refLines.filter((l) => !l.dnp && !l.part && !isBareBoard(l)).length;
  // Batches that must not be used, against the lines that carry their designators or their part.
  // The catalogue part goes with each line, so a place that changed part is told from one whose number is only written differently.
  const blocks = blockedByLine(refLines.map((l) => ({ id: l.id, lineNo: l.lineNo, refDes: l.refDes, mpn: l.part?.mpn ?? l.rawMpn ?? null, dnp: l.dnp, partId: l.partId })), jobSpec.blockedLots);
  const mapping = Array.isArray(at.revision.columnMapping) ? (at.revision.columnMapping as ColumnMapping) : null;
  const header = revisionHeader(at.revision);
  const lines: LineRow[] = refLines.map((l) => {
    const p = l.part;
    const c = refCosts.byLine.get(l.id)!;
    const main = [...l.allocations].sort((a, b) => b.qty - a.qty)[0];
    const missing = p
      ? [
          !p.datasheetUrl && "datasheet",
          !p.imageUrl && "photo",
          p.rohs === "UNKNOWN" && "RoHS",
          p.reach === "UNKNOWN" && "REACH",
          !p.msl && p.mountType === "SMD" && "MSL",
          !p.hsnCode && "HSN",
          !l.authorisedSources && "distributor offer",
        ].filter((x): x is string => !!x)
      : [];
    const risk = riskByLine.get(l.id);
    // The number the line is bought by: the other column's when its part-number cell is words; none when no column has one.
    const read = p ? null : linePartNumber(l, mapping, { header });
    const noPartNumber = !!read && read.mpn === null && !!l.rawMpn && l.issues.some((i) => readIssue(i).code === "GENERIC_MPN");
    return {
      id: l.id,
      lineNo: l.lineNo,
      refDes: l.refDes ?? "",
      partId: p?.id ?? null,
      mpn: p?.mpn ?? (noPartNumber ? null : (read?.mpn ?? l.rawMpn ?? null)),
      manufacturer: p?.manufacturer.name ?? l.rawManufacturer ?? null,
      description: p?.description ?? l.rawDescription ?? l.rawValue ?? null,
      footprint: l.rawPackage ?? null,
      category: p?.category.name ?? null,
      qtyPerBoard: l.qtyPerBoard,
      dnp: l.dnp,
      excluded: isEnclosure(l) ? "box" : isBareBoard(l) ? "board" : null,
      required: l.required,
      cost: c,
      perBoard: c.cost / refQty,
      sourceLabel: main ? (main.tier <= 2 ? TIER_LABEL[main.tier] : main.source) : l.shortfall > 0 && l.bestAuthorised ? `${l.bestAuthorised.supplier} (on order)` : null,
      pinned: pins.has(l.id),
      pin: pins.get(l.id) ?? null,
      plan: l.allocations.map((a) => ({ tier: a.tier, kind: a.kind, source: a.source, qty: a.qty, orderQty: a.orderQty, unit: a.tier <= 2 ? a.unit : (a.landedUnit ?? a.unit), offerId: a.offerId, excessListingId: a.excessListingId })),
      leadWeeks: waits.has(l.id) && !waits.get(l.id)!.assumed ? waits.get(l.id)!.weeks : null,
      wait: waits.get(l.id) ?? null,
      // Set with the material wait below, once the box is known.
      drivesWait: false,
      risk: risk ? { score: risk.score, level: risk.level, summary: risk.summary } : null,
      riskFactors: risk?.factors ?? [],
      missing,
      stock: { ours: l.internalQty, partners: l.partnerQty, distributors: l.authorisedStock, market: l.excessQty + l.brokerStock },
      blocked: blocks.byLine.get(l.id) ?? [],
      flags: l.dnp ? [] : buyingFlags(l.issues),
      noPartNumber,
    };
  });

  // The ways to source the same lines, side by side, and what the quote uses now. Each way is the quote's own plan
  // for it (bom-pipeline) costed by the quote's own rule (componentsCost): one source, so the card of the way in use
  // and the figure the Estimate bills are the same number.
  const sourced = refLines.filter(isSourced);
  const mainOf = (l: AnalysedLine) => [...l.allocations].sort((a, b) => b.qty - a.qty)[0] ?? null;
  const currentMain = new Map(sourced.map((l) => [l.id, mainOf(l)]));
  const strategies = (Object.keys(STRATEGY) as OrderKey[]).map((key) => {
    const plan = at.byStrategy!.get(key)!;
    const cost = componentsCost(plan.map(costIn), refQty);
    const planLines: PlanLine[] = plan.filter(isSourced).map((l) => ({
      id: l.id,
      label: labelOf(l),
      cost: cost.byLine.get(l.id)!,
      used: l.allocations.map((a) => ({ tier: a.tier, kind: a.kind, source: a.tier === 1 ? "Our stores" : a.source, coc: a.coc, condition: a.condition, offerId: a.offerId, excessListingId: a.excessListingId, qty: a.qty })),
      wait: lineWait(waitIn(l)),
      current: currentMain.get(l.id) ?? null,
    }));
    return summarisePlan(key, planLines, refQty);
  });
  const sourcing = {
    qty: refQty,
    lines: sourced.length,
    /** The strategy the quote is on, and lines given a source by hand on top of it. */
    active: strategy,
    pinned: sourced.filter((l) => pins.has(l.id)).length,
    /** What the quote really costs for components now, per board — the Estimate's Components row. */
    perBoardNow: refCosts.perBoard,
    /** What that figure covers and is made of: lines priced, parts in stock, parts on order. */
    coverage: refCosts.coverage,
    strategies,
    /** The wait no way of sourcing changes: the longest one is for a part nobody holds. */
    fixedWait: fixedWait(strategies),
    /** Lines with no catalogue part: in no card's cost or wait. */
    waitNotKnown: unknownLines,
  };

  // ── Step 3: boxes
  const encPartByMpn = new Map(enclosureParts.map((p) => [p.mpnNormalised, p]));
  const boxPricesFor = (mpn: string, q: number): number | null => {
    const part = encPartByMpn.get(normaliseMpn(mpn));
    if (!part) return null;
    const free = part.inventoryLots.filter((l) => !l.isConsigned).reduce((s, l) => s + Math.max(0, l.qty - l.reservedQty), 0);
    const lot = part.inventoryLots.find((l) => l.unitCost);
    const ownUnit = lot?.unitCost ? convert(Number(lot.unitCost), lot.currency, "INR") : null;
    const offerUnit = (n: number) => {
      const best = part.offers
        .filter((o) => (["AUTHORISED", "MANUFACTURER"] as SupplierKind[]).includes(o.supplier.kind))
        .map((o) => {
          const native = priceAtQty(readBreaks(o.priceBreaks), Math.max(n, o.moq));
          return native === null ? null : { o, unit: landedCost({ unitPrice: native, currency: o.currency, qty: Math.max(n, o.moq), originCountry: o.supplier.country, hsn: part.hsnCode, rates: dutyRates, freightPct: Number(o.supplier.freightPct), fallback: FALLBACK_DUTY }).netPerUnit };
        })
        .filter((x): x is { o: (typeof part.offers)[number]; unit: number } => !!x)
        .sort((a, b) => Number(b.o.stock >= n) - Number(a.o.stock >= n) || a.unit - b.unit)[0];
      if (best) return best.unit;
      const ex = part.excessListings.filter((e) => e.askPrice).map((e) => convert(Number(e.askPrice), e.currency, "INR")).sort((a, b) => a - b)[0];
      return ex ?? null;
    };
    const take = Math.min(free, q);
    const rest = q - take;
    const restUnit = rest > 0 ? offerUnit(rest) : 0;
    const own = ownUnit ?? (take > 0 ? offerUnit(take) : 0);
    if (restUnit === null || own === null) return null;
    return Math.round(((take * own + rest * restUnit) / q) * 100) / 100;
  };
  const fitOf = (enc: EnclosureSpec) => {
    const a = analyseBox(enc, boardSize, data.parts, kitLines);
    return { ok: a.fit.ok && boardFits(enc, boardSize.w, boardSize.h).fits, text: boxVerdict(enc, a).text, cutouts: a.cutouts.length };
  };
  const catalogue: BoxOption[] = Object.values(ENCLOSURES).map((enc) => {
    const part = encPartByMpn.get(normaliseMpn(enc.mpn)) ?? null;
    const fit = fitOf(enc);
    const ip = part?.parameters[0]?.valueText ?? null;
    const authorised = part?.offers.filter((o) => (["AUTHORISED", "MANUFACTURER"] as SupplierKind[]).includes(o.supplier.kind)) ?? [];
    const m = machiningCost(fit.cutouts);
    return {
      key: `catalogue:${enc.mpn}`,
      kind: "catalogue",
      spec: enc,
      type: classifyBox(enc.style, ip),
      ipRating: ip,
      fits: fit.ok,
      fitText: fit.text,
      cutouts: fit.cutouts,
      leadDays: part && part.inventoryLots.some((l) => l.qty - l.reservedQty > 0) ? 0 : authorised.some((o) => o.stock > 0) ? 7 : (makers.find((x) => x.code === "BOX-HAMMOND")?.capabilities as BoxCapabilities | null)?.leadDays ?? 21,
      prices: quantities.map((q) => {
        const u = boxPricesFor(enc.mpn, q);
        return { qty: q, unit: u === null ? null : u + m.perUnit, nre: m.nre };
      }),
      partId: part?.id ?? null,
      tiers: part
        ? {
            ours: part.inventoryLots.filter((l) => !l.isConsigned).reduce((s, l) => s + Math.max(0, l.qty - l.reservedQty), 0),
            oursUnit: (() => {
              const lot = part.inventoryLots.find((l) => l.unitCost);
              return lot?.unitCost ? convert(Number(lot.unitCost), lot.currency, "INR") : null;
            })(),
            partners: part.excessListings.filter((e) => e.supplier.kind === "CHANNEL_PARTNER").reduce((s, e) => s + e.qty, 0),
            distributors: authorised.reduce((s, o) => s + o.stock, 0),
            distributorUnit: (() => {
              const u = authorised.map((o) => priceAtQty(readBreaks(o.priceBreaks), Math.max(refQty, o.moq))).map((n, i) => (n === null ? null : convert(n, authorised[i].currency, "INR"))).filter((x): x is number => x !== null);
              return u.length ? Math.min(...u) : null;
            })(),
            market: part.excessListings.filter((e) => e.supplier.kind !== "CHANNEL_PARTNER").reduce((s, e) => s + e.qty, 0) + part.offers.filter((o) => o.supplier.kind === "BROKER").reduce((s, o) => s + o.stock, 0),
            marketUnit: (() => {
              const u = part.excessListings.filter((e) => e.askPrice).map((e) => convert(Number(e.askPrice), e.currency, "INR"));
              return u.length ? Math.min(...u) : null;
            })(),
            mock: part.offers.some((o) => o.source === "mock"),
          }
        : null,
      maker: null,
    } satisfies BoxOption;
  });
  const custom: BoxOption[] = makers.flatMap((v) => {
    const caps = v.capabilities as unknown as BoxCapabilities;
    return (caps.custom ?? []).map((style) => {
      const enc = customSpec(style);
      const fit = fitOf(enc);
      const m = machiningCost(fit.cutouts);
      const ip = caps.ipMax;
      return {
        key: `custom:${v.id}:${style}`,
        kind: "custom" as const,
        spec: enc,
        type: style === "sheet-metal" ? "sheet-metal" : classifyBox(style, null),
        ipRating: ip,
        fits: fit.ok,
        fitText: fit.text,
        cutouts: fit.cutouts,
        leadDays: caps.leadDays + (style === "moulded" || style === "diecast" ? 35 : 0),
        prices: quantities.map((q) => {
          const e = estimateCustomBox(style, enc, q, caps.pricing?.factor ?? 1);
          return { qty: q, unit: Math.round((landed(e.unit, q, v.country, Number(v.freightPct), BOX_COST.hsn, dutyRates) + m.perUnit) * 100) / 100, nre: e.nre + m.nre };
        }),
        partId: null,
        tiers: null,
        maker: { id: v.id, name: v.name, country: v.country },
      } satisfies BoxOption;
    });
  });
  const chosenBox: BoxOption | null =
    boxChoice?.kind === "catalogue" ? (catalogue.find((o) => o.spec.mpn === boxChoice.mpn) ?? null) : boxChoice?.kind === "custom" ? (custom.find((o) => o.key === `custom:${boxChoice.supplierId}:${boxChoice.style}`) ?? null) : null;
  const recognisedBox = data.enclosure ? classifyBox(data.enclosure.style, data.enclosure.ipRating) : null;
  const box = {
    choice: boxChoice,
    auto: !readBoxChoice(draft?.box),
    chosen: chosenBox,
    recognisedType: recognisedBox,
    types: BOX_TYPES,
    catalogue,
    custom,
    kit: data.box?.kit ?? [],
  };

  // ── Step 4: process cost and the quote per quantity
  // Paste per side goes on the printing steps, so the quote carries it. It is weighed as the alloy of the job's
  // process (fix workbook RC-12): a leaded job prints Sn63Pb37, and every figure downstream follows this estimate.
  const assembly = asmParts(data.parts, data.route);
  const paste = estimatePaste(assembly.parts, data.board.fab ?? null, undefined, assembly.dnp, jobNow.process);
  const process: { steps: ProcessCost[]; nre: NreItem[] } = processCosts(
    data.route.map((s) => ({ key: s.key, stage: s.stage, title: s.title, side: s.side, refs: s.refs.length, line: s.where?.line ?? null, pasteGrams: s.key.startsWith("print-") ? paste.sides.find((p) => p.side === s.side)?.grams : undefined, units: s.units })),
    // Each line's measured rate where its placers state one, else rated × efficiency: one placement time for the
    // price and for steps 4 and 7 (src/lib/ops/line-time.ts).
    priceLines(smtLines),
    rates,
    // What the job itself put on the route, so the Estimate can list it: the board spec's own coating is not the job's.
    { process: jobNow.process, manualOps: jobSpec.manualOps.map((o) => o.key), specCoating: !!spec.coating },
  );
  // Lines the route builds on that nobody has marked for what the job asks of them (leaded solder, IPC class 3): the
  // price is worked out on them all the same, and every step that shows it says the line is not confirmed. Each line
  // is asked only what it does for this board (routeLineAnswers): one that only washes or tests is not asked for the
  // leaded mark. The route never plans on a line marked "no", so the answers here are the open questions.
  const unconfirmedLines = routeLineAnswers(
    data.route,
    smtLines.map((l) => ({ code: l.code, type: l.type, capability: (l.capability ?? {}) as LineCapability })),
    { leaded: jobNow.leaded, class3: jobNow.class3 },
  )
    .filter((a) => a.take.answer === "not-confirmed")
    .map((a) => a.code);
  const quotes: QtyQuote[] = quantities.map((q) => {
    const c = costsByQty.get(q)!;
    const b = chosenBox?.prices.find((x) => x.qty === q);
    return quoteForQty(
      {
        qty: q,
        board: boardAt(q),
        components: { perBoard: c.perBoard, moqExcess: c.moqExcess, unpriced: c.unpriced, coverage: c.coverage },
        box: chosenBox && b ? { unit: b.unit ?? 0, nre: chosenBox.kind === "custom" ? b.nre - machiningCost(chosenBox.cutouts).nre : 0, machiningPerUnit: 0, machiningNre: machiningCost(chosenBox.cutouts).nre } : null,
      },
      process,
      rates,
    );
  });
  /**
   * The wait for material, apart from the time on our lines (fix workbook RC-7): the longest of the bare board, the
   * box and the parts, what drives it (every line tied at it), whether that is a part nobody holds — which no way of
   * sourcing shortens — and what no wait is known for.
   */
  const material = materialFor({
    parts: [...waits.values()],
    board: { days: board.leadDays, name: board.chosenName ?? "the fab" },
    box: chosenBox ? { days: chosenBox.leadDays, name: `box ${chosenBox.spec.mpn}` } : null,
    unknownLines,
  });
  for (const l of lines) l.drivesWait = material.drivers.includes(l.id);
  /** The old single figure — the longest wait plus a week on our lines — kept for callers that still read it; no page shows it. */
  const leadDays = material.days + 7;
  const leadDriver = material.driver?.text ?? null;
  const largest = quantities[quantities.length - 1];
  const shortAtLargest = at.byQty.get(largest)!.filter((l) => !l.dnp && l.part && l.shortfall > 0 && !isEnclosure(l) && !isBareBoard(l)).length;

  const unpriced = Math.max(0, ...quotes.map((q) => q.unpriced));
  const warnings = [
    ...(unpriced ? [`${unpriced} line${unpriced === 1 ? " has" : "s have"} no price yet — match ${unpriced === 1 ? "it" : "them"} or search the distributors.`] : []),
    ...(shortAtLargest ? [`At ${largest.toLocaleString("en-IN")} pcs, ${shortAtLargest} line${shortAtLargest === 1 ? " is" : "s are"} short at every source — priced at the best known price; the factory lead sets delivery.`] : []),
    ...(!board.chosen ? ["No PCB fabricator on file — add one, or type in a fab's quote."] : []),
    ...(chosenBox && chosenBox.prices.some((p) => p.unit === null) ? [`${chosenBox.spec.mpn} has no price yet — refresh its offers or choose another box.`] : []),
    ...(chosenBox && !chosenBox.fits ? [`${chosenBox.spec.label}: ${chosenBox.fitText}`] : []),
    ...(jobSpec.blockedLots.length ? [`${jobSpec.blockedLots.length} blocked lot${jobSpec.blockedLots.length === 1 ? "" : "s"} on this BoM — see the Components step before kitting.`] : []),
  ];

  return {
    revisionId,
    title: data.title,
    product: data.product,
    stage: rev.bom.project.stage,
    buildQty: rev.buildQty,
    draft: draft ? { id: draft.id, currency: (isCurrency(draft.currency) ? draft.currency : "INR") as Currency, validDays: draft.validDays, notes: draft.notes } : null,
    quantities,
    refQty,
    rates,
    viewer: data as ViewerData,
    board,
    boardAt,
    lines,
    /** The BoM's process, IPC class, blocked lots and manual operations: as stored, as in effect, and blocks no line carries any more. */
    job: { spec: jobSpec, now: jobNow, orphanBlocks: blocks.orphans, unconfirmedLines },
    sourcing,
    box,
    process,
    assembly,
    paste,
    quotes,
    leadDays,
    leadDriver,
    material,
    warnings,
    fx: getActiveFx(),
  };
});

export type Build = NonNullable<Awaited<ReturnType<typeof getBuild>>>;
