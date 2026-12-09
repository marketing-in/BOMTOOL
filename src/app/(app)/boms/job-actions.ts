"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { BLOCK_KINDS, MANUAL_OPS, type BlockKind, type ManualOpKey } from "@/knowledge/process-class";
import { blockedByLine, checkNewBlock, packWithJob, parseDesignators, readJobSpec, type BlockLineIn, type JobSpec } from "@/lib/bom/job-spec";
import { manualOpsInRoute } from "@/lib/ops/route";
import { routeOf } from "@/server/lines";

/**
 * The BoM's own process fields (Phase 85, fix workbook RC-12): soldering process, IPC class, blocked lots and manual
 * operations. Everything here needs `bom.write`. They are kept in the revision's job-pack JSON under one key
 * (src/lib/bom/job-spec.ts), so nothing here changes the database's shape.
 *
 * Four fields in one JSON value, each saved on its own: two saves made close together (two people, two tabs) must not
 * drop each other's change. So a save never writes back a copy it read earlier. It locks the revision's row, reads
 * the fields as they are now, changes its own one, writes, and lets go — a second save of the same revision waits at
 * the lock and then starts from what the first one wrote.
 */

type Result = { error?: string; message?: string } | undefined;

/**
 * What one save does to the job's fields: it touches its own field of the job it is given and leaves the others as
 * they are. Returns the words for the person, or why nothing is saved. Not async: it runs while the row is locked,
 * so anything it needs from the database is read before (`addBlockedLot` reads the BoM's lines first).
 */
type Change = (job: JobSpec, userName: string) => string | { error: string };

/** One save: the row locked, the job's fields read as they are now, `change` applied, the pack written with every other key as it was. */
async function update(revisionId: string, action: string, change: Change): Promise<Result> {
  const user = await requireUser("bom.write");
  const userName = user.name ?? user.email ?? "someone";
  const saved = await db.$transaction(async (tx) => {
    // FOR UPDATE holds the row until this transaction ends. Another save of the same revision waits here, and reads
    // the pack only after this one has committed — so it changes the job this one wrote, not the one before it.
    const rows = await tx.$queryRaw<{ pack: unknown }[]>`SELECT "pack" FROM "BomRevision" WHERE "id" = ${revisionId} FOR UPDATE`;
    if (!rows.length) return { error: "That BoM revision no longer exists." };
    const job = readJobSpec(rows[0].pack);
    const done = change(job, userName);
    if (typeof done !== "string") return done;
    // Set by a person now: no longer "carried over from the last revision".
    job.carriedFrom = null;
    const pack = packWithJob(rows[0].pack, job);
    await tx.bomRevision.update({ where: { id: revisionId }, data: { pack: pack ? (pack as Prisma.InputJsonValue) : Prisma.DbNull } });
    return { message: done, job };
  });
  if (!("job" in saved)) return { error: saved.error };
  const { job } = saved;
  await db.auditLog.create({ data: { userId: user.id, action, entity: "BomRevision", entityId: revisionId, data: { process: job.process, ipcClass: job.ipcClass, blockedLots: job.blockedLots.length, manualOps: job.manualOps.map((o) => `${o.key}×${o.count}`) } } });
  revalidatePath(`/boms/${revisionId}`, "layout");
  revalidatePath("/boms");
  return { message: saved.message };
}

const processInput = z.object({ process: z.enum(["ROHS", "NON_ROHS"]).nullable().optional(), ipcClass: z.union([z.literal(2), z.literal(3)]).nullable().optional() });

/** Sets the soldering process and / or the IPC class. `null` puts a field back to "not set" (its default). */
export async function setJobProcess(revisionId: string, input: z.input<typeof processInput>): Promise<Result> {
  const p = processInput.safeParse(input);
  if (!p.success) return { error: "Choose RoHS or Non-RoHS, and class 2 or 3." };
  return update(revisionId, "bom.job.process", (job) => {
    if (p.data.process !== undefined) job.process = p.data.process;
    if (p.data.ipcClass !== undefined) job.ipcClass = p.data.ipcClass;
    return "Saved — the route, the lines and the price follow";
  });
}

/** How many designators a message names before it counts the rest. */
const NAMED_IN_MESSAGE = 6;

/**
 * " — also covers R7, R8: the same part" for a new block whose part is used at places the person did not name, else
 * "". Worked out by the rule that flags the lines (`blockedByLine`), so the message and step 6 cannot disagree.
 */
function alsoCovers(block: { mpn: string | null; partId?: string; designators: string[]; kind: BlockKind; code: string }, lines: BlockLineIn[]): string {
  // Every line the block reaches carries its part (the named designators were checked to be one part), so every
  // designator of those lines that was not named is another place of the same part — on another line or the same one.
  const reached = blockedByLine(lines, [{ ...block, id: "new", reason: null, at: "", by: null }]).byLine;
  const named = new Set(block.designators);
  const others = [...new Set(lines.filter((l) => reached.has(l.id)).flatMap((l) => parseDesignators(l.refDes ?? "")))].filter((r) => !named.has(r));
  if (!others.length) return "";
  const shown = others.slice(0, NAMED_IN_MESSAGE).join(", ");
  return ` — also covers ${shown}${others.length > NAMED_IN_MESSAGE ? ` and ${others.length - NAMED_IN_MESSAGE} more` : ""}: the same part`;
}

