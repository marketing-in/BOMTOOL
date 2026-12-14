import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BadgeCheck, CircleAlert, CircleCheck } from "lucide-react";
import { getDisplayCurrency, getWorkWeek } from "@/lib/prefs";
import { weekValue } from "@/lib/ops/work-calendar";
import { getFeasibility } from "@/server/feasibility";
import { lineChoice, lineTimeFor } from "@/server/line-time";
import { workflowFor } from "@/server/workflow";
import { boardThumbFor } from "@/server/board-thumb";
import { WORKFLOW, stepState, type StepKey } from "@/lib/bom/workflow";
import { coverageLabel, saidShown, shownPrices } from "@/lib/costing/components";
import { estimateConfidence } from "@/lib/costing/confidence";
import { materialTile } from "@/lib/costing/lead";
import { isAssumed } from "@/lib/board/stackup";
import { termCount } from "@/lib/board/placement-counts";
import { GROUP_LABEL, type CostGroup } from "@/lib/costing/quote";
import { overviewOpen, type Level } from "@/lib/bom/overview";
import { RiskDot } from "@/components/data/badges";
import { Figures } from "@/components/bom/figures";
import { SegBar, type Seg } from "@/components/viz/seg-bar";
import { BoardIso } from "@/components/viz/board-iso";
import { moneyIn, qtyLabel } from "@/components/build/format";
import { cn } from "@/lib/utils";

const GROUP_COLOR: Record<CostGroup, string> = {
  board: "var(--chart-3)",
  components: "var(--chart-1)",
  box: "var(--chart-5)",
  assembly: "var(--chart-2)",
  test: "var(--chart-4)",
  finish: "var(--risk-grey)",
  handling: "color-mix(in srgb, var(--muted-foreground) 45%, transparent)",
  margin: "var(--foreground)",
};
const TIER: Record<number, { label: string; color: string }> = {
  1: { label: "Our stock", color: "var(--risk-green)" },
  2: { label: "Channel partner", color: "var(--chart-3)" },
  3: { label: "Distributor", color: "var(--chart-4)" },
  4: { label: "Marketplace", color: "var(--risk-amber)" },
};
const BADGE: Record<Level | "none", string> = {
  green: "bg-risk-green-soft text-risk-green",
  amber: "bg-risk-amber-soft text-risk-amber",
  red: "bg-risk-red-soft text-risk-red",
  none: "border bg-card text-muted-foreground",
};
const h1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-IN");
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

type Row = { key: StepKey; level: Level | null; figure: string; said: string; extra?: string | null };

/**
 * Step 8 — the overview (Phase 88): the whole job on one page, at the end. What each of the seven steps came to, in
 * one row each with its colour and a way back to it; where the price of a board goes and where the lot's time goes;
 * the components by risk and by source; and what is still open. It adds no figure of its own: every number is the
 * one its step shows (the estimate's price and confidence, step 4's line choice, the step states of the step rail).
 */
