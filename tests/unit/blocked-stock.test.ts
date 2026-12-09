import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { EMPTY_JOB, heldPicks, packWithJob, type BlockedLot } from "@/lib/bom/job-spec";
import { componentsCost } from "@/lib/costing/components";
import { clearToBuild, coverLines } from "@/lib/ops/planning";
import { analyseRevision, analyseRevisionAt } from "@/server/bom-pipeline";

/**
 * A blocked batch leaves the stock a line can count on in one place, the analysis (fix workbook D-28, review of
 * Block 8): the sourcing allocation, "to buy", the shortage, the component cost and a work order's clear-to-build
 * then agree with the pick, which never takes a blocked lot. The revision is read from a stand-in for the database:
 * the analysis itself is the application's. Every part, code, bin and seller here is made up.
 */

const CUSTOMER = "cust-1";

type Lot = { id: string; qty: number; reservedQty?: number; dateCode?: string | null; lotCode?: string | null; unitCost?: number | null; isConsigned?: boolean; customerId?: string | null; bin?: string };
type Offer = { id: string; stock: number; price: number };

const seller = { id: "sup-1", name: "Seller A", kind: "AUTHORISED", country: "IN", freightPct: 0 };

function part(id: string, mpn: string, lots: Lot[], offers: Offer[] = []) {
  return {
    id,
    mpn,
    hsnCode: null,
    mountType: "SMD",
    lifecycle: "ACTIVE",
    introducedYear: 2020,
    counterfeitRisk: 1,
    rohs: "COMPLIANT",
    reach: "COMPLIANT",
    conflictMineralsDeclared: true,
    manufacturer: { brandTier: 1 },
    category: { attritionPct: 0 },
    package: null,
    alternatesFrom: [],
    priceHistory: [],
    excessListings: [],
    inventoryLots: lots.map((l) => ({
      id: l.id,
      partId: id,
      qty: l.qty,
      reservedQty: l.reservedQty ?? 0,
      dateCode: l.dateCode ?? null,
      lotCode: l.lotCode ?? null,
      unitCost: l.unitCost === undefined ? 2 : l.unitCost,
      currency: "INR",
      isConsigned: l.isConsigned ?? false,
      customerId: l.customerId ?? null,
      bin: l.bin ?? `BIN-${l.id}`,
      condition: "NEW_FACTORY_SEALED",
      cocOnFile: true,
    })),
    offers: offers.map((o) => ({
      id: o.id,
      supplierId: seller.id,
      supplier: seller,
      stock: o.stock,
      priceBreaks: [{ qty: 1, price: o.price }],
      currency: "INR",
      moq: 1,
      spq: 1,
      condition: "NEW_FACTORY_SEALED",
      dateCode: null,
      cocAvailable: true,
      factoryLeadTimeWeeks: 6,
      fetchedAt: new Date("2026-12-01T00:00:00Z"),
    })),
  };
}

type Part = ReturnType<typeof part>;
const line = (id: string, lineNo: number, refDes: string, p: Part | null, qtyPerBoard: number, rawMpn: string | null = null) => ({ id, lineNo, refDes, rawMpn: rawMpn ?? p?.mpn ?? null, rawDescription: null, dnp: false, qtyPerBoard, partId: p?.id ?? null, part: p, matches: [] });

const block = (over: Partial<BlockedLot> = {}): BlockedLot => ({ id: "b1", mpn: "ZZ-REG-5V", partId: "p-reg", designators: ["U3"], kind: "DATE_CODE", code: "2231", reason: "quarantined", at: "2026-12-08T00:00:00.000Z", by: "Tester", ...over });

/** A stand-in for the database that holds one revision. Only what the analysis reads. */
function dbWith(lines: ReturnType<typeof line>[], blocks: BlockedLot[], buildQty = 100) {
  const rev = { id: "rev-1", buildQty, pack: packWithJob(null, { ...EMPTY_JOB, blockedLots: blocks }), bom: { project: { customerId: CUSTOMER } }, lines };
  return { bomRevision: { findUnique: async () => rev }, hsnDutyRate: { findMany: async () => [] }, $queryRaw: async () => [{ t: null }] } as unknown as PrismaClient;
}

const analyse = async (lines: ReturnType<typeof line>[], blocks: BlockedLot[]) => (await analyseRevision(dbWith(lines, blocks), "rev-1", "INR", new Date("2026-12-09T00:00:00Z")))!;

