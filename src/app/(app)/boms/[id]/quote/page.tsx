import { upToDate } from "@/server/up-to-date-once";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { getDisplayCurrency } from "@/lib/prefs";
import { formatMoney, fxSaid, getActiveFx } from "@/lib/currency";
import { SCORE_KEYS, SCORE_LABEL } from "@/lib/bom/scores";
import { LIFECYCLE_LABEL } from "@/lib/risk";
import { coverageLabel, priceShown } from "@/lib/costing/components";
import { analyseRevision } from "@/server/bom-pipeline";
import { getBuild, type LineRow } from "@/server/build";
import { moneyIn } from "@/components/build/format";
import { ScorePill } from "@/components/data/badges";
import { PrintButton } from "@/components/data/print-button";

export const metadata = { title: "Quote" };

/** What a line's "To buy" cell says: the landed spend on what sources hold, else what the line really is — never "from stock" for a line nobody holds or that has no part. */
function toBuy(l: LineRow, m: ReturnType<typeof moneyIn>): string {
  if (l.excluded) return l.excluded === "box" ? "with the box" : "with the bare board";
  if (!l.partId) return "not matched";
  const buys = l.plan.filter((p) => p.tier >= 3);
  const bought = buys.reduce((s, p) => s + (p.unit ?? 0) * p.orderQty, 0);
  const short = l.cost.shortQty > 0 ? `${l.cost.shortQty.toLocaleString("en-IN")} pcs nobody holds` : "";
  if (bought > 0) return short ? `${m.whole(bought)} + ${short}` : m.whole(bought);
  if (short) return short;
  if (buys.length) return "no price";
  return l.plan.length ? "from stock" : "no source";
}

/**
 * Print-friendly material quote — the browser's "Save as PDF" produces the PDF. Its money is the build's own (Phase
 * 85, fix workbook RC-6): the component cost a board is the figure the Components step and the Estimate show, under
 * the way of sourcing in use, a floor while lines are unpriced, with the lines priced beside it.
 */
export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await upToDate(id); // the layout's run, shared: nothing read before the revision is brought up to date
  const currency = await getDisplayCurrency();
  const [a, b] = await Promise.all([analyseRevision(db, id, currency), getBuild(id)]);
  if (!a || !b) notFound();
  const rev = a.revision;
  const fx = getActiveFx();
  const m = moneyIn(currency);
  const money = (n: number | null | undefined, unit = false) => (n === null || n === undefined ? "—" : formatMoney(n, currency, { unit }));
  const facts = new Map(a.lines.map((l) => [l.id, l]));
  const lines = b.lines.filter((l) => !l.dnp);
  const cov = b.sourcing.coverage;
  const bought = lines.reduce((s, l) => s + l.plan.filter((p) => p.tier >= 3).reduce((x, p) => x + (p.unit ?? 0) * p.orderQty, 0), 0);
  const onOrder = cov.onOrder * b.refQty;

  return (
    <article className="mx-auto max-w-5xl">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <Link href={`/boms/${id}`} className="text-sm text-muted-foreground hover:text-foreground">← Back to BoM</Link>
        <PrintButton />
      </div>
      <div className="rounded-xl border bg-card p-8 print:border-0 print:p-0">
        <header className="flex flex-wrap justify-between gap-6 border-b pb-6">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{rev.bom.name} <span className="num text-base font-normal">rev {rev.revision}</span></h1>
            <div className="mt-1 text-sm text-muted-foreground">
              Material quote · {rev.bom.project.customer.name}
              {rev.bom.project.name.trim().toLowerCase() !== rev.bom.name.trim().toLowerCase() ? ` · ${rev.bom.project.name}` : ""}
            </div>
          </div>
          <dl className="num grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <dt className="font-sans text-muted-foreground">Build qty</dt>
            <dd className="text-right">{b.refQty.toLocaleString("en-IN")}</dd>
            <dt className="font-sans text-muted-foreground">Components / board</dt>
            <dd className="text-right font-medium">{priceShown(b.sourcing.perBoardNow, cov, currency, m.unit)}</dd>
            <dt className="font-sans text-muted-foreground">Lines priced</dt>
            <dd className={cov.unpriced ? "text-right text-risk-amber" : "text-right"}>{coverageLabel(cov)}</dd>
            <dt className="font-sans text-muted-foreground">To buy from stock held (landed)</dt>
            <dd className="text-right">{m.whole(bought)}</dd>
            {onOrder > 0 ? (
              <>
                <dt className="font-sans text-muted-foreground">On order, best known price</dt>
                <dd className="text-right">{m.whole(onOrder)}</dd>
              </>
            ) : null}
            <dt className="font-sans text-muted-foreground">Date</dt>
            <dd className="text-right">{new Date().toISOString().slice(0, 10)}</dd>
          </dl>
        </header>
        <section className="flex flex-wrap gap-4 border-b py-4">
          {SCORE_KEYS.map((k) => (
            <div key={k} className="flex items-center gap-2 text-sm">
              {SCORE_LABEL[k]} <ScorePill score={a.scores?.[k] ?? null} />
            </div>
          ))}
        </section>
        <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-xs">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className="py-1.5 pr-2 font-normal">#</th>
              <th className="py-1.5 pr-2 font-normal">MPN / manufacturer</th>
              <th className="py-1.5 pr-2 font-normal">RefDes</th>
              <th className="py-1.5 pr-2 text-right font-normal">Need</th>
              <th className="py-1.5 pr-2 font-normal">Lifecycle</th>
              <th className="py-1.5 pr-2 text-right font-normal">Landed unit</th>
              <th className="py-1.5 text-right font-normal">To buy</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {lines.map((l) => {
              const x = facts.get(l.id);
              return (
                <tr key={l.id} className="break-inside-avoid">
                  <td className="num py-1.5 pr-2 text-muted-foreground">{l.lineNo}</td>
                  <td className="py-1.5 pr-2"><span className="num font-medium">{l.mpn ?? "—"}</span> <span className="text-muted-foreground">{l.manufacturer ?? ""}</span></td>
                  <td className="num max-w-40 truncate py-1.5 pr-2">{l.refDes}</td>
                  <td className="num py-1.5 pr-2 text-right">{l.required.toLocaleString("en-IN")}</td>
                  <td className="py-1.5 pr-2">{x?.part ? LIFECYCLE_LABEL[x.part.lifecycle] : "not matched"}</td>
                  <td className="num py-1.5 pr-2 text-right">{money(x?.bestAuthorised?.landedUnit ?? null, true)}</td>
                  <td className="num py-1.5 text-right">{toBuy(l, m)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
        <p className="mt-6 text-xs text-muted-foreground">
          Prices from distributor offers at {new Date().toISOString().slice(0, 10)}{a.lines.some((l) => !l.dnp && l.part?.offers.some((o) => o.source === "mock")) ? " (includes simulated market data)" : ""}; landed cost includes freight, insurance and indicative customs duty, net of GST/IGST input credit.
          {cov.unpriced ? ` ${cov.unpriced} of ${cov.lines} lines have no price, so the components cost more than shown: a floor.` : ""} Parts nobody holds are at the best known price until ordered. FX: USD ₹{fx.rates.USD?.toFixed(2)}, EUR ₹{fx.rates.EUR?.toFixed(2)} ({fxSaid(fx)}). Valid 7 days, subject to stock.
        </p>
      </div>
    </article>
  );
}
