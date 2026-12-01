import Link from "next/link";
import { notFound } from "next/navigation";
import { sectionHref } from "@/lib/bom/workflow";
import { Banknote, Box, CircleAlert, Clock, Package, SlidersHorizontal, Wrench } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getDisplayCurrency } from "@/lib/prefs";
import { getFeasibility } from "@/server/feasibility";
import { ConsumablesFold, CostFold, ExpensesFold, ShiftsFold } from "@/components/feasibility/sections";
import { n1 } from "@/components/feasibility/format";
import { QuantitiesForm, RatesForm } from "@/components/build/build-forms";
import { moneyIn, qtyLabel } from "@/components/build/format";
import { Fold } from "@/components/viz/fold";
import { cn } from "@/lib/utils";
import { Kpi } from "@/components/viz/kpi";

/**
 * Step 7 — the estimate: what one board costs at each build quantity, how long the lot takes, and what we spend against
 * what we charge. A price and nothing else (Phase 54): the nine sign-off gates and the checks that repeated steps 1–6
 * are gone, the BoM-against-board answer lives in step 3 only, and paste and joints are in step 4.
 */
export default async function EstimateSection({ id, searchParams }: { id: string; searchParams: { qty?: string } }) {
  const user = await requireUser();
  const want = Number(searchParams.qty);
  const [f, currency] = await Promise.all([getFeasibility(id, Number.isFinite(want) && want > 0 ? want : undefined), getDisplayCurrency()]);
  if (!f) notFound();
  const m = moneyIn(currency);
  const edit = can(user.role, "bom.write");
  const q = f.quote;
  const cap = f.capacity;
  const days = Math.max(1, Math.ceil(cap.days));
  const weeks = Math.ceil(f.build.leadDays / 7);
  const box = f.build.box.chosen;
  const p = { f, m, id };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div role="group" aria-label="Build quantity" className="flex flex-wrap items-center gap-2">
          {f.quantities.map((n) => (
            <Link
              key={n}
              href={sectionHref(id, "feasibility", { qty: String(n) })}
              aria-current={n === f.qty ? "true" : undefined}
              className={cn("num inline-flex h-10 items-center rounded-md border px-3.5 text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring", n === f.qty ? "border-primary bg-primary font-semibold text-primary-foreground" : "bg-card hover:bg-part-soft")}
            >
              {qtyLabel(n)}
            </Link>
          ))}
        </div>
        {/* The box is not a step: this is the way to its page. */}
        <Link href={`/boms/${id}/build/box`} className="inline-flex h-10 max-w-full items-center gap-2 rounded-md border bg-card px-3.5 text-sm outline-none transition-colors duration-150 hover:bg-part-soft focus-visible:ring-2 focus-visible:ring-ring">
          <Box className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">Box</span>
          <span className="truncate font-medium">{box ? box.spec.label : "Board only"}</span>
        </Link>
      </div>

      <section aria-label="Price" className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 xl:grid-cols-4">
        <Kpi className="rounded-none border-0" icon={Banknote} label="Price a board" value={m.unit(q.unitPrice)} note="ex-GST" />
        <Kpi className="rounded-none border-0" icon={Package} label={`Lot of ${qtyLabel(f.qty)}`} value={m.whole(q.lotPrice)} note={`${m.whole(q.total)} with GST`} />
        <Kpi className="rounded-none border-0" icon={Wrench} label="One-off (NRE)" value={m.whole(q.nreTotal)} />
        <Kpi
          className="rounded-none border-0"
          icon={Clock}
          label="Delivery"
          value={`~${weeks} wk`}
          note={`${n1(cap.totalShifts)} shifts · ${days} day${days === 1 ? "" : "s"} on the line`}
          info={f.build.leadDriver ? <p>Longest wait: {f.build.leadDriver}.</p> : undefined}
        />
      </section>

      {q.unpriced ? (
        <p role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-risk-red/30 bg-risk-red-soft px-4 py-3 text-sm">
          <CircleAlert className="size-4 shrink-0 text-risk-red" aria-hidden />
          <span className="font-medium">
            {q.unpriced} line{q.unpriced === 1 ? "" : "s"} not priced
          </span>
          <Link href={sectionHref(id, "parts")} className="font-medium underline underline-offset-2">
            Components
          </Link>
        </p>
      ) : null}

      <div className="space-y-2">
        <CostFold {...p} open />
        <ExpensesFold {...p} />
        <ShiftsFold {...p} />
        <ConsumablesFold {...p} />
        <Fold id="rates" icon={SlidersHorizontal} title="Quantities and rates" note="Line rate, labour, test, margin, NRE" figure={f.quantities.map(qtyLabel).join(" · ")}>
          <div className="space-y-5 px-4 py-4">
            <QuantitiesForm revisionId={id} quantities={f.quantities} disabled={!edit} />
            <RatesForm revisionId={id} rates={f.build.rates} disabled={!edit} />
          </div>
        </Fold>
      </div>
    </div>
  );
}
