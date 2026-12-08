import "server-only";
import { db } from "@/lib/db";
import { ASSEMBLY } from "@/data/assembly";
import { lineTimeFor } from "@/server/line-time";
import { clashes, jobState, placeJobs, type Placing, type SchedJob } from "@/lib/ops/schedule";
import { dayStart, finishAfter, hoursADay, isHoliday, nextWorking, type WorkWeek } from "@/lib/ops/work-calendar";

/**
 * Scheduling work orders on our lines (Phase 81): a job's planned end is worked out from the lot's own running time on
 * the line it is put on — the same estimate the BoM's "Line possible" step shows — on the plant's working days, not
 * typed in as a number of days.
 */

export const HOURS_PER_SHIFT = ASSEMBLY.shift.hours * ASSEMBLY.shift.productive;

const OPEN = ["PLANNED", "KITTING", "READY", "IN_PROGRESS", "ON_HOLD"] as const;

const asJob = (w: { id: string; number: string; status: string; lineId: string | null; plannedStart: Date | null; plannedEnd: Date | null; startedAt: Date | null; dueDate: Date | null }): SchedJob => ({
  id: w.id,
  number: w.number,
  status: w.status,
  lineId: w.lineId,
  start: w.plannedStart,
  end: w.plannedEnd,
  startedAt: w.startedAt,
  due: w.dueDate,
});

/** Every open work order as the schedule's rules see it. */
export async function openJobs(): Promise<SchedJob[]> {
  const rows = await db.workOrder.findMany({
    where: { status: { in: [...OPEN] } },
    select: { id: true, number: true, status: true, lineId: true, plannedStart: true, plannedEnd: true, startedAt: true, dueDate: true },
  });
  return rows.map(asJob);
}

/**
 * The lot's hours on a line, and the line the line fit would use. From the BoM's own estimate (the line's measured
 * pace on older jobs when it has some); a BoM that cannot be estimated yet counts as one working day.
 */
export async function lotOnLine(revisionId: string, qty: number, lineId: string | null): Promise<{ hours: number; bestLineId: string | null; estimated: boolean }> {
  const t = await lineTimeFor(revisionId, qty).catch(() => null);
  if (!t) return { hours: hoursADay(2, HOURS_PER_SHIFT), bestLineId: null, estimated: false };
  const best = t.lines.find((l) => l.code === t.plant.use.smt) ?? t.lines.find((l) => l.type === "SMT" || l.type === "MIXED") ?? null;
  const e = t.estimates.find((x) => x.lineId === (lineId ?? best?.id));
  const hours = e ? (e.fromHistory?.totalHours ?? e.totalHours) : t.capacity.totalHours;
  return { hours: Math.max(0.5, hours), bestLineId: best?.id ?? null, estimated: true };
}

export type Scheduled = { lineCode: string; start: Date; end: Date; hours: number; moved: boolean; clashes: string[]; estimated: boolean };

/**
 * Puts one work order on a line from a start date. The end comes from the lot's hours on that line (or from `days`
 * working days when the planner gives a number); a start on a holiday moves to the next working day.
 */
export async function scheduleJob(id: string, input: { lineId: string; start: Date; days?: number | null }, week: WorkWeek, now = new Date()): Promise<Scheduled | { error: string }> {
  if (Number.isNaN(input.start.getTime())) return { error: "Pick a start date." };
  const [wo, line] = await Promise.all([
    db.workOrder.findUnique({ where: { id }, select: { id: true, status: true, buildQty: true, bomRevisionId: true } }),
    db.line.findUnique({ where: { id: input.lineId }, select: { id: true, code: true, shiftsPerDay: true, active: true } }),
  ]);
  if (!wo) return { error: "That work order is gone." };
  if (wo.status === "DONE" || wo.status === "CANCELLED") return { error: "A finished work order is not scheduled again." };
  if (!line || !line.active) return { error: "Pick one of our lines." };
  if (wo.status !== "IN_PROGRESS" && input.start < dayStart(now)) return { error: "That day has passed — pick today or a later day." };
  const start = nextWorking(input.start, week);
  const lot = await lotOnLine(wo.bomRevisionId, wo.buildQty, line.id);
  const days = input.days && Number.isFinite(input.days) && input.days > 0 ? Math.min(365, input.days) : null;
  const hours = days ? days * hoursADay(line.shiftsPerDay, HOURS_PER_SHIFT) : lot.hours;
  const end = finishAfter(start, hours, line.shiftsPerDay, HOURS_PER_SHIFT, week);
  await db.workOrder.update({ where: { id }, data: { lineId: line.id, plannedStart: start, plannedEnd: end } });
  const others = await openJobs();
  return { lineCode: line.code, start, end, hours, moved: isHoliday(input.start, week), clashes: clashes({ from: start, to: end }, line.id, id, others, now), estimated: !days && lot.estimated };
}

