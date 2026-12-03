"use client";

import { useMemo, useState } from "react";
import { Check, Loader2, Search } from "lucide-react";
import { chooseMpn } from "@/app/(app)/boms/mpn-actions";
import { FocusPart } from "@/components/bom/problem-controls";
import type { LineChoice } from "@/server/mpn-options";
import { cn } from "@/lib/utils";

const FROM: Record<string, string> = { cell: "BoM", alternates: "alternate", description: "in the description" };

/**
 * "Choose the part" on the footprint check (Phase 70): a BoM line that offers several part numbers for its places —
 * the first in its MPN cell, a second source beside it, a second part-number column — shows them side by side with
 * the package each is. Only one is placed: the one chosen, else the first (the default). Taking another sets that part
 * on the line (added from the distributors when our catalogue has not got it) and the page is read again with it.
 * A long list (a house BoM gives two part numbers on every line) is searched by designator or part number.
 */
export function MpnChoices({ revisionId, choices, editable }: { revisionId: string; choices: LineChoice[]; editable: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const found = useMemo(() => {
    const t = q.trim().toUpperCase();
    if (!t) return choices;
    return choices.filter((c) => c.refs.some((r) => r.toUpperCase() === t || r.toUpperCase().startsWith(t)) || c.options.some((o) => o.mpn.toUpperCase().includes(t)) || `L${c.lineNo}` === t);
  }, [choices, q]);
  if (!choices.length) return null;
  const LIMIT = 12;
  const shown = all || q.trim() ? found : found.slice(0, LIMIT);
  const choose = async (c: LineChoice, mpn: string) => {
    setBusy(`${c.lineId}|${mpn}`);
    setError(null);
    const r = await chooseMpn(revisionId, c.lineId, mpn).catch(() => ({ error: "The choice could not be saved. Check the connection and try again." }));
    if (r.error) {
      setError(r.error);
      setBusy(null);
      return;
    }
    // The check, the board and the mismatches are worked out again with the part chosen.
    window.location.reload();
  };
  return (
    <section id="choose-part" aria-labelledby="choose-part-title" className="scroll-mt-32 overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-5 py-3">
        <div className="min-w-0 flex-1">
          <h2 id="choose-part-title" className="text-base font-semibold">
            Choose the part <span className="num font-normal text-muted-foreground">· {choices.length} {choices.length === 1 ? "line offers" : "lines offer"} more than one</span>
          </h2>
          <p className="text-xs text-muted-foreground">One part is placed on each: the first, until another is chosen.</p>
        </div>
        {choices.length > 8 ? (
          <label className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <span className="sr-only">Find a designator or part number</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="U23, LM339…" className="h-9 w-full rounded-md border bg-background pr-3 pl-8 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </label>
        ) : null}
      </div>
      {!shown.length ? <p className="px-5 py-4 text-sm text-muted-foreground">No line with that designator or part number.</p> : null}
      <ul className="divide-y">
        {shown.map((c) => (
          <li key={c.lineId} className="flex flex-wrap items-start gap-x-5 gap-y-2 px-5 py-3">
            <div className="w-40 shrink-0 text-sm">
              <span className="num text-muted-foreground">L{c.lineNo}</span>{" "}
              <span className="inline-flex flex-wrap gap-x-1.5">
                {c.refs.slice(0, 6).map((r) => (
                  <FocusPart key={r} refDes={r} />
                ))}
                {c.refs.length > 6 ? <span className="text-xs text-muted-foreground">+{c.refs.length - 6}</span> : null}
              </span>
            </div>
            <div role="radiogroup" aria-label={`Part for line ${c.lineNo}`} className="flex min-w-0 flex-1 flex-wrap gap-2">
              {c.options.map((o) => {
                const key = `${c.lineId}|${o.mpn}`;
                const saving = busy === key;
                return (
                  <button
                    key={o.mpn}
                    type="button"
                    role="radio"
                    aria-checked={o.placed}
                    disabled={!editable || o.placed || !!busy}
                    onClick={() => void choose(c, o.mpn)}
                    className={cn(
                      "flex min-w-44 items-start gap-2 rounded-lg border px-3 py-2 text-left text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
                      o.placed ? "border-risk-green/50 bg-risk-green-soft" : "hover:bg-muted disabled:opacity-60",
                    )}
                  >
                    <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border", o.placed ? "border-risk-green bg-risk-green text-background" : "border-muted-foreground/40")}>
                      {saving ? <Loader2 className="size-3 animate-spin text-foreground" aria-hidden /> : o.placed ? <Check className="size-3" aria-hidden /> : null}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="num font-medium">{o.mpn}</span>
                        {o.placed && !o.chosen ? <span className="rounded bg-muted px-1 py-px text-[10px] font-medium text-muted-foreground">default</span> : null}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {o.pkg ?? (o.partId ? "package not known" : "not in our catalogue yet")}
                        {o.maker ? ` · ${o.maker}` : ""} · {FROM[o.from] ?? o.from}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
      {!q.trim() && found.length > LIMIT ? (
        <button type="button" onClick={() => setAll((v) => !v)} className="w-full border-t px-5 py-2.5 text-left text-sm font-medium text-part outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          {all ? "Show fewer" : `Show all ${found.length}`}
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="border-t px-5 py-2.5 text-sm text-risk-red">
          {error}
        </p>
      ) : !editable ? (
        <p className="border-t px-5 py-2.5 text-xs text-muted-foreground">Choosing a part needs BoM editing rights.</p>
      ) : null}
    </section>
  );
}
