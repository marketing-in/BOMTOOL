import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildNeeds, checkPlant, type LineIn, type PlantCheck } from "@/lib/ops/machines";
import type { AsmPart } from "@/lib/feasibility/joints";

/**
 * The work order page's lines (src/server/operations.ts, `workOrderLines`; review findings 66 and 68, follow-up B2)
 * and the line a work order is made with (follow-up B1). The BoM's line time, its line check and the database are
 * stood in for by made-up rows; the line check itself is the real one on made-up lines and a made-up board.
 */

type Line = { id: string; code: string; type: string; feederSlots: number | null };
const h = vi.hoisted(() => ({
  plant: null as unknown,
  lots: [] as { lineId: string; hours: number; dateHours: number }[],
  estimates: [] as { lineId: string }[],
  asked: [] as unknown[][],
  lines: [] as Line[],
  refusals: new Map<string, string>(),
  created: [] as unknown[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/server/line-time", () => ({
  lineTimeFor: async (...args: unknown[]) => {
    h.asked.push(args);
    return h.plant ? { plant: h.plant, lots: h.lots, estimates: h.estimates, qty: args[1] } : null;
  },
}));
vi.mock("@/server/lines", () => ({ lineAnswersFor: async () => (h.plant ? new Map((h.plant as PlantCheck).lines.map((c) => [c.lineId, c.take])) : null) }));
vi.mock("@/server/schedule", () => ({ lineRefusal: async (_rev: string, _qty: number, lineId: string) => h.refusals.get(lineId) ?? null }));
vi.mock("@/lib/db", () => ({
  db: {
    line: { findMany: async () => h.lines },
    bomRevision: { findUniqueOrThrow: async () => ({ id: "rev-1", bom: { projectId: "p1" } }) },
    workOrder: {
      findFirst: async () => null,
      create: async ({ data }: { data: unknown }) => {
        h.created.push(data);
        return { id: "wo-1", ...(data as object) };
      },
    },
  },
}));

const { createWorkOrder, workOrderLines } = await import("@/server/operations");

const SMT = ["STENCIL_PRINTER", "SPI", "PICK_AND_PLACE", "REFLOW_OVEN", "AOI"];
const line = (code: string, type: string, cap: object = {}): LineIn => ({
  id: `id-${code}`,
  code,
  name: `${type} ${code}`,
  type,
  active: true,
  capability: { minChip: "0402", minPitchMm: 0.4, maxBoardMm: [400, 300], ...cap },
  machines: (type === "SMT" ? SMT : ["WAVE_SOLDER"]).map((t, i) => ({ type: t, vendor: "Acme", model: t.slice(0, 2), position: i + 1, specs: null })),
});
/** A surface-mount board: the catalogue names 0805 on two resistors; its 0603 capacitors were sized from their lands. */
const board: AsmPart[] = [
  { refDes: "R1", side: "TOP", mount: "SMT", kind: "chip", pkg: "0805", pins: 2, pitchMm: 0, lengthMm: 2, widthMm: 1.25 },
  { refDes: "R2", side: "TOP", mount: "SMT", kind: "chip", pkg: "0805", pins: 2, pitchMm: 0, lengthMm: 2, widthMm: 1.25 },
  ...Array.from({ length: 8 }, (_, i): AsmPart => ({ refDes: `C${i + 1}`, side: "TOP", mount: "SMT", kind: "chip", pkg: null, pins: 2, pitchMm: 0, lengthMm: 1.6, widthMm: 0.8 })),
];

function plantOf(lines: LineIn[], job: { leaded?: boolean; class3?: boolean } = {}) {
  h.plant = checkPlant(lines, buildNeeds(board, { widthMm: 120, heightMm: 80, thicknessMm: 1.6 }, job), { smt: lines[0].code });
  h.lines = lines.map((l) => ({ id: l.id, code: l.code, type: l.type, feederSlots: l.type === "SMT" ? 60 : null }));
}

beforeEach(() => {
  h.asked = [];
  h.created = [];
  h.refusals = new Map();
});

describe("the work order's lines are judged as step 4 judges them", () => {
  it("reads the smallest chip from every chip, as step 4 does — not 0805 from the catalogue's names", async () => {
    plantOf([line("S1", "SMT"), line("S2", "SMT", { minChip: "0805" })]);
    h.lots = [{ lineId: "id-S1", hours: 41.5, dateHours: 30 }, { lineId: "id-S2", hours: 39.2, dateHours: 28 }];
    h.estimates = [{ lineId: "id-S1" }, { lineId: "id-S2" }];
    const r = (await workOrderLines({ bomRevisionId: "rev-1", buildQty: 750 }, [{ wide: false }]))!;
    expect(r.needs.smallestChip).toBe("0603");
    // A line whose placers take 0805 and up cannot place the 0603s: red, with the line check's own words.
    const s2 = r.options.find((o) => o.code === "S2")!;
    expect(s2.level).toBe("red");
    expect(s2.hard.join(" ")).toMatch(/0603 chips are smaller than the 0805/);
    expect(r.options.find((o) => o.code === "S1")!.level).toBe("green");
  });

  it("times each SMT line by the lot's estimate at the work order's own quantity", async () => {
    plantOf([line("S1", "SMT"), line("H1", "THT")]);
    h.lots = [{ lineId: "id-S1", hours: 41.5, dateHours: 30 }, { lineId: "id-H1", hours: 60, dateHours: 45 }];
    h.estimates = [{ lineId: "id-S1" }];
    const r = (await workOrderLines({ bomRevisionId: "rev-1", buildQty: 750 }, []))!;
    // Asked of step 4's estimate at 750 boards, exactly.
    expect(h.asked).toEqual([["rev-1", 750, undefined, true]]);
    expect(r.qty).toBe(750);
    expect(r.options.find((o) => o.code === "S1")!.hours).toBe(41.5);
    // A line that places nothing has no SMT hours of its own.
    expect(r.options.find((o) => o.code === "H1")!.hours).toBeNull();
  });

  it("asks a through-hole line that solders nothing on this board no leaded mark — the one rule", async () => {
    plantOf([line("S1", "SMT"), line("H1", "THT")], { leaded: true });
    h.lots = [];
    h.estimates = [];
    const r = (await workOrderLines({ bomRevisionId: "rev-1", buildQty: 100 }, []))!;
    const s1 = r.options.find((o) => o.code === "S1")!;
    expect(s1.level).toBe("amber");
    expect(s1.unset).toEqual(["not confirmed for leaded (Non-RoHS) work — mark it on the Lines page"]);
    expect(s1.hard).toEqual([]);
    // The board has no through-hole part: H1 solders nothing, so it is not asked.
    const h1 = r.options.find((o) => o.code === "H1")!;
    expect(h1.unset).toEqual([]);
    expect(h1.level).toBe("na");
  });

  it("is red for a line marked 'no', in the words of the line check", async () => {
    plantOf([line("S1", "SMT", { leaded: false }), line("S2", "SMT", { leaded: true })], { leaded: true });
    h.lots = [];
    h.estimates = [];
    const r = (await workOrderLines({ bomRevisionId: "rev-1", buildQty: 100 }, []))!;
    expect(r.options.find((o) => o.code === "S1")).toMatchObject({ level: "red", hard: ["S1 is marked lead-free only: no leaded (Non-RoHS) work"], unset: [] });
    expect(r.options.find((o) => o.code === "S2")).toMatchObject({ level: "green", hard: [], unset: [] });
  });
});

describe("a work order made with a line", () => {
  const input = { bomRevisionId: "rev-1", buildQty: 100, plannedStart: null, dueDate: null, notes: null, userId: "u1" };

  it("is not made on a line the rule does not answer 'yes' for — nothing is written", async () => {
    h.refusals.set("id-S1", "S1 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page");
    await expect(createWorkOrder({ ...input, lineId: "id-S1" })).rejects.toThrow(/^S1 is not confirmed for leaded \(Non-RoHS\) work — mark it on the Lines page\. The work order is not made on it/);
    expect(h.created).toEqual([]);
  });

  it("is made on a line the rule takes, and with no line at all", async () => {
    h.lines = [];
    await createWorkOrder({ ...input, lineId: "id-S2" }).catch(() => undefined);
    await createWorkOrder({ ...input, lineId: null }).catch(() => undefined);
    expect(h.created.map((c) => (c as { lineId: string | null }).lineId)).toEqual(["id-S2", null]);
  });
});
