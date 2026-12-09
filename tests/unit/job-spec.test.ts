import { describe, expect, it } from "vitest";
import {
  EMPTY_JOB,
  MAX_BLOCK_DESIGNATORS,
  blockText,
  blockedByLine,
  blocksByPart,
  carriedJob,
  checkNewBlock,
  codeKey,
  heldCode,
  heldPicks,
  holdsPart,
  jobInEffect,
  packWithJob,
  parseDesignators,
  readJobSpec,
  revisionBlocks,
  splitStock,
  stockBlock,
  usableLots,
  type BlockLineIn,
  type BlockedLot,
  type JobSpec,
} from "@/lib/bom/job-spec";
import { readPackSummary } from "@/lib/bom/workbook";
import { pickLots } from "@/lib/ops/planning";

/**
 * The BoM's own process fields (Phase 85, fix workbook RC-12): where they are kept, what a field nobody set reads as,
 * and blocked lots against the BoM's lines and against stock. Every name, designator and code here is made up.
 */

const block = (over: Partial<BlockedLot> = {}): BlockedLot => ({ id: "b1", mpn: "OPTO-817C", designators: ["U3", "U4", "U21"], kind: "TOP_MARKING", code: "9Z77Q", reason: "do not solder", at: "2026-12-08T00:00:00.000Z", by: "Tester", ...over });

const LINES: BlockLineIn[] = [
  { id: "l1", lineNo: 1, refDes: "R1-R4", mpn: "RES-10K-0603" },
  { id: "l2", lineNo: 2, refDes: "U3, U4, U21, U50", mpn: "OPTO-817C" },
  { id: "l3", lineNo: 3, refDes: "U9", mpn: "OPTO-817C" },
  { id: "l4", lineNo: 4, refDes: "C1 C2", mpn: null },
];

describe("where the job's fields are kept", () => {
  it("reads nothing set as the defaults, and says they are defaults", () => {
    const job = readJobSpec(null);
    expect(job).toEqual(EMPTY_JOB);
    expect(jobInEffect(job)).toEqual({ process: "ROHS", processSet: false, ipcClass: 2, classSet: false, leaded: false, class3: false });
  });

  it("reads what a person set as set", () => {
    const now = jobInEffect({ ...EMPTY_JOB, process: "NON_ROHS", ipcClass: 3 });
    expect(now).toMatchObject({ process: "NON_ROHS", processSet: true, ipcClass: 3, classSet: true, leaded: true, class3: true });
  });

  it("takes the class the customer's file gave the board spec when nobody set one on the BoM — and the BoM's own over it", () => {
    expect(jobInEffect(EMPTY_JOB, 3)).toMatchObject({ ipcClass: 3, classSet: true, class3: true });
    expect(jobInEffect({ ...EMPTY_JOB, ipcClass: 2 }, 3)).toMatchObject({ ipcClass: 2, classSet: true, class3: false });
    expect(jobInEffect(EMPTY_JOB, "3")).toMatchObject({ ipcClass: 2, classSet: false });
  });

  it("writes under one key of the pack and leaves the file's own summary as it was", () => {
    const summary = { sheets: [{ name: "BOM" }], findings: [], placements: 12, boardNotes: [] };
    const job: JobSpec = { process: "NON_ROHS", ipcClass: 3, blockedLots: [block()], manualOps: [{ key: "stake", count: 6, note: null }] };
    const pack = packWithJob(summary, job)!;
    expect(pack.sheets).toEqual(summary.sheets);
    expect(pack.placements).toBe(12);
    // The reader of the file's summary still reads it, and the job reads back whole.
    expect(readPackSummary(pack)?.sheets).toHaveLength(1);
    expect(readJobSpec(pack)).toMatchObject(job);
  });

  it("survives a replaced BoM file: the new file's summary comes in, the job's fields stay", () => {
    const job: JobSpec = { process: "NON_ROHS", ipcClass: 3, blockedLots: [block()], manualOps: [{ key: "heatsink", count: 2, note: null }] };
    const before = packWithJob({ sheets: [{ name: "old" }], findings: [] }, job);
    // What the replace routine does: the new summary (or none) with the job read from the old pack.
    const after = packWithJob({ sheets: [{ name: "new" }], findings: [] }, readJobSpec(before))!;
    expect((after.sheets as { name: string }[])[0].name).toBe("new");
    expect(readJobSpec(after)).toMatchObject(job);
    // A plain file leaves no summary worth keeping: the job's fields are the whole pack, and still read back.
    const bare = packWithJob(null, readJobSpec(before))!;
    expect(readPackSummary(bare)).toBeNull();
    expect(readJobSpec(bare)).toMatchObject(job);
  });

  it("keeps the column empty when there is neither a summary nor a job", () => {
    expect(packWithJob(null, EMPTY_JOB)).toBeNull();
    expect(packWithJob({ sheets: [], findings: [], job: { process: "NON_ROHS" } }, EMPTY_JOB)).toEqual({ sheets: [], findings: [] });
  });

  it("carries a product's fields to its next revision, marked as carried over", () => {
    const job: JobSpec = { process: "NON_ROHS", ipcClass: 3, blockedLots: [], manualOps: [] };
    expect(carriedJob(job, "A")).toMatchObject({ process: "NON_ROHS", ipcClass: 3, carriedFrom: "A" });
    expect(carriedJob(EMPTY_JOB, "A")).toEqual(EMPTY_JOB);
    expect(readJobSpec(packWithJob(null, carriedJob(job, "A"))).carriedFrom).toBe("A");
  });

  it("ignores what is malformed instead of failing", () => {
    const job = readJobSpec({ job: { process: "LEADED", ipcClass: 4, blockedLots: [{ code: "" }, "x", block()], manualOps: [{ key: "polish", count: 2 }, { key: "stake", count: 0 }, { key: "stake", count: 9 }] } });
    expect(job.process).toBeNull();
    expect(job.ipcClass).toBeNull();
    expect(job.blockedLots).toHaveLength(1);
    // An unknown operation is dropped, a count is at least 1, and an operation is on the BoM once.
    expect(job.manualOps).toEqual([{ key: "stake", count: 1, note: null }]);
  });
});

