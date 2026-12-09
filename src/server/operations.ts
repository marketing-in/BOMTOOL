import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { Currency } from "@/lib/currency";
import { expandRefDes } from "@/lib/refdes";
import { analyseRevision } from "@/server/bom-pipeline";
import { clearToBuild, coverLines, feederSetups, pickLots } from "@/lib/ops/planning";
import type { Level } from "@/lib/ops/machines";
import { mslState, openBag } from "@/lib/ops/msl";
import { blockText, heldPicks, usableLots, type BlockedLot } from "@/lib/bom/job-spec";
import { lineTimeFor } from "@/server/line-time";
import { lineAnswersFor } from "@/server/lines";
import { lineRefusal } from "@/server/schedule";

async function nextWoNumber() {
  const like = `WO-${new Date().getFullYear()}-`;
  const last = await db.workOrder.findFirst({ where: { number: { startsWith: like } }, orderBy: { number: "desc" }, select: { number: true } });
  return `${like}${String(last ? Number(last.number.slice(like.length)) + 1 : 1).padStart(4, "0")}`;
}

/**
 * Makes a work order. A line given with it is asked the one rule first (lineRefusal, src/server/schedule.ts): a leaded
 * or IPC class 3 job is not made on a line that is not marked "yes" for it — nothing is written, and the error says why.
 */
export async function createWorkOrder(input: { bomRevisionId: string; buildQty: number; plannedStart: Date | null; dueDate: Date | null; lineId: string | null; notes: string | null; userId: string }) {
  const rev = await db.bomRevision.findUniqueOrThrow({ where: { id: input.bomRevisionId }, include: { bom: true } });
  if (input.lineId) {
    const why = await lineRefusal(rev.id, input.buildQty, input.lineId);
    if (why) throw new Error(`${why}. The work order is not made on it: make it with no line, or pick a line marked for the job.`);
  }
  const wo = await db.workOrder.create({
    data: {
      number: await nextWoNumber(),
      projectId: rev.bom.projectId,
      bomRevisionId: rev.id,
      buildQty: input.buildQty,
      plannedStart: input.plannedStart,
      dueDate: input.dueDate,
      lineId: input.lineId,
      notes: input.notes,
      createdById: input.userId,
    },
  });
  await refreshCtb(wo.id);
  return wo;
}

/** Full picture of a work order: CTB, blockers, reservations, and the parts its feeders are set up for. Its lines: `workOrderLines`. */
export async function analyseWorkOrder(id: string, currency: Currency) {
  const wo = await db.workOrder.findUnique({
    where: { id },
    include: {
      project: { include: { customer: true } },
      line: true,
      bomRevision: { include: { bom: true, placements: { select: { side: true, refDes: true } } } },
      reservations: { include: { lot: { include: { warehouse: true, part: { select: { mpn: true } } } } } },
    },
  });
  if (!wo) return null;
  const a = await analyseRevision(db, wo.bomRevisionId, currency, new Date(), { buildQty: wo.buildQty });
  if (!a) return null;

  // Batches the BoM says must not be used (src/lib/bom/job-spec.ts) are already out of the analysis' stock. A pick of
  // this work order made before its block was written is held as well: it is not cover and is not issued.
  const picks = heldPicks(wo.reservations, a.blocks.byPart);
  /** By part: pieces that are a blocked batch — free in stores or reserved here, and already issued to the line. */
  const heldByPart = new Map<string, { stores: number; issued: number; blocks: BlockedLot[] }>();
  const heldOf = (partId: string) => heldByPart.get(partId) ?? heldByPart.set(partId, { stores: 0, issued: 0, blocks: [] }).get(partId)!;
  const note = (partId: string, block: BlockedLot) => {
    const h = heldOf(partId);
    if (!h.blocks.some((b) => b.id === block.id)) h.blocks.push(block);
    return h;
  };
  // The analysis gives a part's held stock on every line of the part: counted once.
  for (const l of a.lines) if (l.partId && l.heldLots.length && !heldByPart.has(l.partId)) for (const h of l.heldLots) note(l.partId, h.block).stores += h.qty;
  for (const h of picks.held) note(h.pick.partId, h.block)[h.pick.issued ? "issued" : "stores"] += h.pick.qty;
  const heldPicked = new Map<string, number>();
  for (const h of picks.held) heldPicked.set(h.pick.partId, (heldPicked.get(h.pick.partId) ?? 0) + h.pick.qty);
  // Stock this WO can count on: free usable stock (not reserved by anyone) + what is already reserved for it.
  const ctb = clearToBuild(coverLines(a.lines.map((l) => ({ lineId: l.id, partId: l.partId, required: l.required, dnp: l.dnp, free: l.internalQty, heldFree: l.heldQty })), picks.cover, heldPicked));

  // The top side's feeder load: unique surface-mount parts of the top, a wide part taking two slots.
  const placedLines = a.lines.filter((l) => l.part && !l.dnp);
  const bottomRefs = new Set(wo.bomRevision.placements.filter((p) => p.side === "BOTTOM").map((p) => p.refDes));
  const smdTop = placedLines.filter((l) => l.part!.mountType === "SMD" && !expandRefDes(l.refDes).every((r) => bottomRefs.has(r)));
  const wide = (l: (typeof placedLines)[number]) => ["QFP", "BGA", "MODULE", "TO"].includes(l.part!.package?.family ?? "") || (l.part!.package?.lengthMm ?? 0) > 8;
  const feederParts = smdTop.map((l) => ({ wide: wide(l) }));

  const shortageValue = a.lines.reduce((s, l) => s + l.toBuyLanded, 0);
  return {
    wo,
    analysis: a,
    ctb,
    feederParts,
    shortageValue,
    /** What this work order's usable picks cover, by part. A pick of a blocked batch is not in it. */
    cover: picks.cover,
    /** Picks of a batch the BoM blocks: shown as blocked, never issued, put back by the next reserve. */
    heldPicks: picks.held,
    heldByPart,
  };
}

