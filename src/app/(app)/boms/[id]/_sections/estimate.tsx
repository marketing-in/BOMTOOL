import Link from "next/link";
import { notFound } from "next/navigation";
import { sectionHref } from "@/lib/bom/workflow";
import { BadgeCheck, Banknote, Box, CircleAlert, Clock, Package, SlidersHorizontal, Truck, Wrench } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getDisplayCurrency, getWorkWeek } from "@/lib/prefs";
import { getFeasibility } from "@/server/feasibility";
import { ConsumablesFold, CostFold, ExpensesFold, ShiftsFold } from "@/components/feasibility/sections";
import { n1 } from "@/components/feasibility/format";
import { QuantitiesForm, RatesForm } from "@/components/build/build-forms";
import { BuildQtyPicker } from "@/components/bom/build-qty-picker";
import { moneyIn, qtyLabel } from "@/components/build/format";
import { coverageLabel, saidShown, shownPrices } from "@/lib/costing/components";
import { isAssumed } from "@/lib/board/stackup";
import { estimateConfidence } from "@/lib/costing/confidence";
import { RiskDot } from "@/components/data/badges";
import { cn } from "@/lib/utils";
import { deliveryText, materialTile, notKnownText, shortSaid } from "@/lib/costing/lead";
import { Fold } from "@/components/viz/fold";
import { IPC_CLASSES, SOLDER_PROCESSES } from "@/knowledge/process-class";
import { jobCostRows } from "@/lib/costing/process";
import { plantLineHref } from "@/lib/ops/machines";
import { Kpi } from "@/components/viz/kpi";

/**
 * Step 7 — the estimate: what one board costs at each build quantity, how long the lot takes, and what we spend against
 * what we charge. A price and nothing else (Phase 54): the nine sign-off gates and the checks that repeated steps 1–6
 * are gone, the BoM-against-board answer lives in step 3 only, and paste and joints are in step 4.
 *
 * What the figures stand on (Phase 85, fix workbook RC-6 and RC-7): the price carries how many lines are in it and,
 * while lines have no price, is shown as a floor rounded to the figures that still mean something; the time on our
 * lines and the wait for material are two tiles, never one number, and the wait names the part that drives it. A floor
 * is cut in the currency it is shown in; a wait not checked (a line with no part, a board with no source) is said,
 * never read as "in stock".
 *
 * How firm it is, at the top of the card (Phase 87, P2·14; src/lib/costing/confidence.ts): the lines priced, and what
 * the bare board's price is — a fab's quote, our stock, our estimate, a sample fab's made-up price. The lot is shown
 * as a quote only when every line is priced and the bare board is quoted or in stock; else it keeps its figure, in
 * amber or red, with "Not a quote" and why.
 */
