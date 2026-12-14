import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { lineTimeFor } from "@/server/line-time";
import { chooseLines, lotHoursOn, type LineOffer } from "@/lib/ops/line-time";
import { getWorkWeek } from "@/lib/prefs";
import { weekLabel, weekValue } from "@/lib/ops/work-calendar";
import { WorkWeekPicker } from "@/components/ops/work-week-picker";
import { CHIP_ORDER, kindOf, readSpecs } from "@/lib/ops/machines";
import { PageHeader } from "@/components/data/page-header";
import { LineFitPanel } from "@/components/ops/line-fit";
import { Figures } from "@/components/bom/figures";
import { BuildQtyPicker } from "@/components/bom/build-qty-picker";
import { PLACEMENT_TERMS, termCount } from "@/lib/board/placement-counts";
import { cn } from "@/lib/utils";


const when = (d: Date | null) =>
  d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) : "—";
const day = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const h1 = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 1 });
const pair = (p?: [number, number]) => (p ? `${p[0]} × ${p[1]}` : "—");

/** A table that is not needed at first glance: its title and headline, opened on a tap. */
function Fold({ title, note, hint, children, open }: { title: string; note?: React.ReactNode; hint?: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group rounded-xl border bg-card">
      <summary title={hint} className="flex min-h-14 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-5 py-3 outline-none select-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <h3 className="text-base font-semibold">{title}</h3>
        {note ? <span className="ml-auto text-sm text-muted-foreground">{note}</span> : null}
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform duration-150 group-open:rotate-180", !note && "ml-auto")} aria-hidden />
      </summary>
      <div className="border-t px-5 py-3">{children}</div>
    </details>
  );
}

/**
 * Step 4, section 1 — line fit: which of our lines and machines can build this board (smallest chip, finest pitch, largest and
 * tallest part, board size — machine by machine), how long the lot takes on each line, what the lines really took on
 * older jobs, and what they are running now, so the earliest finish is one read.
 */
