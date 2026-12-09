/**
 * How long this board takes on each of our lines, against what the lines actually did on older jobs and what they are
 * running now (Part 1, line fit). Pure: the database rows come from src/server/line-time.ts.
 *
 * - Estimate: SMT seconds per side = placements ÷ (line cph × efficiency), never below the shortest cycle — the same
 *   rule the quote uses (src/lib/costing/process.ts) — plus set-up per side and the lot's other stages.
 * - History: a finished work order's line hours are its elapsed hours times the share of the day the line works
 *   (shifts × productive hours ÷ 24). That covers the whole lot (SMT, through-hole, test, packing), so it gives
 *   whole-lot seconds per placement on that line, which re-prices this lot "as the line really ran", set-up included.
 * - Now: what is in progress or queued on each line, when the line is free, and so the earliest this lot can finish —
 *   on working days only: the plant's weekly holidays (src/lib/ops/work-calendar.ts) give no line hours.
 *
 * One rule dates every line (Phase 85, fix workbook D-21): the estimate. The figure from older jobs is shown beside it
 * and moves no date — see `lotHoursOn`.
 *
 * The lot is dated stage by stage (review finding 65): its SMT hours on the SMT line's shifts, then each other stage —
 * through-hole, hand work, test, box build, packing — on its own line's shifts, one after another, as step 7 counts
 * them. Working them all at the SMT line's shifts gave a three-shift SMT line a lot done in half the days step 7 said.
 */

import type { StagePlan } from "@/lib/feasibility/capacity";
import { finishAfter, hoursADay, nextWorking, type WorkWeek } from "./work-calendar";

export type Rates = { smtEfficiency: number; smtMinCycleSec: number; smtSetupHoursPerSide: number; hoursPerShift: number };

/** `actualCph`: the placement rate measured on our floor (all placers together); when known it replaces rated × efficiency. */
export type LineIn = { id: string; code: string; name: string; type: string; shiftsPerDay: number; capacityCph: number | null; actualCph?: number | null };
/**
 * One of the lot's other stages (through-hole, hand work, test, box build, packing), as the capacity plan has it
 * (src/lib/feasibility/capacity.ts): set-up once a lot, hours a board, on its own line's shifts. A board's hours make
 * the stage work at any lot size, a work order's own included.
 */
export type OtherStage = { setupHours: number; hoursPerBoard: number; shiftsPerDay: number };

export type JobIn = {
  qty: number;
  sides: { side: "TOP" | "BOTTOM"; placements: number }[];
  /** The lot's other stages, each on its own line's shifts (`stagesOf`). */
  others?: OtherStage[];
  /** Without `others`: the other stages' hours as one figure, worked on the SMT line's own shifts. */
  otherHours?: number;
};

export type LineEstimate = {
  lineId: string;
  code: string;
  /** Placements an hour the estimate is worked at, and whether the plant measured it or it is the rated speed × efficiency. */
  cph: number | null;
  cphBasis: "measured" | "rated" | null;
  secondsPerBoard: number;
  setupHours: number;
  runHours: number;
  smtHours: number;
  /** The lot's other stages (through-hole, test, box, packing): the same hours whichever SMT line is used. */
  otherHours: number;
  totalHours: number;
  shifts: number;
  /** Working days: SMT on this line's shifts, then each other stage on its own line's shifts. */
  days: number;
  /**
   * The lot on this line's clock: its working days × the hours this line works a day. Dating the lot with it from
   * when this line is free (`finishAfter` on this line's shifts) gives the stage-by-stage finish (`lotDateHours`).
   */
  dateHours: number;
  /** The whole lot at this line's measured whole-lot seconds per placement, when it has history. For comparison only. */
  fromHistory: { secondsPerPlacement: number; totalHours: number; jobs: number } | null;
};

