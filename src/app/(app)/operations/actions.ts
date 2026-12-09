"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Prisma, WorkOrderStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { bake, closeBag, openBag } from "@/lib/ops/msl";
import { completeWorkOrder, createWorkOrder, issueToLine, refreshCtb, releaseReservations, removeWorkOrder, reserveForWorkOrder } from "@/server/operations";
import { autoSchedule, heldSentences, replanOnStart, scheduleJob, unscheduleJob } from "@/server/schedule";
import { getWorkWeek } from "@/lib/prefs";

type Result = { error?: string; message?: string } | undefined;
const fail = (e: unknown): Result => ({ error: e instanceof Error ? e.message : "Something went wrong." });

// ───────────────────────────── Work orders ─────────────────────────────

const woSchema = z.object({
  bomRevisionId: z.string().min(1, "Pick a BoM revision"),
  buildQty: z.coerce.number().int().min(1, "Build qty must be at least 1"),
  plannedStart: z.string().optional(),
  dueDate: z.string().optional(),
  lineId: z.string().optional(),
  notes: z.string().max(2000).optional(),
});

export async function createWo(_prev: Result, form: FormData): Promise<Result> {
  const user = await requireUser("workorder.write");
  const p = woSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message };
  let id: string;
  try {
    const wo = await createWorkOrder({
      bomRevisionId: p.data.bomRevisionId,
      buildQty: p.data.buildQty,
      plannedStart: p.data.plannedStart ? new Date(p.data.plannedStart) : null,
      dueDate: p.data.dueDate ? new Date(p.data.dueDate) : null,
      lineId: p.data.lineId || null,
      notes: p.data.notes || null,
      userId: user.id,
    });
    await db.auditLog.create({ data: { userId: user.id, action: "wo.create", entity: "WorkOrder", entityId: wo.id } });
    id = wo.id;
    // With a line and a start, the end is planned at once from the lot's running time, so the job is on the timeline.
    if (wo.lineId && wo.plannedStart) await scheduleJob(wo.id, { lineId: wo.lineId, start: wo.plannedStart }, await getWorkWeek()).catch(() => undefined);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/operations", "layout");
  redirect(`/operations/work-orders/${id}`);
}

const dateWord = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
/** The last day a job runs on: an end at midnight belongs to the day that has just closed. */
const lastDay = (end: Date) => dateWord(new Date(end.getTime() - 1));

/**
 * Puts a work order on a line from a start date. The end is worked out from the lot's running time on that line, on
 * working days (Phase 81); `days` — working days — is only for a planner who wants to set the length by hand.
 * No line or no date takes the job off the schedule; a line kept with no date is asked the same rule as a scheduled
 * one (a leaded or class 3 job keeps only a line marked "yes" for it), and nothing is written when it is refused.
 */
