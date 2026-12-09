import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildNeeds, checkPlant, type LineIn, type PlantCheck } from "@/lib/ops/machines";
import type { AsmPart } from "@/lib/feasibility/joints";

/**
 * The work-order scheduler against the line marks (Phase 85, Block 8, review of 9 Dec 2026): "Next free slot",
 * "Schedule all" and a line picked by hand never put a leaded or IPC class 3 job on a line that is not marked "yes"
 * for it, and say why. The scheduler itself runs here — src/server/schedule.ts — with the database and the BoM's line
 * estimate stood in for by made-up rows; the plant's answer is the real line check on made-up lines.
 */

type Wo = { id: string; number: string; status: string; lineId: string | null; plannedStart: Date | null; plannedEnd: Date | null; startedAt: Date | null; dueDate: Date | null; buildQty: number; bomRevisionId: string };
type Row = { id: string; code: string; type: string; shiftsPerDay: number; active: boolean; capability: object; machines: { type: string; vendor: string; model: string; position: number; specs: null }[] };

const state = vi.hoisted(() => ({
  wos: [] as unknown[],
  lines: [] as unknown[],
  plants: new Map<string, unknown>(),
  packs: new Map<string, unknown>(),
  writes: [] as { id: string; data: Record<string, unknown> }[],
  asked: [] as unknown[][],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => {
  const wos = () => state.wos as Wo[];
  const lines = () => state.lines as Row[];
  return {
    db: {
      workOrder: {
        findMany: async () => wos(),
        findUnique: async ({ where }: { where: { id: string } }) => wos().find((w) => w.id === where.id) ?? null,
        // The write is recorded when it is carried out; inside a transaction that is when the transaction runs.
        update: (args: { where: { id: string }; data: Record<string, unknown> }) => ({
          then: (ok: (v: unknown) => unknown) => {
            state.writes.push({ id: args.where.id, data: args.data });
            return Promise.resolve(ok(null));
          },
        }),
      },
      line: {
        findMany: async () => lines().filter((l) => l.active),
        findUnique: async ({ where }: { where: { id: string } }) => lines().find((l) => l.id === where.id) ?? null,
      },
      bomRevision: { findUnique: async ({ where }: { where: { id: string } }) => ({ pack: state.packs.get(where.id) ?? null, bom: { project: { boardSpec: null } } }) },
      $transaction: async (ops: PromiseLike<unknown>[]) => Promise.all(ops),
    },
  };
});
vi.mock("@/server/line-time", () => ({
  lineTimeFor: async (revisionId: string, qty?: number, _week?: string, exact?: boolean) => {
    state.asked.push([revisionId, qty, exact]);
    const plant = state.plants.get(revisionId) as PlantCheck | undefined;
    if (!plant) return null;
    const lines = (state.lines as Row[]).map((l) => ({ id: l.id, code: l.code, name: l.code, type: l.type, shiftsPerDay: l.shiftsPerDay, capacityCph: 40_000 }));
    // Ten hours of lot on every line, on its own clock, at the quantity asked.
    return { plant, lines, qty: qty ?? 100, estimates: lines.filter((l) => l.type === "SMT").map((l) => ({ lineId: l.id, code: l.code, totalHours: 10 })), lots: lines.map((l) => ({ lineId: l.id, hours: 10, dateHours: 10 })), capacity: { totalHours: 10 } };
  },
}));

const { autoSchedule, heldSentences, lotOnLine, scheduleJob, unscheduleJob } = await import("@/server/schedule");

const SMT = ["STENCIL_PRINTER", "SPI", "PICK_AND_PLACE", "REFLOW_OVEN", "AOI"];
const line = (code: string, marks: { leaded?: boolean; ipcClass3?: boolean } = {}, type = "SMT"): Row => ({
  id: `id-${code}`,
  code,
  type,
  shiftsPerDay: 2,
  active: true,
  capability: { minChip: "0201", minPitchMm: 0.3, maxBoardMm: [400, 300], ...marks },
  machines: (type === "SMT" ? SMT : ["WAVE_SOLDER"]).map((t, i) => ({ type: t, vendor: "Acme", model: t.slice(0, 2), position: i + 1, specs: null })),
});
const chip = (i: number): AsmPart => ({ refDes: `R${i}`, side: "TOP", mount: "SMT", kind: "chip", pkg: "0603", pins: 2, pitchMm: 0, lengthMm: 1.6, widthMm: 0.8 });
const CHIPS = Array.from({ length: 20 }, (_, i) => chip(i + 1));

/** The plant with these lines, and a BoM revision for each kind of job with the real line check as its answer. */
function plantOf(lines: Row[]) {
  state.lines = lines;
  const asIn = (l: Row): LineIn => ({ id: l.id, code: l.code, name: l.code, type: l.type, active: l.active, capability: l.capability, machines: l.machines });
  const answer = (flags: { leaded?: boolean; class3?: boolean }) => checkPlant(lines.map(asIn), buildNeeds(CHIPS, { widthMm: 100, heightMm: 80, thicknessMm: 1.6 }, flags));
  state.plants = new Map<string, unknown>([["rev-rohs", answer({})], ["rev-leaded", answer({ leaded: true })], ["rev-class3", answer({ class3: true })]]);
  state.packs = new Map<string, unknown>([["rev-bare-leaded", { job: { process: "NON_ROHS" } }], ["rev-bare", {}]]);
}

const NOW = new Date("2026-12-08T10:00:00+05:30");
const WEEK = { offDays: [0] };
let n = 0;
const wo = (over: Partial<Wo> = {}): Wo => ({ id: `wo-${++n}`, number: `WO-${n}`, status: "PLANNED", lineId: null, plannedStart: null, plannedEnd: null, startedAt: null, dueDate: null, buildQty: 100, bomRevisionId: "rev-leaded", ...over });
const orders = (...w: Wo[]) => {
  state.wos = w;
  return w;
};

beforeEach(() => {
  state.writes = [];
  state.asked = [];
  n = 0;
});

describe("next free slot and schedule all", () => {
  it("leave a leaded or class 3 job off the schedule when no line is marked, and say why", async () => {
    plantOf([line("P1"), line("P2"), line("P3")]);
    const [a, b] = orders(wo(), wo({ bomRevisionId: "rev-class3" }));
    const r = await autoSchedule(WEEK, undefined, NOW);
    expect(r.placed).toEqual([]);
    expect(state.writes).toEqual([]);
    expect(r.held).toEqual([
      { number: a.number, why: "no line is confirmed for leaded solder — mark one on Factory → Lines & machines" },
      { number: b.number, why: "no line is confirmed for IPC Class 3 — mark one on Factory → Lines & machines" },
    ]);
    // The reason reaches the planner through the text the page already prints.
    expect(r.skipped[0]).toBe("WO-1 (no line is confirmed for leaded solder — mark one on Factory → Lines & machines)");
  });

  it("never fall back to a line marked no, though it is first in the order", async () => {
    plantOf([line("P1", { leaded: false }), line("P2"), line("P3")]);
    orders(wo());
    expect((await autoSchedule(WEEK, undefined, NOW)).placed).toEqual([]);
    plantOf([line("P1", { leaded: false }), line("P2", { leaded: false })]);
    const r = await autoSchedule(WEEK, undefined, NOW);
    expect(r.placed).toEqual([]);
    expect(r.held[0].why).toBe('every SMT line is marked "no" for leaded solder');
    expect(state.writes).toEqual([]);
  });

  it("put the job on the marked line, wherever it stands", async () => {
    plantOf([line("P1", { leaded: false }), line("P2"), line("P3", { leaded: true })]);
    const [a] = orders(wo());
    const r = await autoSchedule(WEEK, undefined, NOW);
    expect(r.placed.map((p) => [p.number, p.lineCode])).toEqual([[a.number, "P3"]]);
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0]).toMatchObject({ id: a.id, data: { lineId: "id-P3" } });
    expect(r.held).toEqual([]);
  });

  it("do not keep a line the work order already has when it is not marked for the job", async () => {
    plantOf([line("P1"), line("P2", { leaded: true })]);
    const [a, b] = orders(wo({ lineId: "id-P1" }), wo({ lineId: "id-P2" }));
    const r = await autoSchedule(WEEK, undefined, NOW);
    expect(r.placed.map((p) => [p.number, p.lineCode])).toEqual([[b.number, "P2"]]);
    expect(r.held).toEqual([{ number: a.number, why: "P1 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page" }]);
    expect(state.writes.map((w) => w.id)).toEqual([b.id]);
  });

  it("schedule the default job as before: on the first line, nothing asked", async () => {
    plantOf([line("P1"), line("P2")]);
    const [a] = orders(wo({ bomRevisionId: "rev-rohs" }));
    const r = await autoSchedule(WEEK, undefined, NOW);
    expect(r.placed.map((p) => [p.number, p.lineCode])).toEqual([[a.number, "P1"]]);
    expect(r.skipped).toEqual([]);
    // A BoM that cannot be estimated has no line picked for it, as before: its number alone.
    orders(wo({ bomRevisionId: "rev-bare" }));
    expect((await autoSchedule(WEEK, undefined, NOW)).skipped).toEqual(["WO-2"]);
  });
});

