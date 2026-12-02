"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { addMark, changeMark, removeMarks } from "@/server/mechanical";

/**
 * Marking mechanical parts on a BoM's board by hand (Phase 67): a screw, a standoff, a power module the board sits on.
 * Points are in the board studio's frame (mm, centred, y down). Every change is audited.
 */

const refresh = (revisionId: string) => revalidatePath(`/boms/${revisionId}`, "layout");

export async function markPart(
  revisionId: string,
  input: { x: number; y: number; side: "TOP" | "BOTTOM"; rotation: number; lineId?: string | null; words?: string | null },
): Promise<{ refDes?: string; error?: string }> {
  const user = await requireUser("bom.write");
  const side = input.side === "BOTTOM" ? "BOTTOM" : "TOP";
  const r = await addMark(revisionId, { ...input, side, x: Number(input.x), y: Number(input.y), rotation: Number(input.rotation) || 0 });
  if ("error" in r) return { error: r.error };
  await db.auditLog.create({ data: { userId: user.id, action: "board.markPart", entity: "BomRevision", entityId: revisionId, data: { refDes: r.refDes, side, lineId: input.lineId ?? null, words: input.words ?? null } } });
  refresh(revisionId);
  return { refDes: r.refDes };
}

export async function changeMarkedPart(revisionId: string, id: string, change: { rotation?: number; side?: "TOP" | "BOTTOM"; x?: number; y?: number }): Promise<{ error?: string }> {
  const user = await requireUser("bom.write");
  const r = await changeMark(revisionId, id, change);
  if (r.error) return r;
  await db.auditLog.create({ data: { userId: user.id, action: "board.changeMark", entity: "Placement", entityId: id, data: { revisionId, ...change } } });
  refresh(revisionId);
  return {};
}

export async function removeMarkedParts(revisionId: string, ids?: string[]): Promise<{ removed: number }> {
  const user = await requireUser("bom.write");
  const removed = await removeMarks(revisionId, ids);
  await db.auditLog.create({ data: { userId: user.id, action: "board.removeMarks", entity: "BomRevision", entityId: revisionId, data: { ids: ids ?? "all", removed } } });
  refresh(revisionId);
  return { removed };
}