/** One of our lines as the work order page shows it for this job. */
export type WoLineOption = {
  id: string;
  code: string;
  name: string;
  type: string;
  /** Red: a machine stops the board, or the line is marked "no" for the job. Amber: a point to check, or a mark nobody has set. "na": the board needs nothing of it. */
  level: Level | "na";
  /** What stops the board on this line, and a mark set to "no". */
  hard: string[];
  /** Marks nobody has set that the job asks of this line: not a refusal — the way out is to mark the line. */
  unset: string[];
  /** Points to check that do not stop the board. */
  check: string[];
  /** The lot's hours on this line at the work order's quantity: the estimate step 4 and the schedule use. SMT lines only. */
  hours: number | null;
  feeders: ReturnType<typeof feederSetups> | null;
};

/**
 * Which of our lines can build a work order's job, judged by the rules step 4 goes by — not a second set of its own
 * (review findings 66, 68):
 *
 *   - the board's needs as the line check reads them (src/server/lines.ts): the smallest chip from every chip's name or
 *     body, not from the catalogue's package names alone, and the board's own size;
 *   - each line machine by machine, as step 4 shows it, and the leaded / class 3 marks by the one rule
 *     (`lineAnswersFor`): a through-hole line that solders nothing on this board is not asked for the leaded mark;
 *   - the lot's hours on each SMT line at the work order's own quantity (src/server/line-time.ts): the hours step 4
 *     shows and the schedule dates the job by — the measured rate where the plant has one, the shortest cycle and the
 *     set-up a side — not placements at half the rated speed plus an hour a feeder set-up.
 *
 * Null when the BoM cannot be judged yet. `feederParts`: the top side's unique parts (`analyseWorkOrder`).
 */
export async function workOrderLines(wo: { bomRevisionId: string; buildQty: number }, feederParts: { wide: boolean }[]) {
  const [t, answers, slots] = await Promise.all([
    lineTimeFor(wo.bomRevisionId, wo.buildQty, undefined, true),
    lineAnswersFor(wo.bomRevisionId),
    db.line.findMany({ where: { active: true }, select: { id: true, feederSlots: true } }),
  ]);
  if (!t || !answers) return null;
  const n = t.plant.needs;
  const needs = { smallestChip: n.smt.smallestChip, finestPitchMm: n.smt.finestPitchMm, hasBga: n.smt.hasBga, boardMm: n.boardMm, doubleSided: n.smt.sides === 2, hasTht: n.tht.parts > 0 };
  const isMark = (stage: string) => stage === "mark-leaded" || stage === "mark-class3";
  const options: WoLineOption[] = t.plant.lines.map((c) => {
    const take = answers.get(c.lineId);
    const steps = c.steps.filter((s) => !isMark(s.stage));
    const refused = (take?.verdicts ?? []).filter((v) => v.state === "no").map((v) => `${c.code} is ${v.reason}`);
    const unset = (take?.verdicts ?? []).filter((v) => v.state === "unknown").map((v) => v.reason!);
    const hard = [...steps.filter((s) => s.level === "red").flatMap((s) => s.reasons), ...refused];
    const check = steps.filter((s) => s.level === "amber").flatMap((s) => s.reasons);
    const level: WoLineOption["level"] = hard.length ? "red" : unset.length ? "amber" : c.level;
    const smt = c.type === "SMT" || c.type === "MIXED";
    const lot = smt ? t.lots.find((x) => x.lineId === c.lineId && t.estimates.some((e) => e.lineId === c.lineId)) : undefined;
    const feederSlots = slots.find((l) => l.id === c.lineId)?.feederSlots ?? null;
    return { id: c.lineId, code: c.code, name: c.name, type: c.type, level, hard: [...new Set(hard)], unset, check: [...new Set(check)], hours: lot ? lot.hours : null, feeders: smt ? feederSetups(feederParts, feederSlots) : null };
  });
  return { needs, options, qty: t.qty };
}