export default async function OverviewSection({ id }: { id: string }) {
  const [f, wf, currency, week, thumb] = await Promise.all([getFeasibility(id), workflowFor(id), getDisplayCurrency(), getWorkWeek(), boardThumbFor(id).catch(() => null)]);
  if (!f || !wf) notFound();
  const t = await lineTimeFor(id, undefined, weekValue(week)).catch(() => null);
  const b = f.build;
  const m = moneyIn(currency);
  const q = f.quote;
  const cov = q.coverage;
  const price = shownPrices(q, b.rates.gstPct, cov, currency);
  const conf = estimateConfidence({ coverage: cov, board: b.board });
  const tile = materialTile(b.material);
  const days = Math.max(1, Math.ceil(f.capacity.days));
  const facts = b.board.facts;
  const assumed = [isAssumed(facts.said?.thicknessMm) ? `${facts.thicknessMm} mm` : null, isAssumed(facts.said?.copperOz) ? `${facts.copperOz} oz copper` : null, isAssumed(facts.said?.finish) ? facts.finish : null].filter((x): x is string => !!x);

  // ── Step 4: the line the route plans the job on, and the one that would finish first (the step's own rule).
  const choice = t ? lineChoice(t) : null;
  const fitting = choice?.offers.filter((o) => o.fits).length ?? 0;
  const planned = choice?.pick.planned ?? null;
  const earliest = choice?.pick.earliest ?? null;
  const lineLevel: Level | null = !choice ? null : !fitting ? "red" : planned && planned.fits ? "green" : "amber";

  // ── Step 6: the lines that are bought, by risk and by where most of each comes from.
  const bought = b.lines.filter((l) => !l.dnp && !l.excluded);
  const risk = { green: 0, amber: 0, red: 0, unscored: 0, none: 0 };
  for (const l of bought) {
    const lv = l.risk?.level;
    risk[!l.partId ? "none" : lv === "green" || lv === "amber" || lv === "red" ? lv : "unscored"]++;
  }
  const bySource = new Map<number, number>();
  let noSource = 0;
  for (const l of bought) {
    const main = [...l.plan].sort((a, z) => z.qty - a.qty)[0];
    if (main && TIER[main.tier]) bySource.set(main.tier, (bySource.get(main.tier) ?? 0) + 1);
    else noSource++;
  }
  const flagged = b.lines.filter((l) => l.flags?.length).length;

  // ── Per board: the estimate's own rows, by group.
  const groups = new Map<CostGroup, number>();
  for (const r of q.rows) groups.set(r.group, (groups.get(r.group) ?? 0) + r.perBoard);
  const boardCost = groups.get("board") ?? 0;
  const partsCost = groups.get("components") ?? 0;

  const state = (key: StepKey) => {
    const step = WORKFLOW.find((s) => s.key === key)!;
    return stepState(step, wf.states);
  };
  const levelOf = (key: StepKey): Level | null => {
    const s = state(key);
    return !s ? null : s.state === "done" ? "green" : "amber";
  };
  const rows: Row[] = [
    { key: "bom", level: levelOf("bom"), figure: plural(b.lines.length, "line"), said: state("bom")?.note ?? "Not read yet", extra: flagged ? `${plural(flagged, "line")} with a finding` : null },
    {
      key: "gerbers",
      level: levelOf("gerbers"),
      figure: `${h1(facts.widthMm)} × ${h1(facts.heightMm)} mm`,
      said: [`${plural(facts.layers, "layer")} · ${facts.thicknessMm} mm`, state("gerbers")?.note].filter(Boolean).join(" · "),
      extra: assumed.length ? `Assumed: ${assumed.join(", ")}` : null,
    },
    { key: "footprint", level: state("footprint") ? (wf.matchBlocked ? "red" : levelOf("footprint")) : null, figure: wf.matchBlocked ? "Board and BoM disagree" : state("footprint")?.state === "done" ? "Matches" : "To check", said: state("footprint")?.note ?? "No board to check the BoM against" },
    {
      key: "lines",
      level: lineLevel,
      figure: planned ? planned.code : earliest ? earliest.code : "No line",
      said: choice
        ? [
            planned ? `Planned on ${planned.code}: ${h1(planned.hours)} h for ${qtyLabel(t!.qty)}` : null,
            earliest && (!planned || earliest.lineId !== planned.lineId) ? `finishes first on ${earliest.code}` : null,
            `${fitting} of ${plural(choice.offers.length, "line")} can build it`,
          ]
            .filter(Boolean)
            .join(" · ")
        : "Line check not available",
      extra: `${termCount("smt", f.joints.smt.TOP.placements + f.joints.smt.BOTTOM.placements)}${f.joints.tht.parts ? ` · ${termCount("tht", f.joints.tht.parts)}` : ""}`,
    },
    {
      key: "board",
      level: conf.board.level,
      figure: boardCost ? `${m.unit(boardCost)} a board` : "No price",
      said: [b.board.chosenName ?? "No fab chosen", `price: ${conf.board.label}`, b.board.leadDays !== null ? `${b.board.leadDays} days to deliver` : null].filter(Boolean).join(" · "),
    },
    {
      key: "parts",
      level: risk.red || risk.none ? "red" : conf.lines.level,
      figure: partsCost ? `${m.unit(partsCost)} a board` : "No price",
      said: [cov ? coverageLabel(cov) : null, risk.red ? `${risk.red} red risk` : null, risk.none ? `${plural(risk.none, "line")} with no part` : null].filter(Boolean).join(" · ") || "Nothing to buy",
      extra: tile.known || tile.note ? `Material ${tile.value}${tile.unit ? ` ${tile.unit}` : ""}${tile.note ? ` · ${tile.note}` : ""}` : null,
    },
    { key: "estimate", level: conf.firm ? "green" : conf.level, figure: `${saidShown(price, "unit", { unit: true })} a board`, said: `Lot of ${qtyLabel(f.qty)}: ${saidShown(price, "lot")} · ${conf.firm ? "firm price" : "estimate, not a quote"}` },
  ];

  const open = overviewOpen({
    steps: WORKFLOW.filter((s) => !s.summary).map((s) => ({ key: s.key, state: stepState(s, wf.states) })),
    red: wf.matchBlocked ? ["footprint"] : [],
    warnings: b.warnings,
    estimate: { firm: conf.firm, level: conf.level, why: conf.why },
  });

  const money: Seg[] = (Object.keys(GROUP_LABEL) as CostGroup[]).map((g) => ({ key: g, label: GROUP_LABEL[g], value: Math.max(0, groups.get(g) ?? 0), color: GROUP_COLOR[g], text: m.unit(groups.get(g) ?? 0) }));
  const time: Seg[] = f.capacity.stages.map((s, i) => ({ key: s.key, label: s.label, value: s.hours, color: `var(--chart-${(i % 5) + 1})`, text: `${h1(s.hours)} h` }));
  const riskSegs: Seg[] = [
    { key: "green", label: "Low risk", value: risk.green, color: "var(--risk-green)" },
    { key: "amber", label: "To watch", value: risk.amber, color: "var(--risk-amber)" },
    { key: "red", label: "High risk", value: risk.red, color: "var(--risk-red)" },
    { key: "unscored", label: "Not scored", value: risk.unscored, color: "var(--risk-grey)" },
    { key: "none", label: "No part yet", value: risk.none, color: "color-mix(in srgb, var(--risk-red) 35%, transparent)" },
  ];
  const sourceSegs: Seg[] = [...[1, 2, 3, 4].map((tier) => ({ key: `t${tier}`, label: TIER[tier].label, value: bySource.get(tier) ?? 0, color: TIER[tier].color })), { key: "none", label: "No source", value: noSource, color: "var(--risk-red)" }];

  return (
    <div className="space-y-12">
      {/* The answer first: the board, what a board costs, the lot, the time on our line and the wait for material. */}
      <section aria-label="The job" className="grid items-center gap-8 rounded-xl border bg-card p-6 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <div className="grid place-items-center">
          {thumb ? (
            <BoardIso revisionId={id} width={thumb.width} height={thumb.height} thickness={thumb.thickness} artwork={thumb.artwork} maskColor={thumb.maskColor} parts={thumb.parts} label={`${f.title} in 3D`} className="max-h-44 w-full" />
          ) : null}
        </div>
        <div className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-2 text-xl font-semibold tracking-tight">{f.title}</h2>
            <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-semibold", conf.firm ? "bg-risk-green-soft" : conf.level === "red" ? "bg-risk-red-soft" : "bg-risk-amber-soft")}>
              {conf.firm ? <BadgeCheck className="size-4 text-risk-green" aria-hidden /> : <CircleAlert className={cn("size-4", conf.level === "red" ? "text-risk-red" : "text-risk-amber")} aria-hidden />}
              {conf.firm ? "Firm price" : "Estimate, not a quote"}
            </span>
            <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm", open.length ? "text-foreground" : "text-risk-green")}>
              {open.length ? <RiskDot level={open.some((o) => o.level === "red") ? "red" : "amber"} /> : <CircleCheck className="size-4" aria-hidden />}
              {open.length ? `${plural(open.length, "thing")} open` : "Nothing open"}
            </span>
          </div>
          <Figures
            label="The job"
            items={[
              { label: "Price a board", value: saidShown(price, "unit", { unit: true }), note: "ex-GST", tone: conf.firm ? undefined : conf.level },
              { label: `Lot of ${qtyLabel(f.qty)}`, value: saidShown(price, "lot") },
              { label: f.smtLine ? `On the line · ${f.smtLine.code}` : "On the line", value: days, unit: days === 1 ? "working day" : "working days" },
              { label: "Material", value: tile.value, unit: tile.unit, tone: tile.known ? undefined : "amber", title: tile.note },
            ]}
          />
        </div>
      </section>

      {/* Every step in its order: its colour, what it came to, and the way back to it. */}
      <section aria-labelledby="ov-steps">
        <h2 id="ov-steps" className="mb-4 text-lg font-semibold tracking-tight">Step by step</h2>
        <ol className="divide-y overflow-hidden rounded-xl border bg-card">
          {rows.map((r) => {
            const step = WORKFLOW.find((s) => s.key === r.key)!;
            return (
              <li key={r.key}>
                <Link href={`/boms/${id}${step.path}`} className="group grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3.5 outline-none transition-colors duration-150 hover:bg-muted/50 focus-visible:bg-muted/60 sm:grid-cols-[2.25rem_11rem_minmax(0,1fr)_auto]">
                  <span className={cn("grid size-9 place-items-center rounded-md text-sm font-semibold", BADGE[r.level ?? "none"])}>{step.n}</span>
                  <span className="font-medium">{step.label}</span>
                  <span className="col-start-2 min-w-0 text-sm text-muted-foreground sm:col-start-auto">
                    <span className="block">{r.said}</span>
                    {r.extra ? <span className={cn("mt-0.5 block text-xs", r.extra.startsWith("Assumed") ? "text-risk-amber" : undefined)}>{r.extra}</span> : null}
                  </span>
                  <span className="col-start-3 row-span-2 row-start-1 flex items-center gap-2 sm:col-start-auto sm:row-span-1 sm:row-start-auto">
                    <span className={cn("num text-right text-sm font-semibold whitespace-nowrap", r.level === "red" && "text-risk-red", r.level === "amber" && "text-risk-amber")}>{r.figure}</span>
                    <ArrowRight className="size-4 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden />
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="grid gap-x-10 gap-y-12 lg:grid-cols-2">
        <section aria-labelledby="ov-money">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="ov-money" className="text-lg font-semibold tracking-tight">Where a board&apos;s price goes</h2>
            <span className="num text-sm text-muted-foreground">{saidShown(price, "unit", { unit: true })} at {qtyLabel(f.qty)}</span>
          </div>
          <SegBar thick label="A board's price by group" segs={money} />
        </section>
        <section aria-labelledby="ov-time">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="ov-time" className="text-lg font-semibold tracking-tight">Where the lot&apos;s time goes</h2>
            <span className="num text-sm text-muted-foreground">
              {h1(f.capacity.totalHours)} h · {plural(days, "working day")}
              {f.capacity.bottleneck ? ` · slowest: ${f.capacity.bottleneck}` : ""}
            </span>
          </div>
          <SegBar thick label="The lot's hours by stage" segs={time} />
        </section>
        <section aria-labelledby="ov-risk">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="ov-risk" className="text-lg font-semibold tracking-tight">Components by risk</h2>
            <span className="num text-sm text-muted-foreground">{plural(bought.length, "line")} to buy</span>
          </div>
          <SegBar thick label="Lines to buy by risk" segs={riskSegs} />
        </section>
        <section aria-labelledby="ov-source">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="ov-source" className="text-lg font-semibold tracking-tight">Components by source</h2>
            <span className="text-sm text-muted-foreground">where most of each line comes from</span>
          </div>
          <SegBar thick label="Lines to buy by source" segs={sourceSegs} />
        </section>
      </div>

      {/* What still stands between this estimate and a build, each with the step that settles it. */}
      <section aria-labelledby="ov-open">
        <h2 id="ov-open" className="mb-4 text-lg font-semibold tracking-tight">Still open</h2>
        {open.length ? (
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {open.map((o, i) => {
              const step = WORKFLOW.find((s) => s.key === o.step)!;
              return (
                <li key={i}>
                  <Link href={`/boms/${id}${step.path}`} className="group flex items-start gap-3 px-4 py-3 text-sm outline-none transition-colors duration-150 hover:bg-muted/50 focus-visible:bg-muted/60">
                    <RiskDot level={o.level} className="mt-1.5" />
                    <span className="min-w-0 flex-1">{o.text}</span>
                    <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground group-hover:text-foreground">
                      {step.n}. {step.label}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="flex items-center gap-2 rounded-xl border bg-risk-green-soft px-4 py-3 text-sm">
            <CircleCheck className="size-4 text-risk-green" aria-hidden /> Every step is settled: the price is firm and the job can start.
          </p>
        )}
      </section>
    </div>
  );
}