export default async function LineFitSection({ id, searchParams }: { id: string; searchParams: { qty?: string } }) {
  const user = await requireUser();
  const want = Number(searchParams.qty);
  const week = await getWorkWeek();
  const t = await lineTimeFor(id, Number.isFinite(want) && want > 0 ? want : undefined, weekValue(week));
  if (!t) notFound();
  const canEdit = can(user.role, "lines.write");
  const canQty = can(user.role, "bom.write");
  const placements = t.job.sides.reduce((s, x) => s + x.placements, 0);
  // Two answers, each named (fix workbook D-20): the line the route plans the job on (the price and the shifts follow
  // it), and the line that would finish this lot first with what the lines are running now. "Planned" is the route's
  // own line (review finding 64), not the machine check's best fit — the panel names that one apart when it differs.
  const offers: LineOffer[] = t.estimates.map((e) => {
    const now = t.now.find((n) => n.lineId === e.lineId)!;
    const check = t.plant.lines.find((l) => l.lineId === e.lineId);
    const fit = check?.level;
    // A line not marked "yes" for what the job asks (leaded solder, IPC class 3) is not offered, however soon it is
    // free: the one rule's answer (lineMayTake, src/lib/ops/machines.ts), as the schedule goes by.
    return { lineId: e.lineId, code: e.code, fits: (fit === "green" || fit === "amber") && check?.take.answer === "yes", hours: lotHoursOn(e), freeAt: now.freeAt, finishAt: now.finishAt };
  });
  const pick = chooseLines(offers, t.plant.planned.smt);
  const first = pick.earliest;
  const firstE = first ? t.estimates.find((e) => e.lineId === first.lineId)! : null;
  const sooner = first && pick.planned ? (pick.planned.finishAt.getTime() - first.finishAt.getTime()) / 86_400_000 : 0;

  return (
    <div className="space-y-5">
      <PageHeader level={2}
        title="Our lines"
        eyebrow={<span className="num" title={PLACEMENT_TERMS.smt.means}>{termCount("smt", placements)} · {t.job.sides.length === 2 ? "both sides" : "one side"} · {t.qty.toLocaleString("en-IN")} boards</span>}
        // The BoM's one build quantity: choosing another here changes it for every step (Phase 62).
        actions={<BuildQtyPicker revisionId={id} quantities={t.quantities} current={t.qty} disabled={!canQty} />}
      />

      {first && firstE ? (
        <div>
          {/* Every figure says its line and what it holds, so it is not read against another step's (D-19). */}
          <Figures
            label="Earliest finish"
            items={[
              { label: "Earliest finish", value: first.code, note: pick.same ? "the planned line" : undefined },
              { label: `Lot time on ${first.code}`, value: h1(first.hours), unit: "h", note: `SMT ${h1(firstE.smtHours)} h + other stages ${h1(firstE.otherHours)} h`, title: "The whole lot on this line: SMT set-up and running, then through-hole, test and packing." },
              { label: `${first.code} free`, value: when(first.freeAt) },
              { label: "Lot finishes", value: when(first.finishAt) },
            ]}
          />
          {pick.planned && !pick.same ? (
            <p className="mt-3 max-w-prose text-sm text-muted-foreground">
              The route and the price are planned on <span className="font-medium text-foreground">{pick.planned.code}</span>: <span className="num">{h1(pick.planned.hours)}</span> h, done {when(pick.planned.finishAt)}.{" "}
              <span className="font-medium text-foreground">{first.code}</span> would finish {sooner >= 1 ? <><span className="num">{h1(sooner)}</span> days</> : "a little"} sooner.
            </p>
          ) : null}
        </div>
      ) : null}

      {/* The plant's weekly holidays: ticking one moves "line free" and "lot finishes" to working days (Phase 81). */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <WorkWeekPicker week={week} />
        <span className="text-sm text-muted-foreground">{weekLabel(week)} · finish dates count working days only</span>
      </div>

      <LineFitPanel plant={t.plant} canEdit={canEdit} earliest={pick.same ? null : first?.code} />

      <Fold title="Machine details" note={canEdit ? <Link href="/operations/lines" className="underline decoration-border hover:decoration-foreground">Edit</Link> : undefined}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[60rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-4 font-medium">Line</th>
                <th className="py-2 pr-4 font-medium">Machine</th>
                <th className="py-2 pr-4 font-medium">Brand · model</th>
                <th className="py-2 pr-4 text-right font-medium">Year</th>
                <th className="py-2 pr-4 text-right font-medium">Smallest chip</th>
                <th className="py-2 pr-4 text-right font-medium">Pitch mm</th>
                <th className="py-2 pr-4 text-right font-medium">Largest part mm</th>
                <th className="py-2 pr-4 text-right font-medium">Tallest mm</th>
                <th className="py-2 pr-4 text-right font-medium">Board mm</th>
                <th className="py-2 text-right font-medium">CPH</th>
              </tr>
            </thead>
            <tbody>
              {t.machines.flatMap((l) =>
                l.machines.map((m, i) => {
                  const { specs, source, extra } = readSpecs(m.specs);
                  const year = typeof extra.year === "number" ? extra.year : null;
                  const chipIdx = specs.minChip ? CHIP_ORDER.indexOf(specs.minChip as (typeof CHIP_ORDER)[number]) : -1;
                  return (
                    <tr key={m.id} className={cn("border-b", i === l.machines.length - 1 && "border-b-foreground/15")}>
                      <td className="py-2 pr-4 font-medium">{i === 0 ? l.code : ""}</td>
                      <td className="py-2 pr-4 text-muted-foreground">{kindOf(m.type).label}</td>
                      <td className="py-2 pr-4">
                        {m.vendor} {m.model}
                        {source?.by === "claude" ? <span className="ml-2 text-xs text-muted-foreground" title={source.notes}>AI · {source.confidence}</span> : source?.by === "typical" ? <span className="ml-2 text-xs text-muted-foreground">typical</span> : null}
                      </td>
                      <td className="num py-2 pr-4 text-right">{year ?? "—"}</td>
                      <td className="num py-2 pr-4 text-right">{chipIdx >= 0 ? specs.minChip : "—"}</td>
                      <td className="num py-2 pr-4 text-right">{specs.minPitchMm ?? "—"}</td>
                      <td className="num py-2 pr-4 text-right">{pair(specs.maxComponentMm)}</td>
                      <td className="num py-2 pr-4 text-right">{specs.maxComponentHeightMm ?? "—"}</td>
                      <td className="num py-2 pr-4 text-right">{pair(specs.maxBoardMm)}</td>
                      <td className="num py-2 text-right">{specs.cph ? specs.cph.toLocaleString("en-IN") : "—"}</td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>
        </div>
      </Fold>

      <Fold
        title="Running time on each line"
        note={`${t.qty.toLocaleString("en-IN")} boards · ${h1(t.rates.hoursPerShift)} h a shift`}
        hint={`Estimate: placements ÷ the line's placement rate (measured on our floor where it is on file, else rated CPH × ${Math.round(t.rates.smtEfficiency * 100)} % efficiency), at least ${t.rates.smtMinCycleSec} s a side, plus ${t.rates.smtSetupHoursPerSide} h set-up a side and the lot's through-hole, test and packing hours. Days and dates: SMT on the line's shifts, then each other stage on its own line's shifts. Older jobs: the whole lot at the seconds per placement the line took on finished work orders — a comparison, it moves no date.`}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[68rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-4 font-medium">Line</th>
                <th className="py-2 pr-4 font-medium">Fit</th>
                <th className="py-2 pr-4 text-right font-medium">Placements / h</th>
                <th className="py-2 pr-4 text-right font-medium">s / board</th>
                <th className="py-2 pr-4 text-right font-medium">Set-up h</th>
                <th className="py-2 pr-4 text-right font-medium">SMT h</th>
                <th className="py-2 pr-4 text-right font-medium">Other stages h</th>
                <th className="py-2 pr-4 text-right font-medium">Lot h</th>
                <th className="py-2 pr-4 text-right font-medium" title="SMT on this line's shifts, then through-hole, test, box build and packing each on its own line's shifts — as step 7 counts them.">Working days</th>
                <th className="py-2 pr-4 text-right font-medium">Line free</th>
                <th className="py-2 pr-4 text-right font-medium">Lot done</th>
                <th className="py-2 text-right font-medium" title="For comparison: it moves no date.">Older jobs, lot h</th>
              </tr>
            </thead>
            <tbody>
              {t.estimates.map((e) => {
                const fit = t.plant.lines.find((l) => l.lineId === e.lineId)?.level ?? "na";
                return (
                  <tr key={e.lineId} className="border-b">
                    <td className="py-2 pr-4 font-medium whitespace-nowrap">
                      {e.code}
                      {e.code === pick.planned?.code ? <span className="ml-2 text-xs font-normal text-muted-foreground">planned</span> : null}
                      {e.lineId === first?.lineId ? <span className="ml-2 text-xs font-normal text-muted-foreground">earliest</span> : null}
                    </td>
                    <td className={cn("py-2 pr-4 text-xs font-medium", fit === "green" ? "text-risk-green" : fit === "amber" ? "text-risk-amber" : fit === "red" ? "text-risk-red" : "text-muted-foreground")}>
                      {fit === "green" ? "Fits" : fit === "amber" ? "Check" : fit === "red" ? "Does not fit" : "—"}
                    </td>
                    <td className="num py-2 pr-4 text-right whitespace-nowrap">{e.cph ? <>{e.cph.toLocaleString("en-IN")} <span className="text-xs text-muted-foreground">{e.cphBasis}</span></> : "—"}</td>
                    <td className="num py-2 pr-4 text-right">{h1(e.secondsPerBoard)}</td>
                    <td className="num py-2 pr-4 text-right">{h1(e.setupHours)}</td>
                    <td className="num py-2 pr-4 text-right">{h1(e.smtHours)}</td>
                    <td className="num py-2 pr-4 text-right">{h1(e.otherHours)}</td>
                    <td className="num py-2 pr-4 text-right font-medium">{h1(e.totalHours)}</td>
                    <td className="num py-2 pr-4 text-right">{h1(e.days)}</td>
                    <td className="py-2 pr-4 text-right whitespace-nowrap">{when(t.now.find((n) => n.lineId === e.lineId)?.freeAt ?? null)}</td>
                    <td className="py-2 pr-4 text-right whitespace-nowrap">{when(t.now.find((n) => n.lineId === e.lineId)?.finishAt ?? null)}</td>
                    <td className="num py-2 text-right">{e.fromHistory ? <span title={`${e.fromHistory.jobs} finished job(s) on this line at ${e.fromHistory.secondsPerPlacement} s a placement, whole lot. For comparison: it moves no date.`}>{h1(e.fromHistory.totalHours)}</span> : <span className="text-muted-foreground">none</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">One estimate dates every line, from when the line is free. A later date on a faster line is its queue — see Lines now.</p>
      </Fold>

      <Fold title="Older projects" note={<span className="num">{t.history.length}</span>}>
        {t.history.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-4 font-medium">Work order</th>
                  <th className="py-2 pr-4 font-medium">Project</th>
                  <th className="py-2 pr-4 font-medium">Line</th>
                  <th className="py-2 pr-4 text-right font-medium">Qty</th>
                  <th className="py-2 pr-4 font-medium">Finished</th>
                  <th className="py-2 pr-4 text-right font-medium">Line h</th>
                  <th className="py-2 pr-4 text-right font-medium">s / board</th>
                  <th className="py-2 text-right font-medium">s / placement</th>
                </tr>
              </thead>
              <tbody>
                {t.history.slice(0, 12).map((h) => (
                  <tr key={h.id} className="border-b">
                    <td className="py-2 pr-4"><Link href={`/operations/work-orders/${h.id}`} className="num text-xs underline decoration-border hover:decoration-foreground">{h.number}</Link></td>
                    <td className="py-2 pr-4">{h.project} <span className="text-muted-foreground">rev {h.revision}</span>{h.sameProject ? <span className="ml-2 rounded-md bg-part-soft px-1.5 py-0.5 text-xs font-medium">this product</span> : null}</td>
                    <td className="py-2 pr-4">{h.lineCode ?? "—"}</td>
                    <td className="num py-2 pr-4 text-right">{h.qty.toLocaleString("en-IN")}</td>
                    <td className="py-2 pr-4">{day(h.end)}{h.basis === "planned" ? <span className="ml-1 text-xs text-muted-foreground">(planned)</span> : null}</td>
                    <td className="num py-2 pr-4 text-right">{h1(h.lineHours)}</td>
                    <td className="num py-2 pr-4 text-right">{h1(h.secondsPerBoard)}</td>
                    <td className="num py-2 text-right">{h.secondsPerPlacement ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No finished work orders yet.</p>
        )}
      </Fold>

      <section aria-labelledby="lines-now">
        <h3 id="lines-now" className="mb-3 text-lg font-semibold tracking-tight">Lines now <span className="text-sm font-normal text-muted-foreground">· {weekLabel(week).toLowerCase()}</span></h3>
        <ul className="divide-y rounded-xl border bg-card px-5">
          {t.now.map((n) => {
            const line = t.lines.find((l) => l.id === n.lineId)!;
            return (
              <li key={n.lineId} className="grid gap-x-6 gap-y-1 py-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)_12rem_12rem]">
                <div className="font-medium">{n.code} <span className="font-normal text-muted-foreground">{line.shiftsPerDay} shift{line.shiftsPerDay === 1 ? "" : "s"}</span></div>
                <div className="min-w-0">
                  {n.running ? (
                    <span>
                      Running {n.running.number} · {n.running.project} ·{" "}
                      {n.running.overrun ? <span className="text-risk-amber">plan ended {when(n.running.endsAt)}, still running</span> : <><span className="num">{h1(n.running.hoursLeft)}</span> h left</>}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Idle</span>
                  )}
                  {n.queued.length ? <span className="text-muted-foreground"> · then {n.queued.map((q) => q.number).join(", ")}</span> : null}
                </div>
                <div><span className="text-xs text-muted-foreground">Free </span>{when(n.freeAt)}</div>
                <div><span className="text-xs text-muted-foreground">This lot done </span>{when(n.finishAt)}</div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
