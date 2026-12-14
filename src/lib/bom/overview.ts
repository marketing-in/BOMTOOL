/**
 * What is still open on a BoM, for its overview (step 8, Phase 88): one list of the things that stand between the
 * estimate and a build, each with the step that settles it. Nothing here is judged anew — the steps' own states, the
 * build's own warnings and the estimate's own confidence are only gathered, in step order, red first. Pure.
 */

import type { StepKey, StepState } from "@/lib/bom/workflow";

export type Level = "green" | "amber" | "red";
export type OpenItem = { level: Exclude<Level, "green">; text: string; step: StepKey };

/** The step a build warning is settled on: the bare board's fab on step 5, the box and the price on step 7, the rest on step 6. */
export function warningStep(text: string): StepKey {
  if (/\b(fabricator|fab's quote|bare board|PCB)\b/i.test(text)) return "board";
  if (/\bbox\b/i.test(text)) return "estimate";
  return "parts";
}

const ORDER: StepKey[] = ["bom", "gerbers", "footprint", "lines", "board", "parts", "estimate", "overview"];
const RANK = { red: 0, amber: 1 } as const;

export function overviewOpen(i: {
  /** The steps in order, with the state the step rail shows (null: nothing to judge). */
  steps: { key: StepKey; state: StepState }[];
  /** Steps whose open point is red (the BoM and the board disagree on step 3). */
  red?: StepKey[];
  /** The build's own warnings (src/server/build.ts). */
  warnings: string[];
  /** The estimate's confidence (src/lib/costing/confidence.ts): why it is not a quote yet. */
  estimate: { firm: boolean; level: Level; why: string | null };
}): OpenItem[] {
  const red = new Set(i.red ?? []);
  const out: OpenItem[] = [];
  for (const s of i.steps) {
    if (!s.state || s.state.state === "done") continue;
    out.push({ level: red.has(s.key) ? "red" : "amber", text: s.state.note, step: s.key });
  }
  for (const w of i.warnings) out.push({ level: "amber", text: w, step: warningStep(w) });
  if (!i.estimate.firm && i.estimate.why) out.push({ level: i.estimate.level === "red" ? "red" : "amber", text: `Not a quote yet: ${i.estimate.why}`, step: "estimate" });
  // Red first, then in the order of the steps; a step's own points keep their order.
  return out.map((o, n) => ({ o, n })).sort((a, b) => RANK[a.o.level] - RANK[b.o.level] || ORDER.indexOf(a.o.step) - ORDER.indexOf(b.o.step) || a.n - b.n).map((x) => x.o);
}
