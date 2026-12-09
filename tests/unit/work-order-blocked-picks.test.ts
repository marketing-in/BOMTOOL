import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_JOB, packWithJob, type BlockedLot } from "@/lib/bom/job-spec";

/**
 * A work order against a BoM with a blocked batch (fix workbook D-28, review of Block 8): reserving never picks the
 * batch and puts back a pick made before the block was written; issuing holds such a pick back and does not mark
 * the job ready; the stored clear-to-build figure follows. The server's own routines run here over a small stand-in
 * for the database kept in memory — the stores, the picks and the movements. Every part, bin and code is made up.
 */

type Lot = { id: string; partId: string; qty: number; reservedQty: number; dateCode: string | null; lotCode: string | null; bin: string };
type Pick = { id: string; workOrderId: string; lotId: string; partId: string; bomLineId: string | null; qty: number; issued: boolean };
type Move = { type: string; partId: string; lotId: string; qty?: number; note?: string };
type Line = { id: string; lineNo: number; refDes: string; partId: string; qtyPerBoard: number };

const h = vi.hoisted(() => {
  const state = {
    lots: [] as Lot[],
    picks: [] as Pick[],
    moves: [] as Move[],
    lines: [] as Line[],
    parts: new Map<string, string>(),
    pack: null as unknown,
    wo: { id: "wo-1", number: "WO-TEST-0001", status: "PLANNED", buildQty: 100, bomRevisionId: "rev-1", lineId: null, clearToBuildPct: null as number | null },
    seq: 0,
  };
  const lotRow = (l: Lot) => ({ ...l, unitCost: 2, currency: "INR", isConsigned: false, customerId: null, condition: "NEW_FACTORY_SEALED", cocOnFile: true, receivedAt: new Date("2026-01-01T00:00:00Z"), msl: null, mslOpenedAt: null, floorLifeHoursLeft: null, reelId: null });
  const partRow = (id: string) => ({
    id,
    mpn: state.parts.get(id)!,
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
    offers: [],
    inventoryLots: state.lots.filter((l) => l.partId === id).map(lotRow),
  });
  const step = (n: number, by: { increment?: number; decrement?: number } | undefined) => n + (by?.increment ?? 0) - (by?.decrement ?? 0);
  const lot = (id: string) => state.lots.find((l) => l.id === id)!;
  const db = {
    workOrder: {
      findUnique: async () => ({
        ...state.wo,
        project: { customerId: "cust-1", customer: { name: "Made-up Customer" }, boardSpec: null },
        line: null,
        bomRevision: { id: "rev-1", revision: "A", pack: state.pack, bom: { name: "Made-up board" }, placements: [] },
        reservations: state.picks.map((p) => ({ ...p, lot: { ...lotRow(lot(p.lotId)), warehouse: { name: "Main" }, part: { mpn: state.parts.get(p.partId)! } } })),
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => Object.assign(state.wo, data),
    },
    bomRevision: {
      findUnique: async () => ({
        id: "rev-1",
        buildQty: state.wo.buildQty,
        pack: state.pack,
        bom: { project: { customerId: "cust-1" } },
        lines: state.lines.map((l) => ({ ...l, rawMpn: state.parts.get(l.partId)!, rawDescription: null, dnp: false, part: partRow(l.partId), matches: [] })),
      }),
    },
    hsnDutyRate: { findMany: async () => [] },
    line: { findMany: async () => [] },
    $queryRaw: async () => [{ t: null }],
    inventoryLot: {
      findMany: async ({ where }: { where: { partId: string } }) => state.lots.filter((l) => l.partId === where.partId).map(lotRow),
      update: async ({ where, data }: { where: { id: string }; data: { qty?: { decrement?: number }; reservedQty?: { increment?: number; decrement?: number } } }) => {
        const l = lot(where.id);
        l.qty = step(l.qty, data.qty);
        l.reservedQty = step(l.reservedQty, data.reservedQty);
        return l;
      },
    },
    reservation: {
      findMany: async ({ where }: { where: { workOrderId: string; issued?: boolean } }) => state.picks.filter((p) => where.issued === undefined || p.issued === where.issued).map((p) => ({ ...p, lot: lotRow(lot(p.lotId)) })),
      create: async ({ data }: { data: Omit<Pick, "id" | "issued"> }) => {
        const row = { ...data, id: `r${++state.seq}`, issued: false };
        state.picks.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Pick> }) => Object.assign(state.picks.find((p) => p.id === where.id)!, data),
      deleteMany: async ({ where }: { where: { id?: string; issued?: boolean } }) => {
        const before = state.picks.length;
        state.picks = state.picks.filter((p) => !((where.id === undefined || p.id === where.id) && (where.issued === undefined || p.issued === where.issued)));
        return { count: before - state.picks.length };
      },
    },
    stockMovement: { create: async ({ data }: { data: Move }) => void state.moves.push(data) },
    $transaction: async (work: unknown) => (typeof work === "function" ? (work as (tx: unknown) => Promise<unknown>)(db) : Promise.all(work as Promise<unknown>[])),
  };
  return { state, db };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: h.db }));