export type HistoryIn = {
  id: string;
  number: string;
  project: string;
  revision: string;
  lineId: string | null;
  lineCode: string | null;
  shiftsPerDay: number;
  qty: number;
  placementsPerBoard: number;
  start: Date;
  end: Date;
  /** "actual" from the start/finish stamps, "planned" when only the plan is on file. */
  basis: "actual" | "planned";
  sameProject: boolean;
};

export type HistoryRow = HistoryIn & { elapsedHours: number; lineHours: number; secondsPerBoard: number; secondsPerPlacement: number | null };

export type QueueIn = { id: string; number: string; project: string; lineId: string | null; status: string; qty: number; start: Date | null; end: Date | null; startedAt: Date | null };
export type LineNow = {
  lineId: string;
  code: string;
  /** `overrun`: the plan has ended but the order is still in progress. */
  running: { number: string; project: string; qty: number; hoursLeft: number; endsAt: Date | null; overrun: boolean } | null;
  queued: { number: string; project: string; status: string; start: Date | null; end: Date | null }[];
  freeAt: Date;
  /** This lot started when the line is free, on the line's own shift pattern. */
  finishAt: Date;
};

const r1 = (n: number) => Math.round(n * 10) / 10;
const HOUR = 3_600_000;

type LineRate = Pick<LineIn, "capacityCph" | "actualCph">;

/**
 * Placements an hour a line really makes: the rate the plant measured on its floor (every placer of the line
 * together — two mounters in one line add up), else the rated speed × the plant's efficiency.
 */
export function effectiveCph(line: LineRate, rates: Pick<Rates, "smtEfficiency">): { cph: number; basis: "measured" | "rated" } | null {
  if (line.actualCph) return { cph: line.actualCph, basis: "measured" };
  return line.capacityCph ? { cph: line.capacityCph * rates.smtEfficiency, basis: "rated" } : null;
}

/**
 * Seconds one side of a board takes on a line: placements ÷ the line's rate, never under the shortest cycle. The one
 * rule for step 4 (every line) and for the shifts of step 7 (the planned line), so a line has one time in both
 * (fix workbook D-19).
 */
export function smtSecondsPerSide(placements: number, line: LineRate, rates: Pick<Rates, "smtEfficiency" | "smtMinCycleSec">): number {
  const rate = effectiveCph(line, rates);
  return rate ? Math.max(rates.smtMinCycleSec, (placements / rate.cph) * 3600) : rates.smtMinCycleSec;
}

/** The other stages of a capacity plan (everything but its SMT passes), as `OtherStage`s that work at any lot size. */
export function stagesOf(plan: { qty: number; stages: Pick<StagePlan, "key" | "setupHours" | "runHours" | "shiftsPerDay">[] }, opts: { smt?: boolean } = {}): OtherStage[] {
  const qty = Math.max(1, plan.qty);
  return plan.stages.filter((s) => opts.smt || !s.key.startsWith("smt-")).map((s) => ({ setupHours: s.setupHours, hoursPerBoard: s.runHours / qty, shiftsPerDay: s.shiftsPerDay }));
}

/**
 * Stages run one after another, each on its own line's shifts, for `qty` boards: their hours, their working days, and
 * those days on the clock of a line working `shiftsPerDay` (the hours that date the stages from that line's free time).
 */
export function stagesOnClock(stages: OtherStage[], qty: number, shiftsPerDay: number, hoursPerShift: number): { hours: number; days: number; dateHours: number } {
  const n = Math.max(1, Math.round(qty));
  let hours = 0;
  let days = 0;
  for (const s of stages) {
    const h = Math.max(0, s.setupHours + n * s.hoursPerBoard);
    hours += h;
    days += h / hoursADay(s.shiftsPerDay, hoursPerShift);
  }
  return { hours, days, dateHours: days * hoursADay(shiftsPerDay, hoursPerShift) };
}

