import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The planner's buttons on work orders (src/app/(app)/operations/actions.ts; review of Block 8, follow-up B1): what
 * "Next free slot" / "Schedule all" say of the work orders they leave off, and that a line given with no date — or
 * when a work order is made — is refused, with nothing written, when the one rule does not answer "yes". The
 * scheduler and the work-order routines are stood in for; the wording of the held work orders is the scheduler's own.
 */

const h = vi.hoisted(() => ({
  auto: { placed: [], skipped: [], held: [] } as { placed: { number: string; lineCode: string; start: Date; end: Date }[]; skipped: string[]; held: { number: string; why: string | null }[] },
  unschedule: { ok: true } as { ok: true } | { error: string },
  createError: null as string | null,
  writes: [] as unknown[],
  redirected: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    h.redirected.push(to);
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "u1", role: "PLANNER" }) }));
vi.mock("@/lib/prefs", () => ({ getWorkWeek: async () => ({ offDays: [0] }) }));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { create: async () => undefined },
    workOrder: {
      update: async (args: unknown) => {
        h.writes.push(args);
      },
    },
  },
}));
vi.mock("@/server/schedule", async () => {
  // The wording is the scheduler's own (heldSentences); what it schedules is stood in for.
  const actual = await vi.importActual<typeof import("@/server/schedule")>("@/server/schedule");
  return {
    autoSchedule: async () => h.auto,
    heldSentences: actual.heldSentences,
    unscheduleJob: async () => h.unschedule,
    scheduleJob: async () => ({ error: "not used here" }),
    replanOnStart: async () => undefined,
  };
});
vi.mock("@/server/operations", () => ({
  createWorkOrder: async (input: { lineId: string | null }) => {
    if (h.createError) throw new Error(h.createError);
    h.writes.push(input);
    return { id: "wo-new", lineId: input.lineId, plannedStart: null };
  },
  completeWorkOrder: vi.fn(),
  issueToLine: vi.fn(),
  refreshCtb: vi.fn(),
  releaseReservations: vi.fn(),
  removeWorkOrder: vi.fn(),
  reserveForWorkOrder: vi.fn(),
}));

const { autoScheduleWos, createWo, scheduleWo } = await import("@/app/(app)/operations/actions");
const { heldSentences } = await import("@/server/schedule");

beforeEach(() => {
  h.auto = { placed: [], skipped: [], held: [] };
  h.unschedule = { ok: true };
  h.createError = null;
  h.writes = [];
  h.redirected = [];
});

const LEADED = "no line is confirmed for leaded solder — mark one on Factory → Lines & machines";

describe("Next free slot and Schedule all", () => {
  it("say why each work order is left off, a sentence each, when none is placed", async () => {
    h.auto = { placed: [], skipped: [`WO-1 (${LEADED})`], held: [{ number: "WO-1", why: LEADED }, { number: "WO-2", why: null }] };
    const r = await autoScheduleWos();
    expect(r).toEqual({ error: heldSentences(h.auto.held) });
    expect(r?.error).toBe(`WO-1 is not scheduled: ${LEADED}. WO-2 is not scheduled: no line could be chosen for it — pick one on the work order.`);
    // Not the old sentence, which wrapped the reason in "no line could be chosen … pick one on the work order".
    expect(r?.error).not.toMatch(/^No line could be chosen for/);
  });

  it("say what was placed, then why each other one was not", async () => {
    const start = new Date("2026-12-10T00:00:00+05:30");
    const end = new Date("2026-12-12T00:00:00+05:30");
    h.auto = { placed: [{ number: "WO-3", lineCode: "P3", start, end }], skipped: [`WO-1 (${LEADED})`], held: [{ number: "WO-1", why: LEADED }] };
    const r = await autoScheduleWos();
    expect(r?.message).toMatch(/^WO-3 on P3: Thu, 10 Dec to Fri, 11 Dec\. WO-1 is not scheduled: no line is confirmed for leaded solder — mark one on Factory → Lines & machines\.$/);
    h.auto = { placed: [{ number: "WO-3", lineCode: "P3", start, end }], skipped: [], held: [] };
    expect((await autoScheduleWos())?.message).toBe("WO-3 on P3: Thu, 10 Dec to Fri, 11 Dec");
  });
});

describe("a line given with no date, or when the work order is made", () => {
  it("is refused with the rule's reason, and the action writes nothing itself", async () => {
    h.unschedule = { error: "P1 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page. The work order is not put on it." };
    expect(await scheduleWo("wo-1", { lineId: "id-P1", plannedStart: null })).toEqual({ error: h.unschedule.error });
    expect(h.writes).toEqual([]);
    h.unschedule = { ok: true };
    expect(await scheduleWo("wo-1", { lineId: null, plannedStart: null })).toEqual({ message: "Taken off the schedule" });
  });

  it("makes no work order on a refused line, and says why", async () => {
    h.createError = "S1 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page. The work order is not made on it: make it with no line, or pick a line marked for the job.";
    const form = new FormData();
    form.set("bomRevisionId", "rev-1");
    form.set("buildQty", "100");
    form.set("lineId", "id-S1");
    expect(await createWo(undefined, form)).toEqual({ error: h.createError });
    expect(h.writes).toEqual([]);
    expect(h.redirected).toEqual([]);
  });
});
