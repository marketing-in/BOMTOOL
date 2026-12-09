import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { EMPTY_JOB, readJobSpec } from "@/lib/bom/job-spec";

/**
 * Saving the BoM's job fields (Phase 85, fix workbook RC-12): the process, the IPC class, a blocked lot and a manual
 * operation live in one JSON value, and two saves made close together must both stand.
 *
 * No database here. A stand-in holds one made-up revision and behaves like the row lock the actions ask Postgres
 * for: a transaction on the revision runs only after the one before it has ended. What this checks is the actions'
 * own part — that the read, the change and the write all happen inside that transaction, on the copy read there,
 * and that the statement sent is the locking one. That Postgres honours `FOR UPDATE` is not tested here.
 */

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const copy = <T>(v: T): T => (v === null || v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

const store = vi.hoisted(() => ({ pack: null as unknown, exists: true, sql: [] as string[], writes: 0, outsideWrites: 0, audits: [] as unknown[], lines: [] as unknown[], route: null as { key: string }[] | null, lock: Promise.resolve() as Promise<unknown> }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// The route the build makes of the BoM as saved: a made-up board's step keys, set by each test that reads them.
vi.mock("@/server/lines", () => ({ routeOf: async () => store.route }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn(async () => ({ id: "u1", name: "Asha", email: "asha@example.test", role: "ENGINEER" })) }));
vi.mock("@/lib/db", () => {
  const write = async (data: { pack: unknown }) => {
    await tick();
    store.pack = data.pack === Prisma.DbNull ? null : copy(data.pack);
    store.writes++;
  };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      store.sql.push(strings.join("?").replace(/\s+/g, " ").trim());
      expect(values).toEqual(["rev-1"]);
      await tick();
      return store.exists ? [{ pack: copy(store.pack) }] : [];
    },
    bomRevision: { update: async ({ data }: { data: { pack: unknown } }) => write(data) },
  };
  return {
    db: {
      // The row lock: the next transaction on the revision starts when this one has ended.
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => {
        const run = store.lock.then(() => fn(tx));
        store.lock = run.catch(() => undefined);
        return run;
      },
      // Outside a transaction nothing is locked: what an unguarded save would read and write.
      bomRevision: {
        findUnique: async () => {
          await tick();
          return store.exists ? { pack: copy(store.pack) } : null;
        },
        update: async ({ data }: { data: { pack: unknown } }) => {
          store.outsideWrites++;
          return write(data);
        },
      },
      bomLine: {
        findMany: async () => {
          await tick();
          await tick();
          return copy(store.lines);
        },
      },
      auditLog: { create: async ({ data }: { data: unknown }) => void store.audits.push(data) },
    },
  };
});

const { addBlockedLot, removeBlockedLot, setJobProcess, setManualOp } = await import("@/app/(app)/boms/job-actions");

const LINES = [
  { id: "l1", lineNo: 1, refDes: "R1, R2", rawMpn: "RES-10K", dnp: false, partId: "p-res", part: { mpn: "RES-10K" } },
  { id: "l2", lineNo: 2, refDes: "U3, U4", rawMpn: "OPTO-817C", dnp: false, partId: "p-opto", part: { mpn: "OPTO-817C" } },
];

beforeEach(() => {
  store.pack = { sheets: ["BoM"], notFitted: ["R9"] };
  store.exists = true;
  store.sql = [];
  store.writes = 0;
  store.outsideWrites = 0;
  store.audits = [];
  store.lines = LINES;
  store.route = null;
  store.lock = Promise.resolve();
});