export function estimateOnLine(line: LineIn, job: JobIn, rates: Rates): Omit<LineEstimate, "fromHistory"> {
  const qty = Math.max(1, Math.round(job.qty));
  const sides = job.sides.filter((s) => s.placements > 0);
  const rate = effectiveCph(line, rates);
  const perSide = sides.map((s) => smtSecondsPerSide(s.placements, line, rates));
  const secondsPerBoard = perSide.reduce((a, b) => a + b, 0);
  const setupHours = sides.length * rates.smtSetupHoursPerSide;
  const runHours = (qty * secondsPerBoard) / 3600;
  const smtHours = setupHours + runHours;
  const lineDay = hoursADay(line.shiftsPerDay, rates.hoursPerShift);
  // Each other stage on its own line's shifts; given as one figure, on this line's.
  const other = job.others ? stagesOnClock(job.others, qty, line.shiftsPerDay, rates.hoursPerShift) : { hours: Math.max(0, job.otherHours ?? 0), days: Math.max(0, job.otherHours ?? 0) / lineDay, dateHours: Math.max(0, job.otherHours ?? 0) };
  const totalHours = smtHours + other.hours;
  const shifts = totalHours / rates.hoursPerShift;
  const days = smtHours / lineDay + other.days;
  return { lineId: line.id, code: line.code, cph: rate ? Math.round(rate.cph) : null, cphBasis: rate?.basis ?? null, secondsPerBoard: r1(secondsPerBoard), setupHours: r1(setupHours), runHours: r1(runHours), smtHours: r1(smtHours), otherHours: r1(other.hours), totalHours: r1(totalHours), shifts: r1(shifts), days: r1(days), dateHours: r1(smtHours + other.dateHours) };
}

/**
 * The hours that date this lot on a line: the estimate, on every line (fix workbook D-21).
 *
 * The figure "from older jobs" used to replace it on a line that had a finished work order. That job's elapsed
 * hours cover its whole lot — through-hole, test, packing and the waits between them — and were scaled by this
 * board's placements, so a job with few placements a board re-priced a board with many at several times the
 * estimate; and only the line with history was re-priced. A line with two mounters and three shifts then finished
 * weeks after a line with one mounter and two shifts, free at the same moment. Lines are compared on one rule; the
 * older jobs stay on the screen as what they are, a comparison.
 */
export const lotHoursOn = (e: Pick<LineEstimate, "totalHours">) => e.totalHours;

/**
 * The hours that date this lot from a line's free time on that line's shifts: its stages each on their own line's
 * shifts (`dateHours`). An estimate made without them is dated by its hours.
 */
export const lotDateHours = (e: Pick<LineEstimate, "totalHours"> & Partial<Pick<LineEstimate, "dateHours">>) => e.dateHours ?? e.totalHours;

export type LineOffer = { lineId: string; code: string; /** The line can build the board (fits, or fits with a point to check). */ fits: boolean; hours: number; freeAt: Date; finishAt: Date };

/**
 * Two answers that are not the same question (fix workbook D-20). `planned`: the line the process route puts the
 * job on — the plant's rule (src/lib/ops/route.ts), which the price and the shifts follow. `earliest`: the line that
 * can build it and would finish this lot first, with what the lines are running now. A tie goes to the planned line.
 */
export function chooseLines(offers: LineOffer[], plannedCode: string | null | undefined): { planned: LineOffer | null; earliest: LineOffer | null; same: boolean } {
  const planned = offers.find((o) => o.code === plannedCode) ?? null;
  const earliest = offers.filter((o) => o.fits).sort((a, b) => a.finishAt.getTime() - b.finishAt.getTime() || Number(b.code === plannedCode) - Number(a.code === plannedCode))[0] ?? null;
  return { planned, earliest, same: !!planned && !!earliest && planned.lineId === earliest.lineId };
}

