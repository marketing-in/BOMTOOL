import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, CheckCircle2, ChevronDown, Factory, Gauge, PackageCheck, ShoppingCart, TriangleAlert, XCircle } from "lucide-react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getDisplayCurrency } from "@/lib/prefs";
import { formatMoneyCompact } from "@/lib/currency";
import { mslState, formatHours, MSL_LABEL } from "@/lib/ops/msl";
import { WO_STATUS } from "@/lib/ops/labels";
import { analyseWorkOrder, workOrderLines } from "@/server/operations";
import { PageHeader, Section, Stat, EmptyState } from "@/components/data/page-header";
import { RiskDot } from "@/components/data/badges";
import { WoActions } from "@/components/ops/wo-actions";
import { WoFinish } from "@/components/ops/wo-finish";
import { blockText, heldCode } from "@/lib/bom/job-spec";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const wo = await db.workOrder.findUnique({ where: { id: (await params).id }, select: { number: true } });
  return { title: wo?.number ?? "Work order" };
}

const planDay = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });

export default async function WorkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const currency = await getDisplayCurrency();
  const r = await analyseWorkOrder(id, currency);
  if (!r) notFound();
  const { wo, analysis, ctb, shortageValue } = r;
  // The lines for this job by the rules step 4 goes by, with the lot's hours at this work order's quantity.
  const [lines, fit] = await Promise.all([db.line.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" }, select: { id: true, code: true } }), workOrderLines(wo, r.feederParts)]);
  const needs = fit?.needs ?? null;
  const lineById = new Map(analysis.lines.map((l) => [l.id, l]));
  const now = new Date();
  const kit = [...wo.reservations].sort((a, b) => a.lot.bin.localeCompare(b.lot.bin));
  // Picks of a batch the BoM blocks (fix workbook D-28), by reservation: a pick can be older than its block.
  const heldPick = new Map(r.heldPicks.map((h) => [h.pick.id, h.block]));
  const heldWaiting = r.heldPicks.filter((h) => !h.pick.issued).length;
  /** "500 pcs in stores are a blocked batch (date code 2231)": why a line with stock on the shelf is short. */
  const heldWords = (partId: string | null) => {
    const h = partId ? r.heldByPart.get(partId) : undefined;
    if (!h) return null;
    const pcs = (n: number) => `${n.toLocaleString("en-IN")} pcs`;
    const where = [h.stores ? `${pcs(h.stores)} in stores are a blocked batch` : null, h.issued ? `${pcs(h.issued)} issued to the line are a blocked batch` : null].filter(Boolean);
    return where.length ? `${where.join("; ")} (${h.blocks.map((b) => blockText({ ...b, reason: null })).join(", ")})` : null;
  };

  return (
    <>
      <PageHeader
        eyebrow={<Link href="/operations/work-orders" className="hover:text-foreground">Work orders</Link>}
        title={<span className="num">{wo.number}</span>}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5"><RiskDot level={WO_STATUS[wo.status].level} />{WO_STATUS[wo.status].label}</span>
            <Link href={`/boms/${wo.bomRevisionId}`} className="hover:underline">{wo.bomRevision.bom.name} rev {wo.bomRevision.revision}</Link>
            <span>{wo.project.customer.name}</span>
            <span className="num">{wo.buildQty.toLocaleString("en-IN")} boards</span>
          </span>
        }
        actions={
          <>
            <WoActions
              id={wo.id}
              status={wo.status}
              lineId={wo.lineId}
              plannedStart={wo.plannedStart ? wo.plannedStart.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : null}
              plan={wo.plannedStart && wo.plannedEnd ? `${wo.line?.code ?? "No line"} · ${planDay(wo.plannedStart)} to ${planDay(new Date(wo.plannedEnd.getTime() - 1))}` : null}
              lines={lines}
              hasReservations={wo.reservations.some((x) => !x.issued)}
              canPlan={can(user.role, "workorder.write")}
              canStores={can(user.role, "inventory.write")}
            />
            {can(user.role, "workorder.write") ? <WoFinish id={wo.id} number={wo.number} status={wo.status} back /> : null}
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Gauge} tone={ctb.pct >= 100 ? "green" : ctb.pct >= 80 ? "amber" : "red"} label="Clear to build" value={`${ctb.pct}%`} hint={`${ctb.blocking.length} line${ctb.blocking.length === 1 ? "" : "s"} blocking`} />
        <Stat icon={ShoppingCart} label="To buy, landed" value={formatMoneyCompact(shortageValue, currency)} hint="after our stock" />
        <Stat icon={PackageCheck} label="Reserved picks" value={wo.reservations.length} hint={`${wo.reservations.filter((x) => x.issued).length} issued to line`} />
        <Stat icon={Factory} label="Line" value={wo.line?.code ?? "—"} hint={wo.plannedStart ? `${planDay(wo.plannedStart)}${wo.plannedEnd ? ` to ${planDay(new Date(wo.plannedEnd.getTime() - 1))}` : ""}` : "not scheduled"} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Section title="Blocking lines">
            {ctb.blocking.length ? (
              <ul className="divide-y text-sm">
                {ctb.blocking.map((b) => {
                  const l = lineById.get(b.lineId)!;
                  return (
                    <li key={b.lineId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                      <RiskDot level={b.reason === "SHORT" ? "amber" : "red"} />
                      {l.part ? <Link href={`/parts/${l.part.id}`} className="num font-medium hover:underline">{l.part.mpn}</Link> : <span className="num text-muted-foreground">{l.rawMpn ?? l.rawDescription}</span>}
                      <span className="num text-xs text-muted-foreground">{l.refDes}</span>
                      <span className="num ml-auto text-xs">
                        {b.reason === "UNMATCHED" ? "not matched to a part" : `short ${b.short.toLocaleString("en-IN")} of ${l.required.toLocaleString("en-IN")}`}
                        {/* Stock is on the shelf and the line is still short: say why there is no pick. */}
                        {b.reason === "BLOCKED_LOT" && heldWords(b.partId) ? <span className="font-medium text-risk-red"> — {heldWords(b.partId)}</span> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState title="Clear to build" />
            )}
            {ctb.blocking.length ? (
              <div className="border-t px-4 py-2.5 text-sm">
                <Link href={`/boms/${wo.bomRevisionId}`} className="font-medium underline decoration-border hover:decoration-foreground" title="Open the BoM and use Add shortages to cart">Buy the gap →</Link>
              </div>
            ) : null}
          </Section>

          <Section title={`Kitting list (${kit.length})`} action={kit.length ? <span className="text-xs text-muted-foreground">by bin</span> : null}>
            {heldWaiting ? (
              <p role="alert" className="flex items-start gap-2 border-b bg-risk-red-soft px-4 py-2.5 text-sm">
                <Ban className="mt-0.5 size-4 shrink-0 text-risk-red" aria-hidden />
                <span>
                  <span className="font-medium">{heldWaiting === 1 ? "1 pick is" : `${heldWaiting} picks are`} of a blocked batch.</span> {heldWaiting === 1 ? "It is" : "They are"} not issued to the line. Reserve stock again to put {heldWaiting === 1 ? "it" : "them"} back and pick other lots.
                </span>
              </p>
            ) : null}
            {kit.length ? (
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th className="px-4 py-2 font-normal">Bin</th>
                      <th className="px-4 py-2 font-normal">Part</th>
                      <th className="px-4 py-2 font-normal">Reel / lot</th>
                      <th className="px-4 py-2 text-right font-normal">Qty</th>
                      <th className="px-4 py-2 font-normal">MSL</th>
                      <th className="px-4 py-2 font-normal">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {kit.map((k) => {
                      const m = mslState({ msl: k.lot.msl, openedAt: k.lot.mslOpenedAt, hoursLeft: k.lot.floorLifeHoursLeft }, now);
                      const blocked = heldPick.get(k.id);
                      return (
                        <tr key={k.id}>
                          <td className="num px-4 py-2">{k.lot.bin}</td>
                          <td className="num px-4 py-2 font-medium">{k.lot.part.mpn}</td>
                          <td className="num px-4 py-2 text-xs text-muted-foreground">{k.lot.reelId ?? k.lot.lotCode ?? "—"} · DC {k.lot.dateCode ?? "?"}{k.lot.isConsigned ? " · consigned" : ""}</td>
                          <td className="num px-4 py-2 text-right">{k.qty.toLocaleString("en-IN")}</td>
                          <td className="px-4 py-2 text-xs">
                            {m.tracked ? (
                              <span className="inline-flex items-center gap-1.5"><RiskDot level={m.level} />{MSL_LABEL[k.lot.msl!]} · {m.expired ? "bake first" : formatHours(m.hoursLeft)}</span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-xs">
                            {k.issued ? "issued" : blocked ? "held back" : "reserved"}
                            {/* A batch the BoM blocks, picked before the block was written: not cover, not issued. */}
                            {blocked ? <span className="ml-2 rounded-sm bg-risk-red-soft px-1.5 py-0.5 font-semibold text-risk-red" title={blockText(blocked)}>blocked lot ({heldCode(blocked)}) — do not use</span> : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="Nothing reserved yet" />
            )}
          </Section>
        </div>

        <div className="space-y-6">
          <Section title="Which line can build it" action={fit ? <span className="num text-xs text-muted-foreground" title="The lot's hours on each SMT line: the estimate step 4 of the BoM shows and the schedule dates the job by.">lot h at {fit.qty.toLocaleString("en-IN")} boards</span> : null}>
            {fit ? (
              <ul className="divide-y text-sm">
                {fit.options.map((o) => {
                  // A line nobody marked for leaded or class 3 work is "not confirmed" — amber, with the way to mark it.
                  // Red is for a machine that stops the board or a line marked "no" (fix workbook RC-12). The same
                  // check as step 4 of the BoM, machine by machine.
                  return (
                    <li key={o.id} className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        {o.level === "green" ? <CheckCircle2 className="size-4 text-risk-green" aria-hidden /> : o.level === "amber" ? <TriangleAlert className="size-4 text-risk-amber" aria-label={o.unset.length ? "Not confirmed" : "To check"} /> : o.level === "red" ? <XCircle className="size-4 text-risk-red" aria-hidden /> : <span className="size-4 rounded-full border border-dashed" aria-hidden />}
                        <span className="num font-medium">{o.code}</span>
                        <span className="truncate text-xs text-muted-foreground">{o.name.replace(/^.*—\s*/, "")}</span>
                        {o.hours !== null ? <span className="num ml-auto text-xs text-muted-foreground" title={`The lot on ${o.code}: SMT, then the other stages`}>{o.hours.toFixed(1)} h</span> : o.level === "na" ? <span className="ml-auto text-xs text-muted-foreground">not needed for this board</span> : null}
                      </div>
                      {o.hard.length ? <p className="mt-1 text-xs text-risk-red">{o.hard.join(" · ")}</p> : null}
                      {o.unset.length ? (
                        <p className="mt-1 text-xs text-risk-amber">
                          {o.unset.join(" · ")}.{" "}
                          <Link href={`/operations/lines?line=${encodeURIComponent(o.code)}`} className="font-medium underline decoration-risk-amber/40 underline-offset-2 hover:decoration-risk-amber">Open {o.code} →</Link>
                        </p>
                      ) : null}
                      {o.check.length ? <p className="mt-1 text-xs text-muted-foreground">To check: {o.check.join(" · ")}</p> : null}
                      {o.feeders ? (
                        <p className="num mt-1 text-xs text-muted-foreground">
                          {o.feeders.needed} feeder slots needed / {o.feeders.slots ?? "?"} on line → {o.feeders.setups} setup{o.feeders.setups === 1 ? "" : "s"}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState title="No line check for this BoM yet" />
            )}
          </Section>
          <details className="group rounded-xl border bg-card">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-5 text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              Job needs
              <ChevronDown className="size-4 text-muted-foreground transition-transform duration-200 group-open:rotate-180" aria-hidden />
            </summary>
            {needs ? (
              <dl className="num grid grid-cols-2 gap-x-3 gap-y-1.5 border-t px-5 py-4 text-sm" title="From the BoM and its board, as step 4 reads them">
                <dt className="text-muted-foreground">Smallest chip</dt>
                <dd className="text-right">{needs.smallestChip ?? "—"}</dd>
                <dt className="text-muted-foreground">Finest pitch</dt>
                <dd className="text-right">{needs.finestPitchMm ? `${needs.finestPitchMm} mm` : "—"}</dd>
                <dt className="text-muted-foreground">BGA / LGA</dt>
                <dd className="text-right">{needs.hasBga ? "yes" : "no"}</dd>
                <dt className="text-muted-foreground">Double-sided</dt>
                <dd className="text-right">{needs.doubleSided ? "yes" : "no"}</dd>
                <dt className="text-muted-foreground">Through-hole</dt>
                <dd className="text-right">{needs.hasTht ? "yes" : "no"}</dd>
                <dt className="text-muted-foreground">Board</dt>
                <dd className="text-right">{needs.boardMm ? `${needs.boardMm.map((v) => Math.round(v * 10) / 10).join(" × ")} mm` : "—"}</dd>
              </dl>
            ) : (
              <p className="border-t px-5 py-4 text-sm text-muted-foreground">No line check for this BoM yet.</p>
            )}
          </details>
        </div>
      </div>
    </>
  );
}