const blockInput = z.object({
  designators: z.string().trim().min(1, "Give the designators it concerns, e.g. U3, U4.").max(600),
  kind: z.enum(Object.keys(BLOCK_KINDS) as [BlockKind, ...BlockKind[]]),
  code: z.string().trim().min(1, "Give the code that must not be used.").max(60),
  reason: z.string().trim().max(200).optional(),
});

/** Adds a batch of one part that must not be used: its designators, and the date code, lot code or top marking. */
export async function addBlockedLot(revisionId: string, input: z.input<typeof blockInput>): Promise<Result> {
  const p = blockInput.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message };
  await requireUser("bom.write");
  // The block is checked against the BoM's lines before the row is locked: the check needs the lines, not the job.
  const lines = await db.bomLine.findMany({ where: { revisionId }, select: { id: true, lineNo: true, refDes: true, rawMpn: true, dnp: true, partId: true, part: { select: { mpn: true } } } });
  const designators = parseDesignators(p.data.designators);
  const blockLines: BlockLineIn[] = lines.map((l) => ({ id: l.id, lineNo: l.lineNo, refDes: l.refDes, mpn: l.part?.mpn ?? l.rawMpn ?? null, dnp: l.dnp, partId: l.partId }));
  const checked = checkNewBlock({ designators, kind: p.data.kind, code: p.data.code, reason: p.data.reason }, blockLines);
  if (!checked.ok) return { error: checked.error };
  // A batch is a batch of one part: the block also holds the other places that part is used. Said, so nobody is
  // surprised by a flag on a line they did not name.
  const also = alsoCovers({ mpn: checked.mpn, partId: checked.partId, designators: checked.designators, kind: p.data.kind, code: p.data.code }, blockLines);
  return update(revisionId, "bom.job.block", (job, userName) => {
    if (job.blockedLots.length >= 100) return { error: "100 blocked lots is the limit for one BoM." };
    // The catalogue part goes with the block when the lines are matched to one: it is what tells a later change of part for certain.
    // A new list, never a push: a BoM with no job fields yet is read with the lists of the shared empty job
    // (src/lib/bom/job-spec.ts, EMPTY_JOB), and a block pushed onto that would show on every other such BoM.
    job.blockedLots = [...job.blockedLots, { id: randomUUID().slice(0, 12), mpn: checked.mpn, ...(checked.partId ? { partId: checked.partId } : {}), designators: checked.designators, kind: p.data.kind, code: p.data.code, reason: p.data.reason || null, at: new Date().toISOString(), by: userName }];
    return `Blocked: ${BLOCK_KINDS[p.data.kind].short} ${p.data.code} on ${checked.designators.join(", ")}${also}`;
  });
}

export async function removeBlockedLot(revisionId: string, blockId: string): Promise<Result> {
  return update(revisionId, "bom.job.unblock", (job) => {
    const before = job.blockedLots.length;
    job.blockedLots = job.blockedLots.filter((b) => b.id !== blockId);
    return job.blockedLots.length < before ? "Blocked lot removed" : { error: "That blocked lot is no longer on the BoM." };
  });
}

const opInput = z.object({
  key: z.enum(MANUAL_OPS.map((o) => o.key) as [ManualOpKey, ...ManualOpKey[]]),
  /** Null takes the operation off the BoM. */
  count: z.number().int().min(1).max(999).nullable(),
  note: z.string().trim().max(200).optional(),
});

/**
 * What saving a manual operation did, from the route as the build makes it now (`manualOpsInRoute`): "added to the
 * route" only when the route has a step for it; else what it became, or why the board's route leaves it out. With no
 * route to read, only what is certain: it is on the BoM.
 */
function opSaved(label: string, place: { step: string | null; note: string | null } | null): string {
  if (!place) return `${label} saved on the BoM`;
  if (!place.step) return `${label} saved on the BoM. ${place.note ?? "It is not in the route."}`;
  return place.note ? `${label} saved. ${place.note}` : `${label} added to the route`;
}

/** Puts a manual operation on the BoM with how many points, parts or joints it has on one board, or takes it off. */
export async function setManualOp(revisionId: string, input: z.input<typeof opInput>): Promise<Result> {
  const p = opInput.safeParse(input);
  if (!p.success) return { error: "Give a whole number from 1 to 999." };
  const info = MANUAL_OPS.find((o) => o.key === p.data.key)!;
  const saved = await update(revisionId, "bom.job.manual-op", (job) => {
    const others = job.manualOps.filter((o) => o.key !== p.data.key);
    job.manualOps = p.data.count === null ? others : [...others, { key: p.data.key, count: info.unit ? p.data.count : 1, note: p.data.note || null }];
    return p.data.count === null ? `${info.label} taken off the BoM` : opSaved(info.label, null);
  });
  if (saved?.error || p.data.count === null) return saved;
  // Read once the save is in: the route of the BoM as it is now.
  const route = await routeOf(revisionId).catch(() => null);
  return route ? { message: opSaved(info.label, manualOpsInRoute(route, [{ key: p.data.key }])[0]) } : saved;
}