describe("blocked lots against the BoM's lines (D-28)", () => {
  // A block is on a part: the line the customer named is flagged by its designators, and every other line of that
  // part by its part. (Until the review of Block 8 only the named line was flagged, so the same reel was picked for
  // the second line.)
  it("flags the line that carries the designators, and every other line of that part", () => {
    const check = blockedByLine(LINES, [block()]);
    expect([...check.byLine.keys()]).toEqual(["l2", "l3"]);
    const flag = check.byLine.get("l2")![0];
    expect(flag.designators).toEqual(["U3", "U4", "U21"]);
    expect(flag.by).toBe("designator");
    expect(flag.writtenFor).toBeUndefined();
    expect(check.byLine.get("l3")![0]).toMatchObject({ by: "part", designators: ["U9"] });
    expect(check.orphans).toEqual([]);
    expect(check.missing.size).toBe(0);
    expect(blockText(flag.block)).toBe("top marking 9Z77Q — do not solder");
  });

  it("a block that names no designator concerns every line of that part", () => {
    const check = blockedByLine(LINES, [block({ designators: [], kind: "DATE_CODE", code: "2231" })]);
    expect([...check.byLine.keys()].sort()).toEqual(["l2", "l3"]);
    expect(check.byLine.get("l3")![0]).toMatchObject({ by: "part", designators: ["U9"] });
  });

  it("says when no line carries a block any more: neither a designator it names nor its part", () => {
    const check = blockedByLine(LINES, [block({ designators: ["U99"], mpn: "OPTO-OLD-1" })]);
    expect(check.byLine.size).toBe(0);
    expect(check.orphans).toHaveLength(1);
    expect(check.missing.size).toBe(0);
  });

  it("a designator that left the BoM is listed, not dropped in silence", () => {
    // Two of three are still there: the block stands, and the one that left is named on every flag of the block.
    const partly = blockedByLine(LINES, [block({ designators: ["U3", "U4", "U99"] })]);
    expect(partly.orphans).toEqual([]);
    expect(partly.byLine.get("l2")![0].designators).toEqual(["U3", "U4"]);
    expect(partly.missing.get("b1")).toEqual(["U99"]);
    expect(partly.byLine.get("l2")![0].missing).toEqual(["U99"]);
    expect(partly.byLine.get("l3")![0].missing).toEqual(["U99"]);
    // Every designator it names is gone (renamed), its part is still on the board: the part's lines stay flagged.
    const renamed = blockedByLine(LINES, [block({ designators: ["U99"] })]);
    expect(renamed.orphans).toEqual([]);
    expect([...renamed.byLine.keys()]).toEqual(["l2", "l3"]);
    expect(renamed.byLine.get("l2")![0]).toMatchObject({ by: "part", missing: ["U99"] });
    // Nothing left: no entry.
    expect(blockedByLine(LINES, [block()]).byLine.get("l2")![0].missing).toBeUndefined();
  });

  it("a place that now carries another part keeps its flag, and says what the block was written for", () => {
    // U3, U4 and U21 were OPTO-817C when the block was written; an alternate has been chosen for that line since.
    const moved: BlockLineIn[] = [
      { id: "l2", lineNo: 2, refDes: "U3, U4, U21", mpn: "OPTO-900X", partId: "p-new" },
      { id: "l3", lineNo: 3, refDes: "U9", mpn: "OPTO-817C", partId: "p-old" },
    ];
    const written = block({ kind: "DATE_CODE", code: "2231", partId: "p-old" });
    const check = blockedByLine(moved, [written]);
    expect(check.orphans).toEqual([]);
    expect(check.byLine.get("l2")![0]).toMatchObject({ by: "designator", writtenFor: "OPTO-817C" });
    expect(check.byLine.get("l3")![0]).toMatchObject({ by: "part" });
    expect(check.byLine.get("l3")![0].writtenFor).toBeUndefined();
    // The customer never blocked the new part's date code: its lots are not held. The old part's still are.
    const byPart = blocksByPart(moved, check);
    expect(byPart.get("p-new")).toBeUndefined();
    expect(byPart.get("p-old")).toEqual([written]);
    expect(holdsPart(written, moved[0])).toBe(false);
    expect(holdsPart(written, moved[1])).toBe(true);
  });

  it("keeps the hold when the part cannot be told for certain: a raw number that was matched later", () => {
    // Written while the line was not matched (no catalogue part on the block); the line is matched since, under a
    // differently written number. It may be the same part, so the batch stays held — and a person is asked to check.
    const raw = block({ kind: "DATE_CODE", code: "2231", mpn: "817C/OPTO" });
    expect(raw.partId).toBeUndefined();
    const lines: BlockLineIn[] = [{ id: "l2", lineNo: 2, refDes: "U3, U4, U21", mpn: "OPTO-817C", partId: "p-old" }];
    const check = blockedByLine(lines, [raw]);
    expect(check.byLine.get("l2")![0]).toMatchObject({ by: "designator", writtenFor: "817C/OPTO" });
    expect(blocksByPart(lines, check).get("p-old")).toEqual([raw]);
    expect(holdsPart(raw, lines[0])).toBe(true);
  });

  it("one part number is one part, even when the catalogue holds it twice: the batch is held for both", () => {
    // A quarantine notice names a part number. Releasing a batch on a catalogue detail would be the worse error.
    const lines: BlockLineIn[] = [
      { id: "a", lineNo: 1, refDes: "U3", mpn: "OPTO-817C", partId: "p-entry-1" },
      { id: "b", lineNo: 2, refDes: "U9", mpn: "opto 817c", partId: "p-entry-2" },
    ];
    const written = block({ designators: ["U3"], kind: "LOT_CODE", code: "L-77", partId: "p-entry-1" });
    const check = blockedByLine(lines, [written]);
    expect([...check.byLine.keys()]).toEqual(["a", "b"]);
    expect(check.byLine.get("b")![0]).toMatchObject({ by: "part" });
    const byPart = blocksByPart(lines, check);
    expect(byPart.get("p-entry-1")).toEqual([written]);
    expect(byPart.get("p-entry-2")).toEqual([written]);
  });

  it("reads a revision's blocks once: by line, and as the blocks that hold each part's lots", () => {
    const lines: BlockLineIn[] = [
      { id: "l2", lineNo: 2, refDes: "U3, U4", mpn: "OPTO-817C", partId: "p1" },
      { id: "l3", lineNo: 3, refDes: "U9", mpn: "OPTO-817C", partId: "p1" },
      { id: "l5", lineNo: 5, refDes: "Q1", mpn: "FET-2N7", partId: "p2" },
    ];
    const pack = packWithJob(null, { ...EMPTY_JOB, blockedLots: [block({ designators: ["U3"], kind: "DATE_CODE", code: "2231", partId: "p1" })] });
    const r = revisionBlocks(lines, pack);
    expect([...r.byLine.keys()]).toEqual(["l2", "l3"]);
    // One block, once, for the part — however many of its lines are flagged.
    expect(r.byPart.get("p1")).toHaveLength(1);
    expect(r.byPart.has("p2")).toBe(false);
  });

  it("takes up to the same number of designators as it reads back, and refuses more", () => {
    const refs = (n: number) => Array.from({ length: n }, (_, i) => `C${i + 1}`);
    const half = MAX_BLOCK_DESIGNATORS / 2;
    // One decoupling capacitor value on two rows of the BoM.
    const big: BlockLineIn[] = [
      { id: "c1", lineNo: 1, refDes: `C1-C${half}`, mpn: "CAP-100N-0402" },
      { id: "c2", lineNo: 2, refDes: `C${half + 1}-C${MAX_BLOCK_DESIGNATORS + 50}`, mpn: "CAP-100N-0402" },
    ];
    const over = checkNewBlock({ designators: refs(MAX_BLOCK_DESIGNATORS + 1), kind: "DATE_CODE", code: "2231" }, big);
    expect(over.ok).toBe(false);
    expect(!over.ok && over.error).toBe(`A blocked lot takes up to ${MAX_BLOCK_DESIGNATORS} designators; these are ${MAX_BLOCK_DESIGNATORS + 1}. Add it in two parts.`);
    const full = checkNewBlock({ designators: refs(MAX_BLOCK_DESIGNATORS), kind: "DATE_CODE", code: "2231" }, big);
    expect(full.ok).toBe(true);
    if (!full.ok) return;
    // Saved and read back whole — nothing the form accepted is cut.
    const stored = block({ designators: full.designators, mpn: full.mpn, kind: "DATE_CODE", code: "2231" });
    const back = readJobSpec(packWithJob(null, { ...EMPTY_JOB, blockedLots: [stored] })).blockedLots[0];
    expect(back.designators).toHaveLength(MAX_BLOCK_DESIGNATORS);
    expect(back.designators.at(-1)).toBe(`C${MAX_BLOCK_DESIGNATORS}`);
    const check = blockedByLine(big, [back]);
    expect(check.byLine.get("c1")![0].designators).toHaveLength(half);
    expect(check.byLine.get("c2")![0]).toMatchObject({ by: "designator" });
    expect(check.byLine.get("c2")![0].designators).toHaveLength(half);
  });

  it("takes a new block only for designators that are on the BoM and are one part", () => {
    expect(checkNewBlock({ designators: parseDesignators("u3, U4;u21"), kind: "TOP_MARKING", code: "9Z77Q" }, LINES)).toEqual({ ok: true, mpn: "OPTO-817C", designators: ["U3", "U4", "U21"] });
    expect(checkNewBlock({ designators: ["U3", "U99"], kind: "LOT_CODE", code: "L-1" }, LINES)).toMatchObject({ ok: false, error: "U99 is not on this BoM." });
    const mixed = checkNewBlock({ designators: ["U3", "R1"], kind: "LOT_CODE", code: "L-1" }, LINES);
    expect(mixed.ok).toBe(false);
    expect(!mixed.ok && mixed.error).toMatch(/2 different parts/);
    expect(checkNewBlock({ designators: ["U3"], kind: "LOT_CODE", code: " - " }, LINES)).toMatchObject({ ok: false });
    expect(checkNewBlock({ designators: [], kind: "LOT_CODE", code: "L-1" }, LINES)).toMatchObject({ ok: false });
    // A range is read as its designators; two lines of one part number are one part.
    expect(parseDesignators("R1-R3")).toEqual(["R1", "R2", "R3"]);
    expect(checkNewBlock({ designators: ["U3", "U9"], kind: "DATE_CODE", code: "2231" }, LINES)).toMatchObject({ ok: true, mpn: "OPTO-817C" });
  });

  it("keeps the catalogue part with a new block when the named lines are matched to one", () => {
    const matched = LINES.map((l) => (l.mpn === "OPTO-817C" ? { ...l, partId: "p1" } : l));
    expect(checkNewBlock({ designators: ["U3", "U9"], kind: "DATE_CODE", code: "2231" }, matched)).toMatchObject({ ok: true, partId: "p1" });
    // One of the two lines is matched to another catalogue part: nothing is concluded.
    const split = matched.map((l) => (l.id === "l3" ? { ...l, partId: "p9" } : l));
    const r = checkNewBlock({ designators: ["U3", "U9"], kind: "DATE_CODE", code: "2231" }, split);
    expect(r.ok && r.partId).toBeUndefined();
    // And it reads back from the pack.
    expect(readJobSpec(packWithJob(null, { ...EMPTY_JOB, blockedLots: [block({ partId: "p1" })] })).blockedLots[0].partId).toBe("p1");
  });
});

