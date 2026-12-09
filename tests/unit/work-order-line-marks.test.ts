import { describe, expect, it } from "vitest";
import { fitLevel, lineFits, markVerdicts, type JobNeeds, type LineCapability } from "@/lib/ops/planning";

/**
 * How the work order page shows a line for a leaded (Non-RoHS) or IPC class 3 job (fix workbook RC-12, review of
 * Block 8): a line nobody marked is "not confirmed" — amber, with the way to mark it — and red is kept for a line
 * marked "no" and for a machine limit. The split follows the marks' own verdicts, never the wording of a reason.
 * The lines and the job here are made up.
 */

const JOB: JobNeeds = { smallestChip: "0603", finestPitchMm: 0.5, hasBga: false, boardMm: [100, 80], doubleSided: false, hasTht: false, smdLines: 20 };
const CAP: LineCapability = { minChip: "0402", minPitchMm: 0.4, bga: true, maxBoardMm: [400, 300] };

const shown = (type: string, cap: LineCapability, job: JobNeeds) => fitLevel(lineFits(type, cap, job), markVerdicts(type, cap, job));

describe("which line can build it: a line nobody marked", () => {
  it("is amber, not a refusal, when the mark is the only thing in the way", () => {
    const r = shown("SMT", CAP, { ...JOB, leaded: true });
    // Still not offered: nothing is planned on a line nobody confirmed.
    expect(lineFits("SMT", CAP, { ...JOB, leaded: true }).ok).toBe(false);
    expect(r.level).toBe("amber");
    expect(r.hard).toEqual([]);
    expect(r.unset).toHaveLength(1);
    expect(r.unset[0]).toMatch(/not confirmed/);
  });

  it("is amber for each mark nobody set: leaded and class 3", () => {
    const r = shown("MIXED", CAP, { ...JOB, leaded: true, class3: true });
    expect(r.level).toBe("amber");
    expect(r.hard).toEqual([]);
    expect(r.unset).toHaveLength(2);
  });

  it("is red when the line is marked 'no'", () => {
    const r = shown("SMT", { ...CAP, leaded: false }, { ...JOB, leaded: true });
    expect(r.level).toBe("red");
    expect(r.hard).toHaveLength(1);
    expect(r.unset).toEqual([]);
  });

  it("is red for a machine limit, with the unset mark said beneath it in amber", () => {
    const r = shown("SMT", { ...CAP, maxBoardMm: [90, 60] }, { ...JOB, class3: true });
    expect(r.level).toBe("red");
    expect(r.hard).toHaveLength(1);
    expect(r.hard[0]).toMatch(/board/);
    expect(r.unset).toHaveLength(1);
  });

  it("one mark 'no' and one not set: red, and each is said in its own colour", () => {
    const r = shown("SMT", { ...CAP, ipcClass3: false }, { ...JOB, leaded: true, class3: true });
    expect(r.level).toBe("red");
    expect(r.hard).toHaveLength(1);
    expect(r.unset).toHaveLength(1);
    // Every reason of the line is shown once, in one list or the other.
    expect([...r.hard, ...r.unset].sort()).toEqual([...lineFits("SMT", { ...CAP, ipcClass3: false }, { ...JOB, leaded: true, class3: true }).reasons].sort());
  });

  it("is green when the line is marked for what the job asks, and when the job asks nothing", () => {
    expect(shown("SMT", { ...CAP, leaded: true, ipcClass3: true }, { ...JOB, leaded: true, class3: true })).toEqual({ level: "green", hard: [], unset: [] });
    expect(shown("SMT", CAP, JOB)).toEqual({ level: "green", hard: [], unset: [] });
    // A box-build line solders nothing: it is not asked.
    expect(shown("BOX_BUILD", {}, { ...JOB, leaded: true, class3: true }).level).toBe("green");
  });
});