/** A work order's clear-to-build over an analysis, as the server works it out (src/server/operations.ts). */
function ctbOf(a: Awaited<ReturnType<typeof analyse>>, picks: { id: string; partId: string; qty: number; issued: boolean; lot: { id: string; dateCode: string | null; lotCode: string | null } }[] = []) {
  const p = heldPicks(picks, a.blocks.byPart);
  const heldPicked = new Map<string, number>();
  for (const h of p.held) heldPicked.set(h.pick.partId, (heldPicked.get(h.pick.partId) ?? 0) + h.pick.qty);
  return clearToBuild(coverLines(a.lines.map((l) => ({ lineId: l.id, partId: l.partId, required: l.required, dnp: l.dnp, free: l.internalQty, heldFree: l.heldQty })), p.cover, heldPicked));
}

describe("a blocked batch is not stock a line can count on", () => {
  it("the only lot is the blocked batch: nothing from our stores, the whole need is short", async () => {
    const reg = part("p-reg", "ZZ-REG-5V", [{ id: "lot-1", qty: 500, dateCode: "2231", bin: "A3" }]);
    const lines = [line("l1", 1, "U3", reg, 1)];

    // Without the block the line is covered from the shelf.
    const before = await analyse(lines, []);
    expect(before.lines[0]).toMatchObject({ required: 100, internalQty: 500, heldQty: 0, shortfall: 0 });
    expect(before.lines[0].allocations.map((x) => [x.tier, x.qty])).toEqual([[1, 100]]);
    expect(ctbOf(before)).toMatchObject({ pct: 100, blocking: [] });

    const after = await analyse(lines, [block()]);
    const l = after.lines[0];
    expect(l).toMatchObject({ internalQty: 0, heldQty: 500, shortfall: 100 });
    expect(l.allocations).toEqual([]);
    expect(l.candidates.filter((c) => c.tier <= 2)).toEqual([]);
    expect(l.heldLots).toEqual([{ lotId: "lot-1", bin: "A3", qty: 500, block: expect.objectContaining({ id: "b1", code: "2231" }) }]);
    // The work order is not clear to build, and says a blocked batch is why.
    expect(ctbOf(after)).toEqual({ pct: 0, pctWithOrders: 0, blocking: [{ lineId: "l1", partId: "p-reg", short: 100, reason: "BLOCKED_LOT", held: 500 }] });
    // The cost no longer counts it as held stock at the stores' price: the line is short.
    const cost = componentsCost(after.lines.map((x) => ({ id: x.id, dnp: x.dnp, matched: !!x.part, excluded: false, required: x.required, shortfall: x.shortfall, allocations: x.allocations, marketUnit: null })), 100);
    expect(cost.coverage).toMatchObject({ inStock: 0, shortLines: 1 });
  });

  it("with a seller in stock, the gap is bought: it is in 'to buy' instead of costed from the shelf", async () => {
    const reg = part("p-reg", "ZZ-REG-5V", [{ id: "lot-1", qty: 500, dateCode: "2231", unitCost: 2 }], [{ id: "offer-1", stock: 1000, price: 3 }]);
    const lines = [line("l1", 1, "U3", reg, 1)];
    const before = await analyse(lines, []);
    expect(before.lines[0].toBuyLanded).toBe(0);
    expect(before.totals.toBuyLanded).toBe(0);

    const after = await analyse(lines, [block()]);
    const l = after.lines[0];
    expect(l.shortfall).toBe(0);
    expect(l.allocations.map((x) => [x.tier, x.qty, x.offerId])).toEqual([[4, 100, "offer-1"]]);
    expect(l.toBuyCost).toBe(300);
    expect(l.toBuyLanded).toBeGreaterThanOrEqual(300);
    expect(after.totals.toBuyLanded).toBe(l.toBuyLanded);
    // Bought, not on our shelf: a work order still has nothing to pick.
    expect(ctbOf(after).blocking[0]).toMatchObject({ reason: "BLOCKED_LOT", short: 100, held: 500 });
  });

  it("one clean lot and one blocked: only the clean pieces count", async () => {
    const reg = part("p-reg", "ZZ-REG-5V", [
      { id: "lot-old", qty: 500, dateCode: "2231" },
      { id: "lot-new", qty: 40, dateCode: "2305", bin: "B1" },
    ]);
    const a = await analyse([line("l1", 1, "U3", reg, 1)], [block()]);
    const l = a.lines[0];
    expect(l).toMatchObject({ internalQty: 40, heldQty: 500, shortfall: 60 });
    // First in, first out would have taken the 2231 lot: it is no source.
    expect(l.allocations.map((x) => [x.tier, x.qty, x.dateCode, x.source])).toEqual([[1, 40, "2305", "Stores B1"]]);
    expect(ctbOf(a).blocking).toEqual([{ lineId: "l1", partId: "p-reg", short: 60, reason: "BLOCKED_LOT", held: 500 }]);
  });

  it("the clean lot covers the need: the line is clear, held stock or not", async () => {
    const reg = part("p-reg", "ZZ-REG-5V", [
      { id: "lot-old", qty: 500, dateCode: "2231" },
      { id: "lot-new", qty: 400, dateCode: "2305" },
    ]);
    const a = await analyse([line("l1", 1, "U3", reg, 1)], [block()]);
    expect(a.lines[0]).toMatchObject({ internalQty: 400, heldQty: 500, shortfall: 0 });
    expect(ctbOf(a)).toMatchObject({ pct: 100, blocking: [] });
  });

  it("holds the batch for every line of the part, whichever line the block names", async () => {
    const reg = part("p-reg", "ZZ-REG-5V", [{ id: "lot-1", qty: 500, dateCode: "2231" }]);
    const res = part("p-res", "ZZ-RES-10K", [{ id: "lot-r", qty: 900, dateCode: "2231" }]);
    // The same part on two rows of the BoM; the block names only U3.
    const a = await analyse([line("l1", 1, "U3", reg, 1), line("l2", 2, "U21", reg, 1), line("l3", 3, "R1", res, 2)], [block()]);
    expect(a.lines.map((l) => [l.id, l.internalQty, l.heldQty, l.shortfall])).toEqual([
      ["l1", 0, 500, 100],
      ["l2", 0, 500, 100],
      // Another part with the same date code is not blocked.
      ["l3", 900, 0, 0],
    ]);
    expect(a.blocks.byLine.get("l2")![0]).toMatchObject({ by: "part" });
    expect(ctbOf(a).blocking.map((b) => [b.lineId, b.reason])).toEqual([["l1", "BLOCKED_LOT"], ["l2", "BLOCKED_LOT"]]);
  });

  it("a top marking is not in the stores' records: it removes no stock", async () => {
    const reg = part("p-reg", "ZZ-REG-5V", [{ id: "lot-1", qty: 500, dateCode: "2231", lotCode: "9Z77Q" }]);
    const a = await analyse([line("l1", 1, "U3", reg, 1)], [block({ kind: "TOP_MARKING", code: "9Z77Q" })]);
    expect(a.lines[0]).toMatchObject({ internalQty: 500, heldQty: 0, shortfall: 0, heldLots: [] });
    expect(a.blocks.byLine.get("l1")).toHaveLength(1);
    expect(ctbOf(a)).toMatchObject({ pct: 100, blocking: [] });
  });

  it("a lot code holds a lot as a date code does", async () => {
    const reg = part("p-reg", "ZZ-REG-5V", [
      { id: "lot-1", qty: 500, dateCode: "2305", lotCode: "L4477-B" },
      { id: "lot-2", qty: 30, dateCode: "2305", lotCode: "L5000" },
    ]);
    const a = await analyse([line("l1", 1, "U3", reg, 1)], [block({ kind: "LOT_CODE", code: "l4477b" })]);
    expect(a.lines[0]).toMatchObject({ internalQty: 30, heldQty: 500, shortfall: 70 });
  });

  it("another customer's consigned lot was never counted, so a block on it holds nothing of ours", async () => {
    const reg = part("p-reg", "ZZ-REG-5V", [
      { id: "lot-theirs", qty: 500, dateCode: "2231", isConsigned: true, customerId: "cust-2" },
      { id: "lot-ours", qty: 150, dateCode: "2305" },
    ]);
    const a = await analyse([line("l1", 1, "U3", reg, 1)], [block()]);
    expect(a.lines[0]).toMatchObject({ internalQty: 150, heldQty: 0, shortfall: 0 });
  });

  it("a block written for the part a place carried before does not hold the new part's lots", async () => {
    // U3 was ZZ-REG-5V (p-reg) when the block was written; an alternate, another catalogue part, is chosen since.
    const alt = part("p-alt", "ZZ-REG-5V-ALT", [{ id: "lot-a", qty: 500, dateCode: "2231" }]);
    const a = await analyse([line("l1", 1, "U3", alt, 1)], [block()]);
    expect(a.lines[0]).toMatchObject({ internalQty: 500, heldQty: 0, shortfall: 0 });
    // The flag stays on the place the customer named, and says what it was written for.
    expect(a.blocks.byLine.get("l1")![0]).toMatchObject({ by: "designator", writtenFor: "ZZ-REG-5V" });
    // Written while the line was not matched to the catalogue, nothing can be told for certain: the hold stands.
    const unsure = await analyse([line("l1", 1, "U3", alt, 1)], [block({ partId: undefined, mpn: "REG 5V (ZZ)" })]);
    expect(unsure.lines[0]).toMatchObject({ internalQty: 0, heldQty: 500, shortfall: 100 });
  });

  it("prices a quote at each quantity, and compares the ways of sourcing, on the same stock", async () => {
    const reg = part("p-reg", "ZZ-REG-5V", [{ id: "lot-1", qty: 500, dateCode: "2231" }], [{ id: "offer-1", stock: 1000, price: 3 }]);
    const db = dbWith([line("l1", 1, "U3", reg, 1)], [block()]);
    // A source chosen by hand ("use our stores") finds nothing usable there.
    const at = (await analyseRevisionAt(db, "rev-1", "INR", [10, 100], new Map([["l1", { ours: true }]]), new Date("2026-12-09T00:00:00Z"), undefined, 100))!;
    for (const q of [10, 100]) {
      const l = at.byQty.get(q)![0];
      expect(l).toMatchObject({ internalQty: 0, heldQty: 500 });
      expect(l.allocations.map((x) => x.tier)).toEqual([4]);
    }
    for (const plan of at.byStrategy!.values()) expect(plan[0].allocations.every((x) => x.tier > 2)).toBe(true);
    expect(at.blocks.byPart.get("p-reg")).toHaveLength(1);
  });
});