describe("blocked lots against stock", () => {
  const lots = [
    { id: "s1", dateCode: "2231", lotCode: "LT-88" },
    { id: "s2", dateCode: "22-45", lotCode: null },
    { id: "s3", dateCode: null, lotCode: "lt 90" },
  ];

  it("holds the lot whose date code or lot code is blocked, however it was typed", () => {
    expect(codeKey("22-31 ")).toBe("2231");
    const byDate = usableLots(lots, [block({ kind: "DATE_CODE", code: "22 45" })]);
    expect(byDate.usable.map((l) => l.id)).toEqual(["s1", "s3"]);
    expect(byDate.held.map((h) => h.lot.id)).toEqual(["s2"]);
    const byLot = usableLots(lots, [block({ kind: "LOT_CODE", code: "LT90" })]);
    expect(byLot.held.map((h) => h.lot.id)).toEqual(["s3"]);
    // A date code is not a lot code: "2231" as a lot code blocks nothing here.
    expect(usableLots(lots, [block({ kind: "LOT_CODE", code: "2231" })]).held).toEqual([]);
  });

  it("cannot tell a top marking from the stores' records: nothing is held, and it says to look", () => {
    const r = stockBlock(lots[0], [block()]);
    expect(r.blocked).toBeNull();
    expect(r.byEye).toHaveLength(1);
    expect(usableLots(lots, [block()]).usable).toHaveLength(3);
  });

  it("a lot with no code on file is not held by a code", () => {
    expect(stockBlock({ id: "s9", dateCode: null, lotCode: null }, [block({ kind: "DATE_CODE", code: "2231" })]).blocked).toBeNull();
  });
});

