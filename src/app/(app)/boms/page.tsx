import Link from "next/link";
import { after } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { allBehind, allDone, bringAllUpToDate } from "@/server/up-to-date";
import Form from "next/form";
import { Upload, Search } from "lucide-react";
import { bomCards } from "@/server/bom-cards";
import { EmptyState, PageHeader } from "@/components/data/page-header";
import { Button } from "@/components/ui/button";
import { BomCard, ScoreLegend } from "@/components/bom/bom-card";
import { BomBulkDelete } from "@/components/bom/bom-bulk-delete";
import { deletedRevision } from "@/server/bom-delete";

export const metadata = { title: "BoMs" };

/** Bringing every saved BoM up to date runs on after the list is sent: give it the time. */
export const maxDuration = 300;

/**
 * Every customer BoM, newest first (Phase 26: picture first): a card each with the board itself, how far the job has
 * got through its steps, the five scores and what needs a look.
 */
export default async function BomsPage({ searchParams }: { searchParams: Promise<{ q?: string; stage?: string; deleted?: string }> }) {
  // When the tool has learned something since the BoMs were last gone over, all of them are brought up to date after
  // this page is sent — the cards then show today's checks without each BoM being opened first.
  if (await allBehind(db)) {
    const all = async () => {
      await bringAllUpToDate(db);
      await allDone(db);
    };
    try {
      after(() => all().catch((e) => console.error("[up-to-date] the run over all BoMs failed", e)));
    } catch {
      void all().catch(() => undefined);
    }
  }
  // The cards come at once; each works out its own steps after (the board check of 24 boards held the whole list back).
  const [all, filters, user] = await Promise.all([bomCards(undefined, { progress: "later" }), searchParams, requireUser()]);
  // Who may delete a BoM or its Gerbers sees the delete buttons on every card.
  const manage = can(user.role, "bom.write");
  const query = filters.q?.trim().toLowerCase() ?? "";
  const cards = all.filter((b) => (!query || `${b.name} ${b.customer} ${b.partNumber ?? ""}`.toLowerCase().includes(query)) && (!filters.stage || b.stage === filters.stage));
  // An address of a revision deleted on purpose comes here (src/app/(app)/boms/[id]/_sections/guard.ts): which, when, by
  // whom, and the same BoM's revision that is left, when there is one.
  const gone = filters.deleted ? await deletedRevision(db, filters.deleted) : null;
  const left = gone?.bom ? all.find((b) => b.name === gone.bom) : undefined;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-baseline gap-2.5">
            BoMs <span className="num text-base font-normal text-muted-foreground">{cards.length}</span>
          </span>
        }
        actions={
          <span className="flex flex-wrap items-center gap-2">
            {/* The overall delete: several BoMs, or only their Gerbers, at once. */}
            {manage && all.length ? <BomBulkDelete rows={all.map((b) => ({ id: b.id, name: b.name, revision: b.revision, customer: b.customer, hasBoard: !!b.board || b.placements > 0 }))} /> : null}
            <Button asChild className="h-10">
              <Link href="/boms/new"><Upload className="size-4" /> Upload BoM</Link>
            </Button>
          </span>
        }
      />
      {gone ? (
        <p role="status" className="mb-4 rounded-md border border-risk-amber/40 bg-risk-amber-soft px-4 py-2.5 text-sm">
          {gone.bom ? <>{gone.bom}{gone.revision ? <> rev <span className="num">{gone.revision}</span></> : null}</> : "That BoM revision"} was deleted
          {gone.by ? <> by {gone.by}</> : null} on <span className="num">{gone.at.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>.
          {left ? (
            <>
              {" "}
              <Link href={`/boms/${left.id}/match`} className="font-medium underline underline-offset-4">
                Open rev {left.revision}
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      <Form action="/boms" className="mb-6 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground" aria-hidden />
          <label htmlFor="bom-search" className="sr-only">Search BoMs</label>
          <input id="bom-search" name="q" defaultValue={filters.q} placeholder="Search" className="h-10 w-full rounded-md border bg-card pr-3 pl-9 text-sm" />
        </div>
        <label htmlFor="bom-stage" className="sr-only">Project stage</label>
        <select id="bom-stage" name="stage" defaultValue={filters.stage ?? ""} className="h-10 rounded-md border bg-card px-3 text-sm">
          <option value="">All stages</option><option value="PROTOTYPE">Prototype</option><option value="NPI">NPI</option><option value="PRODUCTION">Production</option>
        </select>
        <Button type="submit" variant="outline" className="h-10">Filter</Button>
        {query || filters.stage ? <Link href="/boms" className="text-sm underline decoration-border hover:decoration-foreground">Clear filters</Link> : null}
        {cards.length !== all.length ? <span className="num ml-auto text-xs text-muted-foreground">{cards.length} of {all.length}</span> : null}
      </Form>
      {cards.length ? (
        <>
          <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
            {cards.map((b) => <BomCard key={b.id} b={b} manage={manage} />)}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1" aria-label="How to read the bar of steps">
              <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-5 rounded-sm bg-risk-green" aria-hidden /> done</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-5 rounded-sm bg-risk-amber" aria-hidden /> to check</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-5 rounded-sm bg-muted-foreground/25" aria-hidden /> not started</span>
            </span>
            <ScoreLegend />
          </div>
        </>
      ) : (
        <div className="rounded-xl border bg-card">
          <EmptyState title={all.length ? "No assemblies match your filters" : "No BoMs yet"}>{all.length ? <Link href="/boms" className="underline decoration-border hover:decoration-foreground">Show all</Link> : null}</EmptyState>
        </div>
      )}
    </>
  );
}
