import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { ASSEMBLY } from "@/data/assembly";
import { getFeasibility } from "@/server/feasibility";
import { lineFitFor } from "@/server/lines";
import { chooseLines, estimateAll, historyRow, lineNow, lotDateHours, lotHoursOn, measuredCph, stagesOf, stagesOnClock, type HistoryIn, type LineIn, type LineOffer, type QueueIn } from "@/lib/ops/line-time";
import { parseWeek } from "@/lib/ops/work-calendar";

/**
 * Line fit for one BoM revision (Part 1): which lines can build it machine by machine, how long the lot takes on each,
 * what the lines took on older jobs and what they are running now — so planning sees the earliest finish.
 */
/**
 * `weekOff`: the plant's weekly holidays as the cookie holds them (src/lib/ops/work-calendar.ts), for the finish dates.
 * `exactQty`: work the lot at `wantQty` boards whether or not the BoM is quoted at it — a work order's own quantity
 * (review finding 67). Without it the BoM's quoted quantities are offered, and another one falls back to the BoM's own.
 */
export const lineTimeFor = cache(async (revisionId: string, wantQty?: number, weekOff?: string, exactQty = false) => {
  const week = parseWeek(weekOff);
  const [f, plant, lines, rev] = await Promise.all([
    getFeasibility(revisionId, wantQty),
    lineFitFor(revisionId),
    db.line.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { code: "asc" }], include: { machines: { orderBy: { position: "asc" } } } }),
    db.bomRevision.findUnique({ where: { id: revisionId }, select: { bom: { select: { projectId: true } } } }),
  ]);
  if (!f || !plant || !rev) return null;

  const rates = { smtEfficiency: f.build.rates.smtEfficiency, smtMinCycleSec: f.build.rates.smtMinCycleSec, smtSetupHoursPerSide: f.build.rates.smtSetupHoursPerSide, hoursPerShift: ASSEMBLY.shift.hours * ASSEMBLY.shift.productive };
  const sides = (["TOP", "BOTTOM"] as const).map((side) => ({ side, placements: f.joints.smt[side].placements })).filter((s) => s.placements > 0);
  // The lot's other stages from step 7's capacity plan, each on its own line's shifts (review finding 65), worked a
  // board at a time so the lot can be any size: a work order's own, not the nearest quoted one (finding 67).
  const qty = exactQty && wantQty && wantQty > 0 ? Math.round(wantQty) : f.qty;
  const job = { qty, sides, others: stagesOf(f.capacity) };

  const smtLines: LineIn[] = lines.filter((l) => l.type === "SMT" || l.type === "MIXED").map((l) => ({ id: l.id, code: l.code, name: l.name, type: l.type, shiftsPerDay: l.shiftsPerDay, capacityCph: l.capacityCph, actualCph: measuredCph(l.machines) }));
  const allLines: LineIn[] = lines.map((l) => ({ id: l.id, code: l.code, name: l.name, type: l.type, shiftsPerDay: l.shiftsPerDay, capacityCph: l.capacityCph, actualCph: measuredCph(l.machines) }));

  // ── Older jobs: finished work orders, newest first, with placements per board from their own BoM.
  const done = await db.workOrder.findMany({
    where: { status: "DONE" },
    orderBy: [{ finishedAt: "desc" }, { plannedEnd: "desc" }],
    take: 40,
    select: { id: true, number: true, buildQty: true, lineId: true, startedAt: true, finishedAt: true, plannedStart: true, plannedEnd: true, projectId: true, line: { select: { code: true, shiftsPerDay: true } }, project: { select: { name: true } }, bomRevision: { select: { id: true, revision: true } } },
  });
  const revIds = [...new Set(done.map((w) => w.bomRevision.id))];
  const sums = revIds.length ? await db.bomLine.groupBy({ by: ["revisionId"], where: { revisionId: { in: revIds }, dnp: false }, _sum: { qtyPerBoard: true } }) : [];
  const perBoard = new Map(sums.map((s) => [s.revisionId, s._sum.qtyPerBoard ?? 0]));
  const historyIn: HistoryIn[] = done.flatMap((w) => {
    const actual = w.startedAt && w.finishedAt;
    const start = actual ? w.startedAt! : w.plannedStart;
    const end = actual ? w.finishedAt! : w.plannedEnd;
    if (!start || !end || end <= start) return [];
    return [{ id: w.id, number: w.number, project: w.project.name, revision: w.bomRevision.revision, lineId: w.lineId, lineCode: w.line?.code ?? null, shiftsPerDay: w.line?.shiftsPerDay ?? 2, qty: w.buildQty, placementsPerBoard: perBoard.get(w.bomRevision.id) ?? 0, start, end, basis: actual ? ("actual" as const) : ("planned" as const), sameProject: w.projectId === rev.bom.projectId }];
  });
  const history = historyIn.map((h) => historyRow(h, rates.hoursPerShift)).sort((a, b) => Number(b.sameProject) - Number(a.sameProject) || b.end.getTime() - a.end.getTime());

  // ── Now: in progress and queued on every line.
  const open = await db.workOrder.findMany({
    where: { status: { in: ["PLANNED", "KITTING", "READY", "IN_PROGRESS", "ON_HOLD"] }, lineId: { not: null } },
    select: { id: true, number: true, status: true, lineId: true, buildQty: true, plannedStart: true, plannedEnd: true, startedAt: true, project: { select: { name: true } } },
  });
  const queue: QueueIn[] = open.map((w) => ({ id: w.id, number: w.number, project: w.project.name, lineId: w.lineId, status: w.status, qty: w.buildQty, start: w.startedAt ?? w.plannedStart, end: w.plannedEnd, startedAt: w.startedAt }));

  const estimates = estimateAll(smtLines, job, rates, history);
  const now = new Date();
  // Every line is dated by the same estimate, stage by stage; what a line took on older jobs is shown beside it and
  // moves no date. A line that places nothing (through-hole, box build) has no estimate of its own: the lot's stages
  // from the capacity plan, each on its own line's shifts, from when that line is free.
  const allStages = stagesOf(f.capacity, { smt: true });
  const lots = allLines.map((l) => {
    const e = estimates.find((x) => x.lineId === l.id);
    if (e) return { lineId: l.id, hours: lotHoursOn(e), dateHours: lotDateHours(e) };
    const plan = stagesOnClock(allStages, qty, l.shiftsPerDay, rates.hoursPerShift);
    return { lineId: l.id, hours: plan.hours, dateHours: plan.dateHours };
  });
  const nowByLine = allLines.map((l) => lineNow(l, queue, lots.find((x) => x.lineId === l.id)!.dateHours, now, rates.hoursPerShift, week));

  // The machines of each line, with make, model, year and the limits on file, for the machine details table.
  const machines = lines.map((l) => ({ lineId: l.id, code: l.code, name: l.name, type: l.type, machines: l.machines.map((m) => ({ id: m.id, type: m.type, vendor: m.vendor, model: m.model, position: m.position, specs: m.specs })) }));

  // `qty`: the lot the figures are worked at; `quotedQty`: the BoM's quantity step 7's capacity plan is for.
  return { week, title: f.title, product: f.product, qty, quotedQty: f.qty, quantities: f.quantities, plant, job, rates, estimates, lots, history, now: nowByLine, lines: allLines, machines, capacity: f.capacity, smtSheet: f.smtSheet };
});

export type LineTime = NonNullable<Awaited<ReturnType<typeof lineTimeFor>>>;

/**
 * Every line as an offer for this lot, and the two answers (fix workbook D-20): the line the route plans the job on,
 * and the line that would finish it first with what the lines are running now. A line not marked "yes" for what the
 * job asks (leaded solder, IPC class 3) is not offered, however soon it is free: the one rule's answer (lineMayTake,
 * src/lib/ops/machines.ts). The same for step 4 and the overview.
 */
export function lineChoice(t: LineTime): { offers: LineOffer[]; pick: ReturnType<typeof chooseLines> } {
  const offers: LineOffer[] = t.estimates.map((e) => {
    const now = t.now.find((n) => n.lineId === e.lineId)!;
    const check = t.plant.lines.find((l) => l.lineId === e.lineId);
    const fit = check?.level;
    return { lineId: e.lineId, code: e.code, fits: (fit === "green" || fit === "amber") && check?.take.answer === "yes", hours: lotHoursOn(e), freeAt: now.freeAt, finishAt: now.finishAt };
  });
  return { offers, pick: chooseLines(offers, t.plant.planned.smt) };
}
