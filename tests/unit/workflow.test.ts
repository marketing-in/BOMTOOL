import { describe, expect, it } from "vitest";
import { MORE, WORKFLOW, locate, neighbours, sectionHref, sectionStates, stepProgress, stepState, type StepFacts } from "@/lib/bom/workflow";

describe("the BoM process, in seven steps and an overview", () => {
  it("runs BoM → Gerber → Footprint & mismatch → Line possible → Bare board → Components → Estimate → Overview, with no box, SMT line, quote or mechanical step", () => {
    expect(WORKFLOW.map((s) => `${s.n}:${s.key}`)).toEqual(["1:bom", "2:gerbers", "3:footprint", "4:lines", "5:board", "6:parts", "7:estimate", "8:overview"]);
    expect(WORKFLOW.map((s) => s.label)).toEqual(["BoM", "Gerber", "Footprint & mismatch", "Line possible", "Bare board", "Components", "Estimate", "Overview"]);
    expect(WORKFLOW.map((s) => s.sections.map((x) => x.key))).toEqual([["bom"], ["gerbers"], ["match", "mismatch"], ["lines", "route", "paste"], ["board"], ["parts", "mechanical"], ["feasibility"], ["overview"]]);
    // The overview only gathers the other steps' results (Phase 88): the one summary step, and the last.
    expect(WORKFLOW.filter((s) => s.summary).map((s) => s.key)).toEqual(["overview"]);
    expect(WORKFLOW.some((s) => s.sections.some((x) => x.key === "box" || x.key === "line" || (x.key as string) === "quote"))).toBe(false);
    // Mechanical parts are marked under the components (Phase 83): not a step, so never the one to take next.
    expect(WORKFLOW.some((s) => (s.key as string) === "mechanical" || s.optional)).toBe(false);
    expect(MORE.map((v) => v.key)).toEqual(["analysis", "supply", "viewer", "validation"]);
  });

  it("places every page of a BoM in its step and section, or its view", () => {
    const at = (rest: string) => {
      const { step, section, view } = locate(rest);
      return step ? `${step.key}/${section?.key}` : (view?.key ?? null);
    };
    expect(at("")).toBe("bom/bom");
    expect(at("/")).toBe("bom/bom");
    expect(at("/map")).toBe("bom/bom");
    expect(at("/diff")).toBe("bom/bom");
    expect(at("/board")).toBe("gerbers/gerbers");
    expect(at("/build/parts")).toBe("parts/parts");
    expect(at("/match")).toBe("footprint/match");
    expect(at("/mismatch")).toBe("footprint/mismatch");
    // The old address of the mechanical step belongs to Components.
    expect(at("/mechanical")).toBe("parts/mechanical");
    expect(at("/lines")).toBe("lines/lines");
    expect(at("/route")).toBe("lines/route");
    // Paste and joints are a section of Line possible.
    expect(at("/paste")).toBe("lines/paste");
    expect(at("/feasibility")).toBe("estimate/feasibility");
    expect(at("/build")).toBe("board/board");
    expect(at("/build/board")).toBe("board/board");
    // The customer quotation is gone: its old addresses belong to the estimate.
    expect(at("/build/quote")).toBe("estimate/feasibility");
    expect(at("/build/print")).toBe("estimate/feasibility");
    expect(at("/overview")).toBe("overview/overview");
    expect(at("/viewer")).toBe("viewer");
    expect(locate("/viewer").step).toBeNull();
  });

  it("sends a section's address to its step's page, query kept", () => {
    expect(sectionHref("r1", "parts", { line: "abc", show: "short" })).toBe("/boms/r1/build/parts?line=abc&show=short#components");
    expect(sectionHref("r1", "mismatch")).toBe("/boms/r1/match#mismatches");
    expect(sectionHref("r1", "mechanical")).toBe("/boms/r1/build/parts#mechanical");
    expect(sectionHref("r1", "route", { qty: "500" })).toBe("/boms/r1/lines?qty=500#route");
    expect(sectionHref("r1", "paste", { qty: "500" })).toBe("/boms/r1/lines?qty=500#paste-joints");
    // The SMT line runs in the 3D view.
    expect(sectionHref("r1", "line", { smt: "L2" })).toBe("/boms/r1/viewer?smt=L2#smt-line");
    expect(sectionHref("r1", "board")).toBe("/boms/r1/build/board#bare-board");
    expect(sectionHref("r1", "feasibility", { tag: ["a", "b"], none: undefined })).toBe("/boms/r1/feasibility?tag=a&tag=b#estimate");
  });

  it("knows what comes before and after", () => {
    const board = WORKFLOW.find((s) => s.key === "board")!;
    expect(neighbours(board)).toMatchObject({ prev: { key: "lines" }, next: { key: "parts" } });
    expect(neighbours(WORKFLOW.find((s) => s.key === "footprint")!)).toMatchObject({ prev: { key: "gerbers" }, next: { key: "lines" } });
    expect(neighbours(WORKFLOW.find((s) => s.key === "parts")!)).toMatchObject({ prev: { key: "board" }, next: { key: "estimate" } });
    // The estimate leads on to the overview, which ends the process.
    expect(neighbours(WORKFLOW.find((s) => s.key === "estimate")!)).toMatchObject({ prev: { key: "parts" }, next: { key: "overview" } });
    expect(WORKFLOW[WORKFLOW.length - 1].key).toBe("overview");
    expect(neighbours(WORKFLOW[0]).prev).toBeNull();
    expect(neighbours(WORKFLOW[WORKFLOW.length - 1]).next).toBeNull();
  });
});