describe("the stock a line can count on (D-28)", () => {
  const lot = (id: string, qty: number, dateCode: string | null, lotCode: string | null = null, reservedQty = 0) => ({ id, qty, reservedQty, dateCode, lotCode });
  const dc2231 = block({ kind: "DATE_CODE", code: "2231" });

  it("looks at every lot, not the first: the blocked one is held wherever it is", () => {
    // Blocked batch is the newer lot.
    const last = splitStock([lot("a", 100, "2301"), lot("b", 500, "2231")], [dc2231]);
    expect(last).toMatchObject({ usableQty: 100, heldQty: 500, dateCodes: ["2301"] });
    expect(last.held.map((h) => [h.lot.id, h.qty, heldCode(h.block)])).toEqual([["b", 500, "DC 2231"]]);
    // Blocked batch is the oldest lot: the usable pieces are still counted, under their own date code.
    const first = splitStock([lot("b", 500, "2231"), lot("a", 100, "2301")], [dc2231]);
    expect(first).toMatchObject({ usableQty: 100, heldQty: 500, dateCodes: ["2301"] });
    expect(first.usable.map((l) => l.id)).toEqual(["a"]);
  });

  it("holds a lot by its lot code as well as by its date code", () => {
    const byLot = block({ kind: "LOT_CODE", code: "L4477-B" });
    const s = splitStock([lot("a", 100, "2301", "L4477B"), lot("b", 40, "2301", "L5000")], [byLot]);
    expect(s).toMatchObject({ usableQty: 40, heldQty: 100 });
    expect(heldCode(s.held[0].block)).toBe("lot L4477-B");
  });

  it("counts free pieces only, and lists each usable date code once, oldest first", () => {
    const s = splitStock([lot("a", 100, "2310", null, 30), lot("b", 50, "2301"), lot("c", 20, "2310"), lot("d", 10, "2240", null, 10), lot("e", 500, "2231", null, 200)], [dc2231]);
    expect(s.usableQty).toBe(70 + 50 + 20);
    // "2240" has nothing free: it is not a date code a job would get.
    expect(s.dateCodes).toEqual(["2301", "2310"]);
    expect(s.heldQty).toBe(300);
  });

  it("with no block, or only a top marking, every lot is usable", () => {
    const lots = [lot("a", 100, "2301"), lot("b", 500, "2231")];
    expect(splitStock(lots, [])).toMatchObject({ usableQty: 600, heldQty: 0, held: [] });
    // A top marking is not in the stores' records: it never takes stock away.
    expect(splitStock(lots, [block()])).toMatchObject({ usableQty: 600, heldQty: 0, held: [] });
  });
});

