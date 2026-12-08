import { requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getDisplayCurrency } from "@/lib/prefs";
import { viewerDataFor } from "@/server/board-view";
import { forStudio } from "@/lib/board/studio-data";
import { mechanicalFor } from "@/server/mechanical";
import { MechanicalLoader } from "@/components/bom/mechanical-loader";
import { PageHeader } from "@/components/data/page-header";

/**
 * Step 6, section 2 (optional): mechanical parts marked on the board by hand (Phase 67) — screws, standoffs, nuts,
 * washers, and parts the board's files do not place, such as a power module the board is mounted on. A step of its own
 * until Phase 83; now under the components.
 */
export default async function MechanicalSection({ id }: { id: string }) {
  const user = await requireUser();
  const [mech, data] = await Promise.all([mechanicalFor(id).catch(() => null), getDisplayCurrency().then((c) => viewerDataFor(id, c))]);
  return (
    <div className="space-y-4">
      <PageHeader level={2} title="Mechanical parts" eyebrow="Optional" />
      <p className="max-w-[70ch] text-sm text-muted-foreground">Screws, standoffs, and any other part the files do not place — a heatsink, a bracket, a label. Pick one, then click the board — once per part.</p>
      {mech && data ? (
        <MechanicalLoader revisionId={id} data={forStudio(data)} mech={mech} editable={can(user.role, "bom.write")} />
      ) : (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Add the Gerbers first: marks go on the board.</p>
      )}
    </div>
  );
}
