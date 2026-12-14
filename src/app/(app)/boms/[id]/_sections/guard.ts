import "server-only";
import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { matchWithReadColumns } from "@/server/auto-match";
import { upToDate } from "@/server/up-to-date-once";
import { deletedRevision } from "@/server/bom-delete";

/** A step page opens only for a revision that exists and whose columns are mapped (else the mapping page). */
export async function openRevision(id: string): Promise<{ name: string }> {
  await requireUser();
  const rev = await db.bomRevision.findUnique({ where: { id }, select: { status: true, revision: true, bom: { select: { name: true } } } });
  if (!rev) return revisionMissing(id);
  if (rev.status === "DRAFT") {
    // Uploaded before its board went straight to the footprint match: with its board on file and columns that can be
    // used, it is matched now and opens there. Otherwise its columns come first.
    const user = await requireUser();
    const matched = await matchWithReadColumns(db, id, { userId: user.id, via: "opened-with-board", needBoard: true });
    redirect(matched ? `/boms/${id}/match` : `/boms/${id}/map`);
  }
  // Brought up to date before the step reads anything of it (the layout's run, shared: src/server/up-to-date-once.ts).
  await upToDate(id);
  return { name: `${rev.bom.name} rev ${rev.revision}` };
}

/**
 * A revision that is not there. Deleted on purpose (the audit log has it): the BoMs list says which, when and by whom,
 * and opens the BoM's revision that is left — an address that worked yesterday must not look like lost data. Else the
 * page does not exist.
 */
export async function revisionMissing(id: string): Promise<never> {
  if (await deletedRevision(db, id)) redirect(`/boms?deleted=${encodeURIComponent(id)}`);
  notFound();
}

/** The tab title of a step page: the step, then the BoM. */
export async function stepTitle(id: string, step: string) {
  const rev = await db.bomRevision.findUnique({ where: { id }, select: { revision: true, bom: { select: { name: true } } } });
  return { title: rev ? `${step} — ${rev.bom.name} rev ${rev.revision}` : step };
}
