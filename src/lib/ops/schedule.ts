/**
 * The line schedule's rules (Phase 81). Pure: the rows come from src/server/schedule.ts.
 *
 * A work order is one of five things on the day you look at it, and the timeline, the lists beside it and the
 * auto-scheduler all go by the same answer:
 *   running      in progress, inside its plan
 *   overrun      in progress, its planned end has passed — it is still on the line, so it is still drawn
 *   planned      not started, planned for today or later
 *   late         not started, planned for a day that has passed — it needs a new date
 *   unscheduled  no line or no start date yet
 */
import { dayStart, finishAfter, nextWorking, type WorkWeek } from "./work-calendar";

export type SchedJob = {
  id: string;
  number: string;
  status: string;
  lineId: string | null;
  start: Date | null;
  end: Date | null;
  startedAt: Date | null;
  due?: Date | null;
};

export type JobState = "running" | "overrun" | "planned" | "late" | "unscheduled";

const DAY = 86_400_000;

export function jobState(j: SchedJob, now: Date): JobState {
  if (j.status === "IN_PROGRESS") return j.end && j.end < now ? "overrun" : "running";
  if (!j.lineId || !j.start) return "unscheduled";
  // A plan for earlier today still stands; one whose whole span is behind us does not.
  const last = j.end ?? new Date(j.start.getTime() + DAY);
  return last < dayStart(now) ? "late" : "planned";
}

/** The bar a job has on the timeline, or null for one that needs a date first. An overrun job reaches to the end of today. */
export function jobSpan(j: SchedJob, now: Date): { from: Date; to: Date; state: JobState } | null {
  const state = jobState(j, now);
  if (state === "late" || state === "unscheduled") return null;
  if (state === "running" || state === "overrun") {
    const from = j.startedAt ?? j.start ?? now;
    const endOfToday = new Date(dayStart(now).getTime() + DAY);
    const to = state === "overrun" || !j.end ? endOfToday : j.end;
    return { from, to, state };
  }
  return { from: j.start!, to: j.end ?? new Date(j.start!.getTime() + DAY), state };
}

/** When a line is next free: after what it is running and what is planned on it from today on, on a working day. */
export function lineFreeAt(lineId: string, jobs: SchedJob[], now: Date, week: WorkWeek): Date {
  let free = now.getTime();
  for (const j of jobs) {
    if (j.lineId !== lineId) continue;
    const span = jobSpan(j, now);
    // An overrun job's end is not known: the line is taken as free now, and the planner sees the job marked late.
    if (span && span.state !== "overrun") free = Math.max(free, span.to.getTime());
  }
  return nextWorking(new Date(free), week);
}

export type Placing = { id: string; lineId: string; hours: number; due?: Date | null; start?: Date | null; number: string };
export type Placed = { id: string; lineId: string; start: Date; end: Date };

/**
 * Puts jobs on their lines one after another from when each line is free: earliest due date first, then the order
 * they were planned in, then their number. Every job starts on a working day and takes its own hours on that line's shifts.
 */
export function placeJobs(
  toPlace: Placing[],
  fixed: SchedJob[],
  lines: { id: string; shiftsPerDay: number }[],
  now: Date,
  hoursPerShift: number,
  week: WorkWeek,
): Placed[] {
  const shifts = new Map(lines.map((l) => [l.id, l.shiftsPerDay]));
  const moving = new Set(toPlace.map((p) => p.id));
  const stay = fixed.filter((j) => !moving.has(j.id));
  const free = new Map<string, Date>();
  const far = Number.MAX_SAFE_INTEGER;
  const order = [...toPlace].sort(
    (a, b) => (a.due?.getTime() ?? far) - (b.due?.getTime() ?? far) || (a.start?.getTime() ?? far) - (b.start?.getTime() ?? far) || a.number.localeCompare(b.number, "en", { numeric: true }),
  );
  const out: Placed[] = [];
  for (const p of order) {
    if (!shifts.has(p.lineId)) continue;
    const start = nextWorking(free.get(p.lineId) ?? lineFreeAt(p.lineId, stay, now, week), week);
    const end = finishAfter(start, p.hours, shifts.get(p.lineId)!, hoursPerShift, week);
    free.set(p.lineId, end);
    out.push({ id: p.id, lineId: p.lineId, start, end });
  }
  return out;
}

/** Other jobs on the same line whose bars cross a span (the planner is told; nothing is moved for them). */
export function clashes(span: { from: Date; to: Date }, lineId: string, selfId: string, jobs: SchedJob[], now: Date): string[] {
  return jobs
    .filter((j) => j.id !== selfId && j.lineId === lineId)
    .filter((j) => {
      const s = jobSpan(j, now);
      return !!s && s.from < span.to && span.from < s.to;
    })
    .map((j) => j.number);
}

/** The share of a window's working hours a line's jobs take, 0–100. */
export function lineLoad(lineId: string, jobs: SchedJob[], from: Date, to: Date, now: Date, working: (a: Date, b: Date) => number): number {
  const all = working(from, to);
  if (all <= 0) return 0;
  let used = 0;
  for (const j of jobs) {
    if (j.lineId !== lineId) continue;
    const s = jobSpan(j, now);
    if (!s) continue;
    const a = new Date(Math.max(s.from.getTime(), from.getTime()));
    const b = new Date(Math.min(s.to.getTime(), to.getTime()));
    if (b > a) used += working(a, b);
  }
  return Math.min(100, Math.round((used / all) * 100));
}
