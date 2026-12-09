import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getDisplayCurrency } from "@/lib/prefs";
import { getViewerData } from "@/server/board-view";
import { lineFitFor, loadLines } from "@/server/lines";
import { simLine } from "@/lib/ops/sim-stations";
import { machineCard } from "@/lib/ops/machine-card";
import { sectionHref } from "@/lib/bom/workflow";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/data/page-header";
import { LineLoader } from "@/components/line/line-loader";
import { FactoryStage } from "@/components/ops/factory-stage";

/** ?smt=all: every line together in one hall, in place of one line's simulation. Lower case, so it cannot be a line's code. */
const ALL = "all";
const TYPE_LABEL: Record<string, string> = { SMT: "SMT", THT: "Through-hole", MIXED: "SMT + THT", BOX_BUILD: "Box build" };

/**
 * This board on one of our SMT lines: the line's own machines in flow order (src/lib/ops/sim-stations.ts) with the
 * rates from our machine sheets, starting on the line the route plans the job on (else the best fit, said so). `smt` in the query picks another line;
 * `smt=all` shows all our lines stood in one hall (the whole-factory view of the Lines page), to look over or walk.
 */
export default async function SmtLineSection({ id, searchParams }: { id: string; searchParams: { smt?: string; qty?: string } }) {
  await requireUser();
  const [data, lines, plant] = await Promise.all([
    getViewerData(id, await getDisplayCurrency()),
    db.line.findMany({ where: { active: true, type: { in: ["SMT", "MIXED"] } }, orderBy: [{ sortOrder: "asc" }, { code: "asc" }], include: { machines: { orderBy: { position: "asc" } } } }),
    lineFitFor(id),
  ]);
  if (!data) notFound();
  const ours = lines.map((l) => ({ code: l.code, name: l.name, sim: simLine(l) })).filter((l): l is { code: string; name: string; sim: NonNullable<ReturnType<typeof simLine>> } => !!l.sim);
  // First the line the process route plans the SMT job on: the one the price, step 7's shifts and step 4's "Planned
  // line" go by (PlantCheck.planned, review finding 64) — not the machine check's best fit, which can be another.
  const planned = plant?.planned.smt ?? null;
  const best = plant?.use.smt ?? null;
  const plannedHere = ours.find((l) => l.code === planned) ?? null;
  const chosen = ours.find((l) => l.code === searchParams.smt) ?? null;
  const pick = chosen ?? plannedHere ?? ours.find((l) => l.code === best) ?? ours[0] ?? null;
  // Shown in place of the planned line, when nobody picked one: why, in a line.
  const instead =
    chosen || plannedHere || !pick
      ? null
      : planned
        ? `The planned line, ${planned}, is missing a printer, placer or oven on file. Showing ${pick.code}.`
        : `No SMT line is planned for this board yet. Showing ${pick.code}${pick.code === best ? ", the best fit by the machine check" : ""}.`;
  // What the mounter places: the route's pick-and-place steps, the same count step 4 gives (through-hole parts,
  // do-not-populate parts, fiducials and test points are not placed on this line).
  const smt = data.route.filter((s) => s.key.startsWith("place-")).reduce((n, s) => n + s.refs.length, 0);
  const keep = searchParams.qty ? { qty: searchParams.qty } : {};
  const all = searchParams.smt === ALL;
  // The hall: every line of the plant, as on the Lines page. A line this section simulates opens here, any other on the Lines page.
  const here = new Set(ours.map((l) => l.code));
  const hall = all
    ? (await loadLines()).map((l) => ({
        code: l.code,
        name: l.name.replace(/^.*—\s*/, ""),
        type: TYPE_LABEL[l.type] ?? l.type,
        active: l.active,
        running: l.workOrders.length > 0,
        href: here.has(l.code) ? sectionHref(id, "line", { ...keep, smt: l.code }) : `/operations/lines?line=${encodeURIComponent(l.code)}`,
        machines: l.machines.map(machineCard).map((m) => ({ id: m.id, type: m.type, vendor: m.vendor, model: m.model, short: m.short, color: m.color, position: m.position })),
      }))
    : null;
  const standing = hall?.filter((l) => l.active && l.machines.length) ?? [];
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const flow = pick ? pick.sim.stations.map((s) => s.machine).join(" → ") : "loader → paste printer → SPI → pick-and-place → reflow → AOI → X-ray";

  return (
    <>
      <PageHeader
        level={2}
        title={hall ? "All lines" : pick ? pick.name : "SMT line"}
        eyebrow={
          hall ? (
            <span>
              {count(standing.length, "line")} · {count(standing.reduce((n, l) => n + l.machines.length, 0), "machine")}
            </span>
          ) : (
            <span title={flow}>{pick ? pick.code : "Generic line"} · <span className="num">{smt}</span> parts placed</span>
          )
        }
      />
      {ours.length ? (
        <div role="group" aria-label="Line" className="mb-4 inline-flex gap-1 rounded-lg border bg-card p-1 text-sm">
          {ours.map((l) => {
            const on = !all && l.code === pick?.code;
            return (
              <Link
                key={l.code}
                href={sectionHref(id, "line", { ...keep, smt: l.code })}
                scroll={false}
                aria-current={on ? "true" : undefined}
                className={cn("inline-flex h-9 items-center gap-1.5 rounded-md px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
              >
                {l.code}
                {/* As step 4 names them: the route's planned line, and the machine check's best fit when that is another. */}
                {l.code === planned ? (
                  <span className={cn("text-xs font-normal", on ? "text-primary-foreground/80" : "text-primary")}>planned</span>
                ) : l.code === best ? (
                  <span className={cn("text-xs font-normal", on ? "text-primary-foreground/80" : "text-risk-green")}>best fit</span>
                ) : null}
              </Link>
            );
          })}
          <Link
            href={sectionHref(id, "line", { ...keep, smt: ALL })}
            scroll={false}
            aria-current={all ? "true" : undefined}
            title="All our lines together in one hall, to look over or walk through"
            className={cn("inline-flex h-9 items-center gap-1.5 rounded-md px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring", all ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
          >
            All lines
          </Link>
        </div>
      ) : null}
      {hall ? (
        <FactoryStage lines={hall} />
      ) : (
        <>
          {instead ? <p className="mb-3 max-w-prose text-sm text-muted-foreground">{instead}</p> : null}
          <LineLoader data={data} line={pick?.sim ?? null} />
          <p className="mt-3 text-xs text-muted-foreground" title="Stations and rates come from our machine sheets. Inspection results are simulated — repeatable for this board — not measurements from our machines.">
            <span className="rounded-md bg-risk-amber-soft px-2 py-0.5 font-medium text-risk-amber">Simulated</span> inspection results
          </p>
        </>
      )}
    </>
  );
}