export function historyRow(h: HistoryIn, hoursPerShift: number): HistoryRow {
  const elapsedHours = Math.max(0, (h.end.getTime() - h.start.getTime()) / HOUR);
  const share = Math.min(1, (Math.max(1, h.shiftsPerDay) * hoursPerShift) / 24);
  const lineHours = elapsedHours * share;
  const secondsPerBoard = h.qty > 0 ? (lineHours * 3600) / h.qty : 0;
  return { ...h, elapsedHours: r1(elapsedHours), lineHours: r1(lineHours), secondsPerBoard: r1(secondsPerBoard), secondsPerPlacement: h.placementsPerBoard > 0 ? Math.round((secondsPerBoard / h.placementsPerBoard) * 100) / 100 : null };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** This lot on every line, each re-priced from the line's own history where it has some. */
export function estimateAll(lines: LineIn[], job: JobIn, rates: Rates, history: HistoryRow[]): LineEstimate[] {
  const placements = job.sides.reduce((s, x) => s + x.placements, 0);
  return lines.map((l) => {
    const base = estimateOnLine(l, job, rates);
    const mine = history.filter((h) => h.lineId === l.id && h.secondsPerPlacement && h.secondsPerPlacement > 0);
    if (!mine.length || !placements) return { ...base, fromHistory: null };
    const spp = median(mine.map((h) => h.secondsPerPlacement!));
    // Measured jobs already include their set-up and their other stages: the lot is just placements at that pace.
    const totalHours = (Math.max(1, job.qty) * spp * placements) / 3600;
    return { ...base, fromHistory: { secondsPerPlacement: Math.round(spp * 100) / 100, totalHours: r1(totalHours), jobs: mine.length } };
  });
}

/** Calendar time for `hours` of work on a line running `shiftsPerDay` shifts. */
export const calendarHours = (hours: number, shiftsPerDay: number, hoursPerShift: number) => (hours / (Math.max(1, shiftsPerDay) * hoursPerShift)) * 24;

/** `lotHours`: the lot on this line's clock (`lotDateHours`), so the finish is the lot's stage by stage. */
export function lineNow(line: LineIn, queue: QueueIn[], lotHours: number, now: Date, hoursPerShift: number, week: WorkWeek = { offDays: [] }): LineNow {
  const mine = queue.filter((q) => q.lineId === line.id);
  const run = mine.find((q) => q.status === "IN_PROGRESS") ?? null;
  const runEnd = run ? (run.end ?? null) : null;
  const running = run ? { number: run.number, project: run.project, qty: run.qty, hoursLeft: runEnd ? r1(Math.max(0, (runEnd.getTime() - now.getTime()) / HOUR)) : 0, endsAt: runEnd, overrun: !!runEnd && runEnd < now } : null;
  const queued = mine.filter((q) => q !== run).sort((a, b) => (a.start?.getTime() ?? Infinity) - (b.start?.getTime() ?? Infinity)).map((q) => ({ number: q.number, project: q.project, status: q.status, start: q.start, end: q.end }));
  const ends = mine.map((q) => q.end?.getTime() ?? 0);
  // A line is free on a working day, and the lot runs on working days only (Phase 81: the plant's weekly holidays).
  const freeAt = nextWorking(new Date(Math.max(now.getTime(), ...ends)), week);
  const finishAt = finishAfter(freeAt, lotHours, line.shiftsPerDay, hoursPerShift, week);
  return { lineId: line.id, code: line.code, running, queued, freeAt, finishAt };
}

/** A line's measured placement rate: the sum of its placers' `actualCph`, or null unless every placer states one. */
export function measuredCph(machines: { type: string; specs: unknown }[]): number | null {
  const placers = machines.filter((m) => m.type === "PICK_AND_PLACE");
  if (!placers.length) return null;
  const rates = placers.map((m) => {
    const v = m.specs && typeof m.specs === "object" ? (m.specs as Record<string, unknown>).actualCph : undefined;
    return typeof v === "number" && v > 0 ? v : null;
  });
  return rates.every((r) => r !== null) ? rates.reduce((a, b) => a + (b ?? 0), 0) : null;
}
