import "server-only";
import { db } from "@/lib/db";
import { ASSEMBLY } from "@/data/assembly";
import { lineTimeFor } from "@/server/line-time";
import { effectiveCapability, lineMayTake, lineToSchedule, scheduleRefusal } from "@/lib/ops/machines";
import { jobInEffect, readJobSpec } from "@/lib/bom/job-spec";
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
 * The lot's hours on a line, and the line the line fit would use. From the BoM's own estimate at the work order's own
 * quantity (review finding 67) — the hours step 4 dates the line by (src/lib/ops/line-time.ts), so the schedule and the
 * line fit give one finish; a BoM that cannot be estimated yet counts as one working day.
 *
 * `hours` is the lot's work; `lineHours` is the lot on the line's clock — its stages each on their own line's shifts
 * (review finding 65) — and is what dates the job on the line's shifts.
 *
 * A leaded or IPC class 3 job goes only on a line marked "yes" for it (Phase 85; lineMayTake in
 * src/lib/ops/machines.ts, the rule step 4 shows): `bestLineId` is never a line that is not confirmed or is marked
 * "no" — then it is null and `why` says so — and `refused` is why the line asked about (`lineId`) may not take the job.
 */
export async function lotOnLine(revisionId: string, qty: number, lineId: string | null): Promise<{ hours: number; lineHours: number; bestLineId: string | null; estimated: boolean; why: string | null; refused: string | null }> {
  const t = await lineTimeFor(revisionId, qty, undefined, true).catch(() => null);
  // No estimate, so no line check: the marks are still asked of the line, as if it soldered the board.
  if (!t) {
    const day = hoursADay(2, HOURS_PER_SHIFT);
    return { hours: day, lineHours: day, bestLineId: null, estimated: false, why: null, refused: lineId ? await refusalWithoutEstimate(revisionId, lineId) : null };
  }
  const offer = lineToSchedule(t.plant, t.lines);
  // With no line to put it on, the hours are still the estimate on the first SMT line — for the hours only.
  const forHours = lineId ?? offer.lineId ?? t.lines.find((l) => l.type === "SMT" || l.type === "MIXED")?.id;
  const lot = t.lots.find((x) => x.lineId === forHours);
  const hours = Math.max(0.5, lot?.hours ?? t.capacity.totalHours);
  const lineHours = Math.max(0.5, lot?.dateHours ?? hours);
  // The estimate is of the work order's own quantity: `estimated` says the hours are the BoM's estimate, not a guess.
  return { hours, lineHours, bestLineId: offer.lineId, estimated: t.qty === Math.max(1, Math.round(qty)), why: offer.why, refused: lineId ? scheduleRefusal(t.plant, lineId) : null };
}

/**
 * Why this BoM's job may not be put on this line, or null when it may. For any write of a work order's line that does
 * not go through scheduleJob — a line given when the work order is made, or kept with no date.
 */
export async function lineRefusal(revisionId: string, qty: number, lineId: string): Promise<string | null> {
  return (await lotOnLine(revisionId, qty, lineId)).refused;
}

/** The same rule where the BoM has no estimate to read the board from: what the job asks against the line's marks. */
async function refusalWithoutEstimate(revisionId: string, lineId: string): Promise<string | null> {
  const rev = await db.bomRevision.findUnique({ where: { id: revisionId }, select: { pack: true, bom: { select: { project: { select: { boardSpec: true } } } } } });
  if (!rev) return null;
  const job = jobInEffect(readJobSpec(rev.pack), (rev.bom.project.boardSpec as { ipcClass?: unknown } | null)?.ipcClass);
  if (!job.leaded && !job.class3) return null;
  const line = await db.line.findUnique({ where: { id: lineId }, include: { machines: true } });
  if (!line) return null;
  const take = lineMayTake(line.type, effectiveCapability(line), { leaded: job.leaded, class3: job.class3 }, null);
  return take.answer === "yes" ? null : `${line.code} is ${take.reasons.join("; ")}`;
}

export type Scheduled = { lineCode: string; start: Date; end: Date; hours: number; moved: boolean; clashes: string[]; estimated: boolean };

/**
 * Puts one work order on a line from a start date. The end comes from the lot's hours on that line (or from `days`
 * working days when the planner gives a number); a start on a holiday moves to the next working day.
 *
 * A leaded or class 3 job is not put on a line that is not marked "yes" for it: the answer is the reason, and the way
 * out is to mark the line. A job already running on that line is only given new dates.
 */
