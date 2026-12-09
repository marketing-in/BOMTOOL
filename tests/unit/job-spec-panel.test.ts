import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MANUAL_OPS } from "@/knowledge/process-class";
import { EMPTY_JOB, blockedByLine, jobInEffect, type BlockLineIn, type BlockedLot, type JobSpec } from "@/lib/bom/job-spec";

/**
 * Step 1's "Process and quality class" panel as a person or a screen reader meets it (Phase 85, fix workbook RC-12):
 * a way back to "not set" for the process and the class, and a name of its own on every manual-operation button.
 * The panel is rendered to HTML with made-up jobs; its server actions are stood in for, nothing is saved.
 */

vi.mock("@/app/(app)/boms/job-actions", () => ({ addBlockedLot: vi.fn(), removeBlockedLot: vi.fn(), setJobProcess: vi.fn(), setManualOp: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("sonner", () => ({ toast: { error: () => {}, success: () => {} } }));

// The design system's button, as the plain button it renders: its `variant` is styling only.
vi.mock("@/components/ui/button", () => ({ Button: (props: Record<string, unknown>) => createElement("button", Object.fromEntries(Object.entries(props).filter(([k]) => k !== "variant"))) }));

/**
 * The unit tests run without a JSX transform (tsconfig keeps JSX for Next to compile), so the panel's source is
 * compiled here with TypeScript, written to the system's temporary folder (nothing is left in the project) and
 * loaded from there. Its imports still go through the test runner, so the stand-ins above apply.
 */
async function loadPanel() {
  const source = readFileSync(path.resolve(__dirname, "../../src/components/bom/job-spec-panel.tsx"), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = mkdtempSync(path.join(tmpdir(), "job-spec-panel-"));
  const file = path.join(dir, "panel.mjs");
  writeFileSync(file, js);
  try {
    return (await import(/* @vite-ignore */ file)) as typeof import("@/components/bom/job-spec-panel");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const { JobSpecPanel, blockNotes, clearButtonName, opButtonName, opRouteChip } = await loadPanel();

const job = (over: Partial<JobSpec> = {}): JobSpec => ({ ...EMPTY_JOB, blockedLots: [], manualOps: [], ...over });
const html = (j: JobSpec, opts: { editable?: boolean; fileClass?: 2 | 3; lines?: BlockLineIn[]; orphans?: string[]; inRoute?: Parameters<typeof JobSpecPanel>[0]["inRoute"] } = {}) =>
  renderToStaticMarkup(createElement(JobSpecPanel, { revisionId: "rev-1", job: j, now: jobInEffect(j, opts.fileClass), orphans: opts.orphans ?? [], lines: opts.lines, inRoute: opts.inRoute, editable: opts.editable ?? true }));
/** The accessible names of the buttons in the markup: aria-label when there is one. */
const named = (markup: string) => [...markup.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);
const PROCESS_BACK = clearButtonName("Soldering process");
const CLASS_BACK = clearButtonName("IPC class");

describe("a way back to “not set” for the process and the class", () => {
  it("offers none while nobody has chosen: there is nothing to take back", () => {
    const names = named(html(job()));
    expect(names).not.toContain(PROCESS_BACK);
    expect(names).not.toContain(CLASS_BACK);
  });

  it("offers it on each field the BoM itself holds, and only on that one", () => {
    const process = named(html(job({ process: "NON_ROHS" })));
    expect(process).toContain(PROCESS_BACK);
    expect(process).not.toContain(CLASS_BACK);
    // Class 2 chosen by a person is the default's value, yet it is a choice: it can be taken back.
    const cls = named(html(job({ ipcClass: 2 })));
    expect(cls).toContain(CLASS_BACK);
    expect(cls).not.toContain(PROCESS_BACK);
  });

  it("does not offer it for a class the customer's file gave: the BoM holds nothing to take back", () => {
    const names = named(html(job(), { fileClass: 3 }));
    expect(names).not.toContain(CLASS_BACK);
  });

  it("does not offer it to a reader without the right to change the BoM", () => {
    const names = named(html(job({ process: "NON_ROHS", ipcClass: 3 }), { editable: false }));
    expect(names).not.toContain(PROCESS_BACK);
    expect(names).not.toContain(CLASS_BACK);
  });

  it("keeps the words shown inside the name, so voice control finds the button", () => {
    expect(PROCESS_BACK.toLowerCase()).toContain("not set");
    expect(html(job({ process: "ROHS" }))).toMatch(/aria-label="Soldering process: put back to not set"[^>]*>(?:<svg[\s\S]*?<\/svg>)?\s*Not set/);
  });
});

describe("every manual-operation button says which operation it is for", () => {
  it("names each Add button by its operation: no two buttons share a name", () => {
    const names = named(html(job()));
    const adds = MANUAL_OPS.map((o) => opButtonName("Add", o.label));
    for (const a of adds) expect(names).toContain(a);
    expect(names).toContain("Add Cleaning after SMT");
    expect(new Set(names).size).toBe(names.length);
  });

  it("names Take off and Save the same way, starting with the words shown", () => {
    const withUnit = MANUAL_OPS.find((o) => o.unit)!;
    const once = MANUAL_OPS.find((o) => !o.unit)!;
    const names = named(html(job({ manualOps: [{ key: withUnit.key, count: 4, note: null }, { key: once.key, count: 1, note: null }] })));
    expect(names).toContain(opButtonName("Take off", withUnit.label));
    expect(names).toContain(opButtonName("Take off", once.label));
    expect(opButtonName("Take off", once.label).startsWith("Take off ")).toBe(true);
    expect(opButtonName("Save", withUnit.label)).toBe(`Save ${withUnit.label}`);
    expect(new Set(names).size).toBe(names.length);
  });

  it("gives a reader without the right to change the BoM no operation buttons at all", () => {
    const names = named(html(job({ manualOps: [{ key: MANUAL_OPS[0].key, count: 1, note: null }] }), { editable: false }));
    expect(names.filter((n) => /^(Add|Save|Take off) /.test(n))).toEqual([]);
  });
});

describe("a blocked lot's row says what has changed under it", () => {
  const block = (over: Partial<BlockedLot> = {}): BlockedLot => ({ id: "b1", mpn: "OPTO-817C", partId: "p-old", designators: ["U3", "U4", "R12"], kind: "DATE_CODE", code: "2231", reason: null, at: "", by: null, ...over });
  /** U3 and U4 now carry another catalogue part; R12 left the BoM; U9 still carries the part the block was written for. */
  const LINES: BlockLineIn[] = [
    { id: "l1", lineNo: 1, refDes: "R1, R2", mpn: "RES-10K", partId: "p-res" },
    { id: "l2", lineNo: 2, refDes: "U3, U4", mpn: "OPTO-900X", partId: "p-new" },
    { id: "l3", lineNo: 3, refDes: "U9", mpn: "OPTO-817C", partId: "p-old" },
  ];
  const amber = (markup: string) => [...markup.matchAll(/<span class="[^"]*text-risk-amber[^"]*">([^<]*)<\/span>/g)].map((m) => m[1]);

  it("names the designators that left the BoM and the place that now has another part, in amber", () => {
    const b = block();
    expect(blockNotes(b, blockedByLine(LINES, [b]), LINES)).toEqual(["R12 no longer on the BoM", "U3, U4: written for OPTO-817C, the place now has OPTO-900X"]);
    expect(amber(html(job({ blockedLots: [b] }), { lines: LINES }))).toEqual(["R12 no longer on the BoM", "U3, U4: written for OPTO-817C, the place now has OPTO-900X"]);
  });

  it("says nothing on a block that still sits on its designators and its part", () => {
    const b = block({ designators: ["U9"] });
    expect(blockNotes(b, blockedByLine(LINES, [b]), LINES)).toEqual([]);
    expect(amber(html(job({ blockedLots: [b] }), { lines: LINES }))).toEqual([]);
  });

  it("keeps each block's notes on its own row", () => {
    const [a, b] = [block({ id: "a", designators: ["U9", "R12"] }), block({ id: "b", designators: ["U3"] })];
    const check = blockedByLine(LINES, [a, b]);
    expect(blockNotes(a, check, LINES)).toEqual(["R12 no longer on the BoM"]);
    expect(blockNotes(b, check, LINES)).toEqual(["U3: written for OPTO-817C, the place now has OPTO-900X"]);
  });

  it("says a place has no part number when its line has none", () => {
    const lines: BlockLineIn[] = [{ id: "l2", lineNo: 2, refDes: "U3", mpn: null, partId: null }];
    const b = block({ designators: ["U3"] });
    expect(blockNotes(b, blockedByLine(lines, [b]), lines)).toEqual(["U3: written for OPTO-817C, the place now has no part number"]);
  });

  it("a block no line carries says only that, worked out from the lines when they are given", () => {
    const b = block({ mpn: "GONE-1", partId: "p-gone", designators: ["Q7"] });
    expect(amber(html(job({ blockedLots: [b] }), { lines: LINES }))).toEqual(["No line carries these designators now"]);
    // Without the lines the page's own list of such blocks still stands, and nothing else is claimed.
    expect(amber(html(job({ blockedLots: [b] }), { orphans: ["b1"] }))).toEqual(["No line carries these designators now"]);
    expect(amber(html(job({ blockedLots: [block()] })))).toEqual([]);
  });
});

describe("a manual operation's row says only what the route was checked to hold (follow-up B3)", () => {
  const washes = job({ manualOps: [{ key: "clean-smt", count: 1, note: null }, { key: "clean-tht", count: 1, note: null }] });

  it("says “in the route” only for an operation the route has a step for", () => {
    const markup = html(washes, { inRoute: [{ key: "clean-smt", step: "clean-smt", note: null }, { key: "clean-tht", step: "clean", note: null }] });
    expect(markup.match(/>in the route</g)).toHaveLength(2);
    expect(markup).not.toMatch(/not in the route/);
  });

  it("says “not in the route”, and why, for one the board's route leaves out", () => {
    const markup = html(job({ manualOps: [{ key: "clean-smt", count: 1, note: null }] }), { inRoute: [{ key: "clean-smt", step: null, note: "No SMT side on this board: not in the route." }] });
    expect(markup).toMatch(/>not in the route</);
    expect(markup).toContain("No SMT side on this board: not in the route.");
    expect(markup).not.toMatch(/>in the route</);
  });

  it("gives the reason beside one that one wash serves", () => {
    const markup = html(job({ manualOps: [{ key: "clean-smt", count: 1, note: null }] }), { inRoute: [{ key: "clean-smt", step: "clean", note: "Reflow is the last soldering on this board: the one wash after soldering serves." }] });
    expect(markup).toMatch(/>in the route</);
    expect(markup).toContain("the one wash after soldering serves");
  });

  it("claims nothing of the route when the page did not give it", () => {
    const markup = html(washes);
    expect(markup).not.toMatch(/in the route/);
    expect(markup.match(/>on the BoM</g)).toHaveLength(2);
    expect(opRouteChip(false, undefined)).toBeNull();
    expect(opRouteChip(true, undefined)).toEqual({ word: "on the BoM", tone: "plain", note: null });
  });
});
