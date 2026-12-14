"use client";

import Link from "next/link";
import { useMemo } from "react";
import { BookOpen, Check, CircleAlert, FileSpreadsheet, FileUp, ScanSearch, TriangleAlert } from "lucide-react";
import type { FootprintMatch, MatchStatus, RefResult, SetAside, ValuePair } from "@/lib/board/footprint-match";
import { PLACEMENT_KIND_LABEL } from "@/lib/board/placement-class";
import { PLACEMENT_TERMS, termCount } from "@/lib/board/placement-counts";
import type { PartBody } from "@/lib/board/placement-film";
import { ACCOUNTED, ASIDE, ORDER, READ, STATUS } from "@/components/bom/footprint-status";
import type { BoardArt } from "@/components/bom/placement-film";
import { FootprintBoard } from "@/components/bom/footprint-board";
import type { ViewerData } from "@/components/viewer/types";
import { compressRefs } from "@/lib/refdes";
import { cn } from "@/lib/utils";
import { Ring } from "@/components/viz/ring";
import { basisNote, callKey, markKey, marksLabel, marksNote, marksOffGerbers, matchKind, reconciled, waiveRefs, type SumTerm } from "@/lib/board/footprint-match";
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
  // Nothing to judge by (the BoM was read off this board): plain, with no pass mark.
  none: { box: "bg-card", text: "text-foreground", icon: ScanSearch },
} as const;

/**
 * How the "match" result is named on this board: "Read from the board" with no BoM to check against, "Accounted for"
 * where not every match compared the BoM's own package with the board (matchKind), else "Match".
 */
const matchWords = (m: FootprintMatch) => {
  const kind = matchKind(m);
  return kind === "read" ? READ : kind === "accounted" ? ACCOUNTED : STATUS.match;
};
const labelOf = (m: FootprintMatch, s: MatchStatus) => (s === "match" ? matchWords(m) : STATUS[s]);

/** A ring split by result, with the share that matches in the middle. */
function MatchRing({ m }: { m: FootprintMatch }) {
  // Designators marked not a problem are a lighter slice of the match colour, and count as clear.
  const waived = m.waived ?? 0;
  const pct = m.total ? Math.round(((m.counts.match + waived) / m.total) * 100) : 0;
  // Read off the board itself: a count of what was read, in one plain colour. No share that "matches": the BoM is the
  // board's own, so it would be 100% whatever the board holds.
  if (m.basis?.ownBom) {
    const read = m.board?.total ?? m.total;
    return <Ring className="size-36" parts={[{ key: "read", value: read, color: "var(--muted-foreground)", opacity: 0.45 }]} center={read.toLocaleString("en-IN")} sub="parts read" label={`${read} parts read from the board; no BoM supplied to check against`} />;
  }
  const parts = [
    ...ORDER.map((s) => ({ key: s, value: m.counts[s], color: STATUS[s].color, opacity: s === "not-in-bom" || s === "not-on-board" ? 0.65 : 1 })),
    ...(waived ? [{ key: "waived", value: waived, color: STATUS.match.color, opacity: 0.4 }] : []),
  ];
  // Not every match compared two footprints (no package data, or lines without a package): a count of designators
  // accounted for, not a footprint-match percentage.
  if (matchKind(m) === "accounted" && m.total) {
    const ok = m.counts.match + waived;
    return <Ring className="size-36" parts={parts} center={ok.toLocaleString("en-IN")} sub={`of ${m.total.toLocaleString("en-IN")} accounted for`} label={`${ok} of ${m.total} designators accounted for. ${basisNote(m) ?? ""}`.trim()} />;
  }
  return (
    <Ring
      className="size-36"
      parts={parts}
      center={m.total ? `${pct}%` : "—"}
      sub={m.total ? (waived ? "clear" : "match") : "no board"}
      label={m.total ? (waived ? `${pct}% of designators match or are marked not a problem` : `${pct}% of designators match`) : "Nothing to compare yet"}
    />
  );
}

