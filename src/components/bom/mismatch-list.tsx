"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Check, ChevronDown, CircleAlert, TriangleAlert } from "lucide-react";
import { Figures } from "@/components/bom/figures";
import { cn } from "@/lib/utils";
import { FocusPart, NotProblemButton } from "@/components/bom/problem-controls";
import { useCalls } from "@/components/bom/calls-context";
import { waiveRefs, type FootprintMatch } from "@/lib/board/footprint-match";
import { findMismatches, type Level, type MismatchLineIn } from "@/lib/bom/mismatch";

const TONE: Record<Level, { text: string; field: string; word: string; Icon: typeof Check }> = {
  green: { text: "text-risk-green", field: "bg-risk-green-soft", word: "Clear", Icon: Check },
  amber: { text: "text-risk-amber", field: "bg-risk-amber-soft", word: "To check", Icon: TriangleAlert },
  red: { text: "text-risk-red", field: "bg-risk-red-soft", word: "Must settle", Icon: CircleAlert },
};

/**
 * Every mismatch, grouped by what to ask, most serious first (step 3, section 2). Worked out in the page from the
 * footprint check and the BoM's lines, with the page's "not a problem" calls laid over them
 * (src/components/bom/calls-context.tsx): a call moves its rows at once, without fetching the page again.
 */
