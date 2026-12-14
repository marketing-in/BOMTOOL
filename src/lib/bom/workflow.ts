/**
 * One BoM's process, in seven steps (as the user set them on 18 Nov 2026; Mechanical parts was a step of its own from
 * 3 Dec 2026 and became a section of Components on 8 Dec 2026, Phase 83): 1 the BoM · 2 its Gerbers · 3 footprints
 * and mismatches (the BoM against the board) · 4 which of our lines can build it, with the process route · 5 the bare
 * board's estimate · 6 its components, with the mechanical parts marked by hand · 7 the estimate (the customer quotation
 * was removed on 30 Nov 2026, Phase 53) · 8 the overview, the whole job on one page (added 14 Dec 2026, Phase 88): it
 * judges nothing of its own, so it never counts as done or as the step to take next. The steps run down the left side of every
 * BoM page; the views (Analysis, Supply chain, 3D view) sit on top. The SMT line is no longer a step: it runs in the
 * 3D view, beside the board in 3D, 2D and layers. There is no box step either. A section's old address still works:
 * it opens its step's page (or the 3D view) at that section. Pure.
 */

/** The parts of the process the data can judge, each a section of one step's page ("box" and "line" are not steps). */
export type SectionKey = "bom" | "gerbers" | "match" | "mismatch" | "mechanical" | "lines" | "board" | "feasibility" | "parts" | "box" | "route" | "paste" | "line" | "overview";
export type StepKey = "bom" | "gerbers" | "footprint" | "parts" | "lines" | "board" | "estimate" | "overview";
export type ViewKey = "analysis" | "supply" | "viewer" | "validation";

/** `path`: the section's own address (it redirects to the step's page at `#anchor`); `also`: other pages that belong to it. */
export type Section = { key: SectionKey; label: string; path: string; anchor: string; also?: string[] };
export type Step = {
  key: StepKey;
  n: number;
  label: string;
  path: string;
  sections: Section[];
  /** Not every product needs it, so it is never the step to take next. */
  optional?: boolean;
  /** It shows the other steps' results and has none of its own: left out of a BoM's progress. */
  summary?: boolean;
};
export type View = { key: ViewKey; label: string; path: string };

export const WORKFLOW: Step[] = [
  { key: "bom", n: 1, label: "BoM", path: "", sections: [{ key: "bom", label: "BoM", path: "", anchor: "bom", also: ["/map", "/diff", "/quote"] }] },
  { key: "gerbers", n: 2, label: "Gerber", path: "/board", sections: [{ key: "gerbers", label: "Gerber", path: "/board", anchor: "gerbers" }] },
  {
    key: "footprint",
    n: 3,
    label: "Footprint & mismatch",
    path: "/match",
    sections: [
      { key: "match", label: "Footprint", path: "/match", anchor: "compare" },
      { key: "mismatch", label: "Mismatches", path: "/mismatch", anchor: "mismatches" },
    ],
  },
  {
    key: "lines",
    n: 4,
    label: "Line possible",
    path: "/lines",
    sections: [
      { key: "lines", label: "Our lines", path: "/lines", anchor: "line-fit" },
      { key: "route", label: "Process route", path: "/route", anchor: "route" },
      // Solder paste and the joints on the board: what the line prints and solders (moved from the estimate, Phase 54).
      { key: "paste", label: "Paste & joints", path: "/paste", anchor: "paste-joints" },
    ],
  },
  { key: "board", n: 5, label: "Bare board", path: "/build/board", sections: [{ key: "board", label: "Bare board", path: "/build/board", anchor: "bare-board", also: ["/build"] }] },
  {
    key: "parts",
    n: 6,
    label: "Components",
    path: "/build/parts",
    sections: [
      { key: "parts", label: "Components", path: "/build/parts", anchor: "components" },
      // Screws, standoffs and parts the files do not place (a power module the board sits on), marked on the board by
      // hand (Phase 67). A step of its own from 3 Dec 2026; a section of Components since 8 Dec 2026 (Phase 83). Most
      // boards have none, so nothing judges it done.
      { key: "mechanical", label: "Mechanical parts", path: "/mechanical", anchor: "mechanical" },
    ],
  },
  // The quote's old addresses still belong to this step: they open the estimate.
  { key: "estimate", n: 7, label: "Estimate", path: "/feasibility", sections: [{ key: "feasibility", label: "Estimate", path: "/feasibility", anchor: "estimate", also: ["/build/quote", "/build/print"] }] },
  // The whole job at the end: every step's result, the price and the time, and what is still open (Phase 88).
  { key: "overview", n: 8, label: "Overview", path: "/overview", summary: true, sections: [{ key: "overview", label: "Overview", path: "/overview", anchor: "overview" }] },
];