export default async function EstimateSection({ id, searchParams }: { id: string; searchParams: { qty?: string } }) {
  const user = await requireUser();
  const want = Number(searchParams.qty);
  const [f, currency, week] = await Promise.all([getFeasibility(id, Number.isFinite(want) && want > 0 ? want : undefined), getDisplayCurrency(), getWorkWeek()]);
  if (!f) notFound();
  const m = moneyIn(currency);
  const edit = can(user.role, "bom.write");
  const q = f.quote;
  const cap = f.capacity;
  const days = Math.max(1, Math.ceil(cap.days));
  const mat = f.build.material;
  const box = f.build.box.chosen;
  const p = { f, m, id, currency };
  const cov = q.coverage;
  // A price with unpriced lines in it is a floor: "from ₹12,000", not ₹12,345.67 — and "from $130" in dollars. The
  // board, the lot, the one-off, the GST and the total are shown as one group that adds up (accuracy report defect 7).
  const price = shownPrices(q, f.build.rates.gstPct, cov, currency);
  const tile = materialTile(mat);
  const partial = !!cov?.unpriced;
  // How firm the estimate is (Phase 87, P2·14): the lines priced and what the bare board's price is, said at the top of
  // the card. The lot is a quote only with every line priced and the bare board at a fab's own quote or from our stock.
  const conf = estimateConfidence({ coverage: cov, board: f.build.board });
  const facts = f.build.board.facts;
  const stackAssumed = [
    isAssumed(facts.said?.thicknessMm) ? `${facts.thicknessMm} mm` : null,
    isAssumed(facts.said?.copperOz) ? `${facts.copperOz} oz copper` : null,
    isAssumed(facts.said?.finish) ? facts.finish : null,
  ].filter((x): x is string => !!x);
  // What the BoM's process, IPC class and manual operations put in this price, row by row (fix workbook RC-12): every
  // step the job added to the route — coating asked for as a manual operation brings its wash and its coating — and
  // what leaded paste costs over lead-free. The rows are the quote's own, so they add up to what the job changed.
  const job = f.build.job.now;
  const jobRows = jobCostRows(q, f.build.process.steps);
  const pasteRow = jobRows.some((r) => r.key === "j:paste");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        {/* The BoM's one build quantity: choosing another here changes it for every step. */}
        <BuildQtyPicker revisionId={id} quantities={f.quantities} current={f.qty} disabled={!edit} />
        {/* The box is not a step: this is the way to its page. */}
        <Link href={`/boms/${id}/build/box`} className="inline-flex h-10 max-w-full items-center gap-2 rounded-md border bg-card px-3.5 text-sm outline-none transition-colors duration-150 hover:bg-part-soft focus-visible:ring-2 focus-visible:ring-ring">
          <Box className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">Box</span>
          <span className="truncate font-medium">{box ? box.spec.label : "Board only"}</span>
        </Link>
      </div>

      <section aria-label="How firm the estimate is" className="-mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-3 font-semibold", PILL[conf.firm ? "green" : conf.level])}>
          {conf.firm ? <BadgeCheck className="size-4 shrink-0 text-risk-green" aria-hidden /> : <CircleAlert className={cn("size-4 shrink-0", conf.level === "red" ? "text-risk-red" : "text-risk-amber")} aria-hidden />}
          {conf.firm ? "Firm price" : "Estimate, not a quote"}
        </span>
        <span className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-card px-3" title="Lines that need a price in this step, and how many have one for their whole need.">
          <RiskDot level={conf.lines.level} />
          <span className="num">{cov ? coverageLabel(cov) : "lines priced not known"}</span>
        </span>
        <span className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-card px-3" title={conf.board.means}>
          <RiskDot level={conf.board.level} />
          Bare board: {conf.board.label}
        </span>
        {stackAssumed.length ? (
          // The bare board's price rests on its build; figures no file or BoM gave are the usual board's (Phase 87, P0·4).
          <span className="inline-flex h-8 items-center gap-1.5 rounded-md border border-dashed border-risk-amber/60 bg-card px-3" title="No file or BoM line gives these: the usual board's figures were used for the fab price. Set them on the Bare board step.">
            <RiskDot level="amber" />
            Assumed: {stackAssumed.join(", ")}
          </span>
        ) : null}
        {conf.board.level !== "green" && edit ? (
          <Link href={sectionHref(id, "board")} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
            {conf.board.basis === "none" ? "Add a fab" : "Type in a fab's quote"}
          </Link>
        ) : null}
      </section>

      <section aria-label="Price and time" className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 xl:grid-cols-5">
        <Kpi
          className="rounded-none border-0"
          icon={Banknote}
          label="Price a board"
          value={saidShown(price, "unit", { unit: true })}
          tone={partial || !conf.firm ? "amber" : "plain"}
          note={cov ? `${coverageLabel(cov)} · ex-GST` : "ex-GST"}
          info={
            cov ? (
              <>
                <p>Components {m.unit(cov.inStock + cov.onOrder)} a board: {m.unit(cov.inStock)} in stock{cov.onOrder > 0 ? ` and ${m.unit(cov.onOrder)} on order at the best known price (${cov.onOrderLines} line${cov.onOrderLines === 1 ? "" : "s"} nobody holds in full)` : ""}.</p>
                {partial ? <p>{cov.unpriced} of {cov.lines} lines have no price, so the real price is higher: shown as a floor, to the figures the data supports.</p> : null}
              </>
            ) : undefined
          }
        />
        {/* The lot is the figure taken for a quote: not one until every line is priced and a fab has quoted (Phase 87, P2·14). */}
        <Kpi
          className="rounded-none border-0"
          icon={Package}
          label={`Lot of ${qtyLabel(f.qty)}`}
          value={saidShown(price, "lot")}
          tone={conf.firm ? (partial ? "amber" : "plain") : conf.level === "red" ? "red" : "amber"}
          note={conf.firm ? `${saidShown(price, "total")} with GST` : `Not a quote · ${conf.why}`}
          info={conf.firm ? undefined : <p>{saidShown(price, "total")} with GST. An estimate until every line has a price and a fab has quoted the bare board: {conf.why}.</p>}
        />
        <Kpi className="rounded-none border-0" icon={Wrench} label="One-off (NRE)" value={saidShown(price, "nre")} />
        {/* Two times, never one number: the days the lot is on our lines, and the wait for its material. */}
        <Kpi className="rounded-none border-0" icon={Clock} label="On the line" value={days} unit={`working day${days === 1 ? "" : "s"}`} note={`${n1(cap.totalShifts)} shifts`} />
        <Kpi
          className="rounded-none border-0 sm:col-span-2 xl:col-span-1"
          icon={Truck}
          label="Material, longest wait"
          value={tile.value}
          unit={tile.unit}
          tone={mat.unsourced ? "red" : tile.known ? "plain" : "amber"}
          note={tile.note}
          info={
            mat.driver || !tile.known ? (
              <>
                {mat.driver ? <p>Longest wait: {mat.driver.text}{mat.tied ? `, and ${mat.tied} more as long` : ""}.</p> : null}
                {mat.unsourced ? <p>{capital(shortSaid(mat.unsourced))}, so no way of sourcing shortens the wait. Order {mat.unsourced.held > 0 ? "them" : "it"} first, or ask for an alternate.</p> : null}
                {!tile.known ? <p>No wait is known for {notKnownText(mat.notKnown)}: nobody has checked where {mat.notKnown.lines + (mat.notKnown.board ? 1 : 0) === 1 ? "it comes" : "they come"} from, so the wait may be longer.</p> : null}
                <p>The lot then takes {days} working day{days === 1 ? "" : "s"} on our lines.</p>
              </>
            ) : undefined
          }
        />
      </section>

      <p className="num -mt-3 text-xs text-muted-foreground">{deliveryText(cap.days, mat)}</p>

      <section aria-label="Process and quality class in this price" className="rounded-xl border bg-card px-4 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Priced as</span>
          <span className="rounded-md border px-2.5 py-1 font-medium">
            {SOLDER_PROCESSES[job.process].label}
            {job.processSet ? null : <span className="font-normal text-muted-foreground"> · default</span>}
          </span>
          <span className="rounded-md border px-2.5 py-1 font-medium">
            {IPC_CLASSES[job.ipcClass].label}
            {job.classSet ? null : <span className="font-normal text-muted-foreground"> · default</span>}
          </span>
          <Link href={`/boms/${id}`} className="text-xs text-muted-foreground underline decoration-border hover:text-foreground">Set on step 1</Link>
        </div>
        {jobRows.length ? (
          <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2 xl:grid-cols-3">
            {jobRows.map((r) => (
              <div key={r.key} className="flex items-baseline justify-between gap-3 border-b border-dashed py-1">
                <dt className="min-w-0 truncate" title={r.label}>{r.label}</dt>
                <dd className="num shrink-0 font-medium">{m.unit(r.perBoard)}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-3 py-1 font-semibold">
              <dt>In the price of a board, before margin</dt>
              <dd className="num shrink-0">{m.unit(jobRows.reduce((s, r) => s + r.perBoard, 0))}</dd>
            </div>
          </dl>
        ) : null}
        {jobRows.length ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Estimates from plant data, listed under “What we spend and what we charge”{pasteRow ? "; the paste is inside the printing rows" : ""}.
            {pasteRow && f.solderAlloy.priceNote ? ` ${f.solderAlloy.priceNote}` : ""}
          </p>
        ) : null}
        {f.build.job.unconfirmedLines.length ? (
          <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-risk-amber">
            <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
            <span>
              Priced on {f.build.job.unconfirmedLines.join(" and ")}, not yet marked for what this job asks ({[job.leaded ? "leaded solder" : null, job.class3 ? "IPC Class 3" : null].filter(Boolean).join(", ")}).{" "}
              {/* One link per line named, to that line on the Lines page. */}
              {f.build.job.unconfirmedLines.map((code, i) => (
                <span key={code}>
                  {i ? " · " : null}
                  <Link href={plantLineHref(code)} className="underline underline-offset-2">Mark {code}</Link>
                </span>
              ))}
            </span>
          </p>
        ) : null}
      </section>

      {q.unpriced ? (
        <p role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-risk-red/30 bg-risk-red-soft px-4 py-3 text-sm">
          <CircleAlert className="size-4 shrink-0 text-risk-red" aria-hidden />
          <span className="font-medium">
            {cov ? `${cov.unpriced} of ${cov.lines} lines not priced` : `${q.unpriced} line${q.unpriced === 1 ? "" : "s"} not priced`}
          </span>
          <span>The price is short by their cost.</span>
          <Link href={sectionHref(id, "parts")} className="font-medium underline underline-offset-2">
            Components
          </Link>
        </p>
      ) : null}

      <div className="space-y-2">
        <CostFold {...p} open />
        <ExpensesFold {...p} />
        <ShiftsFold {...p} week={week} />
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

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The estimate's verdict chip, in its risk colour. */
const PILL = { green: "bg-risk-green-soft text-foreground", amber: "bg-risk-amber-soft text-foreground", red: "bg-risk-red-soft text-foreground" } as const;
