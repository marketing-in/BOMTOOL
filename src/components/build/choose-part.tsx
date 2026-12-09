"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { chooseMarketPart, choosePart } from "@/app/(app)/boms/[id]/build/actions";
import { rowUse, type UseMode } from "@/lib/bom/substitute";
import { cn } from "@/lib/utils";

export type ChoiceRow = {
  partId: string;
  mpn: string;
  manufacturer: string;
  description: string | null;
  pkg: string | null;
  lifecycle: string;
  ours: number;
  distributors: number;
  /** Formatted best price at the line's need. */
  price: string | null;
  reason: string | null;
  /** Against the part the line asks for; null when the line could not be compared. */
  verdict?: "fits" | "deviation" | "excluded" | null;
  /** The checks that passed, or why it is not a plain fit. */
  note?: string | null;
};

/** A part found at the distributors for the line's search; `partId` is set when it is already in our catalogue. */
export type MarketRow = {
  key: string;
  partId: string | null;
  mpn: string;
  manufacturer: string;
  description: string | null;
  lifecycle: string | null;
  stock: number;
  sellers: string;
  /** Formatted best in-stock price at the line's need. */
  price: string | null;
  verdict?: "fits" | "deviation" | "excluded" | null;
  note?: string | null;
};

const k = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n.toLocaleString("en-IN"));

/**
 * Parts to choose for a line without one. Tick the designators the part is for — all of them by default; fewer
 * splits the line, and the rest wait for their own part.
 */
