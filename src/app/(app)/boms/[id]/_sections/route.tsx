import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowRight, ChevronDown, ShieldHalf } from "lucide-react";
import { getDisplayCurrency } from "@/lib/prefs";
import { getViewerData } from "@/server/board-view";
import { processCheckFor } from "@/server/lines";
import { getBuild } from "@/server/build";
import { IPC_CLASSES, SOLDER_PROCESSES } from "@/knowledge/process-class";
import type { Level } from "@/lib/ops/machines";
import { STAGE_LABEL, refList, type RouteStage } from "@/lib/ops/route";
import { PageHeader } from "@/components/data/page-header";
import { Figures } from "@/components/bom/figures";
import { ProcessFlow, type FlowNode } from "@/components/viz/process-flow";
import { stepIcon } from "@/components/viz/step-icon";
import { cn } from "@/lib/utils";
import { isAssumed, type Said } from "@/lib/board/stackup";
import { pasteForStep } from "@/components/feasibility/paste-step";
import { mg, n0 } from "@/components/feasibility/format";

const NODE: Record<Level, string> = {
  green: "border-risk-green/50 bg-risk-green-soft text-risk-green",
  amber: "border-risk-amber bg-risk-amber-soft text-risk-amber",
  red: "border-risk-red bg-risk-red-soft text-risk-red",
};

/**
 * Step 4, section 2 — the process route (Phase 25: picture first): the route as a chain of icons, then one slim row per step that
 * opens to why this product needs it, its parts, its checks and its links. Steps with a watch-out are open already.
 */
