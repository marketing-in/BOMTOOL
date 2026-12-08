import { describe, expect, it } from "vitest";
import { DEFAULT_WEEK, calendarDays, dayStart, finishAfter, isHoliday, nextWorking, parseWeek, weekLabel, weekValue, weekdayOf, workingDaysBetween } from "@/lib/ops/work-calendar";
import { lineNow } from "@/lib/ops/line-time";

// The plant's days are India time. 13 Dec 2026 is a Sunday.
const ist = (s: string) => new Date(`${s}+05:30`);
const SUN_OFF = { offDays: [0] };
const WEEKEND_OFF = { offDays: [0, 6] };
const NONE = { offDays: [] };

describe("the plant's working week", () => {
  it("reads the cookie, and falls back to Sunday off", () => {
    expect(parseWeek(undefined)).toEqual(DEFAULT_WEEK);
    expect(parseWeek("0,6")).toEqual({ offDays: [0, 6] });
    expect(parseWeek("6, 0, 6")).toEqual({ offDays: [0, 6] });
    expect(parseWeek("none")).toEqual({ offDays: [] });
    expect(parseWeek("banana")).toEqual(DEFAULT_WEEK);
    // A week needs a working day.
    expect(parseWeek("0,1,2,3,4,5,6")).toEqual(DEFAULT_WEEK);
    expect(weekValue({ offDays: [6, 0] })).toBe("0,6");
    expect(weekValue(NONE)).toBe("none");
  });

  it("names the week", () => {
    expect(weekLabel(SUN_OFF)).toBe("Sunday off");
    expect(weekLabel(WEEKEND_OFF)).toBe("Saturday and Sunday off");
    expect(weekLabel(NONE)).toBe("No weekly holiday");
  });

  it("takes its days from India time, whatever the server's clock", () => {
    // 20:00 UTC on Saturday is already Sunday at the plant.
    expect(weekdayOf(new Date("2026-12-12T20:00:00Z"))).toBe(0);
    expect(dayStart(new Date("2026-12-12T20:00:00Z")).toISOString()).toBe("2026-12-12T18:30:00.000Z");
    expect(isHoliday(ist("2026-12-13T10:00:00"), SUN_OFF)).toBe(true);
    expect(isHoliday(ist("2026-12-12T23:59:00"), SUN_OFF)).toBe(false);
  });

  it("moves a start on a holiday to the next working day", () => {
    expect(nextWorking(ist("2026-12-13T10:00:00"), SUN_OFF)).toEqual(ist("2026-12-14T00:00:00"));
    expect(nextWorking(ist("2026-12-12T10:00:00"), WEEKEND_OFF)).toEqual(ist("2026-12-14T00:00:00"));
    expect(nextWorking(ist("2026-12-11T10:00:00"), SUN_OFF)).toEqual(ist("2026-12-11T10:00:00"));
  });

  it("spreads a line's hours over working days and gives none on a holiday", () => {
    // Two 7.5 h shifts: 15 line hours a working day.
    const friday = ist("2026-12-11T00:00:00");
    // 15 h is one whole working day.
    expect(finishAfter(friday, 15, 2, 7.5, SUN_OFF)).toEqual(ist("2026-12-12T00:00:00"));
    // 45 h is three working days: Friday, Saturday, then Monday — Sunday is skipped.
    expect(finishAfter(friday, 45, 2, 7.5, SUN_OFF)).toEqual(ist("2026-12-15T00:00:00"));
    // With no weekly holiday the same lot is done a day sooner.
    expect(finishAfter(friday, 45, 2, 7.5, NONE)).toEqual(ist("2026-12-14T00:00:00"));
    // With Saturday off too, a day later.
    expect(finishAfter(friday, 45, 2, 7.5, WEEKEND_OFF)).toEqual(ist("2026-12-16T00:00:00"));
    // Half a day's hours from noon ends at midnight.
    expect(finishAfter(ist("2026-12-11T12:00:00"), 7.5, 2, 7.5, SUN_OFF)).toEqual(ist("2026-12-12T00:00:00"));
    // Nothing to do is done at once — on a working day.
    expect(finishAfter(ist("2026-12-13T09:00:00"), 0, 2, 7.5, SUN_OFF)).toEqual(ist("2026-12-14T00:00:00"));
  });

  it("never finishes a lot on a holiday", () => {
    for (let h = 1; h <= 200; h += 7) {
      const end = finishAfter(ist("2026-12-10T08:00:00"), h, 2, 7.5, WEEKEND_OFF);
      // An end at midnight belongs to the day that has just closed.
      expect(isHoliday(new Date(end.getTime() - 1), WEEKEND_OFF)).toBe(false);
    }
  });

  it("counts working days in a span", () => {
    expect(workingDaysBetween(ist("2026-12-11T00:00:00"), ist("2026-12-15T00:00:00"), SUN_OFF)).toBe(3);
    expect(workingDaysBetween(ist("2026-12-11T00:00:00"), ist("2026-12-15T00:00:00"), NONE)).toBe(4);
    expect(workingDaysBetween(ist("2026-12-11T12:00:00"), ist("2026-12-12T00:00:00"), SUN_OFF)).toBe(0.5);
    expect(calendarDays(6, SUN_OFF)).toBe(7);
    expect(calendarDays(5, WEEKEND_OFF)).toBe(7);
  });
});

describe("a line's free time and finish time on the working week", () => {
  const line = { id: "l1", code: "L1", name: "Line 1", type: "SMT", shiftsPerDay: 2, capacityCph: 20000 };

  it("finishes after the holiday, not on it", () => {
    // Free on Saturday noon with 15 h to run: half on Saturday, the rest on Monday.
    const now = ist("2026-12-12T12:00:00");
    const withSunday = lineNow(line, [], 15, now, 7.5, SUN_OFF);
    expect(withSunday.finishAt).toEqual(ist("2026-12-14T12:00:00"));
    const everyDay = lineNow(line, [], 15, now, 7.5, NONE);
    expect(everyDay.finishAt).toEqual(ist("2026-12-13T12:00:00"));
  });

  it("is free only on a working day", () => {
    const n = lineNow(line, [{ id: "w", number: "WO-1", project: "P", lineId: "l1", status: "PLANNED", qty: 10, start: ist("2026-12-12T00:00:00"), end: ist("2026-12-13T06:00:00"), startedAt: null }], 15, ist("2026-12-11T00:00:00"), 7.5, SUN_OFF);
    expect(n.freeAt).toEqual(ist("2026-12-14T00:00:00"));
  });
});