describe("two saves made close together both stand", () => {
  it("a blocked lot and the process saved at once: neither drops the other", async () => {
    const [a, b] = await Promise.all([addBlockedLot("rev-1", { designators: "U3, U4", kind: "DATE_CODE", code: "2231", reason: "do not solder" }), setJobProcess("rev-1", { process: "NON_ROHS" })]);
    expect(a?.error).toBeUndefined();
    expect(b?.error).toBeUndefined();
    const job = readJobSpec(store.pack);
    expect(job.process).toBe("NON_ROHS");
    expect(job.blockedLots.map((x) => [x.designators, x.code])).toEqual([[["U3", "U4"], "2231"]]);
  });

  it("all four fields saved at once, in any order of arrival, end up on the BoM", async () => {
    const saves = [
      () => setJobProcess("rev-1", { process: "NON_ROHS" }),
      () => setJobProcess("rev-1", { ipcClass: 3 }),
      () => addBlockedLot("rev-1", { designators: "U3", kind: "LOT_CODE", code: "L-77" }),
      () => setManualOp("rev-1", { key: "stake", count: 4 }),
      () => setManualOp("rev-1", { key: "coat", count: 1 }),
    ];
    for (const order of [saves, [...saves].reverse()]) {
      store.pack = { sheets: ["BoM"] };
      store.lock = Promise.resolve();
      const results = await Promise.all(order.map((s) => s()));
      expect(results.map((r) => r?.error)).toEqual(order.map(() => undefined));
      const job = readJobSpec(store.pack);
      expect(job).toMatchObject({ process: "NON_ROHS", ipcClass: 3 });
      expect(job.blockedLots.map((x) => x.code)).toEqual(["L-77"]);
      expect(job.manualOps.map((o) => `${o.key}×${o.count}`).sort()).toEqual(["coat×1", "stake×4"]);
    }
  });

  it("two blocked lots saved at once are both kept, and one taken off at the same moment goes", async () => {
    await addBlockedLot("rev-1", { designators: "R1", kind: "DATE_CODE", code: "2101" });
    const first = readJobSpec(store.pack).blockedLots[0].id;
    await Promise.all([addBlockedLot("rev-1", { designators: "U3", kind: "DATE_CODE", code: "2231" }), addBlockedLot("rev-1", { designators: "U4", kind: "LOT_CODE", code: "L-9" }), removeBlockedLot("rev-1", first)]);
    expect(readJobSpec(store.pack).blockedLots.map((x) => x.code).sort()).toEqual(["2231", "L-9"]);
  });
});

describe("how a save reaches the database", () => {
  it("reads the pack with the row locked, and writes inside the same transaction", async () => {
    await setJobProcess("rev-1", { ipcClass: 3 });
    expect(store.sql).toEqual(['SELECT "pack" FROM "BomRevision" WHERE "id" = ? FOR UPDATE']);
    expect(store.writes).toBe(1);
    expect(store.outsideWrites).toBe(0);
  });

  it("changes only the job: every other key of the pack is as it was", async () => {
    await setManualOp("rev-1", { key: "heatsink", count: 2 });
    expect(store.pack).toMatchObject({ sheets: ["BoM"], notFitted: ["R9"] });
    expect(Object.keys(store.pack as object).sort()).toEqual(["job", "notFitted", "sheets"]);
  });

  it("writes nothing when the change is refused or the revision is gone", async () => {
    expect((await addBlockedLot("rev-1", { designators: "U99", kind: "DATE_CODE", code: "2231" }))?.error).toMatch(/not on this BoM/);
    expect((await removeBlockedLot("rev-1", "nobody"))?.error).toMatch(/no longer on the BoM/);
    store.exists = false;
    expect((await setJobProcess("rev-1", { process: "ROHS" }))?.error).toMatch(/no longer exists/);
    expect(store.writes).toBe(0);
    expect(store.audits).toEqual([]);
  });

  it("writes the audit row from the job as saved, not from a copy read earlier", async () => {
    await Promise.all([setJobProcess("rev-1", { process: "NON_ROHS" }), setManualOp("rev-1", { key: "stake", count: 3 })]);
    const last = store.audits.at(-1) as { data: { process: string | null; manualOps: string[] } };
    expect(last.data).toMatchObject({ process: "NON_ROHS", manualOps: ["stake×3"] });
  });
});