export default async function RouteSection({ id }: { id: string }) {
  const [data, pc, build] = await Promise.all([getViewerData(id, await getDisplayCurrency()), processCheckFor(id).catch(() => null), getBuild(id).catch(() => null)]);
  if (!data) notFound();
  // The BoM's process and IPC class (step 1): what this route is built for.
  const job = build?.job.now ?? null;
  // The process the board goes through. Preparation (kitting, baking) is the stores' work before the line, not a
  // step of the route shown here; it still counts in the costing and in the paste and joints figures. Setting a line
  // for leaded solder is work on the line, and is shown.
  const steps = data.route.filter((s) => s.stage !== "prep" || s.key === "leaded-changeover");
  const checked = new Map((pc?.check.steps ?? []).map((s) => [s.key, s]));
  const lines = [...new Set(steps.map((s) => s.where?.line).filter((x): x is string => !!x))];
  const smtPasses = new Set(steps.filter((s) => s.stage === "smt").map((s) => s.side)).size;
  const watch = steps.filter((s) => s.watch);
  const stages = [...new Set(steps.map((s) => s.stage))] as RouteStage[];
  const number = new Map(steps.map((s, i) => [s.key, i + 1]));
  const levelOf = (key: string, hasWatch: boolean): Level => {
    const c = checked.get(key)?.level ?? "green";
    return c === "green" && hasWatch ? "amber" : c;
  };
  // The paste each side takes and the board it goes on (Phase 89): the build's own figures, as "Paste & joints" and the
  // bare board step show them. Paste worked out from the parts is of the placed ones only, and says so.
  const partial = (data.placedOfBom?.notPlaced ?? 0) > 0;
  const pasteOn = new Map(steps.map((s) => [s.key, pasteForStep(s.key, build?.paste, partial)]));
  const placedOn = (side: "TOP" | "BOTTOM") => steps.find((s) => s.key === `place-${side.toLowerCase()}`)?.refs.length ?? 0;
  const b = data.board;
  const sides = (["TOP", "BOTTOM"] as const).filter((s) => placedOn(s) > 0);
  const sideWord = { TOP: "top", BOTTOM: "bottom" } as const;
  const pasteSides = build?.paste.sides ?? [];
  const boardFacts: { label: string; value: string; note?: string; said?: Said }[] = [
    { label: "Board size", value: `${Number(b.width.toFixed(1))} × ${Number(b.height.toFixed(1))} mm` },
    { label: "Layers", value: String(b.layerCount), said: b.said?.layers },
    { label: "Thickness", value: `${b.thickness} mm`, said: b.said?.thicknessMm },
    { label: "Copper", value: `${b.copperOz ?? 1} oz`, said: b.said?.copperOz },
    { label: "Finish", value: b.finish, said: b.said?.finish },
    ...(sides.length ? [{ label: "SMT parts", value: n0(sides.reduce((n, s) => n + placedOn(s), 0)), note: sides.map((s) => `${n0(placedOn(s))} ${sideWord[s]}`).join(" · ") }] : []),
    ...(build && pasteSides.length
      ? [{ label: "Solder paste a board", value: mg(build.paste.gramsPerBoard), note: `${pasteSides.map((s) => `${mg(s.grams)} ${sideWord[s.side]}`).join(" · ")}${partial && pasteSides.some((s) => s.source === "packages") ? " · placed parts only" : ""}` }]
      : []),
  ];
  const nodes: FlowNode[] = steps.map((s) => {
    const c = checked.get(s.key);
    return {
      key: s.key,
      title: s.title,
      stage: s.stage,
      level: levelOf(s.key, !!s.watch),
      how: c?.how ?? (s.where ? "machine" : s.stage === "fab" ? "bought-in" : "bench"),
      where: c?.machines.length ? c.machines : s.where ? [`${s.where.line} · ${s.where.equipment ?? s.where.lineName}`] : [],
      note: s.watch ?? c?.note ?? null,
      masking: s.masking ?? null,
      href: `#${s.key}`,
      value: pasteOn.get(s.key)?.short ?? (s.key.startsWith("place-") ? `${n0(s.refs.length)} parts` : null),
      facts: pasteOn.get(s.key)?.facts,
    };
  });

  return (
    <>
      <PageHeader level={2} title={`Process route${data.product ? ` — ${data.product.name}` : ""}`} />

      {job ? (
        <p className="mb-4 flex flex-wrap items-center gap-2 text-sm" aria-label="Process and quality class">
          <span className={cn("rounded-md border px-2.5 py-1 font-medium", job.leaded ? "border-risk-amber/40 bg-risk-amber-soft" : "bg-card")}>
            {SOLDER_PROCESSES[job.process].label}
            {job.processSet ? null : <span className="font-normal text-muted-foreground"> · default</span>}
          </span>
          <span className={cn("rounded-md border px-2.5 py-1 font-medium", job.class3 ? "border-risk-amber/40 bg-risk-amber-soft" : "bg-card")}>
            {IPC_CLASSES[job.ipcClass].label}
            {job.classSet ? null : <span className="font-normal text-muted-foreground"> · default</span>}
          </span>
          <Link href={`/boms/${id}`} className="text-xs text-muted-foreground underline decoration-border hover:text-foreground">Set on step 1</Link>
        </p>
      ) : null}

      <Figures
        className="mb-6"
        items={[
          { label: "Steps", value: steps.length },
          {
            label: "Lines, in order",
            value: lines.length ? (
              <span className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
                {lines.map((l, i) => (
                  <span key={l} className="inline-flex items-center gap-1">
                    {i ? <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden /> : null}
                    <span className="rounded-md bg-primary px-1.5 py-1 text-sm leading-none font-semibold tracking-normal text-primary-foreground">{l}</span>
                  </span>
                ))}
              </span>
            ) : (
              "—"
            ),
          },
          { label: "SMT passes", value: smtPasses || "none", unit: smtPasses === 2 ? "both sides" : smtPasses === 1 ? "one side" : undefined },
          { label: "Watch-outs", value: watch.length, tone: watch.length ? "amber" : "green" },
        ]}
      />

      <div className="mb-8 rounded-xl border bg-card p-5">
        <dl aria-label="The board on this route" className="mb-5 flex flex-wrap gap-x-8 gap-y-3 border-b pb-4">
          {boardFacts.map((f) => (
            <div key={f.label}>
              <dt className="text-xs text-muted-foreground">{f.label}</dt>
              <dd className="num text-sm font-semibold">
                {f.value}
                {isAssumed(f.said) ? <span className="ml-1.5 text-xs font-normal text-risk-amber">assumed</span> : null}
              </dd>
              {f.note ? <dd className="num text-xs text-muted-foreground">{f.note}</dd> : null}
            </div>
          ))}
        </dl>
        <ProcessFlow nodes={nodes} />
      </div>

      <div className="space-y-6">
        {stages.map((stage) => (
          <section key={stage} aria-labelledby={`stage-${stage}`}>
            <h3 id={`stage-${stage}`} className="mb-2 text-sm font-semibold text-muted-foreground">{STAGE_LABEL[stage]}</h3>
            <ol className="space-y-1.5">
              {steps
                .filter((s) => s.stage === stage)
                .map((s) => {
                  const Icon = stepIcon(s.key);
                  const paste = pasteOn.get(s.key);
                  return (
                    <li key={s.key} id={s.key} className="scroll-mt-24 rounded-xl target:ring-2 target:ring-primary/50">
                      <details open={!!s.watch} className="group rounded-xl border bg-card">
                        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-xl px-3 py-2 outline-none select-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                          <span className="num grid size-6 shrink-0 place-items-center rounded-md bg-muted text-[11px] font-medium">{number.get(s.key)}</span>
                          <span className={cn("grid size-9 shrink-0 place-items-center rounded-md border-2", NODE[levelOf(s.key, !!s.watch)])}>
                            <Icon className="size-[18px]" aria-hidden />
                          </span>
                          <h4 className="min-w-0 flex-1 truncate text-sm font-medium">{s.title}</h4>
                          {paste ? <span className="num shrink-0 text-sm font-semibold">{paste.short}</span> : null}
                          {s.masking?.needed ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-risk-amber/40 bg-risk-amber-soft px-2 py-0.5 text-[11px] font-medium">
                              <ShieldHalf className="size-3 text-risk-amber" aria-hidden /> Masking
                            </span>
                          ) : null}
                          {s.where ? (
                            <span className="hidden max-w-[45%] shrink-0 truncate text-xs text-muted-foreground sm:block">
                              <span className="num font-medium text-foreground">{s.where.line}</span> · {s.where.equipment ?? s.where.lineName}
                            </span>
                          ) : null}
                          <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" aria-hidden />
                        </summary>
                        <div className="space-y-2 border-t px-4 py-3 sm:pl-[5.5rem]">
                          <p className="max-w-prose text-sm">{s.why}</p>
                          {paste ? (
                            <div>
                              <dl className="flex flex-wrap gap-x-6 gap-y-2">
                                {paste.facts.map(([k, v]) => (
                                  <div key={k}>
                                    <dt className="text-xs text-muted-foreground">{k}</dt>
                                    <dd className="num text-sm font-medium">{v}</dd>
                                  </div>
                                ))}
                              </dl>
                              <p className="mt-1.5 text-xs text-muted-foreground">
                                Paste {paste.note} · <Link href={`/boms/${id}/paste`} className="underline decoration-border hover:text-foreground">Paste &amp; joints</Link>
                              </p>
                            </div>
                          ) : null}
                          {s.watch ? (
                            <p className="flex max-w-prose items-start gap-1.5 text-sm text-risk-amber">
                              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {s.watch}
                            </p>
                          ) : null}
                          {s.masking ? (
                            <p className="flex max-w-prose items-start gap-1.5 text-xs text-muted-foreground">
                              <ShieldHalf className={cn("mt-0.5 size-3.5 shrink-0", s.masking.needed ? "text-risk-amber" : "text-risk-green")} aria-hidden />
                              <span><span className="font-medium text-foreground">{s.masking.needed ? "Masking" : "No masking"}</span> — {s.masking.what}</span>
                            </p>
                          ) : null}
                          {s.refs.length ? (
                            <p className="num text-xs text-muted-foreground" title={s.refs.join(", ")}>
                              {s.refs.length} part{s.refs.length === 1 ? "" : "s"}: {refList(s.refs, 16)}
                            </p>
                          ) : null}
                          {s.checks.length ? <p className="text-xs text-muted-foreground">Checks: {s.checks.join(" · ")}</p> : null}
                          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs">
                            {s.refs.length ? (
                              <Link href={`/boms/${id}/viewer?step=${s.key}`} className="font-medium hover:underline">Show in 3D →</Link>
                            ) : null}
                            {s.machine ? (
                              <Link href={`/knowledge/dictionary/${s.machine}`} className="text-muted-foreground hover:text-foreground">{s.machineName ?? "The machine"} →</Link>
                            ) : null}
                            {s.article ? (
                              <Link href={`/knowledge/${s.article}`} className="text-muted-foreground hover:text-foreground">{s.articleTitle ?? "How it works"} →</Link>
                            ) : null}
                          </div>
                        </div>
                      </details>
                    </li>
                  );
                })}
            </ol>
          </section>
        ))}
      </div>
    </>
  );
}