/** Works the clear-to-build figure out again and stores it. */
async function storeCtb(id: string) {
  const r = await analyseWorkOrder(id, "INR");
  if (r) await db.workOrder.update({ where: { id }, data: { clearToBuildPct: r.ctb.pct } });
  return r;
}

export async function refreshCtb(id: string) {
  return (await storeCtb(id))?.ctb.pct ?? null;
}

/**
 * Reserves internal + consigned stock for every line, consigned first then shortest floor life / FIFO. A batch the
 * BoM blocks is never picked, and a pick of one made before the block was written goes back to the stores first, so
 * a usable lot takes its place. `replaced`: picks put back; `heldLines`: lines still short with a blocked batch in the way.
 */
export async function reserveForWorkOrder(id: string, userId: string) {
  const r = await analyseWorkOrder(id, "INR");
  if (!r) throw new Error("Work order not found");
  const customerId = r.wo.project.customerId;
  let reservedLines = 0;
  let replaced = 0;
  await db.$transaction(async (tx) => {
    for (const h of r.heldPicks) {
      // Stock already on the line stays where it is, flagged; only a pick still in the stores can be put back.
      if (h.pick.issued) continue;
      const gone = await tx.reservation.deleteMany({ where: { id: h.pick.id, issued: false } });
      if (!gone.count) continue;
      await tx.inventoryLot.update({ where: { id: h.pick.lotId }, data: { reservedQty: { decrement: h.pick.qty } } });
      await tx.stockMovement.create({ data: { type: "UNRESERVE", partId: h.pick.partId, lotId: h.pick.lotId, qty: h.pick.qty, workOrderId: id, userId, note: `Blocked lot: ${blockText(h.block)}` } });
      replaced++;
    }
    for (const l of r.analysis.lines) {
      if (!l.partId || l.dnp || !l.required) continue;
      const already = r.cover.get(l.partId) ?? 0;
      const need = l.required - already;
      if (need <= 0) continue;
      // A blocked batch of this part is never picked, whichever line asks; what it would have covered stays short
      // and shows in clear-to-build as held.
      const lots = usableLots(await tx.inventoryLot.findMany({ where: { partId: l.partId } }), r.analysis.blocks.byPart.get(l.partId) ?? []).usable;
      const picks = pickLots(
        lots.map((x) => ({
          id: x.id,
          free: x.qty - x.reservedQty,
          dateCode: x.dateCode,
          receivedAt: x.receivedAt,
          mslHoursLeft: mslState({ msl: x.msl, openedAt: x.mslOpenedAt, hoursLeft: x.floorLifeHoursLeft }).hoursLeft,
          consignedFor: x.isConsigned ? x.customerId : null,
        })),
        need,
        customerId,
      );
      for (const p of picks) {
        await tx.reservation.create({ data: { workOrderId: id, lotId: p.lotId, partId: l.partId, bomLineId: l.id, qty: p.qty } });
        await tx.inventoryLot.update({ where: { id: p.lotId }, data: { reservedQty: { increment: p.qty } } });
        await tx.stockMovement.create({ data: { type: "RESERVE", partId: l.partId, lotId: p.lotId, qty: p.qty, workOrderId: id, userId } });
      }
      if (picks.length) reservedLines++;
    }
    if (r.wo.status === "PLANNED") await tx.workOrder.update({ where: { id }, data: { status: "KITTING" } });
  });
  const after = await storeCtb(id);
  return { reservedLines, replaced, heldLines: after?.ctb.blocking.filter((b) => b.reason === "BLOCKED_LOT").length ?? 0 };
}

