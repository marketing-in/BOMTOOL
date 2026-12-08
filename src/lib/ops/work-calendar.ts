/**
 * The plant's working week (Phase 81): which weekdays are holidays, and so when a number of line hours started at a
 * given moment is really done. Sunday is a holiday unless the planner unticks it. Pure.
 *
 * A line works `shiftsPerDay × hoursPerShift` hours on a working day — spread over that day, as the running-time
 * estimate already does (src/lib/ops/line-time.ts) — and none on a holiday. Days are the plant's own: India Standard
 * Time, whatever clock the server keeps.
 */

/** Weekdays that are holidays: 0 Sunday … 6 Saturday. */
export type WorkWeek = { offDays: number[] };

export const DEFAULT_WEEK: WorkWeek = { offDays: [0] };
export const WEEK_COOKIE = "ems-week-off";
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** India Standard Time is UTC+5:30 the year round. */
const IST = 5.5 * HOUR;

/** A week from what the cookie holds ("0", "0,6", "none"); anything else is the default. A week needs a working day. */
export function parseWeek(value: string | null | undefined): WorkWeek {
  if (value == null || value === "") return DEFAULT_WEEK;
  if (value === "none") return { offDays: [] };
  const days = [...new Set(value.split(",").map((s) => Number(s.trim())))].filter((n) => Number.isInteger(n) && n >= 0 && n <= 6).sort((a, b) => a - b);
  if (!days.length || days.length > 6) return DEFAULT_WEEK;
  return { offDays: days };
}

export const weekValue = (week: WorkWeek) => (week.offDays.length ? [...week.offDays].sort((a, b) => a - b).join(",") : "none");

/** "Sunday off", "Saturday and Sunday off", "No weekly holiday". */
export function weekLabel(week: WorkWeek): string {
  if (!week.offDays.length) return "No weekly holiday";
  const names = [...week.offDays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY_NAMES[d]);
  return `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]} off`;
}

/** The plant's weekday of a moment (0 Sunday … 6 Saturday). */
export const weekdayOf = (at: Date) => new Date(at.getTime() + IST).getUTCDay();

/** Midnight, plant time, of the day a moment falls on. */
export const dayStart = (at: Date) => new Date(Math.floor((at.getTime() + IST) / DAY) * DAY - IST);

export const isHoliday = (at: Date, week: WorkWeek) => week.offDays.includes(weekdayOf(at));

/** The moment itself on a working day; on a holiday, the start of the next working day. */
export function nextWorking(from: Date, week: WorkWeek): Date {
  let at = from;
  for (let i = 0; i < 7 && isHoliday(at, week); i++) at = new Date(dayStart(at).getTime() + DAY);
  return at;
}

/** Hours a line works on a working day. */
export const hoursADay = (shiftsPerDay: number, hoursPerShift: number) => Math.min(24, Math.max(1, shiftsPerDay) * Math.max(0.5, hoursPerShift));

/**
 * When `hours` of work on a line, started at `from`, is done: the line's hours of each working day are used up day by
 * day, holidays give none. A start on a holiday begins with the next working day.
 */
export function finishAfter(from: Date, hours: number, shiftsPerDay: number, hoursPerShift: number, week: WorkWeek): Date {
  const perDay = hoursADay(shiftsPerDay, hoursPerShift);
  let at = nextWorking(from, week);
  let left = Math.max(0, hours);
  // A year of days is far beyond any lot; the bound only keeps a bad number from looping.
  for (let i = 0; i < 400 && left > 1e-9; i++) {
    const end = dayStart(at).getTime() + DAY;
    // Work is spread over the day: what is left of today holds that share of the day's hours.
    const today = ((end - at.getTime()) / DAY) * perDay;
    if (left <= today) return new Date(at.getTime() + (left / perDay) * DAY);
    left -= today;
    at = nextWorking(new Date(end), week);
  }
  return at;
}

/** Working days, counted in days of the calendar, in a span: 2.5 means two and a half days of the plant running. */
export function workingDaysBetween(from: Date, to: Date, week: WorkWeek): number {
  let days = 0;
  let at = from;
  for (let i = 0; i < 800 && at < to; i++) {
    const end = Math.min(to.getTime(), dayStart(at).getTime() + DAY);
    if (!isHoliday(at, week)) days += (end - at.getTime()) / DAY;
    at = new Date(end);
  }
  return days;
}

/** Days of the calendar that a number of working days takes on this week, on average (6 working days fill a week of 7). */
export const calendarDays = (workingDays: number, week: WorkWeek) => (workingDays * 7) / Math.max(1, 7 - week.offDays.length);
