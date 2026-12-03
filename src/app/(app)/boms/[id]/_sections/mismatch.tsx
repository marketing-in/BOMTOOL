import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { mismatchInputsFor } from "@/server/workflow";
import { PageHeader } from "@/components/data/page-header";
import { MismatchList } from "@/components/bom/mismatch-list";

/**
 * Step 3, section 2: every mismatch in the customer's product in one list — the BoM against the board and the BoM against
 * itself — grouped by what to ask, most serious first. Each row links to its BoM line, and its designator flies the 3D
 * board above to the part. A reviewer can mark a row, or a whole group, "not a problem"; those are listed apart.
 */
export default async function MismatchSection({ id }: { id: string }) {
  await requireUser();
  const rev = await db.bomRevision.findUnique({ where: { id }, select: { status: true } });
  if (!rev) notFound();
  if (rev.status === "DRAFT") redirect(`/boms/${id}/map`);
  // The check and the lines as they are; the page lays the reviewers' calls over them (MismatchList).
  const { match, lines } = await mismatchInputsFor(id);
  return (
    <div className="space-y-4">
      <PageHeader level={2}
        title="Mismatches"
      />
      <MismatchList id={id} match={match} lines={lines} />
    </div>
  );
}
