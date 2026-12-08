import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getWorkWeek } from "@/lib/prefs";
import { WO_STATUS } from "@/lib/ops/labels";
import { jobSpan, jobState, type SchedJob } from "@/lib/ops/schedule";
import { dayStart, isHoliday, weekLabel } from "@/lib/ops/work-calendar";
import { PageHeader } from "@/components/data/page-header";
import { RiskDot } from "@/components/data/badges";
import { WorkWeekPicker } from "@/components/ops/work-week-picker";
import { AutoScheduleButton } from "@/components/ops/auto-schedule";
import { cn } from "@/lib/utils";

export const metadata = { title: "Schedule" };

const DAYS = 14;
const DAY = 86_400_000;
const TZ = "Asia/Kolkata";
const dayLabel = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: TZ, day: "numeric", month: "short" });
const weekday = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: TZ, weekday: "short" });
const dayWord = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const isoDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const tab = "flex h-9 items-center rounded-md px-4 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The line schedule (redone in Phase 81): every open work order on its line over two weeks of the plant's calendar.
 * A job still running after its planned end stays on its line, marked late; a job whose day has passed without it
 * starting, or with no line or date, is listed under "Needs a date" — one button gives each its next free slot.
 */
export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ view?: string; from?: string }> }) {
  const user = await requireUser();
  const { view, from } = await searchParams;
  const week = await getWorkWeek();
  const now = new Date();
  const today = dayStart(now);
  const asked = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? new Date(`${from}T00:00:00+05:30`) : null;
  const start = asked && !Number.isNaN(asked.getTime()) ? asked : today;
  const end = new Date(start.getTime() + DAYS * DAY);
  const [lines, wos] = await Promise.all([
    db.line.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { code: "asc" }] }),
    db.workOrder.findMany({
      where: { status: { notIn: ["DONE", "CANCELLED"] } },
      include: { bomRevision: { include: { bom: true } }, project: true, line: { select: { code: true } } },
      orderBy: [{ plannedStart: "asc" }, { number: "asc" }],
    }),
  ]);
  const canPlan = can(user.role, "workorder.write");
  const days = Array.from({ length: DAYS }, (_, i) => new Date(start.getTime() + i * DAY));
  const job = (w: (typeof wos)[number]): SchedJob => ({ id: w.id, number: w.number, status: w.status, lineId: w.lineId, start: w.plannedStart, end: w.plannedEnd, startedAt: w.startedAt, due: w.dueDate });
  const rows = wos.map((w) => ({ w, state: jobState(job(w), now), span: jobSpan(job(w), now) }));
  const needDate = rows.filter((r) => r.state === "late" || r.state === "unscheduled");
  const query = (o: { view?: string; from?: string }) => {
    const q = new URLSearchParams();
    if (o.view) q.set("view", o.view);
    if (o.from) q.set("from", o.from);
    const s = q.toString();
    return `/operations/schedule${s ? `?${s}` : ""}`;
  };
  const shifted = (n: number) => isoDay(new Date(start.getTime() + n * DAY));
  const atToday = start.getTime() === today.getTime();
  const nowAt = now >= start && now < end ? (now.getTime() - start.getTime()) / (DAYS * DAY) : null;

  return (
    <>
      <PageHeader
        title="Line schedule"
        eyebrow={<span>{weekLabel(week)}</span>}
        actions={
          <nav aria-label="View" className="inline-flex gap-1 rounded-lg border bg-card p-1 text-sm">
            <Link href={query({ from: atToday ? undefined : isoDay(start) })} aria-current={view !== "kanban" ? "page" : undefined} className={cn(tab, view !== "kanban" ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>Timeline</Link>
            <Link href={query({ view: "kanban" })} aria-current={view === "kanban" ? "page" : undefined} className={cn(tab, view === "kanban" ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>Kanban</Link>
          </nav>
        }
      />

      {needDate.length ? (
        <section aria-labelledby="need-date" className="mb-6 rounded-xl border border-risk-amber/40 bg-risk-amber-soft px-5 py-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 id="need-date" className="text-base font-semibold">Needs a date <span className="num font-normal">· {needDate.length}</span></h2>
            {canPlan ? <AutoScheduleButton count={needDate.length} className="ml-auto" /> : null}
          </div>
          <ul className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {needDate.map(({ w, state }) => (
              <li key={w.id} className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
                <Link href={`/operations/work-orders/${w.id}`} className="min-w-0 flex-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="num font-medium">{w.number}</span> <span className="text-muted-foreground">· {WO_STATUS[w.status].label}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {w.bomRevision.bom.name} · {w.buildQty.toLocaleString("en-IN")} pcs · {state === "late" ? `was ${w.line?.code ?? ""} ${w.plannedStart ? dayWord(w.plannedStart) : ""}` : w.line ? `${w.line.code}, no date` : "no line, no date"}
                  </span>
                </Link>
                {canPlan ? <AutoScheduleButton id={w.id} number={w.number} /> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {view === "kanban" ? (
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
          {(["PLANNED", "KITTING", "READY", "IN_PROGRESS", "ON_HOLD"] as const).map((s) => (
            <section key={s} className="overflow-hidden rounded-xl border bg-card">
              <div className="flex h-11 items-center gap-2 border-b px-4 text-sm font-semibold">
                <RiskDot level={WO_STATUS[s].level} />
                {WO_STATUS[s].label}
                <span className="num ml-auto text-lg font-semibold tracking-tight">{wos.filter((w) => w.status === s).length}</span>
              </div>
              <ul className="divide-y">
                {rows
                  .filter(({ w }) => w.status === s)
                  .map(({ w, state, span }) => (
                    <li key={w.id}>
                      <Link href={`/operations/work-orders/${w.id}`} className="block px-4 py-2.5 text-sm outline-none transition-colors duration-150 hover:bg-part-soft focus-visible:ring-2 focus-visible:ring-ring">
                        <div className="num font-medium">{w.number}</div>
                        <div className="truncate text-xs text-muted-foreground">{w.bomRevision.bom.name} · {w.buildQty.toLocaleString("en-IN")} pcs</div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                          <span className={cn(state === "late" || state === "overrun" ? "font-medium text-risk-amber" : "text-muted-foreground")}>
                            {state === "unscheduled" ? "No date" : state === "late" ? "Needs a new date" : state === "overrun" ? `${w.line?.code ?? ""} · past its plan` : `${w.line?.code ?? ""} · ${span ? `${dayLabel(span.from)} to ${dayLabel(new Date(span.to.getTime() - 1))}` : ""}`}
                          </span>
                          <span className="num">CTB {w.clearToBuildPct ?? "—"}%</span>
                        </div>
                      </Link>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="inline-flex items-center gap-1 rounded-lg border bg-card p-1 text-sm">
              <Link href={query({ from: shifted(-DAYS) })} aria-label="Two weeks earlier" className={cn(tab, "px-2.5 text-muted-foreground hover:bg-muted hover:text-foreground")}><ChevronLeft className="size-4" aria-hidden /></Link>
              <Link href={query({})} aria-current={atToday ? "page" : undefined} className={cn(tab, atToday ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>Today</Link>
              <Link href={query({ from: shifted(DAYS) })} aria-label="Two weeks later" className={cn(tab, "px-2.5 text-muted-foreground hover:bg-muted hover:text-foreground")}><ChevronRight className="size-4" aria-hidden /></Link>
            </div>
            <span className="num text-sm text-muted-foreground">{dayWord(start)} to {dayWord(new Date(end.getTime() - DAY))}</span>
            <WorkWeekPicker week={week} className="ml-auto" />
          </div>
          <div className="overflow-hidden rounded-xl border bg-card">
            <div className="relative overflow-x-auto">
              <div className="relative min-w-[900px]">
                <div className="grid border-b text-xs text-muted-foreground" style={{ gridTemplateColumns: `8rem repeat(${DAYS}, 1fr)` }}>
                  <div className="px-3 py-2">Line</div>
                  {days.map((d) => {
                    const off = isHoliday(d, week);
                    return (
                      <div key={d.toISOString()} className={cn("border-l px-1 py-1.5 text-center leading-tight", off && "bg-muted/60", d.getTime() === today.getTime() && "font-semibold text-foreground")}>
                        <div>{weekday(d)}</div>
                        <div className="num">{dayLabel(d)}</div>
                        {off ? <div className="text-[10px] uppercase tracking-wide">Holiday</div> : null}
                      </div>
                    );
                  })}
                </div>
                {lines.map((l) => {
                  const jobs = rows.filter(({ w, span }) => w.lineId === l.id && span && span.from < end && span.to > start);
                  return (
                    <div key={l.id} className="relative grid border-b last:border-b-0" style={{ gridTemplateColumns: `8rem repeat(${DAYS}, 1fr)`, minHeight: `${Math.max(1, jobs.length) * 2.75 + 1}rem` }}>
                      <div className="px-3 py-2">
                        <div className="num text-sm font-medium">{l.code}</div>
                        <div className="truncate text-xs text-muted-foreground">{l.name.replace(/^.*—\s*/, "")}</div>
                        <div className="text-[11px] text-muted-foreground">{l.shiftsPerDay} shift{l.shiftsPerDay === 1 ? "" : "s"}</div>
                      </div>
                      {days.map((d) => (
                        <div key={d.toISOString()} className={cn("border-l", isHoliday(d, week) && "bg-muted/40")} />
                      ))}
                      {jobs.map(({ w, span, state }, i) => {
                        const a = Math.max(0, (span!.from.getTime() - start.getTime()) / (DAYS * DAY));
                        const b = Math.min(1, (span!.to.getTime() - start.getTime()) / (DAYS * DAY));
                        const width = Math.max(b - a, 0.35 / DAYS);
                        return (
                          <Link
                            key={w.id}
                            href={`/operations/work-orders/${w.id}`}
                            title={`${w.number} · ${w.bomRevision.bom.name} · ${w.buildQty} pcs · ${state === "overrun" ? `running past its plan (${w.plannedEnd ? dayWord(w.plannedEnd) : "no end"})` : `${dayWord(span!.from)} to ${dayWord(new Date(span!.to.getTime() - 1))}`}`}
                            className={cn(
                              "absolute flex h-9 items-center gap-1.5 overflow-hidden rounded-md border px-2 text-xs whitespace-nowrap outline-none transition-colors duration-150 hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring",
                              state === "overrun" ? "border-risk-amber bg-risk-amber-soft" : state === "running" ? "border-risk-green/50 bg-risk-green-soft" : (w.clearToBuildPct ?? 0) >= 100 ? "bg-card" : "border-risk-amber/50 bg-risk-amber-soft",
                            )}
                            style={{ left: `calc(8rem + (100% - 8rem) * ${a} + 2px)`, width: `calc((100% - 8rem) * ${width} - 4px)`, minWidth: "9.5rem", maxWidth: `calc((100% - 8rem) * ${1 - a} - 4px)`, top: `${0.5 + i * 2.75}rem` }}
                          >
                            <span className="num font-medium">{w.number}</span>
                            <span className="truncate text-muted-foreground">{state === "overrun" ? "Running · past its plan" : state === "running" ? `Running · ${w.bomRevision.bom.name}` : w.bomRevision.bom.name}</span>
                            <span className="num ml-auto">{w.clearToBuildPct ?? "—"}%</span>
                          </Link>
                        );
                      })}
                    </div>
                  );
                })}
                {nowAt !== null ? <div aria-hidden title="Now" className="pointer-events-none absolute bottom-0 top-[3.25rem] w-px bg-primary/70" style={{ left: `calc(8rem + (100% - 8rem) * ${nowAt})` }} /> : null}
              </div>
            </div>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            A bar&apos;s length is the lot&apos;s running time on that line, on working days; a short job keeps a bar wide enough to read. The percentage is clear to build. Move a job from its work order (Schedule).
          </p>
        </>
      )}
    </>
  );
}