/** Views of the same BoM that are not steps of the process. The 3D view also runs the board on our SMT lines. */
export const MORE: View[] = [
  { key: "analysis", label: "Analysis", path: "/analysis" },
  { key: "supply", label: "Supply chain", path: "/supply" },
  { key: "viewer", label: "3D view", path: "/viewer" },
  { key: "validation", label: "Validation", path: "/validation" },
];

/** Sections that live on a view instead of a step: the SMT line runs in the 3D view. */
const ON_VIEW: Partial<Record<SectionKey, { path: string; anchor: string }>> = { line: { path: "/viewer", anchor: "smt-line" } };

const under = (rest: string, p: string) => rest === p || rest.startsWith(`${p}/`);

/** Which step (and section) or view a page of the BoM belongs to, from the path after `/boms/<id>`. */
export function locate(rest: string): { step: Step | null; section: Section | null; view: View | null } {
  const r = rest.replace(/\/+$/, "");
  // Longest matching path wins: /build/board is the bare board, not the BoM.
  let best: { len: number; step: Step | null; section: Section | null; view: View | null } = { len: -1, step: null, section: null, view: null };
  for (const st of WORKFLOW)
    for (const sec of st.sections)
      for (const p of [sec.path, ...(sec.also ?? [])]) if (p && under(r, p) && p.length > best.len) best = { len: p.length, step: st, section: sec, view: null };
  for (const v of MORE) if (under(r, v.path) && v.path.length > best.len) best = { len: v.path.length, step: null, section: null, view: v };
  if (best.len >= 0) return { step: best.step, section: best.section, view: best.view };
  return { step: WORKFLOW[0], section: WORKFLOW[0].sections[0], view: null };
}

export function neighbours(step: Step): { prev: Step | null; next: Step | null } {
  const i = WORKFLOW.findIndex((s) => s.key === step.key);
  return { prev: WORKFLOW[i - 1] ?? null, next: WORKFLOW[i + 1] ?? null };
}

/** The step a section is on. */
export function stepOf(key: SectionKey): { step: Step; section: Section } {
  for (const step of WORKFLOW) for (const section of step.sections) if (section.key === key) return { step, section };
  throw new Error(`No section ${key}`);
}

/** Where a section lives now: its step's page (or the view that holds it) with the query kept, scrolled to the section. */
export function sectionHref(id: string, key: SectionKey, query?: Record<string, string | string[] | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) qs.append(k, x);
  const q = qs.toString();
  const view = ON_VIEW[key];
  if (view) return `/boms/${id}${view.path}${q ? `?${q}` : ""}#${view.anchor}`;
  const { step, section } = stepOf(key);
  return `/boms/${id}${step.path}${q ? `?${q}` : ""}#${section.anchor}`;
}

// ── How far each step has got

/** What the database says about the BoM's progress — one cheap query each (src/server/workflow.ts). */
export type StepFacts = {
  mapped: boolean;
  /** Every line of the BoM, as the customer counts them — the do-not-populate ones too (Phase 85, D-31). */
  lines: number;
  /** How many of them say do not populate. */
  dnpLines?: number;
  unmatched: number;
  gerbers: boolean;
  placements: number;
  /** BoM against board (src/lib/board/footprint-match.ts). */
  match: { level: "green" | "amber" | "red"; hasBoard: boolean; note: string } | null;
  /** Every mismatch, BoM against board and against itself (src/lib/bom/mismatch.ts). */
  mismatch: { level: "green" | "amber" | "red"; total: number; note: string } | null;
  draft: { board: boolean; box: boolean } | null;
};

export type StepState = { state: "done" | "attention" | "todo"; note: string } | null;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
/** "18 lines · 1 do not populate": the count is the customer's own, and the lines left out of the build are said. */
const linesSaid = (f: StepFacts) => `${plural(f.lines, "line")}${f.dnpLines ? ` · ${f.dnpLines.toLocaleString("en-IN")} do not populate` : ""}`;

