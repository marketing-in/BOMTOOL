import { workflowFor } from "@/server/workflow";
import { ensureLookedUp } from "@/server/jobs";
import { db } from "@/lib/db";
import { bringUpToDate } from "@/server/up-to-date";

/** A look-up or a price refresh started from a BoM's page runs on after the page is sent: give it the time. */
export const maxDuration = 300;
import { BomStepRail, BomTopBar } from "@/components/bom/bom-section-nav";
import { WorkflowFooter } from "@/components/bom/workflow-footer";

/**
 * Every page of one BoM revision sits in its process: the steps down the left side, the BoM's name and its views
 * (Analysis, Supply chain, 3D view) on top, and Back / Next at the foot.
 */
export default async function BomLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A BoM saved before the tool learned something (a maker's spelling, a better board reader) is brought up to date
  // here, once, before anything of it is shown: fixed rules, no AI, the same for every BoM (src/server/up-to-date.ts).
  await bringUpToDate(db, id);
  const wf = await workflowFor(id);
  if (!wf) return <>{children}</>;
  // Part numbers still to look up at the distributors (a BoM uploaded before the keys were set): started here, once.
  await ensureLookedUp(id).catch((e) => console.error(`[jobs] look-up of ${id} could not start`, e));
  return (
    <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-8">
      <BomStepRail id={id} name={wf.name} states={wf.states} />
      <div className="min-w-0">
        <BomTopBar id={id} name={wf.name} />
        {children}
        <WorkflowFooter id={id} matchBlocked={wf.matchBlocked} heldNote={wf.matchHeld} />
      </div>
    </div>
  );
}