export function ChoosePart({
  revisionId,
  lineId,
  refs,
  sections,
  market,
  lineHref,
  canEdit,
}: {
  revisionId: string;
  lineId: string;
  refs: string[];
  /**
   * `use` is how the rows of a list may be taken (fix workbook RC-3): "direct" with one click, "none" not from this
   * list (it checked nothing, or its rows are deviations), "search" by each row's verdict — a part the buyer searched
   * for that is not the line's part is a deviation, confirmed with a second click.
   */
  sections: { title: string; note?: string; rows: ChoiceRow[]; use: UseMode | "search"; tone?: "green" | "amber" }[];
  /** Live distributor results for the search, when one was made. */
  market?: { query: string; note: string; rows: MarketRow[] } | null;
  /** The components step URL, ending in "line=" — the new line's id is appended after a split. */
  lineHref: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(refs));
  const [busy, setBusy] = useState<string | null>(null);
  /** The row whose deviation is waiting for its second click. */
  const [armed, setArmed] = useState<string | null>(null);
  const [, start] = useTransition();
  const all = picked.size === refs.length;
  const toggle = (r: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(r)) next.delete(r);
      else next.add(r);
      return next;
    });
  const run = (id: string, act: (places: string[] | null) => ReturnType<typeof choosePart>) => {
    setBusy(id);
    setArmed(null);
    start(async () => {
      try {
        const res = await act(all ? null : refs.filter((r) => picked.has(r)));
        // The server found it is not the line's part: the next click on the row confirms it as a deviation.
        if (res?.needsDeviation) setArmed(id);
        if (res?.error) return void toast.error(res.error);
        if (res?.message) toast.success(res.message);
        if (res?.lineId && res.lineId !== lineId) router.push(`${lineHref}${res.lineId}`);
      } catch {
        toast.error("That did not go through — check the connection and try again.");
      } finally {
        setBusy(null);
      }
    });
  };
  const take = (partId: string, deviation = false) => run(partId, (places) => choosePart(revisionId, lineId, partId, places, deviation));
  const takeMarket = (row: MarketRow, deviation = false) =>
    row.partId ? take(row.partId, deviation) : run(row.key, (places) => chooseMarketPart(revisionId, lineId, market?.query ?? "", row.key, places, deviation));
  const useLabel = all || !refs.length ? "Use" : `Use for ${picked.size}`;
  const useClass =
    "inline-flex h-8 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium whitespace-nowrap outline-none transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";
  const modeOf = (use: UseMode | "search", verdict: ChoiceRow["verdict"]): UseMode => (use === "search" ? rowUse("search", verdict) : use);
  const blocked = (!picked.size && refs.length > 0) || busy !== null;
  /** One click for a part that fits; two for a deviation — the second one says what it is; nothing where nothing was checked. */
  const takeButton = (id: string, mode: UseMode, verdict: ChoiceRow["verdict"], go: (deviation: boolean) => void) => {
    if (!canEdit) return null;
    if (mode === "none") return <span className={cn("text-[11px] whitespace-nowrap", verdict === "deviation" ? "font-medium text-risk-amber" : "text-muted-foreground")}>{verdict === "deviation" ? "Needs approval" : "Not checked"}</span>;
    const waiting = armed === id;
    return (
      <button
        type="button"
        disabled={blocked}
        onClick={() => (waiting ? go(true) : mode === "direct" ? go(false) : setArmed(id))}
        className={cn(useClass, waiting ? "border-risk-red/50 bg-risk-red-soft text-risk-red hover:bg-risk-red-soft" : mode === "confirm" && "border-risk-amber/50 text-risk-amber")}
      >
        {busy === id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
        {waiting ? "Confirm deviation" : mode === "direct" ? useLabel : "Use as deviation"}
      </button>
    );
  };
  const noteClass = (verdict: ChoiceRow["verdict"]) => (verdict === "fits" ? "text-risk-green" : verdict === "excluded" ? "text-risk-red" : "text-risk-amber");

  return (
    <>
      {refs.length > 1 ? (
        <div className="border-b px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              <span className="num font-medium text-foreground">{picked.size}</span> of {refs.length} places
            </span>
            <button type="button" onClick={() => setPicked(all ? new Set() : new Set(refs))} className="text-xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              {all ? "Clear" : "All"}
            </button>
          </div>
          <div className="mt-2 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto" role="group" aria-label="Designators">
            {refs.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={picked.has(r)}
                onClick={() => toggle(r)}
                className={cn(
                  "num h-7 rounded-md border px-2 text-xs outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                  picked.has(r) ? "border-primary/40 bg-primary/10 text-foreground" : "bg-card text-muted-foreground hover:bg-muted",
                )}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {sections.map((s) =>
        s.rows.length ? (
          <div key={s.title} className="border-b last:border-b-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-3 pb-1">
              <h4 className={cn("text-xs font-medium", s.tone === "green" && "text-risk-green", s.tone === "amber" && "text-risk-amber")}>{s.title}</h4>
              {s.note ? <span className="text-xs text-muted-foreground">{s.note}</span> : null}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="sr-only">
                  <tr>
                    <th>Part</th>
                    <th>Package</th>
                    <th>Our stores</th>
                    <th>Distributors</th>
                    <th>Price</th>
                    <th>Choose</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {s.rows.map((c) => (
                    <tr key={c.partId}>
                      <td className="w-full max-w-0 px-4 py-2">
                        <span className="flex items-baseline gap-2">
                          <Link href={`/parts/${c.partId}`} className="num truncate font-medium hover:underline">{c.mpn}</Link>
                          <span className="truncate text-xs text-muted-foreground">{c.manufacturer}</span>
                          {c.lifecycle !== "ACTIVE" ? <span className="shrink-0 rounded bg-risk-amber-soft px-1.5 text-[11px] text-risk-amber">{c.lifecycle}</span> : null}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">{c.reason ?? c.description ?? ""}</span>
                        {c.note ? <span className={cn("block text-xs", noteClass(c.verdict))}>{c.verdict === "fits" ? "Checked: " : c.verdict === "excluded" ? "Another part: " : "Deviation: "}{c.note}</span> : null}
                      </td>
                      <td className="num px-3 py-2 text-xs whitespace-nowrap text-muted-foreground">{c.pkg ?? "—"}</td>
                      <td className={cn("num px-3 py-2 text-right text-xs whitespace-nowrap", c.ours ? "text-risk-green" : "text-muted-foreground")}>{c.ours ? `${k(c.ours)} ours` : "—"}</td>
                      <td className="num px-3 py-2 text-right text-xs whitespace-nowrap text-muted-foreground">{c.distributors ? `${k(c.distributors)} at distributors` : "—"}</td>
                      <td className="num px-3 py-2 text-right whitespace-nowrap">{c.price ?? <span className="text-xs text-muted-foreground">no price</span>}</td>
                      <td className="px-4 py-2 text-right">{takeButton(c.partId, modeOf(s.use, c.verdict), c.verdict, (deviation) => take(c.partId, deviation))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null,
      )}
      {market ? (
        <div className="border-b">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-3 pb-1">
            <h4 className="text-xs font-medium">At the distributors for “{market.query}”</h4>
            <span className="text-xs text-muted-foreground">{market.note}</span>
          </div>
          {market.rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="sr-only">
                  <tr>
                    <th>Part</th>
                    <th>Stock</th>
                    <th>Price</th>
                    <th>Choose</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {market.rows.map((r) => (
                    <tr key={r.key}>
                      <td className="w-full max-w-0 px-4 py-2">
                        <span className="flex items-baseline gap-2">
                          <span className="num truncate font-medium">{r.mpn}</span>
                          <span className="truncate text-xs text-muted-foreground">{r.manufacturer}</span>
                          {r.lifecycle && r.lifecycle !== "ACTIVE" ? <span className="shrink-0 rounded bg-risk-amber-soft px-1.5 text-[11px] text-risk-amber">{r.lifecycle}</span> : null}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">{r.description ?? ""}</span>
                        {r.note && r.verdict !== "fits" ? <span className={cn("block text-xs", noteClass(r.verdict))}>{r.verdict === "excluded" ? "Another part: " : "Deviation: "}{r.note}</span> : null}
                      </td>
                      <td className={cn("num px-3 py-2 text-right text-xs whitespace-nowrap", r.stock ? "text-risk-green" : "text-muted-foreground")}>
                        {r.stock ? `${k(r.stock)} in stock` : "no stock"}
                        <span className="block text-[11px] text-muted-foreground">{r.sellers}</span>
                      </td>
                      <td className="num px-3 py-2 text-right whitespace-nowrap">{r.price ?? <span className="text-xs text-muted-foreground">no price</span>}</td>
                      <td className="px-4 py-2 text-right">{takeButton(r.partId ?? r.key, modeOf("search", r.verdict), r.verdict, (deviation) => takeMarket(r, deviation))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-4 pb-3 text-sm text-muted-foreground">Nothing found. Try “10k 1210” or the part number.</p>
          )}
        </div>
      ) : null}
    </>
  );
}