describe("a line picked by hand", () => {
  const start = new Date("2026-12-09T00:00:00+05:30");

  it("is refused for a leaded job when nobody has marked it, or it is marked no — and nothing is written", async () => {
    plantOf([line("P1"), line("P2", { leaded: false }), line("P3", { leaded: true })]);
    const [a] = orders(wo());
    expect(await scheduleJob(a.id, { lineId: "id-P1", start }, WEEK, NOW)).toEqual({ error: "P1 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page. The job is not planned there." });
    expect(await scheduleJob(a.id, { lineId: "id-P2", start }, WEEK, NOW)).toEqual({ error: "P2 is marked lead-free only: no leaded (Non-RoHS) work. The job is not planned there." });
    expect(state.writes).toEqual([]);
    const ok = await scheduleJob(a.id, { lineId: "id-P3", start }, WEEK, NOW);
    expect(ok).toMatchObject({ lineCode: "P3", hours: 10 });
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0].data).toMatchObject({ lineId: "id-P3" });
  });

  it("takes the default job on any line", async () => {
    plantOf([line("P1"), line("P2", { leaded: false })]);
    const [a] = orders(wo({ bomRevisionId: "rev-rohs" }));
    expect(await scheduleJob(a.id, { lineId: "id-P2", start }, WEEK, NOW)).toMatchObject({ lineCode: "P2" });
  });

  it("gives a job already running on the line new dates, and does not move one onto it", async () => {
    plantOf([line("P1"), line("P2")]);
    const [running, other] = orders(wo({ status: "IN_PROGRESS", lineId: "id-P1", startedAt: NOW }), wo({ status: "IN_PROGRESS", lineId: "id-P2", startedAt: NOW }));
    expect(await scheduleJob(running.id, { lineId: "id-P1", start }, WEEK, NOW)).toMatchObject({ lineCode: "P1" });
    expect(await scheduleJob(other.id, { lineId: "id-P1", start }, WEEK, NOW)).toMatchObject({ error: expect.stringMatching(/^P1 is not confirmed for leaded/) });
    expect(state.writes.map((w) => w.id)).toEqual([running.id]);
  });

  it("is asked the same of a BoM that has no estimate yet", async () => {
    plantOf([line("P1"), line("P2", { leaded: true })]);
    expect((await lotOnLine("rev-bare-leaded", 100, "id-P1")).refused).toBe("P1 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page");
    expect((await lotOnLine("rev-bare-leaded", 100, "id-P2")).refused).toBeNull();
    expect((await lotOnLine("rev-bare", 100, "id-P1")).refused).toBeNull();
  });
});