export async function releaseReservations(id: string, userId: string) {
  const res = await db.reservation.findMany({ where: { workOrderId: id, issued: false } });
  await db.$transaction([
    ...res.map((r) => db.inventoryLot.update({ where: { id: r.lotId }, data: { reservedQty: { decrement: r.qty } } })),
    ...res.map((r) => db.stockMovement.create({ data: { type: "UNRESERVE", partId: r.partId, lotId: r.lotId, qty: r.qty, workOrderId: id, userId } })),
    db.reservation.deleteMany({ where: { workOrderId: id, issued: false } }),
  ]);
  await refreshCtb(id);
  return { released: res.length };
}

/**
 * Issues reserved stock to the line: deducts lots, opens MSL bags (floor life starts). A pick of a batch the BoM
 * blocks is held back — not deducted, not issued — and the work order is not marked ready while one is: the kit is
 * short until the stock is reserved again. `held`: picks held back.
 */
export async function issueToLine(id: string, userId: string) {
  const a = await analyseWorkOrder(id, "INR");
  if (!a) throw new Error("Work order not found");
  const all = await db.reservation.findMany({ where: { workOrderId: id, issued: false }, include: { lot: true } });
  // Judged on the picks as they are now, by the same rule the page and the reserve use.
  const held = new Set(heldPicks(all, a.analysis.blocks.byPart).held.map((h) => h.pick.id));
  const res = all.filter((r) => !held.has(r.id));
  const now = new Date();
  await db.$transaction(async (tx) => {
    for (const r of res) {
      const clock = openBag({ msl: r.lot.msl, openedAt: r.lot.mslOpenedAt, hoursLeft: r.lot.floorLifeHoursLeft }, now);
      const tracked = mslState(clock, now).tracked;
      await tx.inventoryLot.update({
        where: { id: r.lotId },
        data: { qty: { decrement: r.qty }, reservedQty: { decrement: r.qty }, ...(tracked && !r.lot.mslOpenedAt ? { mslOpenedAt: now } : {}) },
      });
      await tx.reservation.update({ where: { id: r.id }, data: { issued: true } });
      await tx.stockMovement.create({ data: { type: "ISSUE", partId: r.partId, lotId: r.lotId, qty: r.qty, workOrderId: id, userId } });
      if (tracked && !r.lot.mslOpenedAt) await tx.stockMovement.create({ data: { type: "MSL_OPEN", partId: r.partId, lotId: r.lotId, workOrderId: id, userId, note: "Opened at kitting" } });
    }
    if (!held.size) await tx.workOrder.update({ where: { id }, data: { status: "READY" } });
  });
  return { issued: res.length, held: held.size };
}

export async function updateWorkOrder(id: string, data: Prisma.WorkOrderUpdateInput) {
  return db.workOrder.update({ where: { id }, data });
}

/**
 * Completes a job: the work order is marked done (its finish stamped once) and stock still set aside for it and not
 * issued goes back to the stores. Issued stock stays issued.
 */
export async function completeWorkOrder(id: string, userId: string) {
  const wo = await db.workOrder.findUnique({ where: { id }, select: { status: true, startedAt: true, finishedAt: true } });
  if (!wo) throw new Error("That work order no longer exists.");
  if (wo.status === "DONE") return { released: 0, already: true };
  const { released } = await releaseReservations(id, userId);
  const now = new Date();
  await db.workOrder.update({ where: { id }, data: { status: "DONE", finishedAt: wo.finishedAt ?? now, startedAt: wo.startedAt ?? undefined } });
  return { released, already: false };
}

/**
 * Removes a work order. Stock set aside for it and not issued goes back to the stores first; stock already issued
 * to the line stays where it is (its movements are kept, without the work order). A job running on the line is
 * not removed: complete it, or put it on hold, first.
 */
export async function removeWorkOrder(id: string, userId: string) {
  const wo = await db.workOrder.findUnique({ where: { id }, select: { status: true, number: true } });
  if (!wo) throw new Error("That work order no longer exists.");
  if (wo.status === "IN_PROGRESS") throw new Error(`${wo.number} is running on the line. Complete it or put it on hold before removing it.`);
  const { released } = await releaseReservations(id, userId);
  await db.workOrder.delete({ where: { id } });
  return { number: wo.number, released };
}