export async function scheduleWo(id: string, input: { lineId: string | null; plannedStart: string | null; days?: number | null }): Promise<Result> {
  const user = await requireUser("workorder.write");
  if (!input.lineId || !input.plannedStart) {
    const r = await unscheduleJob(id, input.lineId || null).catch((e: unknown) => ({ error: e instanceof Error ? e.message : "Something went wrong." }));
    if ("error" in r) return { error: r.error };
    revalidatePath("/operations", "layout");
    return { message: "Taken off the schedule" };
  }
  // A date from the form is a day of the plant's calendar: it starts at midnight, India time.
  const start = new Date(/^\d{4}-\d{2}-\d{2}$/.test(input.plannedStart) ? `${input.plannedStart}T00:00:00+05:30` : input.plannedStart);
  const now = new Date();
  try {
    const r = await scheduleJob(id, { lineId: input.lineId, start: start < now && start.getTime() > now.getTime() - 86_400_000 ? now : start, days: input.days ?? null }, await getWorkWeek(), now);
    if ("error" in r) return r;
    await db.auditLog.create({ data: { userId: user.id, action: "wo.schedule", entity: "WorkOrder", entityId: id, data: { line: r.lineCode, start: r.start.toISOString(), end: r.end.toISOString() } } });
    revalidatePath("/operations", "layout");
    const notes = [r.moved ? "start moved off the holiday" : null, r.clashes.length ? `overlaps ${r.clashes.join(", ")} on ${r.lineCode}` : null].filter(Boolean);
    return { message: `${r.lineCode}: ${dateWord(r.start)} to ${lastDay(r.end)}${r.estimated ? ` · ${Math.round(r.hours * 10) / 10} h from the estimate` : ""}${notes.length ? ` — ${notes.join("; ")}` : ""}` };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Gives every work order that needs a date — late or not scheduled — its place: on its line (or the line its BoM
 * fits best) after what that line is running and has planned. With `id`, only that work order.
 */
export async function autoScheduleWos(id?: string): Promise<Result> {
  const user = await requireUser("workorder.write");
  try {
    const r = await autoSchedule(await getWorkWeek(), id ? [id] : undefined);
    // Each work order left off, in a sentence of its own with its reason (src/server/schedule.ts, heldSentences).
    const held = heldSentences(r.held);
    if (!r.placed.length) return r.held.length ? { error: held } : { message: "Nothing needs a date" };
    await db.auditLog.create({ data: { userId: user.id, action: "wo.autoSchedule", entity: "WorkOrder", entityId: id ?? "all", data: { placed: r.placed.map((p) => ({ number: p.number, line: p.lineCode, start: p.start.toISOString(), end: p.end.toISOString() })) } } });
    revalidatePath("/operations", "layout");
    const first = r.placed[0];
    const done = r.placed.length === 1 ? `${first.number} on ${first.lineCode}: ${dateWord(first.start)} to ${lastDay(first.end)}` : `${r.placed.length} work orders scheduled`;
    return { message: held ? `${done}. ${held}` : done };
  } catch (e) {
    return fail(e);
  }
}

export async function setWoStatus(id: string, status: WorkOrderStatus): Promise<Result> {
  const user = await requireUser("workorder.write");
  // Stamp the real start and finish once, so finished orders give the line's measured running time.
  const wo = await db.workOrder.findUnique({ where: { id }, select: { startedAt: true, finishedAt: true } });
  const now = new Date();
  await db.workOrder.update({
    where: { id },
    data: {
      status,
      ...(status === "IN_PROGRESS" && !wo?.startedAt ? { startedAt: now } : {}),
      ...(status === "DONE" ? { finishedAt: wo?.finishedAt ?? now, startedAt: wo?.startedAt ?? undefined } : {}),
    },
  });
  // Started later than planned (or with no plan): the end is planned again from now.
  if (status === "IN_PROGRESS" && !wo?.startedAt) await replanOnStart(id, await getWorkWeek(), now).catch(() => undefined);
  await db.auditLog.create({ data: { userId: user.id, action: `wo.${status.toLowerCase()}`, entity: "WorkOrder", entityId: id } });
  revalidatePath("/operations", "layout");
  return { message: `Status: ${status.toLowerCase().replace("_", " ")}` };
}

export async function reserveWo(id: string): Promise<Result> {
  const user = await requireUser("inventory.write").catch(() => requireUser("workorder.write"));
  try {
    const r = await reserveForWorkOrder(id, user.id);
    revalidatePath("/operations", "layout");
    revalidatePath("/inventory");
    // A pick of a batch the BoM blocks is put back and another lot taken; a line with only blocked stock is left short.
    const parts = [`Reserved stock for ${r.reservedLines} ${r.reservedLines === 1 ? "line" : "lines"}`];
    if (r.replaced) parts.push(`${r.replaced} blocked ${r.replaced === 1 ? "pick" : "picks"} put back`);
    if (r.heldLines) parts.push(`${r.heldLines} ${r.heldLines === 1 ? "line has" : "lines have"} only a blocked batch in stores — buy the gap`);
    return { message: parts.join(" · ") };
  } catch (e) {
    return fail(e);
  }
}

export async function releaseWo(id: string): Promise<Result> {
  const user = await requireUser("inventory.write").catch(() => requireUser("workorder.write"));
  const r = await releaseReservations(id, user.id);
  revalidatePath("/operations", "layout");
  revalidatePath("/inventory");
  return { message: `Released ${r.released} reservations` };
}

export async function issueWo(id: string): Promise<Result> {
  const user = await requireUser("inventory.write");
  try {
    const r = await issueToLine(id, user.id);
    revalidatePath("/operations", "layout");
    revalidatePath("/inventory");
    // A pick of a blocked batch is held back, not issued: say so, or "Issued 0 picks" reads like a fault.
    const issued = `Issued ${r.issued} ${r.issued === 1 ? "pick" : "picks"} to the line`;
    return { message: r.held ? `${issued} · ${r.held} held back: a blocked batch — reserve stock again` : issued };
  } catch (e) {
    return fail(e);
  }
}

export async function recalcCtb(id: string): Promise<Result> {
  await requireUser();
  const pct = await refreshCtb(id);
  revalidatePath(`/operations/work-orders/${id}`);
  return { message: `Clear to build ${pct}%` };
}

// ───────────────────────────── Lines ─────────────────────────────

const lineSchema = z.object({
  name: z.string().min(1).max(120),
  capacityCph: z.coerce.number().int().min(0).nullable(),
  feederSlots: z.coerce.number().int().min(0).nullable(),
  shiftsPerDay: z.coerce.number().int().min(1).max(3),
  active: z.boolean(),
  capability: z.record(z.string(), z.unknown()),
});

export async function updateLine(id: string, input: z.input<typeof lineSchema>): Promise<Result> {
  const user = await requireUser("lines.write");
  const p = lineSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message };
  await db.line.update({ where: { id }, data: { ...p.data, capability: p.data.capability as Prisma.InputJsonValue } });
  await db.auditLog.create({ data: { userId: user.id, action: "line.update", entity: "Line", entityId: id } });
  revalidatePath("/operations", "layout");
  return { message: "Line saved" };
}

// ───────────────────────────── Inventory ─────────────────────────────

const receiveSchema = z.object({
  partId: z.string().min(1, "Pick a part"),
  warehouseId: z.string().min(1),
  bin: z.string().min(1, "Bin is required").max(40),
  qty: z.coerce.number().int().min(1, "Qty must be ≥ 1"),
  lotCode: z.string().max(60).optional(),
  dateCode: z.string().max(10).optional(),
  unitCost: z.coerce.number().min(0).optional(),
  currency: z.string().length(3).default("INR"),
  countryOfOrigin: z.string().max(2).optional(),
  cocOnFile: z.coerce.boolean().optional(),
  customerId: z.string().optional(),
});

export async function receiveStock(_prev: Result, form: FormData): Promise<Result> {
  const user = await requireUser("inventory.write");
  const raw = Object.fromEntries(form);
  const p = receiveSchema.safeParse({ ...raw, cocOnFile: raw.cocOnFile === "on" });
  if (!p.success) return { error: p.error.issues[0]?.message };
  const part = await db.part.findUnique({ where: { id: p.data.partId }, select: { msl: true, mpn: true, countryOfOrigin: true } });
  if (!part) return { error: "Part not found" };
  const lot = await db.inventoryLot.create({
    data: {
      partId: p.data.partId,
      warehouseId: p.data.warehouseId,
      bin: p.data.bin,
      qty: p.data.qty,
      lotCode: p.data.lotCode || null,
      dateCode: p.data.dateCode || null,
      msl: part.msl,
      unitCost: p.data.unitCost ?? null,
      currency: p.data.currency,
      countryOfOrigin: p.data.countryOfOrigin || part.countryOfOrigin,
      cocOnFile: !!p.data.cocOnFile,
      isConsigned: !!p.data.customerId,
      customerId: p.data.customerId || null,
    },
  });
  await db.stockMovement.create({ data: { type: "RECEIVE", partId: p.data.partId, lotId: lot.id, qty: p.data.qty, userId: user.id } });
  revalidatePath("/inventory");
  return { message: `Received ${p.data.qty.toLocaleString("en-IN")} × ${part.mpn} into ${p.data.bin}` };
}

export async function adjustLot(lotId: string, newQty: number, reason: string): Promise<Result> {
  const user = await requireUser("inventory.write");
  if (!Number.isInteger(newQty) || newQty < 0) return { error: "Quantity must be a whole number ≥ 0" };
  if (!reason.trim()) return { error: "Give a reason (count, damage, scrap …)" };
  const lot = await db.inventoryLot.findUnique({ where: { id: lotId } });
  if (!lot) return { error: "Lot not found" };
  if (newQty < lot.reservedQty) return { error: `${lot.reservedQty} pcs are reserved for work orders — release them first` };
  await db.$transaction([
    db.inventoryLot.update({ where: { id: lotId }, data: { qty: newQty } }),
    db.stockMovement.create({ data: { type: "ADJUST", partId: lot.partId, lotId, qty: newQty - lot.qty, userId: user.id, note: reason } }),
  ]);
  revalidatePath("/inventory");
  return { message: "Stock adjusted" };
}

export async function mslAction(lotId: string, action: "open" | "close" | "bake"): Promise<Result> {
  const user = await requireUser("inventory.write");
  const lot = await db.inventoryLot.findUnique({ where: { id: lotId } });
  if (!lot || !lot.msl) return { error: "Lot is not moisture-sensitive" };
  const clock = { msl: lot.msl, openedAt: lot.mslOpenedAt, hoursLeft: lot.floorLifeHoursLeft };
  const next = action === "open" ? openBag(clock) : action === "close" ? closeBag(clock) : bake(clock);
  await db.$transaction([
    db.inventoryLot.update({ where: { id: lotId }, data: { mslOpenedAt: next.openedAt, floorLifeHoursLeft: next.hoursLeft } }),
    db.stockMovement.create({ data: { type: action === "open" ? "MSL_OPEN" : action === "close" ? "MSL_CLOSE" : "BAKE", partId: lot.partId, lotId, userId: user.id } }),
  ]);
  revalidatePath("/inventory");
  return { message: action === "open" ? "Bag opened — floor-life clock running" : action === "close" ? "Into dry storage — clock paused" : "Baked — floor life reset" };
}

/** "Complete job": done, and stock still set aside goes back to the stores. */
export async function completeWo(id: string): Promise<Result> {
  const user = await requireUser("workorder.write");
  try {
    const r = await completeWorkOrder(id, user.id);
    if (r.already) return { message: "Already complete" };
    await db.auditLog.create({ data: { userId: user.id, action: "wo.done", entity: "WorkOrder", entityId: id, data: { released: r.released } } });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/operations", "layout");
  revalidatePath("/inventory");
  return { message: "Job complete" };
}

/** "Remove": deletes the work order after its unissued stock goes back. Returns to the list when `back` is set. */
export async function removeWo(id: string, back = false): Promise<Result> {
  const user = await requireUser("workorder.write");
  let number: string;
  try {
    const r = await removeWorkOrder(id, user.id);
    number = r.number;
    await db.auditLog.create({ data: { userId: user.id, action: "wo.remove", entity: "WorkOrder", entityId: id, data: { number: r.number, released: r.released } } });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/operations", "layout");
  revalidatePath("/inventory");
  revalidatePath("/boms", "layout");
  if (back) redirect("/operations/work-orders");
  return { message: `${number} removed` };
}

