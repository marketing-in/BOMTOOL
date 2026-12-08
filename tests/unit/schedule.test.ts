import { describe, expect, it } from "vitest";
import { clashes, jobSpan, jobState, lineFreeAt, lineLoad, placeJobs, type SchedJob } from "@/lib/ops/schedule";
import { workingDaysBetween } from "@/lib/ops/work-calendar";

const ist = (s: string) => new Date(`${s}+05:30`);
const SUN_OFF = { offDays: [0] };
// Tuesday 8 Dec 2026, mid-morning at the plant.
const NOW = ist("2026-12-08T10:00:00");
const job = (o: Partial<SchedJob> & { id: string }): SchedJob => ({ number: `WO-${o.id}`, status: "PLANNED", lineId: "l1", start: null, end: null, startedAt: null, ...o });

describe("what a work order is on the schedule today", () => {
  it("keeps a running job on its line after its planned end", () => {
    const j = job({ id: "1", status: "IN_PROGRESS", start: ist("2026-10-18T06:00:00"), end: ist("2026-10-22T06:00:00"), startedAt: ist("2026-11-14T07:00:00") });
    expect(jobState(j, NOW)).toBe("overrun");
    const span = jobSpan(j, NOW)!;
    expect(span.from).toEqual(ist("2026-11-14T07:00:00"));
    // It reaches to the end of today, so it is on the timeline whatever window is shown.
    expect(span.to).toEqual(ist("2026-12-09T00:00:00"));
  });

  it("calls a job whose day passed without it starting late, and gives it no bar", () => {
    const j = job({ id: "2", status: "KITTING", start: ist("2026-10-23T06:00:00"), end: ist("2026-10-25T06:00:00") });
    expect(jobState(j, NOW)).toBe("late");
    expect(jobSpan(j, NOW)).toBeNull();
  });

  it("leaves a plan for earlier today standing", () => {
    const j = job({ id: "3", start: ist("2026-12-08T00:00:00"), end: ist("2026-12-08T08:00:00") });
    expect(jobState(j, NOW)).toBe("planned");
  });

  it("needs both a line and a start to be scheduled", () => {
    expect(jobState(job({ id: "4", lineId: null, start: ist("2026-12-09T00:00:00") }), NOW)).toBe("unscheduled");
    expect(jobState(job({ id: "5", start: null }), NOW)).toBe("unscheduled");
    expect(jobState(job({ id: "6", start: ist("2026-12-09T00:00:00"), end: ist("2026-12-10T00:00:00") }), NOW)).toBe("planned");
  });

  it("draws a running job inside its plan to its planned end", () => {
    const j = job({ id: "7", status: "IN_PROGRESS", start: ist("2026-12-07T00:00:00"), end: ist("2026-12-10T00:00:00"), startedAt: ist("2026-12-07T06:00:00") });
    expect(jobState(j, NOW)).toBe("running");
    expect(jobSpan(j, NOW)!.to).toEqual(ist("2026-12-10T00:00:00"));
  });
});