/**
 * Puts work orders that need a date — late or not scheduled — on their lines, one after another from when each line
 * is free. A job with no line goes to the line its BoM's line fit picks. `ids` limits it to those work orders.
 */
export async function autoSchedule(week: WorkWeek, ids?: string[], now = new Date()): Promise<{ placed: { number: string; lineCode: string; start: Date; end: Date }[]; skipped: string[] }> {
  const [rows, lines] = await Promise.all([
    db.workOrder.findMany({
      where: { status: { in: [...OPEN] } },
      select: { id: true, number: true, status: true, lineId: true, plannedStart: true, plannedEnd: true, startedAt: true, dueDate: true, buildQty: true, bomRevisionId: true },
    }),
    db.line.findMany({ where: { active: true }, select: { id: true, code: true, shiftsPerDay: true } }),
  ]);
  const jobs = rows.map(asJob);
  const want = rows.filter((w) => {
    if (w.status === "IN_PROGRESS") return false;
    const state = jobState(asJob(w), now);
    return ids ? ids.includes(w.id) : state === "late" || state === "unscheduled";
  });
  const toPlace: Placing[] = [];
  const skipped: string[] = [];
  for (const w of want) {
    const known = w.lineId && lines.some((l) => l.id === w.lineId) ? w.lineId : null;
    const lot = await lotOnLine(w.bomRevisionId, w.buildQty, known);
    const lineId = known ?? lot.bestLineId;
    if (!lineId) {
      skipped.push(w.number);
      continue;
    }
    toPlace.push({ id: w.id, number: w.number, lineId, hours: lot.hours, due: w.dueDate, start: w.plannedStart });
  }
  const placed = placeJobs(toPlace, jobs, lines, now, HOURS_PER_SHIFT, week);
  await db.$transaction(placed.map((p) => db.workOrder.update({ where: { id: p.id }, data: { lineId: p.lineId, plannedStart: p.start, plannedEnd: p.end } })));
  const code = new Map(lines.map((l) => [l.id, l.code]));
  const number = new Map(rows.map((w) => [w.id, w.number]));
  return { placed: placed.map((p) => ({ number: number.get(p.id) ?? "", lineCode: code.get(p.lineId) ?? "", start: p.start, end: p.end })), skipped };
}

/**
 * A job that starts: when it starts later than planned (or had no plan), its planned end is worked out again from
 * now, so the schedule shows when the line is really free.
 */
export async function replanOnStart(id: string, week: WorkWeek, now = new Date()): Promise<void> {
  const wo = await db.workOrder.findUnique({ where: { id }, select: { lineId: true, plannedStart: true, plannedEnd: true, buildQty: true, bomRevisionId: true, line: { select: { shiftsPerDay: true } } } });
  if (!wo?.lineId || !wo.line) return;
  const onPlan = wo.plannedStart && wo.plannedEnd && Math.abs(wo.plannedStart.getTime() - now.getTime()) < 4 * 3_600_000;
  if (onPlan) return;
  const lot = await lotOnLine(wo.bomRevisionId, wo.buildQty, wo.lineId);
  await db.workOrder.update({ where: { id }, data: { plannedStart: wo.plannedStart && wo.plannedStart < now ? wo.plannedStart : now, plannedEnd: finishAfter(now, lot.hours, wo.line.shiftsPerDay, HOURS_PER_SHIFT, week) } });
}