type Row = { status: MatchStatus; refs: string[]; lineNo: number | null; mpn: string | null; bomPkg: string | null; /** The matched catalogue part's package, where the BoM line names none. */ partPkg: string | null; footprint: string | null; why: string; values: ValuePair | null; keys: string[]; at: Set<string>; waived?: string };

/** Designators with the same line, result, footprint and reason become one row (two wrong values stay apart). */
function rows(refs: RefResult[]): Row[] {
  const by = new Map<string, Row>();
  for (const r of refs) {
    // A match on a line that names no package is shown with what it rests on (its pads, its pin count, the matched
    // part's package): kept apart by it.
    const named = !!r.bomPkg;
    const key = `${r.status}|${r.lineNo}|${r.bomPkg}|${r.partPkg ?? ""}|${r.footprint}|${r.status === "match" && named ? "" : r.why}|${r.values ? `${r.values.bom}/${r.values.board}` : ""}|${r.waived ?? ""}`;
    const k = callKey(r);
    const row = by.get(key) ?? { status: r.status, refs: [], lineNo: r.lineNo, mpn: r.mpn, bomPkg: r.bomPkg, partPkg: r.partPkg ?? null, footprint: r.footprint, why: r.why, values: r.values ?? null, keys: [], at: new Set<string>(), ...(r.waived ? { waived: r.waived } : {}) };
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
function Table({ list, showValues = false, calls = false, undo = false, options, matchLabel = STATUS.match.label, plain = false }: { list: Row[]; showValues?: boolean; calls?: boolean; undo?: boolean; /** BoM line → how many part numbers it offers (see "Choose the part"). */ options?: Map<number, number>; /** What a match is called on this board ("Accounted for" where the BoM names no packages). */ matchLabel?: string; /** A match is no pass here (a BoM read off the board): no green, no tick. */ plain?: boolean }) {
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
                <td className="num px-4 py-2">
                  {/* The BoM's own package cell. Where it is empty and the matched catalogue part's package was compared instead, that is shown as what it is. */}
                  {r.bomPkg ?? (r.partPkg ? <><span className="font-sans text-muted-foreground">—</span> <span className="block font-sans text-xs text-muted-foreground">catalogue part: <span className="num">{r.partPkg}</span></span></> : <span className="font-sans text-muted-foreground">—</span>)}
                </td>
                <td className="num px-4 py-2">{r.footprint ?? <span className="font-sans text-muted-foreground">—</span>}</td>
                {showValues ? (
                  <td className="num px-4 py-2">
                    <ValueCell v={r.values} tone={S.text} />
                  </td>
                ) : null}
                <td className="px-4 py-2">
                  {r.status === "match" && plain ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-muted-foreground"><ScanSearch className="size-4" aria-hidden /> {matchLabel}</span>
                  ) : (
                    <span className={cn("inline-flex items-center gap-1.5 font-medium", S.text)}><S.icon className="size-4" aria-hidden /> {r.status === "match" ? matchLabel : S.label}</span>
                  )}
                  {/* A match on a line that names no package: say what was compared instead (its pads, its pin count, the matched part's package). */}
                  {r.status !== "match" || !r.bomPkg ? <span className="block text-xs text-muted-foreground">{r.why}</span> : null}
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

/**
 * Placements set aside, listed with their designators: by BoM line for the excluded, by kind for the marks. `alert`:
 * how many of its notes are findings to settle (a fiducial the Gerbers do not have) — the list then starts open.
 */
function AsideList({ id, icon: Icon, title, note, groups, notes = [], alert = 0 }: { id: string; icon: typeof Check; title: string; note: string; groups: { key: string; label: string; refs: string[] }[]; /** What the Gerbers say against some of them. */ notes?: { ref: string; text: string; key?: string; waived?: string }[]; alert?: number }) {
  const count = groups.reduce((s, g) => s + g.refs.length, 0);
  return (
    <details open={alert > 0} className="group overflow-hidden rounded-xl border bg-card">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold outline-none select-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <Icon className="size-4 text-muted-foreground" aria-hidden />
        <span id={id}>{title}</span> <span className="num font-normal text-muted-foreground">· {count.toLocaleString("en-IN")}</span>
        {alert ? <span className="inline-flex items-center gap-1 text-xs font-medium text-risk-amber"><TriangleAlert className="size-3.5" aria-hidden /> {alert.toLocaleString("en-IN")} not on the Gerbers</span> : null}
        <span className="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
        <span className="ml-auto hidden text-xs font-normal text-muted-foreground group-open:inline">Hide</span>
      </summary>
      <div className="space-y-2 border-t px-4 py-3 text-sm">
        <p className="text-xs text-muted-foreground">{note}</p>
        <ul className="space-y-1.5">
          {groups.map((g) => (
            <li key={g.key} className="flex flex-wrap gap-x-3 gap-y-0.5">
              <span className="w-32 shrink-0 text-muted-foreground">{g.label}</span>
              <span className="num min-w-0 flex-1 font-medium" title={g.refs.join(", ")}>{compressRefs(g.refs)}</span>
              <span className="num text-xs text-muted-foreground">×{g.refs.length}</span>
            </li>
          ))}
        </ul>
        {notes.length ? (
          <ul className="space-y-1 border-t pt-2 text-xs">
            {notes.slice(0, 12).map((x) => (
              <li key={x.ref} className={cn("flex items-start gap-1.5", x.waived ? "text-muted-foreground" : "text-risk-amber")}>
                {x.waived ? <Check className="mt-0.5 size-3.5 shrink-0 text-risk-green" aria-hidden /> : <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
                <span className="min-w-0 flex-1"><span className="num font-medium">{x.ref}</span>: {x.text}{x.waived ? ` · ${x.waived}` : ""}</span>
                {x.key ? <NotProblemButton keys={[x.key]} undo={!!x.waived} /> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}

/** What the Gerbers say against set-aside placements; a fiducial or a test point among them can be called "not a problem". */
const notesOf = (list: SetAside[]) => list.filter((a) => a.note).map((a) => ({ ref: a.ref, text: a.note!, ...((a.kind === "fiducial" || a.kind === "test-point") && !a.printed ? { key: markKey(a) } : {}), ...(a.waived ? { waived: a.waived } : {}) }));

/** Set-aside placements in groups of one label ("Line 15", "Fiducials"), designators in reading order. */
function grouped(list: SetAside[], keyOf: (a: SetAside) => { key: string; label: string }) {
  const by = new Map<string, { key: string; label: string; refs: string[] }>();
  for (const a of list) {
    const k = keyOf(a);
    const g = by.get(k.key) ?? { ...k, refs: [] };
    g.refs.push(a.ref);
    by.set(k.key, g);
  }
  return [...by.values()].map((g) => ({ ...g, refs: [...g.refs].sort((a, b) => a.localeCompare(b, "en", { numeric: true })) }));
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The count the step before reported, shown as the sum of this step's buckets (Phase 85): every placement is in
 * exactly one, so the two steps cannot disagree without the page saying where the difference went. The terms are the
 * tiles' own figures (reconciled): what a reviewer marked "not a problem" is a term of its own.
 */
function Reconciled({ m }: { m: FootprintMatch }) {
  const sum = reconciled(m);
  const t = m.tally;
  if (!sum || !t) return null;
  const LABEL: Record<SumTerm["key"], string> = {
    match: matchWords(m).label.toLowerCase(),
    check: "to check by eye",
    mismatch: "do not match",
    notInBom: "not in the BoM",
    waived: "marked not a problem",
    excluded: "excluded — do not populate",
    marks: marksLabel((m.marks ?? []).filter((x) => !x.printed)).toLowerCase(),
    repeated: "listed twice",
  };
  // The marks term by kind, each with its own count — "46 test points + 1 bare pad or hole" — as the 3D view counts
  // them (Phase 87, P2·10): one figure under a label naming every kind read as that many of the first.
  const markKinds = (["fiducial", "test-point", "pad"] as const)
    .map((k) => ({ k, n: (m.marks ?? []).filter((x) => !x.printed && (x.kind ?? "pad") === k).length }))
    .filter((x) => x.n > 0);
  const termsShown = sum.terms
    .filter((x) => x.count > 0 || x.key === "excluded")
    .flatMap((x): { key: string; count: number; label: string }[] => (x.key === "marks" && markKinds.reduce((s, y) => s + y.n, 0) === x.count ? markKinds.map((y) => ({ key: `marks:${y.k}`, count: y.n, label: PLACEMENT_KIND_LABEL[y.k][y.n === 1 ? "one" : "many"] })) : [{ key: x.key, count: x.count, label: LABEL[x.key] }]));
  return (
    <p className="text-sm text-muted-foreground" aria-label="Placements accounted for">
      <span className="num font-semibold text-foreground" title={PLACEMENT_TERMS.placements.means}>{termCount("placements", sum.placements)}</span> ={" "}
      {termsShown.map((x, i) => (
        <span key={x.key}>
          {i ? " + " : ""}
          <span className="num font-medium text-foreground">{x.count.toLocaleString("en-IN")}</span> {x.label}
        </span>
      ))}
      {sum.unaccounted ? <span className="ml-2 font-medium text-risk-red">· {Math.abs(sum.unaccounted).toLocaleString("en-IN")} not accounted for</span> : null}
      {/* No placements, so beside the sum: BoM designators nothing places, and names the board prints that nothing lists. */}
      {t.notOnBoard || t.printed ? (
        <span className="block text-xs">
          Not placements: {t.notOnBoard ? <span title={PLACEMENT_TERMS.bomPlaced.means}>{t.notOnBoard.toLocaleString("en-IN")} BoM designator{t.notOnBoard === 1 ? "" : "s"} not placed</span> : null}
          {t.notOnBoard && t.printed ? " · " : null}
          {t.printed ? <span title={PLACEMENT_TERMS.printedOnly.means}>{termCount("printedOnly", t.printed)}</span> : null}
        </span>
      ) : null}
    </p>
  );
}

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
  const excluded = m.excluded ?? [];
  const marks = m.marks ?? [];
  const placedMarks = marks.filter((x) => !x.printed);
  const matchLabel = matchWords(m).label;
  const plain = !!m.basis?.ownBom;
  const marksOff = marksOffGerbers(marks).length;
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
            {(m.level === "red" || m.level === "amber") && m.hasBoard ? (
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
          <ul className={cn("grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3", placedMarks.length ? "xl:grid-cols-7" : "xl:grid-cols-6")} aria-label="Designators by result">
            {ORDER.map((s) => {
              const S = STATUS[s];
              const words = labelOf(m, s);
              return (
                <li key={s} title={words.short} className="bg-card p-5">
                  <div className={cn("text-3xl leading-none font-semibold tracking-tight tabular-nums", !m.counts[s] && "text-muted-foreground/50")}>{m.counts[s].toLocaleString("en-IN")}</div>
                  {s === "match" && m.basis?.ownBom ? (
                    <div className="mt-1.5 flex items-center gap-1.5 truncate text-xs font-medium text-muted-foreground"><ScanSearch className="size-3.5 shrink-0" aria-hidden /> {words.label}</div>
                  ) : (
                    <div className={cn("mt-1.5 flex items-center gap-1.5 truncate text-xs font-medium", m.counts[s] ? S.text : "text-muted-foreground")}><S.icon className="size-3.5 shrink-0" aria-hidden /> {words.label}</div>
                  )}
                  <span className="sr-only">{words.short}</span>
                </li>
              );
            })}
            {/* Set aside on purpose, and said so: do-not-populate parts always (even none), marks of the board when there are any. */}
            {/* The marks tile counts the placements that are marks, as the sum below and the 3D view do; a mark's name the board only prints is a printed name without a placement (Phase 87). */}
            {([["excluded", excluded.length], ...(placedMarks.length ? [["marks", placedMarks.length] as const] : [])] as const).map(([k, count]) => {
              const A = ASIDE[k];
              // The marks tile is named for the kinds it holds: never "fiducials & test points" over a count of bare pads.
              const label = k === "marks" ? marksLabel(placedMarks) : A.label;
              return (
                <li key={k} title={A.short} className="bg-card p-5">
                  <div className={cn("text-3xl leading-none font-semibold tracking-tight tabular-nums", !count && "text-muted-foreground/50")}>{count.toLocaleString("en-IN")}</div>
                  <div className="mt-1.5 flex items-start gap-1.5 text-xs leading-snug font-medium text-muted-foreground"><A.icon className="mt-px size-3.5 shrink-0" aria-hidden /> {label}</div>
                  <span className="sr-only">{A.short}</span>
                </li>
              );
            })}
          </ul>
          <Reconciled m={m} />

          <FootprintBoard refs={m.refs} board={board} art={art} bodies={bodies} mask={mask} counts={m.counts} viewer={viewer} matchLabel={matchLabel === STATUS.match.label ? undefined : matchLabel} plain={plain} />

          <MpnChoices revisionId={revisionId} choices={choices} editable={mayChoose} />

          {problems.length ? (
            <section aria-labelledby="to-fix" className="overflow-hidden rounded-xl border bg-card">
              <div className="flex flex-wrap items-center gap-3 border-b px-5 py-3">
                <h2 id="to-fix" className="text-base font-semibold">To fix or check <span className="num font-normal text-muted-foreground">· {problems.reduce((s, r) => s + r.refs.length, 0)} designators</span></h2>
                {calls ? <NotProblemButton keys={problemKeys} all className="ml-auto" /> : null}
              </div>
              <Table list={problems} showValues={m.valuesChecked > 0} calls={calls} options={optionCount} matchLabel={matchLabel} />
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
              <div className="border-t"><Table list={waived} showValues={m.valuesChecked > 0} calls={calls} undo matchLabel={matchLabel} /></div>
            </details>
          ) : null}

          {good.length ? (
            <details className="group overflow-hidden rounded-xl border bg-card">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold outline-none select-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                {m.basis?.ownBom ? <ScanSearch className="size-4 text-muted-foreground" aria-hidden /> : <Check className="size-4 text-risk-green" aria-hidden />} {m.basis?.ownBom ? "Designators read from the board" : matchLabel === STATUS.match.label ? "Matching designators" : "Designators accounted for"} <span className="num font-normal text-muted-foreground">· {m.counts.match.toLocaleString("en-IN")}</span>
                <span className="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
                <span className="ml-auto hidden text-xs font-normal text-muted-foreground group-open:inline">Hide</span>
              </summary>
              <div className="border-t"><Table list={good} showValues={m.valuesChecked > 0} matchLabel={matchLabel} plain={!!m.basis?.ownBom} /></div>
            </details>
          ) : null}

          {excluded.length ? (
            <AsideList
              id="excluded"
              icon={ASIDE.excluded.icon}
              title={ASIDE.excluded.label}
              note="On the board, and the BoM says do not populate: not checked, not placed, not bought."
              groups={grouped(excluded, (a) => ({ key: String(a.lineNo), label: a.lineNo ? `BoM line ${a.lineNo}` : "BoM" }))}
              notes={notesOf(excluded)}
            />
          ) : null}

          {marks.length ? (
            <AsideList
              id="marks"
              icon={ASIDE.marks.icon}
              title={marksLabel(marks)}
              // How these were told from parts, worded from what was really used (pin counts, names, the board's copper).
              note={marksNote(marks)}
              // A mark its own footprint names is listed as that ("Mounting holes"), the rest by kind.
              groups={grouped(marks, (a) => (a.what ? { key: a.what, label: cap(`${a.what}s`) } : { key: a.kind ?? "pad", label: cap(PLACEMENT_KIND_LABEL[a.kind ?? "pad"].many) }))}
              notes={notesOf(marks)}
              alert={marksOff}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