describe("placing jobs on lines", () => {
  const lines = [{ id: "l1", shiftsPerDay: 2 }, { id: "l2", shiftsPerDay: 1 }];

  it("frees a line after what it runs and has planned, on a working day", () => {
    const jobs = [
      job({ id: "a", status: "IN_PROGRESS", start: ist("2026-12-07T00:00:00"), end: ist("2026-12-10T00:00:00"), startedAt: ist("2026-12-07T00:00:00") }),
      job({ id: "b", start: ist("2026-12-10T00:00:00"), end: ist("2026-12-13T00:00:00") }),
      job({ id: "late", start: ist("2026-10-01T00:00:00"), end: ist("2026-10-02T00:00:00") }),
    ];
    // Planned up to midnight into Sunday: free from Monday.
    expect(lineFreeAt("l1", jobs, NOW, SUN_OFF)).toEqual(ist("2026-12-14T00:00:00"));
    // Another line is free now.
    expect(lineFreeAt("l2", jobs, NOW, SUN_OFF)).toEqual(NOW);
  });

  it("puts jobs one after another, earliest due first, each for its own hours", () => {
    const placed = placeJobs(
      [
        { id: "x", number: "WO-2", lineId: "l1", hours: 15, due: ist("2026-12-20T00:00:00") },
        { id: "y", number: "WO-1", lineId: "l1", hours: 30, due: ist("2026-12-12T00:00:00") },
        { id: "z", number: "WO-3", lineId: "l2", hours: 7.5 },
      ],
      [],
      lines,
      ist("2026-12-11T00:00:00"),
      7.5,
      SUN_OFF,
    );
    const at = (id: string) => placed.find((p) => p.id === id)!;
    // y is due first: Friday and Saturday (30 h at 15 h a day).
    expect(at("y").start).toEqual(ist("2026-12-11T00:00:00"));
    expect(at("y").end).toEqual(ist("2026-12-13T00:00:00"));
    // x follows — after Sunday.
    expect(at("x").start).toEqual(ist("2026-12-14T00:00:00"));
    expect(at("x").end).toEqual(ist("2026-12-15T00:00:00"));
    // The other line is its own queue: one shift a day, so 7.5 h is a whole day.
    expect(at("z").start).toEqual(ist("2026-12-11T00:00:00"));
    expect(at("z").end).toEqual(ist("2026-12-12T00:00:00"));
  });

  it("places behind jobs that stay, and ignores the old plan of a job it moves", () => {
    const fixed = [
      job({ id: "stay", start: ist("2026-12-09T00:00:00"), end: ist("2026-12-10T00:00:00") }),
      job({ id: "move", status: "KITTING", start: ist("2026-10-23T00:00:00"), end: ist("2026-10-25T00:00:00") }),
    ];
    const [p] = placeJobs([{ id: "move", number: "WO-move", lineId: "l1", hours: 15 }], fixed, lines, NOW, 7.5, SUN_OFF);
    expect(p.start).toEqual(ist("2026-12-10T00:00:00"));
    expect(p.end).toEqual(ist("2026-12-11T00:00:00"));
  });

  it("skips a job whose line is not one of ours", () => {
    expect(placeJobs([{ id: "q", number: "WO-9", lineId: "gone", hours: 5 }], [], lines, NOW, 7.5, SUN_OFF)).toEqual([]);
  });

  it("names the jobs a span would cross on the same line", () => {
    const jobs = [job({ id: "a", start: ist("2026-12-09T00:00:00"), end: ist("2026-12-11T00:00:00") }), job({ id: "b", lineId: "l2", start: ist("2026-12-09T00:00:00"), end: ist("2026-12-11T00:00:00") })];
    expect(clashes({ from: ist("2026-12-10T00:00:00"), to: ist("2026-12-12T00:00:00") }, "l1", "me", jobs, NOW)).toEqual(["WO-a"]);
    expect(clashes({ from: ist("2026-12-11T00:00:00"), to: ist("2026-12-12T00:00:00") }, "l1", "me", jobs, NOW)).toEqual([]);
  });

  it("measures a line's load in working days, an overrun job holding today", () => {
    const working = (a: Date, b: Date) => workingDaysBetween(a, b, SUN_OFF);
    const from = ist("2026-12-08T00:00:00");
    const to = ist("2026-12-22T00:00:00");
    // 12 working days in the two weeks. Three planned days are a quarter of them.
    expect(lineLoad("l1", [job({ id: "a", start: ist("2026-12-09T00:00:00"), end: ist("2026-12-12T00:00:00") })], from, to, NOW, working)).toBe(25);
    // A job running past its plan holds today.
    const overrun = job({ id: "o", status: "IN_PROGRESS", start: ist("2026-10-18T00:00:00"), end: ist("2026-10-22T00:00:00"), startedAt: ist("2026-11-14T00:00:00") });
    expect(lineLoad("l1", [overrun], from, to, NOW, working)).toBe(8);
    expect(lineLoad("l2", [overrun], from, to, NOW, working)).toBe(0);
  });
});