describe("a work order's picks and its clear-to-build", () => {
  const reg = () => part("p-reg", "ZZ-REG-5V", [
    // 100 of the blocked lot were set aside for this work order before the block was written.
    { id: "lot-old", qty: 500, reservedQty: 100, dateCode: "2231" },
    { id: "lot-new", qty: 300, dateCode: "2305" },
  ]);
  const pick = (issued = false) => ({ id: "r1", partId: "p-reg", qty: 100, issued, lot: { id: "lot-old", dateCode: "2231", lotCode: null } });

  it("a pick of a blocked batch is not cover: usable free stock is what counts", async () => {
    const a = await analyse([line("l1", 1, "U3", reg(), 1)], [block()]);
    expect(a.lines[0]).toMatchObject({ internalQty: 300, heldQty: 400 });
    // 300 usable on the shelf cover the 100: clear, though this work order's own pick is of the blocked lot.
    expect(ctbOf(a, [pick()])).toMatchObject({ pct: 100, blocking: [] });
    // With too little usable stock the held pick does not make up the difference.
    const few = part("p-reg", "ZZ-REG-5V", [{ id: "lot-old", qty: 500, reservedQty: 100, dateCode: "2231" }, { id: "lot-new", qty: 30, dateCode: "2305" }]);
    const b = await analyse([line("l1", 1, "U3", few, 1)], [block()]);
    // Held: 400 free in stores + the 100 picked for this job.
    expect(ctbOf(b, [pick()]).blocking).toEqual([{ lineId: "l1", partId: "p-reg", short: 70, reason: "BLOCKED_LOT", held: 500 }]);
    // Before the block, the same pick covered the line.
    const clean = await analyse([line("l1", 1, "U3", few, 1)], []);
    expect(ctbOf(clean, [pick()])).toMatchObject({ pct: 100, blocking: [] });
  });

  it("a blocked batch already issued to the line is not cover either", async () => {
    const gone = part("p-reg", "ZZ-REG-5V", [{ id: "lot-old", qty: 400, dateCode: "2231" }]);
    const a = await analyse([line("l1", 1, "U3", gone, 1)], [block()]);
    expect(ctbOf(a, [pick(true)]).blocking).toEqual([{ lineId: "l1", partId: "p-reg", short: 100, reason: "BLOCKED_LOT", held: 500 }]);
  });

  it("a line short with no blocked batch in the way is plainly short", () => {
    const r = clearToBuild(coverLines([{ lineId: "l1", partId: "p1", required: 100, dnp: false, free: 40, heldFree: 0 }, { lineId: "l2", partId: null, required: 5, dnp: false, free: 0, heldFree: 0 }], new Map(), new Map()));
    expect(r.blocking).toEqual([{ lineId: "l1", partId: "p1", short: 60, reason: "SHORT" }, { lineId: "l2", partId: null, short: 5, reason: "UNMATCHED" }]);
  });
});
