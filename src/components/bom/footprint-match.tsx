"use client";

import Link from "next/link";
import { useMemo } from "react";
import { BookOpen, Check, CircleAlert, FileSpreadsheet, FileUp, TriangleAlert } from "lucide-react";
import type { FootprintMatch, MatchStatus, RefResult, ValuePair } from "@/lib/board/footprint-match";
import type { PartBody } from "@/lib/board/placement-film";
import { ORDER, STATUS } from "@/components/bom/footprint-status";
import type { BoardArt } from "@/components/bom/placement-film";
import { FootprintBoard } from "@/components/bom/footprint-board";
import type { ViewerData } from "@/components/viewer/types";
import { compressRefs } from "@/lib/refdes";
import { cn } from "@/lib/utils";
import { Ring } from "@/components/viz/ring";
import { callKey, waiveRefs } from "@/lib/board/footprint-match";
import { useCalls } from "@/components/bom/calls-context";
import { MpnChoices } from "@/components/bom/mpn-choices";
import type { LineChoice } from "@/server/mpn-options";
import { FocusPart, NotProblemButton } from "@/components/bom/problem-controls";

/**
 * Step 3, "Footprint match" (Phase 24), as a picture: a ring of how many designators agree, a count per result, the
 * board with every part flying in onto its pads (3D, or the flat 2D film; mismatches blink red), and only the problems
 * listed. A client view: a reviewer's "not a problem" (src/components/bom/calls-context.tsx) takes a designator out of
 * the counts at once, without waiting for the page to be fetched again.
 */

const TONE = {
  green: { box: "border-risk-green/30 bg-risk-green-soft", text: "text-risk-green", icon: Check },
  amber: { box: "border-risk-amber/40 bg-risk-amber-soft", text: "text-risk-amber", icon: TriangleAlert },
  red: { box: "border-risk-red/30 bg-risk-red-soft", text: "text-risk-red", icon: CircleAlert },
} as const;

/** A ring split by result, with the share that matches in the middle. */
function MatchRing({ m }: { m: FootprintMatch }) {
  // Designators marked not a problem are a lighter slice of the match colour, and count as clear.
  const waived = m.waived ?? 0;
  const pct = m.total ? Math.round(((m.counts.match + waived) / m.total) * 100) : 0;
  return (
    <Ring
      className="size-36"
      parts={[
        ...ORDER.map((s) => ({ key: s, value: m.counts[s], color: STATUS[s].color, opacity: s === "not-in-bom" || s === "not-on-board" ? 0.65 : 1 })),
        ...(waived ? [{ key: "waived", value: waived, color: STATUS.match.color, opacity: 0.4 }] : []),
      ]}
      center={m.total ? `${pct}%` : "—"}
      sub={m.total ? (waived ? "clear" : "match") : "no board"}
      label={m.total ? (waived ? `${pct}% of designators match or are marked not a problem` : `${pct}% of designators match`) : "Nothing to compare yet"}
    />
  );
}

type Row = { status: MatchStatus; refs: string[]; lineNo: number | null; mpn: string | null; bomPkg: string | null; footprint: string | null; why: string; values: ValuePair | null; keys: string[]; at: Set<string>; waived?: string };

/** Designators with the same line, result, footprint and reason become one row (two wrong values stay apart). */
function rows(refs: RefResult[]): Row[] {
  const by = new Map<string, Row>();
  for (const r of refs) {
    const key = `${r.status}|${r.lineNo}|${r.bomPkg}|${r.footprint}|${r.status === "match" ? "" : r.why}|${r.values ? `${r.values.bom}/${r.values.board}` : ""}|${r.waived ?? ""}`;
    const k = callKey(r);
    const row = by.get(key) ?? { status: r.status, refs: [], lineNo: r.lineNo, mpn: r.mpn, bomPkg: r.bomPkg, footprint: r.footprint, why: r.why, values: r.values ?? null, keys: [], at: new Set<string>(), ...(r.waived ? { waived: r.waived } : {}) };
    row.refs.push(r.ref);
    if (k) row.keys.push(k);
    if (r.x !== null && r.y !== null) row.at.add(r.ref);
    by.set(key, row);
  }
  return [...by.values()];
}

/** The values both sides give: one when they agree ("100 nF"), both when they differ. */
function ValueCell({ v, tone }: { v: ValuePair | null; tone: string }) {
  if (!v) return <span className="font-sans text-muted-foreground">—</span>;
  if (v.same) return <>{v.board}</>;
  return (
    <span className={cn("font-medium", tone)}>
      <span className="font-sans font-normal text-muted-foreground">BoM</span> {v.bom} <span className="font-sans font-normal text-muted-foreground">· board</span> {v.board}
    </span>
  );
}