import { analyseWorkOrder, issueToLine, reserveForWorkOrder } from "@/server/operations";

const s = h.state;
const block = (over: Partial<BlockedLot> = {}): BlockedLot => ({ id: "b1", mpn: "ZZ-REG-5V", partId: "p-reg", designators: ["U3"], kind: "DATE_CODE", code: "2231", reason: "quarantined", at: "2026-12-08T00:00:00.000Z", by: "Tester", ...over });
const blockNow = (...blocks: BlockedLot[]) => (s.pack = packWithJob(null, { ...EMPTY_JOB, blockedLots: blocks }));
const lotOf = (id: string) => s.lots.find((l) => l.id === id)!;
const picked = () => s.picks.map((p) => [p.bomLineId, p.lotId, p.qty, p.issued]);

beforeEach(() => {
  s.parts = new Map([["p-reg", "ZZ-REG-5V"], ["p-res", "ZZ-RES-10K"]]);
  s.lines = [{ id: "l1", lineNo: 1, refDes: "U3", partId: "p-reg", qtyPerBoard: 1 }];
  s.lots = [
    { id: "lot-old", partId: "p-reg", qty: 500, reservedQty: 0, dateCode: "2231", lotCode: null, bin: "A3" },
    { id: "lot-new", partId: "p-reg", qty: 300, reservedQty: 0, dateCode: "2305", lotCode: null, bin: "B1" },
  ];
  s.picks = [];
  s.moves = [];
  s.pack = null;
  s.seq = 0;
  Object.assign(s.wo, { status: "PLANNED", buildQty: 100, clearToBuildPct: null });
});

describe("a pick made before the block was written", () => {
  it("is held back from the line, and the job is not marked ready", async () => {
    // First in, first out takes the older lot — it is not blocked yet.
    expect(await reserveForWorkOrder("wo-1", "user-1")).toEqual({ reservedLines: 1, replaced: 0, heldLines: 0 });
    expect(picked()).toEqual([["l1", "lot-old", 100, false]]);
    expect(s.wo.status).toBe("KITTING");

    // The customer quarantines date code 2231.
    blockNow(block());
    const seen = (await analyseWorkOrder("wo-1", "INR"))!;
    expect(seen.heldPicks.map((x) => [x.pick.id, x.block.code])).toEqual([["r1", "2231"]]);
    expect(seen.cover.get("p-reg")).toBeUndefined();

    expect(await issueToLine("wo-1", "user-1")).toEqual({ issued: 0, held: 1 });
    // Nothing left the stores, nothing is booked as issued, and the work order is still kitting.
    expect(lotOf("lot-old")).toMatchObject({ qty: 500, reservedQty: 100 });
    expect(picked()).toEqual([["l1", "lot-old", 100, false]]);
    expect(s.moves.filter((m) => m.type === "ISSUE")).toEqual([]);
    expect(s.wo.status).toBe("KITTING");
  });

  it("goes back to the stores on the next reserve, and a usable lot takes its place", async () => {
    await reserveForWorkOrder("wo-1", "user-1");
    blockNow(block());
    expect(await reserveForWorkOrder("wo-1", "user-1")).toEqual({ reservedLines: 1, replaced: 1, heldLines: 0 });
    expect(picked()).toEqual([["l1", "lot-new", 100, false]]);
    expect(lotOf("lot-old")).toMatchObject({ qty: 500, reservedQty: 0 });
    expect(lotOf("lot-new")).toMatchObject({ qty: 300, reservedQty: 100 });
    // The books say why the pick was put back.
    expect(s.moves.find((m) => m.type === "UNRESERVE")).toMatchObject({ lotId: "lot-old", qty: 100, note: "Blocked lot: date code 2231 — quarantined" });

    // Now the kit can go to the line.
    expect(await issueToLine("wo-1", "user-1")).toEqual({ issued: 1, held: 0 });
    expect(lotOf("lot-new")).toMatchObject({ qty: 200, reservedQty: 0 });
    expect(s.wo.status).toBe("READY");
  });

  it("issues the other picks and holds back only the blocked one", async () => {
    s.lines.push({ id: "l2", lineNo: 2, refDes: "R1", partId: "p-res", qtyPerBoard: 2 });
    s.lots.push({ id: "lot-res", partId: "p-res", qty: 900, reservedQty: 0, dateCode: "2231", lotCode: null, bin: "C2" });
    await reserveForWorkOrder("wo-1", "user-1");
    blockNow(block());
    expect(await issueToLine("wo-1", "user-1")).toEqual({ issued: 1, held: 1 });
    // The resistor has the same date code and is not the blocked part: it is issued.
    expect(picked()).toEqual([["l1", "lot-old", 100, false], ["l2", "lot-res", 200, true]]);
    expect(lotOf("lot-res").qty).toBe(700);
    expect(lotOf("lot-old").qty).toBe(500);
    expect(s.wo.status).toBe("KITTING");
  });

  it("already on the line stays where it is, flagged, and is not counted as cover", async () => {
    await reserveForWorkOrder("wo-1", "user-1");
    await issueToLine("wo-1", "user-1");
    expect(picked()).toEqual([["l1", "lot-old", 100, true]]);
    // Blocked after it was issued, with nothing usable left in the stores.
    s.lots = s.lots.filter((l) => l.id !== "lot-new");
    blockNow(block());
    const seen = (await analyseWorkOrder("wo-1", "INR"))!;
    expect(seen.ctb.blocking).toEqual([{ lineId: "l1", partId: "p-reg", short: 100, reason: "BLOCKED_LOT", held: 500 }]);
    expect(seen.heldByPart.get("p-reg")).toMatchObject({ stores: 400, issued: 100 });
    // Reserving again does not take issued stock back.
    expect(await reserveForWorkOrder("wo-1", "user-1")).toEqual({ reservedLines: 0, replaced: 0, heldLines: 1 });
    expect(picked()).toEqual([["l1", "lot-old", 100, true]]);
  });
});