describe("a work order's picks against the blocks (D-28)", () => {
  const dc2231 = block({ kind: "DATE_CODE", code: "2231", partId: "p1" });
  const byPart = new Map([["p1", [dc2231]]]);
  const pick = (id: string, partId: string, qty: number, dateCode: string, issued = false) => ({ id, partId, qty, issued, lot: { id: `lot-${id}`, dateCode, lotCode: null } });

  it("a pick made before the block was written is held: it is not cover", () => {
    const r = heldPicks([pick("r1", "p1", 100, "2231"), pick("r2", "p1", 20, "2301"), pick("r3", "p2", 50, "2231")], byPart);
    expect(r.held.map((h) => h.pick.id)).toEqual(["r1"]);
    expect(r.held[0].block).toBe(dc2231);
    // Only the usable picks count. The other part's lot has the same date code and is not blocked.
    expect(r.cover.get("p1")).toBe(20);
    expect(r.cover.get("p2")).toBe(50);
  });

  it("a pick with no BoM line on it is judged by its part", () => {
    // The blocks are kept by part, so nothing depends on the line a pick was made for.
    const r = heldPicks([{ ...pick("r1", "p1", 100, "22-31"), bomLineId: null }], byPart);
    expect(r.held).toHaveLength(1);
  });

  it("reserving again replaces a held pick from a usable lot", () => {
    // What the reserve does: the held pick is no cover, so the whole need is open, and only usable lots are offered.
    const required = 100;
    const { held, cover } = heldPicks([pick("r1", "p1", 100, "2231")], byPart);
    expect(held).toHaveLength(1);
    const need = required - (cover.get("p1") ?? 0);
    expect(need).toBe(100);
    const stores = [
      { id: "old", qty: 500, reservedQty: 0, dateCode: "2231", lotCode: null },
      { id: "new", qty: 300, reservedQty: 0, dateCode: "2305", lotCode: null },
    ];
    const usable = usableLots(stores, byPart.get("p1")!).usable;
    const picks = pickLots(usable.map((l) => ({ id: l.id, free: l.qty - l.reservedQty, dateCode: l.dateCode, receivedAt: new Date("2026-01-01"), mslHoursLeft: null, consignedFor: null })), need, "cust-1");
    // First in, first out would have taken the 2231 lot: it is not on offer.
    expect(picks).toEqual([{ lotId: "new", qty: 100 }]);
  });

  it("a top marking holds no pick", () => {
    const r = heldPicks([pick("r1", "p1", 100, "2231")], new Map([["p1", [block({ partId: "p1" })]]]));
    expect(r.held).toEqual([]);
    expect(r.cover.get("p1")).toBe(100);
  });
});

describe("a job with nothing set has arrays of its own (Phase 85)", () => {
  it("never shares its lists with another BoM's job", async () => {
    const { readJobSpec, carriedJob, EMPTY_JOB } = await import("@/lib/bom/job-spec");
    const a = readJobSpec(null);
    const b = readJobSpec(undefined);
    expect(a.blockedLots).not.toBe(b.blockedLots);
    expect(a.manualOps).not.toBe(b.manualOps);
    expect(a.blockedLots).not.toBe(EMPTY_JOB.blockedLots);
    expect(Object.isFrozen(EMPTY_JOB.blockedLots)).toBe(true);
    expect(carriedJob(a, "A").blockedLots).not.toBe(a.blockedLots);
  });
});