describe("a line kept with no date (follow-up B1)", () => {
  it("is refused for a leaded job when the line is not marked yes — and nothing is written", async () => {
    plantOf([line("P1"), line("P2", { leaded: false }), line("P3", { leaded: true })]);
    const [a] = orders(wo());
    expect(await unscheduleJob(a.id, "id-P1")).toEqual({ error: "P1 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page. The work order is not put on it." });
    expect(await unscheduleJob(a.id, "id-P2")).toEqual({ error: "P2 is marked lead-free only: no leaded (Non-RoHS) work. The work order is not put on it." });
    expect(state.writes).toEqual([]);
    expect(await unscheduleJob(a.id, "id-P3")).toEqual({ ok: true });
    expect(state.writes).toEqual([{ id: a.id, data: { lineId: "id-P3", plannedStart: null, plannedEnd: null } }]);
  });

  it("takes any job off the schedule with no line, keeps the default job's line, and a running job's own line", async () => {
    plantOf([line("P1"), line("P2")]);
    const [a, b, c] = orders(wo(), wo({ bomRevisionId: "rev-rohs" }), wo({ status: "IN_PROGRESS", lineId: "id-P1", startedAt: NOW }));
    expect(await unscheduleJob(a.id, null)).toEqual({ ok: true });
    expect(await unscheduleJob(b.id, "id-P2")).toEqual({ ok: true });
    expect(await unscheduleJob(c.id, "id-P1")).toEqual({ ok: true });
    expect(state.writes.map((w) => [w.id, w.data.lineId])).toEqual([[a.id, null], [b.id, "id-P2"], [c.id, "id-P1"]]);
  });
});

describe("what the planner is told of the work orders left off (follow-up B1)", () => {
  it("one sentence each, with its reason — not inside 'no line could be chosen … pick one'", () => {
    expect(
      heldSentences([
        { number: "WO-1", why: "no line is confirmed for leaded solder — mark one on Factory → Lines & machines" },
        { number: "WO-2", why: "P1 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page" },
        { number: "WO-3", why: null },
      ]),
    ).toBe(
      "WO-1 is not scheduled: no line is confirmed for leaded solder — mark one on Factory → Lines & machines. WO-2 is not scheduled: P1 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page. WO-3 is not scheduled: no line could be chosen for it — pick one on the work order.",
    );
    expect(heldSentences([])).toBe("");
  });
});

describe("a work order's own quantity (finding 67)", () => {
  it("is what the lot is estimated at, exactly — not the BoM's nearest quoted quantity", async () => {
    plantOf([line("P1"), line("P2")]);
    const lot = await lotOnLine("rev-rohs", 5000, "id-P1");
    expect(state.asked).toEqual([["rev-rohs", 5000, true]]);
    expect(lot).toMatchObject({ estimated: true, hours: 10, lineHours: 10 });
  });
});