describe("the fields as the page sends them", () => {
  it("puts the process and the class back to not set, and leaves no job key when nothing is left", async () => {
    await setJobProcess("rev-1", { process: "NON_ROHS", ipcClass: 3 });
    await setJobProcess("rev-1", { ipcClass: null });
    expect(readJobSpec(store.pack)).toMatchObject({ process: "NON_ROHS", ipcClass: null });
    await setJobProcess("rev-1", { process: null });
    expect(store.pack).toEqual({ sheets: ["BoM"], notFitted: ["R9"] });
  });

  it("keeps the catalogue part with a blocked lot when its lines are matched to one", async () => {
    await addBlockedLot("rev-1", { designators: "U3, U4", kind: "DATE_CODE", code: "2231" });
    expect(readJobSpec(store.pack).blockedLots[0]).toMatchObject({ mpn: "OPTO-817C", partId: "p-opto", by: "Asha" });
  });

  it("a block saved on a BoM with no job fields yet does not show on another such BoM", async () => {
    // Both BoMs are read with the lists of the one shared empty job; the save must not write into those.
    await addBlockedLot("rev-1", { designators: "U3", kind: "DATE_CODE", code: "2231" });
    await setManualOp("rev-1", { key: "stake", count: 2 });
    expect(readJobSpec(null)).toMatchObject({ blockedLots: [], manualOps: [] });
    expect(EMPTY_JOB).toEqual({ process: null, ipcClass: null, blockedLots: [], manualOps: [] });
  });

  it("says which other places a new block holds, when its part is used where nobody named", async () => {
    store.lines = [...LINES, { id: "l3", lineNo: 3, refDes: "U9, U10", rawMpn: "OPTO-817C", dnp: false, partId: "p-opto", part: { mpn: "OPTO-817C" } }];
    expect((await addBlockedLot("rev-1", { designators: "U3, U4", kind: "DATE_CODE", code: "2231" }))?.message).toBe("Blocked: date code 2231 on U3, U4 — also covers U9, U10: the same part");
    // Named in full, or used nowhere else: nothing more to say.
    expect((await addBlockedLot("rev-1", { designators: "R1, R2", kind: "LOT_CODE", code: "L-1" }))?.message).toBe("Blocked: lot code L-1 on R1, R2");
  });

  it("counts the other places past the first few instead of listing them all", async () => {
    store.lines = [...LINES, { id: "l3", lineNo: 3, refDes: "U10-U19", rawMpn: "OPTO-817C", dnp: false, partId: "p-opto", part: { mpn: "OPTO-817C" } }];
    expect((await addBlockedLot("rev-1", { designators: "U3", kind: "DATE_CODE", code: "2231" }))?.message).toBe("Blocked: date code 2231 on U3 — also covers U4, U10, U11, U12, U13, U14 and 5 more: the same part");
  });

  it("a save by a person ends “carried over from the last revision”", async () => {
    store.pack = { job: { process: "NON_ROHS", ipcClass: null, blockedLots: [], manualOps: [], carriedFrom: "A" } };
    await setJobProcess("rev-1", { ipcClass: 3 });
    expect(readJobSpec(store.pack).carriedFrom).toBeNull();
  });
});

describe("what a saved manual operation says of the route (review of Block 8)", () => {
  /** A made-up board's route: an SMT side and through-hole parts, or the SMT side alone, with what the job added. */
  const route = (...keys: string[]) => keys.map((key) => ({ key }));

  it("says “added to the route” only when the route has a step for it", async () => {
    store.route = route("print-top", "place-top", "reflow-top", "clean-smt", "insert", "wave", "clean", "fct");
    expect(await setManualOp("rev-1", { key: "clean-smt", count: 1 })).toEqual({ message: "Cleaning after SMT added to the route" });
    store.route = route("print-top", "place-top", "heatsink", "fct");
    expect(await setManualOp("rev-1", { key: "heatsink", count: 2 })).toEqual({ message: "Heatsink assembly added to the route" });
  });

  it("says why, when the board's route leaves it out — and still saves it on the BoM", async () => {
    // Through-hole parts only: no SMT side, so no wash after SMT.
    store.route = route("insert", "wave", "fct");
    const r = await setManualOp("rev-1", { key: "clean-smt", count: 1 });
    expect(r).toEqual({ message: "Cleaning after SMT saved on the BoM. No SMT side on this board: not in the route." });
    expect(r?.message).not.toMatch(/added to the route/);
    expect(readJobSpec(store.pack).manualOps.map((o) => o.key)).toEqual(["clean-smt"]);
  });

  it("says what it became when one wash serves for it", async () => {
    // Reflow is the last soldering: the wash after SMT is the one wash after soldering.
    store.route = route("print-top", "place-top", "reflow-top", "clean", "fct");
    expect(await setManualOp("rev-1", { key: "clean-smt", count: 1 })).toEqual({ message: "Cleaning after SMT saved. Reflow is the last soldering on this board: the one wash after soldering serves." });
  });

  it("claims nothing of the route when it could not be read, and takes an operation off the BoM", async () => {
    store.route = null;
    expect(await setManualOp("rev-1", { key: "stake", count: 3 })).toEqual({ message: "Glue and staking points saved on the BoM" });
    expect(await setManualOp("rev-1", { key: "stake", count: null })).toEqual({ message: "Glue and staking points taken off the BoM" });
  });
});