/** Done (green), needs attention (amber) or not started, where the data can say; null where it cannot. */
export function sectionStates(f: StepFacts): Record<SectionKey, StepState> {
  return {
    // A BoM given together with its Gerbers goes straight to the footprint check (step 3): its own page and the
    // Gerber page are then done — what is left (a part to match, a footprint to settle) is the business of step 3
    // and of Components, which say so themselves (Phase 65).
    bom: !f.mapped
      ? { state: "attention", note: "Columns still to map" }
      : !f.lines
        ? { state: "attention", note: "The BoM has no lines" }
        : f.lines === (f.dnpLines ?? 0)
          ? { state: "attention", note: `${linesSaid(f)}: nothing to fit` }
        : f.unmatched && !f.gerbers
          ? { state: "attention", note: `${plural(f.unmatched, "line")} not matched to a part` }
          : { state: "done", note: f.unmatched ? `${linesSaid(f)} · ${f.unmatched.toLocaleString("en-IN")} to match in Components` : `${linesSaid(f)}, all matched` },
    gerbers: f.gerbers
      ? { state: "done", note: f.placements ? `Gerbers and ${plural(f.placements, "placement")}` : "Gerbers read" }
      : f.placements
        ? { state: "attention", note: `Centroid file (${plural(f.placements, "placement")}) but no Gerbers — board size from the project spec` }
        : { state: "todo", note: "No Gerbers yet — the board is drawn from the project spec" },
    match: !f.match ? null : !f.match.hasBoard ? { state: "todo", note: f.match.note } : { state: f.match.level === "green" ? "done" : "attention", note: f.match.note },
    mismatch: !f.mismatch ? null : { state: f.mismatch.total ? "attention" : "done", note: f.mismatch.note },
    // Most boards have nothing to mark by hand, so there is nothing to judge it by.
    mechanical: null,
    lines: null,
    // The estimate is a price, not a review: there is nothing to judge it done by.
    feasibility: null,
    board: f.draft?.board ? { state: "done", note: "Fab or stock board chosen" } : { state: "todo", note: "Cheapest fab that fits, until one is chosen" },
    parts: null,
    box: f.draft?.box ? { state: "done", note: "Box chosen" } : null,
    route: null,
    paste: null,
    line: null,
    // The other steps' results, shown together: nothing of its own to judge.
    overview: null,
  };
}

// ── Progress, for a card or a list

/**
 * A step's state from its sections': needs a look when any section does, done when every section the data can judge
 * is, not started when none is, and needs a look when some are done and others not started. Null when the data can
 * judge none of its sections.
 */
export function stepState(step: Step, sections: Record<SectionKey, StepState>): StepState {
  const known = step.sections.map((s) => ({ s, st: sections[s.key] })).filter((x): x is { s: Section; st: NonNullable<StepState> } => !!x.st);
  if (!known.length) return null;
  const many = step.sections.length > 1;
  const say = (x: { s: Section; st: NonNullable<StepState> }) => (many ? `${x.s.label}: ${x.st.note}` : x.st.note);
  const look = known.find((x) => x.st.state === "attention");
  if (look) return { state: "attention", note: say(look) };
  const todo = known.filter((x) => x.st.state === "todo");
  if (!todo.length) return { state: "done", note: known.map(say).join(" · ") };
  return { state: todo.length === known.length ? "todo" : "attention", note: say(todo[0]) };
}

export type StepProgress = { key: StepKey; n: number; label: string; path: string; optional: boolean; state: "done" | "attention" | "todo" | "unknown"; note: string | null };

/**
 * A BoM's steps in order with how far each has got, how many are done or need a look, and the step to take
 * next: the first one that needs attention or has not been started. Steps the data cannot judge are "unknown" and,
 * like optional steps, never the next step.
 */
export function stepProgress(sections: Record<SectionKey, StepState>): { steps: StepProgress[]; done: number; look: number; next: StepProgress | null } {
  const steps = WORKFLOW.filter((s) => !s.summary).map((s): StepProgress => {
    const st = stepState(s, sections);
    return { key: s.key, n: s.n, label: s.label, path: s.path, optional: !!s.optional, state: st?.state ?? "unknown", note: st?.note ?? null };
  });
  return {
    steps,
    done: steps.filter((s) => s.state === "done").length,
    look: steps.filter((s) => s.state === "attention").length,
    next: steps.find((s) => !s.optional && (s.state === "attention" || s.state === "todo")) ?? null,
  };
}
