import { requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getDisplayCurrency } from "@/lib/prefs";
import { viewerDataFor } from "@/server/board-view";
import { forStudio } from "@/lib/board/studio-data";
import { mechanicalFor } from "@/server/mechanical";
import { MechanicalLoader } from "@/components/bom/mechanical-loader";

/**
 * Step 3, section 3: mechanical parts marked on the board by hand (Phase 67) — screws, standoffs, nuts, washers, and
 * parts the board's files do not place, such as a power module the board is mounted on.
 */
export default async function MechanicalSection({ id }: { id: string }) {
  const user = await requireUser();
  const [mech, data] = await Promise.all([mechanicalFor(id).catch(() => null), getDisplayCurrency().then((c) => viewerDataFor(id, c))]);
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Mechanical parts</h2>
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">Screws, standoffs and parts the files do not place. Pick one, then click the board — once per part.</p>
      </div>
      {mech && data ? (
        <MechanicalLoader revisionId={id} data={forStudio(data)} mech={mech} editable={can(user.role, "bom.write")} />
      ) : (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Add the Gerbers first: marks go on the board.</p>
      )}
    </div>
  );
}