export async function scheduleJob(id: string, input: { lineId: string; start: Date; days?: number | null }, week: WorkWeek, now = new Date()): Promise<Scheduled | { error: string }> {
  if (Number.isNaN(input.start.getTime())) return { error: "Pick a start date." };
  const [wo, line] = await Promise.all([
    db.workOrder.findUnique({ where: { id }, select: { id: true, status: true, lineId: true, buildQty: true, bomRevisionId: true } }),
    db.line.findUnique({ where: { id: input.lineId }, select: { id: true, code: true, shiftsPerDay: true, active: true } }),
  ]);
  if (!wo) return { error: "That work order is gone." };
  if (wo.status === "DONE" || wo.status === "CANCELLED") return { error: "A finished work order is not scheduled again." };
  if (!line || !line.active) return { error: "Pick one of our lines." };
  if (wo.status !== "IN_PROGRESS" && input.start < dayStart(now)) return { error: "That day has passed — pick today or a later day." };
  const start = nextWorking(input.start, week);
  const lot = await lotOnLine(wo.bomRevisionId, wo.buildQty, line.id);
  const runningThere = wo.status === "IN_PROGRESS" && wo.lineId === line.id;
  if (lot.refused && !runningThere) return { error: `${lot.refused}. The job is not planned there.` };
  const days = input.days && Number.isFinite(input.days) && input.days > 0 ? Math.min(365, input.days) : null;
  const hours = days ? days * hoursADay(line.shiftsPerDay, HOURS_PER_SHIFT) : lot.hours;
  const end = finishAfter(start, days ? hours : lot.lineHours, line.shiftsPerDay, HOURS_PER_SHIFT, week);
  await db.workOrder.update({ where: { id }, data: { lineId: line.id, plannedStart: start, plannedEnd: end } });
  const others = await openJobs();
  return { lineCode: line.code, start, end, hours, moved: isHoliday(input.start, week), clashes: clashes({ from: start, to: end }, line.id, id, others, now), estimated: !days && lot.estimated };
}

/**
 * Puts work orders that need a date — late or not scheduled — on their lines, one after another from when each line
 * is free. A job with no line goes to the line its BoM's line fit picks. `ids` limits it to those work orders.
 *
 * A work order is left out, with the reason, when its line — the one it has, or the one the line fit would pick — is
 * not marked "yes" for a leaded or class 3 job. `held` gives each one with its reason; `skipped` is the same as text
 * ("WO-12 (no line is confirmed for leaded solder — mark one on Factory → Lines & machines)").
 */
export async function autoSchedule(week: WorkWeek, ids?: string[], now = new Date()): Promise<{ placed: { number: string; lineCode: string; start: Date; end: Date }[]; skipped: string[]; held: { number: string; why: string | null }[] }> {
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
  const held: { number: string; why: string | null }[] = [];
  for (const w of want) {
    const known = w.lineId && lines.some((l) => l.id === w.lineId) ? w.lineId : null;
    const lot = await lotOnLine(w.bomRevisionId, w.buildQty, known);
    // The line it already has is asked the same question as one picked for it.
    if (known && lot.refused) {
      held.push({ number: w.number, why: lot.refused });
      continue;
    }
    const lineId = known ?? lot.bestLineId;
    if (!lineId) {
      held.push({ number: w.number, why: lot.why });
      continue;
    }
    toPlace.push({ id: w.id, number: w.number, lineId, hours: lot.lineHours, due: w.dueDate, start: w.plannedStart });
  }
  const placed = placeJobs(toPlace, jobs, lines, now, HOURS_PER_SHIFT, week);
  await db.$transaction(placed.map((p) => db.workOrder.update({ where: { id: p.id }, data: { lineId: p.lineId, plannedStart: p.start, plannedEnd: p.end } })));
  const code = new Map(lines.map((l) => [l.id, l.code]));
  const number = new Map(rows.map((w) => [w.id, w.number]));
  return { placed: placed.map((p) => ({ number: number.get(p.id) ?? "", lineCode: code.get(p.lineId) ?? "", start: p.start, end: p.end })), skipped: held.map((h) => (h.why ? `${h.number} (${h.why})` : h.number)), held };
}

/**
 * What "Next free slot" and "Schedule all" say of the work orders they left off the schedule: a sentence each, with
 * its reason — "WO-12 is not scheduled: no line is confirmed for leaded solder — mark one on Factory → Lines &
 * machines." A work order no line could be found for at all is told to pick one. Empty when none was left off.
 */
export function heldSentences(held: { number: string; why: string | null }[]): string {
  return held.map((h) => `${h.number} is not scheduled: ${h.why ?? "no line could be chosen for it — pick one on the work order"}.`).join(" ");
}

/**
 * Takes a work order off the schedule — no dates — keeping the line given, or none. A line is asked the one rule as a
 * scheduled one is (lineRefusal): a leaded or IPC class 3 job keeps only a line marked "yes" for it; a job already
 * running on that line keeps it. Refused, nothing is written and the answer says why.
 */
export async function unscheduleJob(id: string, lineId: string | null): Promise<{ ok: true } | { error: string }> {
  const wo = await db.workOrder.findUnique({ where: { id }, select: { id: true, status: true, lineId: true, buildQty: true, bomRevisionId: true } });
  if (!wo) return { error: "That work order is gone." };
  if (lineId && !(wo.status === "IN_PROGRESS" && wo.lineId === lineId)) {
    const why = await lineRefusal(wo.bomRevisionId, wo.buildQty, lineId);
    if (why) return { error: `${why}. The work order is not put on it.` };
  }
  await db.workOrder.update({ where: { id }, data: { lineId, plannedStart: null, plannedEnd: null } });
  return { ok: true };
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
  await db.workOrder.update({ where: { id }, data: { plannedStart: wo.plannedStart && wo.plannedStart < now ? wo.plannedStart : now, plannedEnd: finishAfter(now, lot.lineHours, wo.line.shiftsPerDay, HOURS_PER_SHIFT, week) } });
}