describe("reserving for a BoM with a blocked batch", () => {
  it("picks nothing when the only stock is the blocked batch, and the work order is not clear to build", async () => {
    s.lots = s.lots.filter((l) => l.id === "lot-old");
    blockNow(block());
    expect(await reserveForWorkOrder("wo-1", "user-1")).toEqual({ reservedLines: 0, replaced: 0, heldLines: 1 });
    expect(s.picks).toEqual([]);
    expect(s.wo.clearToBuildPct).toBe(0);
    const seen = (await analyseWorkOrder("wo-1", "INR"))!;
    expect(seen.ctb.blocking).toEqual([{ lineId: "l1", partId: "p-reg", short: 100, reason: "BLOCKED_LOT", held: 500 }]);
    expect(seen.heldByPart.get("p-reg")).toMatchObject({ stores: 500, issued: 0 });
    expect(seen.heldByPart.get("p-reg")!.blocks.map((b) => b.code)).toEqual(["2231"]);
  });

  it("never picks the batch for another line of the same part", async () => {
    // The same part on two rows of the BoM; the block names only U3.
    s.lines.push({ id: "l2", lineNo: 2, refDes: "U21", partId: "p-reg", qtyPerBoard: 1 });
    blockNow(block());
    await reserveForWorkOrder("wo-1", "user-1");
    expect(picked()).toEqual([["l1", "lot-new", 100, false], ["l2", "lot-new", 100, false]]);
    expect(lotOf("lot-old").reservedQty).toBe(0);
  });

  it("takes what the usable lot has and leaves the rest short, with the reason", async () => {
    lotOf("lot-new").qty = 40;
    blockNow(block());
    expect(await reserveForWorkOrder("wo-1", "user-1")).toEqual({ reservedLines: 1, replaced: 0, heldLines: 1 });
    expect(picked()).toEqual([["l1", "lot-new", 40, false]]);
    expect(s.wo.clearToBuildPct).toBe(0);
    const seen = (await analyseWorkOrder("wo-1", "INR"))!;
    expect(seen.ctb.blocking).toEqual([{ lineId: "l1", partId: "p-reg", short: 60, reason: "BLOCKED_LOT", held: 500 }]);
  });

  it("a top marking is for the eye: the stock is picked as before", async () => {
    blockNow(block({ kind: "TOP_MARKING", code: "9Z77Q" }));
    expect(await reserveForWorkOrder("wo-1", "user-1")).toEqual({ reservedLines: 1, replaced: 0, heldLines: 0 });
    expect(picked()).toEqual([["l1", "lot-old", 100, false]]);
    expect(await issueToLine("wo-1", "user-1")).toEqual({ issued: 1, held: 0 });
    expect(s.wo.status).toBe("READY");
  });
});