describe("how far a BoM has got", () => {
  const facts = (over: Partial<StepFacts> = {}): StepFacts => ({ mapped: true, lines: 16, unmatched: 0, gerbers: true, placements: 33, match: { level: "green", hasBoard: true, note: "33 of 33 footprints match" }, mismatch: { level: "green", total: 0, note: "No mismatches" }, draft: null, ...over });

  it("judges each section", () => {
    const s = sectionStates(facts({ draft: { board: true, box: true } }));
    expect([s.bom?.state, s.gerbers?.state, s.match?.state, s.mismatch?.state, s.board?.state, s.box?.state]).toEqual(["done", "done", "done", "done", "done", "done"]);
    // The estimate is a price: no gates to sign, so nothing judges it done.
    expect(s.feasibility).toBeNull();
    expect("quote" in s).toBe(false);
    expect(sectionStates(facts({ mapped: false })).bom).toEqual({ state: "attention", note: "Columns still to map" });
    // Gerbers with no centroid file: the parts are read off the board, and step 3 says how well.
    expect(sectionStates(facts({ placements: 0 })).gerbers?.state).toBe("done");
    // A centroid file with no Gerbers still needs a look.
    expect(sectionStates(facts({ gerbers: false })).gerbers?.state).toBe("attention");
    expect(sectionStates(facts({ match: null })).match).toBeNull();
    const none = sectionStates(facts({ gerbers: false, placements: 0 }));
    expect([none.lines, none.parts, none.box, none.route, none.paste, none.line, none.overview]).toEqual([null, null, null, null, null, null, null]);
  });

  it("ticks the BoM and Gerber steps when the BoM came with its Gerbers: what is left is step 3's and Components'", () => {
    const step = (key: string) => WORKFLOW.find((s) => s.key === key)!;
    const together = sectionStates(facts({ unmatched: 3, placements: 0 }));
    expect(stepState(step("bom"), together)).toEqual({ state: "done", note: "16 lines · 3 to match in Components" });
    expect(stepState(step("gerbers"), together)).toEqual({ state: "done", note: "Gerbers read" });
    // Columns still to map or no lines at all are still the BoM step's own.
    expect(stepState(step("bom"), sectionStates(facts({ mapped: false })))?.state).toBe("attention");
    expect(stepState(step("bom"), sectionStates(facts({ lines: 0 })))?.state).toBe("attention");
  });

  it("rolls the sections up into the step, naming the section that needs a look", () => {
    const step = (key: string) => WORKFLOW.find((s) => s.key === key)!;
    // A one-section step keeps the section's own words.
    expect(stepState(step("bom"), sectionStates(facts({ unmatched: 2, gerbers: false, placements: 0 })))).toEqual({ state: "attention", note: "2 lines not matched to a part" });
    expect(stepState(step("gerbers"), sectionStates(facts({ gerbers: false, placements: 0 })))).toEqual({ state: "todo", note: "No Gerbers yet — the board is drawn from the project spec" });
    expect(stepState(step("footprint"), sectionStates(facts({ mismatch: { level: "red", total: 3, note: "3 mismatches to settle" } })))).toEqual({ state: "attention", note: "Mismatches: 3 mismatches to settle" });
    // The bare board is its own step now.
    expect(stepState(step("board"), sectionStates(facts()))).toEqual({ state: "todo", note: "Cheapest fab that fits, until one is chosen" });
    expect(stepState(step("estimate"), sectionStates(facts()))).toBeNull();
    // A step with no section the data can judge says nothing.
    expect(stepState(step("lines"), sectionStates(facts()))).toBeNull();
    expect(stepState(step("parts"), sectionStates(facts()))).toBeNull();
  });

  it("counts the steps done and names the next one, never an unknown one", () => {
    const fresh = stepProgress(sectionStates(facts()));
    // The overview judges nothing of its own: a BoM's progress is its seven steps.
    expect(fresh.steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect([fresh.done, fresh.look]).toEqual([3, 0]);
    expect(fresh.next).toMatchObject({ n: 5, key: "board", path: "/build/board", state: "todo" });

    // The earliest step that needs a look comes first, even when later ones are done.
    const unmatched = stepProgress(sectionStates(facts({ unmatched: 1, gerbers: false, placements: 0, draft: { board: true, box: false } })));
    expect(unmatched.next).toMatchObject({ n: 1, key: "bom", note: "1 line not matched to a part" });
    expect(unmatched.look).toBe(1);

    // Everything known done: line possible, components and the estimate have no state, and there is nothing to point at.
    const all = stepProgress(sectionStates(facts({ draft: { board: true, box: false } })));
    expect(all.done).toBe(4);
    expect(all.steps.filter((s) => s.state === "unknown").map((s) => s.key)).toEqual(["lines", "parts", "estimate"]);
    expect(all.next).toBeNull();
  });
});

describe("the BoM step counts the customer's lines (Phase 85, D-31)", () => {
  const facts = (over: Partial<StepFacts> = {}): StepFacts => ({ mapped: true, lines: 18, dnpLines: 1, unmatched: 0, gerbers: true, placements: 55, match: null, mismatch: null, draft: null, ...over });

  it("says every line, and how many of them are do-not-populate", () => {
    expect(sectionStates(facts()).bom).toEqual({ state: "done", note: "18 lines · 1 do not populate, all matched" });
    expect(sectionStates(facts({ unmatched: 4 })).bom).toEqual({ state: "done", note: "18 lines · 1 do not populate · 4 to match in Components" });
    expect(sectionStates(facts({ dnpLines: 0 })).bom?.note).toBe("18 lines, all matched");
  });

  it("needs a look when every line is do-not-populate: there is nothing to fit", () => {
    expect(sectionStates(facts({ lines: 3, dnpLines: 3 })).bom).toEqual({ state: "attention", note: "3 lines · 3 do not populate: nothing to fit" });
  });
});
