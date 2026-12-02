"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { createWorkOrder } from "@/server/operations";

/**
 * "Start work in the SMT factory", at the foot of a BoM's last step: opens the BoM's work order in the Factory part —
 * the one already open for this revision, or a new one for its build quantity (planned, no line or dates yet: those
 * are set there). The BoM's own pages stay as they are.
 */
export async function startWork(revisionId: string): Promise<{ error?: string }> {
  const user = await requireUser("workorder.write");
  const rev = await db.bomRevision.findUnique({ where: { id: revisionId }, select: { buildQty: true } });
  if (!rev) return { error: "That BoM revision no longer exists." };
  const open = await db.workOrder.findFirst({ where: { bomRevisionId: revisionId, status: { notIn: ["DONE", "CANCELLED"] } }, orderBy: { createdAt: "desc" }, select: { id: true } });
  let id = open?.id;
  if (!id) {
    try {
      const wo = await createWorkOrder({ bomRevisionId: revisionId, buildQty: rev.buildQty, plannedStart: null, dueDate: null, lineId: null, notes: null, userId: user.id });
      await db.auditLog.create({ data: { userId: user.id, action: "wo.create", entity: "WorkOrder", entityId: wo.id, data: { from: "bom", revisionId } } });
      id = wo.id;
    } catch (e) {
      return { error: e instanceof Error ? e.message : "The work order could not be made." };
    }
    revalidatePath("/operations", "layout");
  }
  redirect(`/operations/work-orders/${id}`);
}