/** A row's designators: each one shows itself on the board above (the first dozen; the rest as a range). */
function Refs({ r }: { r: Row }) {
  if (r.refs.length > 12) return <span className="num font-medium">{compressRefs(r.refs)}</span>;
  return (
    <span className="inline-flex flex-wrap gap-x-2 gap-y-0.5">
      {r.refs.map((ref) => (
        <FocusPart key={ref} refDes={ref} at={r.at.has(ref)} />
      ))}
    </span>
  );
}

/**
 * showValues: a Value column, when the board files carry values that were compared. calls: the reader may mark rows
 * "not a problem" (or, with `undo`, take that back).
 */
function Table({ list, showValues = false, calls = false, undo = false, options }: { list: Row[]; showValues?: boolean; calls?: boolean; undo?: boolean; /** BoM line → how many part numbers it offers (see "Choose the part"). */ options?: Map<number, number> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="px-4 py-2 font-medium">Designators</th>
            <th className="px-4 py-2 font-medium">BoM line</th>
            <th className="px-4 py-2 font-medium">BoM package</th>
            <th className="px-4 py-2 font-medium">Board footprint</th>
            {showValues ? <th className="px-4 py-2 font-medium">Value</th> : null}
            <th className="px-4 py-2 font-medium">Result</th>
            {calls ? <th className="px-4 py-2"><span className="sr-only">Call</span></th> : null}
          </tr>
        </thead>
        <tbody className="divide-y">
          {list.map((r, i) => {
            const S = STATUS[r.status];
            return (
              <tr key={i}>
                <td className="px-4 py-2"><Refs r={r} /> <span className="text-xs text-muted-foreground">×{r.refs.length}</span></td>
                <td className="px-4 py-2">
                  {r.lineNo ? <><span className="num text-muted-foreground">L{r.lineNo}</span> <span className="num">{r.mpn ?? ""}</span></> : <span className="text-muted-foreground">—</span>}
                  {r.lineNo && (options?.get(r.lineNo) ?? 0) > 1 ? (
                    <a href="#choose-part" className="mt-0.5 block w-fit rounded-sm text-xs font-medium text-part underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      {options!.get(r.lineNo)} part numbers · choose
                    </a>
                  ) : null}
                </td>
                <td className="num px-4 py-2">{r.bomPkg ?? <span className="font-sans text-muted-foreground">—</span>}</td>
                <td className="num px-4 py-2">{r.footprint ?? <span className="font-sans text-muted-foreground">—</span>}</td>
                {showValues ? (
                  <td className="num px-4 py-2">
                    <ValueCell v={r.values} tone={S.text} />
                  </td>
                ) : null}
                <td className="px-4 py-2">
                  <span className={cn("inline-flex items-center gap-1.5 font-medium", S.text)}><S.icon className="size-4" aria-hidden /> {S.label}</span>
                  {r.status !== "match" ? <span className="block text-xs text-muted-foreground">{r.why}</span> : null}
                  {r.waived ? <span className="mt-0.5 flex items-center gap-1 text-xs text-risk-green"><Check className="size-3" aria-hidden /> {r.waived}</span> : null}
                </td>
                {calls ? <td className="px-4 py-2 text-right">{r.keys.length ? <NotProblemButton keys={r.keys} undo={undo} /> : null}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export type { BoardArt };

export function FootprintMatchView({
  match: raw,
  revisionId,
  board,
  art = null,
  bodies,
  mask,
  viewer = null,
  choices = [],
  mayChoose = false,
}: {
  match: FootprintMatch;
  revisionId: string;
  board: { widthMm: number; heightMm: number } | null;
  art?: BoardArt | null;
  /** Each placed designator's body and rotation, from the package data (keyed by upper-case designator). */
  bodies?: Record<string, PartBody>;
  /** Solder-mask colour name of the board (green when not given). */
  mask?: string | null;
  /** The assembled board for the 3D view (null: the 2D film only). */
  viewer?: ViewerData | null;
  /** BoM lines that offer several part numbers for their places, to choose one (src/server/mpn-options.ts). */
  choices?: LineChoice[];
  /** The reader may choose a line's part (BoM editing). */
  mayChoose?: boolean;
}) {
  // The check as the server made it, with the page's "not a problem" calls laid over it.
  const { accepted, mayCall } = useCalls();
  const m = useMemo(() => waiveRefs(raw, accepted), [raw, accepted]);
  const t = TONE[m.level];
  const all = rows(m.refs);
  const problems = all.filter((r) => r.status !== "match" && !r.waived).sort((a, b) => ORDER.indexOf(b.status) - ORDER.indexOf(a.status));
  const waived = all.filter((r) => r.waived);
  const good = all.filter((r) => r.status === "match");
  const calls = mayCall;
  const optionCount = useMemo(() => new Map(choices.map((c) => [c.lineNo, c.options.length])), [choices]);
  const problemKeys = problems.flatMap((r) => r.keys);
  return (
    <div className="space-y-6">
      <section aria-label="Result" className={cn("flex flex-wrap items-center gap-6 rounded-xl border p-6", t.box)}>
        <MatchRing m={m} />
        <div className="min-w-0 flex-1">
          <h2 className={cn("flex items-center gap-2 text-2xl leading-tight font-semibold tracking-tight", t.text)}>
            <t.icon className="size-6 shrink-0" aria-hidden /> {m.title}
          </h2>
          <p className="mt-1.5 max-w-[70ch] text-sm">{m.summary}</p>
          {m.level === "red" ? <p className="mt-3 text-sm font-medium">Fix the BoM or the board files before the machine check.</p> : null}
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            <Link href={`/boms/${revisionId}/board`} className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-card px-3 font-medium outline-none transition-colors duration-150 hover:bg-part-soft focus-visible:ring-2 focus-visible:ring-ring">
              <FileUp className="size-4" aria-hidden /> {m.hasBoard ? "Replace board files" : "Add Gerbers"}
            </Link>
            {m.level !== "green" && m.hasBoard ? (
              <Link href={`/boms/${revisionId}`} className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-card px-3 font-medium outline-none transition-colors duration-150 hover:bg-part-soft focus-visible:ring-2 focus-visible:ring-ring">
                <FileSpreadsheet className="size-4" aria-hidden /> Fix in the BoM
              </Link>
            ) : null}
            <Link href="/knowledge/bom-gerber-footprint-match" className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-muted-foreground outline-none transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <BookOpen className="size-4" aria-hidden /> Why it matters
            </Link>
          </div>
        </div>
      </section>

      {m.hasBoard ? (
        <>
          <ul className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border lg:grid-cols-5" aria-label="Designators by result">
            {ORDER.map((s) => {
              const S = STATUS[s];
              return (
                <li key={s} title={S.short} className="bg-card p-5">
                  <div className={cn("text-3xl leading-none font-semibold tracking-tight tabular-nums", !m.counts[s] && "text-muted-foreground/50")}>{m.counts[s].toLocaleString("en-IN")}</div>
                  <div className={cn("mt-1.5 flex items-center gap-1.5 truncate text-xs font-medium", m.counts[s] ? S.text : "text-muted-foreground")}><S.icon className="size-3.5 shrink-0" aria-hidden /> {S.label}</div>
                  <span className="sr-only">{S.short}</span>
                </li>
              );
            })}
          </ul>

          <FootprintBoard refs={m.refs} board={board} art={art} bodies={bodies} mask={mask} counts={m.counts} viewer={viewer} />

          <MpnChoices revisionId={revisionId} choices={choices} editable={mayChoose} />

          {problems.length ? (
            <section aria-labelledby="to-fix" className="overflow-hidden rounded-xl border bg-card">
              <div className="flex flex-wrap items-center gap-3 border-b px-5 py-3">
                <h2 id="to-fix" className="text-base font-semibold">To fix or check <span className="num font-normal text-muted-foreground">· {problems.reduce((s, r) => s + r.refs.length, 0)} designators</span></h2>
                {calls ? <NotProblemButton keys={problemKeys} all className="ml-auto" /> : null}
              </div>
              <Table list={problems} showValues={m.valuesChecked > 0} calls={calls} options={optionCount} />
            </section>
          ) : null}

          {waived.length ? (
            <details className="group overflow-hidden rounded-xl border bg-card">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold outline-none select-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <Check className="size-4 text-risk-green" aria-hidden /> Marked not a problem <span className="num font-normal text-muted-foreground">· {(m.waived ?? 0).toLocaleString("en-IN")}</span>
                {calls ? <NotProblemButton keys={waived.flatMap((r) => r.keys)} undo all className="ml-auto" /> : null}
                <span className={cn("text-xs font-normal text-muted-foreground group-open:hidden", !calls && "ml-auto")}>Show</span>
                <span className={cn("hidden text-xs font-normal text-muted-foreground group-open:inline", !calls && "ml-auto")}>Hide</span>
              </summary>
              <div className="border-t"><Table list={waived} showValues={m.valuesChecked > 0} calls={calls} undo /></div>
            </details>
          ) : null}

          {good.length ? (
            <details className="group overflow-hidden rounded-xl border bg-card">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold outline-none select-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <Check className="size-4 text-risk-green" aria-hidden /> Matching designators <span className="num font-normal text-muted-foreground">· {m.counts.match.toLocaleString("en-IN")}</span>
                <span className="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
                <span className="ml-auto hidden text-xs font-normal text-muted-foreground group-open:inline">Hide</span>
              </summary>
              <div className="border-t"><Table list={good} showValues={m.valuesChecked > 0} /></div>
            </details>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