export function MismatchList({ id, match, lines }: { id: string; match: FootprintMatch; lines: MismatchLineIn[] }) {
  const { accepted, mayCall } = useCalls();
  const m = useMemo(() => findMismatches(waiveRefs(match, accepted), lines, accepted), [match, lines, accepted]);
  const t = TONE[m.level];
  const reds = m.groups.filter((g) => g.level === "red").reduce((s, g) => s + g.items.length, 0);
  // A BoM read off the board itself, with nothing found: said plainly, with no green "clear" (there was nothing to check against).
  const neutral = !!m.ownBom && !m.total;
  return (
    <>
      <section aria-label="Result" className="flex flex-wrap items-end gap-x-10 gap-y-4">
        <Figures
          items={[
            { label: "Must settle", value: reds, tone: reds ? "red" : neutral ? undefined : "green" },
            { label: "To check", value: m.total - reds, tone: m.total - reds ? "amber" : neutral ? undefined : "green" },
          ]}
        />
        <p className={cn("flex min-w-0 flex-1 items-center gap-2 text-sm font-medium", neutral ? "text-muted-foreground" : t.text)} title={m.summary}>
          {neutral ? null : <t.Icon className="size-4 shrink-0" aria-hidden />}
          {m.total || neutral ? m.summary : "No mismatches"}
        </p>
        {!m.hasBoard ? (
          <Link href={`/boms/${id}/board`} className="inline-flex h-10 items-center rounded-md border bg-card px-3.5 text-sm font-medium outline-none hover:bg-part-soft focus-visible:ring-2 focus-visible:ring-ring">Add Gerbers</Link>
        ) : null}
      </section>

      {m.groups.map((g, gi) => {
        const gt = TONE[g.level];
        const keys = g.items.map((it) => it.key).filter((k): k is string => !!k);
        return (
          <details key={g.key} open={g.level === "red" || gi === 0} aria-labelledby={`mm-${g.key}`} className="group rounded-xl border bg-card">
            <summary className="flex min-h-14 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-5 py-3 outline-none select-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden" title={g.ask}>
              <h3 id={`mm-${g.key}`} className="text-base font-semibold">{g.title}</h3>
              <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium", gt.field, gt.text)}>{gt.word}</span>
              {mayCall && keys.length ? <NotProblemButton keys={keys} all className="ml-auto" /> : null}
              <span className={cn("text-xl font-semibold tabular-nums", !(mayCall && keys.length) && "ml-auto")}>{g.items.length.toLocaleString("en-IN")}</span>
              <ChevronDown className="size-4 text-muted-foreground transition-transform duration-150 group-open:rotate-180" aria-hidden />
            </summary>
            <div className="overflow-x-auto border-t px-5 pb-3">
              <p className="pt-3 text-sm text-muted-foreground">{g.ask}</p>
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="w-24 py-2 pr-4 font-medium">Designator</th>
                    <th className="w-20 py-2 pr-4 text-right font-medium">Line</th>
                    <th className="w-56 py-2 pr-4 font-medium">Part number</th>
                    <th className="py-2 font-medium">What disagrees</th>
                    {mayCall ? <th className="w-36 py-2 pl-3 font-medium"><span className="sr-only">Call</span></th> : null}
                  </tr>
                </thead>
                <tbody>
                  {g.items.slice(0, 200).map((it, i) => (
                    <tr key={`${it.ref}-${it.lineNo}-${i}`} className="border-b last:border-0">
                      <td className="py-2 pr-4 text-xs">{it.ref ? <FocusPart refDes={it.ref} at={!!it.at} /> : "—"}</td>
                      <td className="num py-2 pr-4 text-right">
                        {it.lineNo !== null ? <Link href={`/boms/${id}?line=${it.lineNo}`} className="underline decoration-border hover:decoration-foreground">{it.lineNo}</Link> : "—"}
                      </td>
                      <td className="num truncate py-2 pr-4 text-xs">{it.mpn ?? "—"}</td>
                      <td className="py-2 text-foreground/85">{it.detail}</td>
                      {mayCall ? <td className="py-1.5 pl-3 text-right">{it.key ? <NotProblemButton keys={[it.key]} /> : null}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
              {g.items.length > 200 ? <p className="mt-2 text-xs text-muted-foreground">200 of {g.items.length.toLocaleString("en-IN")} shown</p> : null}
            </div>
          </details>
        );
      })}

      {m.waived.length ? (
        <details aria-labelledby="mm-waived" className="group rounded-xl border bg-card">
          <summary className="flex min-h-14 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-5 py-3 outline-none select-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <Check className="size-4 text-risk-green" aria-hidden />
            <h3 id="mm-waived" className="text-base font-semibold">Marked not a problem</h3>
            {mayCall ? <NotProblemButton keys={[...new Set(m.waived.map((w) => w.key).filter((k): k is string => !!k))]} undo all className="ml-auto" /> : null}
            <span className={cn("text-xl font-semibold tabular-nums text-muted-foreground", !mayCall && "ml-auto")}>{m.waived.length.toLocaleString("en-IN")}</span>
            <ChevronDown className="size-4 text-muted-foreground transition-transform duration-150 group-open:rotate-180" aria-hidden />
          </summary>
          <div className="overflow-x-auto border-t px-5 pb-3">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="w-24 py-2 pr-4 font-medium">Designator</th>
                  <th className="w-20 py-2 pr-4 text-right font-medium">Line</th>
                  <th className="py-2 pr-4 font-medium">Was</th>
                  <th className="py-2 font-medium">Why</th>
                  {mayCall ? <th className="w-24 py-2 pl-3 font-medium"><span className="sr-only">Call</span></th> : null}
                </tr>
              </thead>
              <tbody>
                {m.waived.slice(0, 300).map((it, i) => (
                  <tr key={`${it.key}-${it.group}-${i}`} className="border-b last:border-0">
                    <td className="py-2 pr-4 text-xs">{it.ref ? <FocusPart refDes={it.ref} at={!!it.at} /> : "—"}</td>
                    <td className="num py-2 pr-4 text-right">{it.lineNo ?? "—"}</td>
                    <td className="py-2 pr-4 text-muted-foreground">{it.group} · {it.detail}</td>
                    <td className="py-2 text-foreground/85">{it.waived}</td>
                    {mayCall ? <td className="py-1.5 pl-3 text-right">{it.key ? <NotProblemButton keys={[it.key]} undo /> : null}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </>
  );
}
