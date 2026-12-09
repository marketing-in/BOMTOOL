import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildRoute, manualOpsInRoute, routeLineAnswers, type RouteInput, type RouteLine, type RoutePart } from "@/lib/ops/route";
import { buildNeeds, checkPlant, hasLineMarks, plantLineHref, lineMayTake, lineToSchedule, scheduleRefusal, withoutLineMarks, type LineIn } from "@/lib/ops/machines";
import { marksOk } from "@/lib/ops/planning";
import { orderIssues } from "@/lib/ops/process-check";
import { processCosts } from "@/lib/costing/process";
import { DEFAULT_RATES } from "@/data/costing";
import { MANUAL_OPS, MANUAL_SLOTS, WASH_WORDS } from "@/knowledge/process-class";
import { matchFabs, type BoardCapabilities, type Vendor } from "@/lib/supply-chain";
import { jobInEffect, readJobSpec } from "@/lib/bom/job-spec";
import type { AsmPart } from "@/lib/feasibility/joints";

/**
 * The line marks — leaded solder, IPC class 3 — through the one rule (lineMayTake) into the line check, the route and
 * the schedule's choice of line (Phase 85, Block 8, review of 9 Dec 2026). A made-up plant: SMT lines S1…, a
 * through-hole line H1 (H2), a box-build line X1. Nothing here is a real line, board or customer.
 */

const smtMachines = ["STENCIL_PRINTER", "SPI", "PICK_AND_PLACE", "REFLOW_OVEN", "AOI"].map((type) => ({ type, vendor: "Acme", model: type.slice(0, 2) }));
const thtMachines = ["WAVE_SOLDER", "WASHER", "CONFORMAL_COATER", "FLYING_PROBE"].map((type) => ({ type, vendor: "Acme", model: type.slice(0, 2) }));
const smtCap = { minChip: "0201", minPitchMm: 0.3, bga: true, doubleSided: true, maxBoardMm: [400, 300] as [number, number] };
const smt = (code: string, over: Partial<RouteLine["capability"]> = {}, capacityCph = 40_000): RouteLine => ({ code, name: `SMT ${code}`, type: "SMT", capability: { ...smtCap, ...over }, capacityCph, machines: smtMachines });
const tht = (code: string, over: Partial<RouteLine["capability"]> = {}): RouteLine => ({ code, name: `Through-hole ${code}`, type: "THT", capability: { wave: true, conformalCoat: true, ...over }, machines: thtMachines });
const box: RouteLine = { code: "X1", name: "Box build X1", type: "BOX_BUILD", capability: {}, machines: [{ type: "FCT", vendor: "Acme", model: "F" }, { type: "INSPECTION_STATION", vendor: "Acme", model: "Q" }] };
const asLineIn = (l: RouteLine): LineIn => ({ id: `id-${l.code}`, code: l.code, name: l.name, type: l.type, capability: l.capability, machines: l.machines.map((m, j) => ({ ...m, position: j + 1, specs: null })), active: true });

// The board as the route sees it …
const part = (refDes: string, over: Partial<RoutePart> = {}): RoutePart => ({ refDes, side: "TOP", mount: "SMD", pkg: "0603", family: "CHIP", pitchMm: null, category: "resistor", msl: null, dnp: false, ...over });
const CHIPS = Array.from({ length: 40 }, (_, i) => part(`R${i + 1}`));
const HEADERS = Array.from({ length: 6 }, (_, i) => part(`J${i + 1}`, { mount: "THT", pkg: "Header", family: "HEADER", category: "connector" }));
const route = (lines: RouteLine[], job: RouteInput["job"], over: Partial<RouteInput> = {}) => buildRoute({ parts: [...CHIPS, ...HEADERS], board: { layers: 2, finish: "ENIG", widthMm: 120, heightMm: 80 }, stage: "NPI", buildQty: 100, lines, job, ...over });
const keys = (r: ReturnType<typeof buildRoute>) => r.map((s) => s.key);
const step = (r: ReturnType<typeof buildRoute>, key: string) => r.find((s) => s.key === key)!;
const linesNamed = (r: ReturnType<typeof buildRoute>) => [...new Set(r.map((s) => s.where?.line).filter(Boolean))];

// … and as the line check sees it.
const asm = (refDes: string, mount: AsmPart["mount"] = "SMT", pkg = "0603"): AsmPart => ({ refDes, side: "TOP", mount, kind: mount === "SMT" ? "chip" : "connector", pkg: mount === "SMT" ? pkg : "Header", pins: 2, pitchMm: mount === "SMT" ? 0 : 2.54, lengthMm: 1.6, widthMm: 0.8 });
const chips = (pkg = "0603") => Array.from({ length: 40 }, (_, i) => asm(`R${i + 1}`, "SMT", pkg));
const headers = Array.from({ length: 6 }, (_, i) => asm(`J${i + 1}`, "THT"));
const needs = (parts: AsmPart[], flags: Parameters<typeof buildNeeds>[2] = {}) => buildNeeds(parts, { widthMm: 120, heightMm: 80, thicknessMm: 1.6 }, flags);
const plant = (lines: RouteLine[], parts: AsmPart[], flags: Parameters<typeof buildNeeds>[2] = {}) => checkPlant(lines.map(asLineIn), needs(parts, flags));

describe("the one rule: may this line take this job?", () => {
  const board = { smt: 40, tht: 6 };

  it("answers yes, not confirmed or refused from the line's marks", () => {
    expect(lineMayTake("SMT", {}, {}, board)).toEqual({ answer: "yes", verdicts: [], reasons: [] });
    expect(lineMayTake("SMT", { leaded: true }, { leaded: true }, board).answer).toBe("yes");
    expect(lineMayTake("SMT", {}, { leaded: true }, board)).toMatchObject({ answer: "not-confirmed", reasons: ["not confirmed for leaded (Non-RoHS) work — mark it on the Lines page"] });
    expect(lineMayTake("SMT", { leaded: false }, { leaded: true }, board)).toMatchObject({ answer: "refused", reasons: ["marked lead-free only: no leaded (Non-RoHS) work"] });
    // One "no" refuses, whatever the other mark says.
    expect(lineMayTake("SMT", { leaded: true, ipcClass3: false }, { leaded: true, class3: true }, board).answer).toBe("refused");
    expect(lineMayTake("SMT", { leaded: true }, { leaded: true, class3: true }, board).answer).toBe("not-confirmed");
    expect(lineMayTake("BOX_BUILD", {}, { leaded: true, class3: true }, board).answer).toBe("yes");
  });

  it("asks the leaded mark only of a line that solders this board", () => {
    const smtOnly = { smt: 40, tht: 0 };
    // A through-hole line that only coats, washes or tests an SMT-only board uses no solder.
    expect(lineMayTake("THT", {}, { leaded: true }, smtOnly).answer).toBe("yes");
    expect(lineMayTake("THT", { leaded: false }, { leaded: true }, smtOnly).answer).toBe("yes");
    expect(lineMayTake("THT", { leaded: false }, { leaded: true }, board).answer).toBe("refused");
    expect(lineMayTake("SMT", {}, { leaded: true }, { smt: 0, tht: 6 }).answer).toBe("yes");
    expect(lineMayTake("MIXED", {}, { leaded: true }, smtOnly).answer).toBe("not-confirmed");
    // Class 3 is asked of it all the same.
    expect(lineMayTake("THT", {}, { leaded: true, class3: true }, smtOnly)).toMatchObject({ answer: "not-confirmed", reasons: ["not confirmed for IPC Class 3 — mark it on the Lines page"] });
    // A board nobody can read: every line is taken to solder.
    expect(lineMayTake("THT", {}, { leaded: true }, null).answer).toBe("not-confirmed");
  });
});

describe("the line check (step 4)", () => {
  it("does not turn red when the only marked line fails on its machines and an unmarked line fits", () => {
    // S1 is marked for leaded work but its placer stops at 0603; S2 takes 0402 and nobody has marked it.
    const lines = [smt("S1", { leaded: true, minChip: "0603" }), smt("S2", { minChip: "0201" })];
    const r = plant(lines, chips("0402"), { leaded: true });
    expect(r.level).toBe("amber");
    expect(r.use).toEqual({});
    expect(r.hold).toMatchObject({ need: "leaded solder", lines: ["S2"] });
    expect(r.hold!.roles[0].marked).toEqual([{ code: "S1", why: "0402 chips are smaller than the 0603 the placers take (line summary)" }]);
    expect(r.summary).not.toMatch(/cannot build/);
    expect(r.summary).toBe("No line that can build this board is confirmed for leaded solder: S1 is marked for it but 0402 chips are smaller than the 0603 the placers take (line summary). S2 would fit: mark it on Factory → Lines & machines.");
    // The default job on the same plant is green on S2, as it was.
    expect(plant(lines, chips("0402")).use).toEqual({ smt: "S2" });
    expect(plant(lines, chips("0402")).level).toBe("green");
    // With no unmarked line to fall to, the marked line's own machine reason is the stop.
    const alone = plant([smt("S1", { leaded: true, minChip: "0603" }), smt("S3", { leaded: false })], chips("0402"), { leaded: true });
    expect(alone.level).toBe("red");
    expect(alone.summary).toMatch(/no line can do the surface-mount side — S1: 0402 chips are smaller/);
  });

  it("does not ask a through-hole line that solders nothing on this board for the leaded mark", () => {
    // An SMT-only leaded board that is coated: H1 coats and tests it, and uses no solder.
    const coated = { leaded: true, coating: true };
    for (const h of [tht("H1"), tht("H1", { leaded: false })]) {
      const r = plant([smt("S1", { leaded: true }), h], chips(), coated);
      expect(r.use, JSON.stringify(h.capability)).toEqual({ smt: "S1", tht: "H1" });
      expect(r.hold).toBeNull();
      expect(r.level).not.toBe("red");
      expect(r.lines.find((l) => l.code === "H1")!.marks).toEqual([]);
    }
    // With through-hole parts to solder, the same unmarked line is asked — and the hold names its job, not the board.
    const soldered = plant([smt("S1", { leaded: true }), tht("H1")], [...chips(), ...headers], coated);
    expect(soldered.use).toEqual({ smt: "S1" });
    expect(soldered.hold!.roles).toEqual([{ role: "tht", need: "leaded solder", lines: ["H1"], marked: [] }]);
    expect(soldered.summary).toBe("No line is confirmed for leaded solder on through-hole, coating and test yet. H1 would fit: mark it on Factory → Lines & machines. Planned so far: S1 for the surface-mount side.");
    // Class 3 is still asked of a line that coats.
    expect(plant([smt("S1", { leaded: true, ipcClass3: true }), tht("H1")], chips(), { ...coated, class3: true }).hold).toMatchObject({ need: "IPC Class 3", lines: ["H1"] });
  });
});

describe("the route never names a line marked no", () => {
  // S1 and H1 are marked lead-free only; S2 and H2 nobody has marked. No line is marked yes.
  const mixed = [smt("S1", { leaded: false }, 90_000), smt("S2"), tht("H1", { leaded: false }), tht("H2"), box];

  it("falls back to the unmarked line, and says of it what is true", () => {
    const r = route(mixed, { leaded: true });
    expect(step(r, "place-top").where?.line).toBe("S2");
    expect(step(r, "wave").where?.line).toBe("H2");
    expect(step(r, "leaded-changeover").where?.line).toBe("S2");
    expect(linesNamed(r)).not.toContain("S1");
    expect(linesNamed(r)).not.toContain("H1");
    expect(step(r, "leaded-changeover").watch).toMatch(/S2 and H2 are shown because the machines fit, but are not marked for this: mark the line on Factory → Lines & machines\.$/);
    // The price follows the same line.
    const cost = processCosts(r.map((s) => ({ key: s.key, stage: s.stage, title: s.title, side: s.side, refs: s.refs.length, line: s.where?.line ?? null, units: s.units })), mixed.map((l) => ({ code: l.code, capacityCph: l.capacityCph ?? null })), DEFAULT_RATES);
    expect(cost.steps.find((s) => s.key === "place-top")!.note).toMatch(/40 placements on S2/);
    // The line check names the same lines as the ones to mark.
    expect(plant(mixed, [...chips(), ...headers], { leaded: true }).hold!.lines).toEqual(["S2", "H2"]);
    // What the estimate reads: the lines priced on that nobody has confirmed — never a refused one.
    expect(routeLineAnswers(r, mixed, { leaded: true }).map((a) => [a.code, a.take.answer])).toEqual([["S2", "not-confirmed"], ["H2", "not-confirmed"]]);
  });

  it("does so for a production run whose fastest line is the refused one", () => {
    const r = route(mixed, { leaded: true }, { stage: "PRODUCTION", buildQty: 5000 });
    expect(step(r, "place-top").where?.line).toBe("S2");
    // The default job on the same plant still takes the fastest line.
    expect(step(route(mixed, undefined, { stage: "PRODUCTION", buildQty: 5000 }), "place-top").where?.line).toBe("S1");
  });

  it("names no line when every line is marked no, and does not say to mark one", () => {
    const refused = [smt("S1", { leaded: false }), smt("S2", { leaded: false }), tht("H1", { leaded: false }), box];
    const r = route(refused, { leaded: true });
    for (const key of ["leaded-changeover", "print-top", "place-top", "reflow-top", "aoi-top", "insert", "wave"]) expect(step(r, key).where, key).toBeNull();
    expect(linesNamed(r)).toEqual(["X1"]);
    const watch = step(r, "leaded-changeover").watch!;
    expect(watch).toMatch(/No line is planned for the surface-mount side: S1 and S2 are marked "no" for leaded solder\./);
    expect(watch).toMatch(/No line is planned for through-hole work: H1 is marked "no" for leaded solder\./);
    expect(watch).not.toMatch(/mark the line/);
    expect(routeLineAnswers(r, refused, { leaded: true })).toEqual([]);
  });

  it("is the same for IPC class 3", () => {
    const lines = [smt("S1", { ipcClass3: false }), smt("S2"), tht("H1", { ipcClass3: false }), tht("H2"), box];
    const r = route(lines, { class3: true });
    expect(step(r, "place-top").where?.line).toBe("S2");
    expect(step(r, "wave").where?.line).toBe("H2");
    expect(linesNamed(r)).not.toContain("S1");
    expect(linesNamed(r)).not.toContain("H1");
    expect(step(r, "class3-inspect").watch).toBe("S2 and H2 are shown because the machines fit, but are not marked for this: mark the line on Factory → Lines & machines.");
    const none = route([smt("S1", { ipcClass3: false }), tht("H1", { ipcClass3: false }), box], { class3: true });
    expect(step(none, "class3-inspect").watch).toBe('No line is planned for the surface-mount side: S1 is marked "no" for IPC Class 3. No line is planned for through-hole work: H1 is marked "no" for IPC Class 3.');
  });

  it("does not report a line that only washes the board as waiting for the leaded mark", () => {
    // SMT and hand-soldered cables, no through-hole part: H1's washer is used, its solder pot is not.
    const lines = [smt("S1", { leaded: true }), tht("H1"), box];
    const r = route(lines, { leaded: true, manualOps: [{ key: "clean-smt", count: 1 }, { key: "cable-solder", count: 2 }] }, { parts: CHIPS });
    expect(step(r, "clean-smt").where?.line).toBe("H1");
    expect(routeLineAnswers(r, lines, { leaded: true })).toEqual([]);
    expect(step(r, "leaded-changeover").watch).not.toMatch(/H1/);
    // The bare mark test on every line of the route would have named it.
    expect(marksOk("THT", lines[1].capability, { leaded: true })).toBe(false);
  });
});

describe("the schedule's line: never one that is not marked yes", () => {
  const ids = (lines: RouteLine[]) => lines.map((l) => ({ id: `id-${l.code}`, code: l.code, type: l.type }));
  const pick = (lines: RouteLine[], flags: Parameters<typeof buildNeeds>[2], parts: AsmPart[] = chips()) => lineToSchedule(plant(lines, parts, flags), ids(lines));
  const three = (a = {}, b = {}, c = {}) => [smt("S1", a), smt("S2", b), smt("S3", c)];

  it("offers no line when none is marked, and says why", () => {
    for (const flags of [{ leaded: true }, { class3: true }]) {
      const r = pick(three(), flags);
      expect(r.lineId).toBeNull();
      expect(r.why).toBe(`no line is confirmed for ${flags.leaded ? "leaded solder" : "IPC Class 3"} — mark one on Factory → Lines & machines`);
    }
  });

  it("never takes a line marked no, first in the order or not", () => {
    expect(pick(three({ leaded: false }), { leaded: true }).lineId).toBeNull();
    const all = pick(three({ leaded: false }, { leaded: false }, { leaded: false }), { leaded: true });
    expect(all).toEqual({ lineId: null, why: 'every SMT line is marked "no" for leaded solder' });
  });

  it("takes the marked line, wherever it stands", () => {
    expect(pick(three({}, {}, { leaded: true }), { leaded: true })).toEqual({ lineId: "id-S3", why: null });
    expect(pick(three({ leaded: false }, { leaded: true, ipcClass3: true }), { leaded: true, class3: true })).toEqual({ lineId: "id-S2", why: null });
  });

  it("leaves the default job as it was: the planned line, or the first SMT line for a board with no SMT side", () => {
    expect(pick(three(), {})).toEqual({ lineId: "id-S1", why: null });
    expect(pick([...three(), tht("H1")], {}, headers)).toEqual({ lineId: "id-S1", why: null });
  });

  it("does not pick an SMT line for a held through-hole job", () => {
    // A leaded through-hole board with nobody marked: the old fall-back was the first SMT line.
    const r = pick([...three(), tht("H1")], { leaded: true }, headers);
    expect(r).toEqual({ lineId: null, why: "no line is confirmed for leaded solder — mark one on Factory → Lines & machines" });
  });

  it("says why a line picked by hand may not take the job", () => {
    const p = plant(three({ leaded: true }, {}, { leaded: false }), chips(), { leaded: true, class3: true });
    expect(scheduleRefusal(p, "id-S1")).toBe("S1 is not confirmed for IPC Class 3 — mark it on the Lines page");
    expect(scheduleRefusal(p, "id-S2")).toBe("S2 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page; not confirmed for IPC Class 3 — mark it on the Lines page");
    expect(scheduleRefusal(p, "id-S3")).toMatch(/^S3 is marked lead-free only: no leaded \(Non-RoHS\) work/);
    const ok = plant(three({ leaded: true }), chips(), { leaded: true });
    expect(scheduleRefusal(ok, "id-S1")).toBeNull();
    expect(scheduleRefusal(plant(three(), chips()), "id-S2")).toBeNull();
  });
});

describe("a copy of a line starts unmarked", () => {
  it("drops both marks, yes or no, and keeps every limit", () => {
    const copy = withoutLineMarks({ minChip: "0402", maxBoardMm: [400, 300], leaded: true, ipcClass3: false });
    expect(copy).toEqual({ minChip: "0402", maxBoardMm: [400, 300] });
    expect(lineMayTake("SMT", copy, { leaded: true, class3: true }, null).answer).toBe("not-confirmed");
    expect(withoutLineMarks(null)).toEqual({});
    expect(hasLineMarks({ leaded: false })).toBe(true);
    expect(hasLineMarks({ minChip: "0402" })).toBe(false);
  });

  it("is what Duplicate line writes", () => {
    const src = readFileSync(path.resolve(__dirname, "../../src/app/(app)/operations/lines/actions.ts"), "utf8");
    const dup = src.slice(src.indexOf("export async function duplicateLine"), src.indexOf("export async function removeLine"));
    expect(dup).toContain("capability: withoutLineMarks(src.capability)");
    expect(dup).not.toMatch(/capability: \(src\.capability/);
  });
});

describe("cleaning follows what the board has", () => {
  const smtOnly = (ops: NonNullable<RouteInput["job"]>["manualOps"], over: Partial<RouteInput> = {}) => route([smt("S1"), tht("H1"), box], { manualOps: ops }, { parts: CHIPS, ...over });
  const costOf = (r: ReturnType<typeof buildRoute>) => processCosts(r.map((s) => ({ key: s.key, stage: s.stage, title: s.title, side: s.side, refs: s.refs.length, line: s.where?.line ?? null, units: s.units })), [{ code: "S1", capacityCph: 40_000 }], DEFAULT_RATES).steps;
  const both = [{ key: "clean-smt" as const, count: 1 }, { key: "clean-tht" as const, count: 1 }];

  it("washes an SMT-only board once when both washes are asked for, and does not speak of through-hole", () => {
    const r = smtOnly(both);
    expect(keys(r).filter((k) => k === "clean" || k === "clean-smt")).toEqual(["clean"]);
    expect(costOf(r).filter((s) => s.key.startsWith("clean")).map((s) => s.perBoard)).toEqual([DEFAULT_RATES.cleanPerBoard]);
    expect(step(r, "clean").title).toBe("Cleaning");
    expect(`${step(r, "clean").title} ${step(r, "clean").why}`).not.toMatch(/through-hole/i);
    expect(manualOpsInRoute(r, both)).toEqual([
      { key: "clean-smt", step: "clean", note: WASH_WORDS.oneWashServes },
      { key: "clean-tht", step: "clean", note: WASH_WORDS.noThroughHole },
    ]);
  });

  it("keeps a wash asked for after through-hole on a board with none, under plain words", () => {
    const r = smtOnly([{ key: "clean-tht", count: 1 }]);
    expect(keys(r)).toContain("clean");
    expect(step(r, "clean")).toMatchObject({ title: "Cleaning", why: "Flux residue is washed off after soldering." });
    // Cleaning after SMT alone, where reflow is the last soldering: one wash, not said to come before through-hole parts.
    const s = smtOnly([{ key: "clean-smt", count: 1 }]);
    expect(keys(s).filter((k) => k.startsWith("clean"))).toEqual(["clean"]);
    expect(step(s, "clean").why).toBe("Flux residue from reflow is washed off.");
    // On a coated board it is the wash the coating needs, still one.
    const coated = smtOnly(both, { coating: "acrylic" });
    expect(keys(coated).filter((k) => k.startsWith("clean"))).toEqual(["clean"]);
    expect(step(coated, "clean").why).toMatch(/The coating needs a clean board too\.$/);
  });

  it("says so when cleaning after SMT is asked of a board with no SMT side", () => {
    const r = route([smt("S1"), tht("H1"), box], { manualOps: [{ key: "clean-smt", count: 1 }] }, { parts: HEADERS });
    expect(keys(r).filter((k) => k.startsWith("clean"))).toEqual([]);
    expect(manualOpsInRoute(r, [{ key: "clean-smt" }])).toEqual([{ key: "clean-smt", step: null, note: "No SMT side on this board: not in the route." }]);
  });

  it("leaves a board with both kinds of soldering its two washes", () => {
    const r = route([smt("S1"), tht("H1"), box], { manualOps: both });
    expect(keys(r).filter((k) => k.startsWith("clean"))).toEqual(["clean-smt", "clean"]);
    expect(step(r, "clean-smt").why).toBe("Flux residue from reflow is washed off before the through-hole parts go in.");
    expect(step(r, "clean").title).toBe("Cleaning after through-hole");
    expect(manualOpsInRoute(r, both)).toEqual([{ key: "clean-smt", step: "clean-smt", note: null }, { key: "clean-tht", step: "clean", note: null }]);
  });
});

describe("hand work in its place", () => {
  const ops: NonNullable<RouteInput["job"]>["manualOps"] = [
    { key: "stake", count: 3 },
    { key: "heatsink", count: 1 },
    { key: "cable-solder", count: 4 },
    { key: "mech-assembly", count: 1 },
    { key: "coat", count: 1 },
  ];
  const lines = [smt("S1", { leaded: true, ipcClass3: true }), tht("H1", { leaded: true, ipcClass3: true }), box];
  const r = route(lines, { leaded: true, class3: true, manualOps: ops });
  const at = (key: string) => keys(r).indexOf(key);

  it("finishes all soldering before the one wash, and the wash before coating", () => {
    // Coating alone brings the wash: cable soldering is before it, so no flux goes under the coat.
    expect(at("cable-solder")).toBeGreaterThan(at("wave"));
    expect(at("cable-solder")).toBeLessThan(at("clean"));
    expect(at("clean")).toBeLessThan(at("coat"));
    expect(keys(r).filter((k) => k === "clean")).toHaveLength(1);
    expect(step(r, "cable-solder").watch).toBe(WASH_WORDS.cableThroughWash);
    expect(step(r, "cable-solder").checks).toContain("Wires tied clear of the panel's break line");
    // With no wash on the route there is nothing for the cable to go through.
    const dry = route(lines, { manualOps: [{ key: "cable-solder", count: 4 }] });
    expect(keys(dry)).not.toContain("clean");
    expect(step(dry, "cable-solder").watch).toBeNull();
  });

  it("inspects the joints before anything is fitted over them, and fits heavy parts to the single board before test and coating", () => {
    expect(keys(r).slice(at("clean") + 1, at("flying-probe"))).toEqual(["class3-inspect", "depanel", "heatsink", "mech-assembly", "stake"]);
    expect(at("stake")).toBeLessThan(at("mask-coat"));
    expect(orderIssues(r)).toEqual([]);
  });

  it("every operation has a slot, and every slot says where and why", () => {
    expect(MANUAL_OPS.map((o) => [o.key, o.slot])).toEqual([
      ["clean-smt", "wash-after-smt"],
      ["clean-tht", "wash-after-solder"],
      ["heatsink", "bench"],
      ["mech-assembly", "bench"],
      ["cable-solder", "hand-solder"],
      ["stake", "bench"],
      ["coat", "coat"],
    ]);
    for (const o of MANUAL_OPS) expect(MANUAL_SLOTS[o.slot].why.length, o.key).toBeGreaterThan(40);
  });

  it("the order rules catch hand work put in the wrong place", () => {
    const wrong = (...k: string[]) => orderIssues(k.map((key) => ({ key }))).map((i) => i.text);
    expect(wrong("wave", "clean", "cable-solder", "coat")).toEqual(["Cable soldering comes after the wash — its flux stays on the board."]);
    expect(wrong("heatsink", "clean", "depanel")).toEqual([
      "Heatsinks are fitted before the wash — compound, insulators and unsealed parts do not go through it.",
      "Heatsinks are fitted before depanelling — their weight bends the panel when it is separated.",
    ]);
    expect(wrong("cable-solder", "clean", "depanel", "heatsink", "mech-assembly", "stake", "flying-probe", "coat")).toEqual([]);
  });
});

describe("links to the Lines page open the line they name", () => {
  it("uses the address the page reads", () => {
    expect(plantLineHref("L2")).toBe("/operations/lines?line=L2");
    expect(plantLineHref("H 1/a")).toBe("/operations/lines?line=H%201%2Fa");
  });

  it("the line fit panel links each line by that address, never by an anchor the page does not have", () => {
    const src = readFileSync(path.resolve(__dirname, "../../src/components/ops/line-fit.tsx"), "utf8");
    expect(src).not.toMatch(/operations\/lines#/);
    expect(src).toContain("href={plantLineHref(c.code)}");
    expect(src).toMatch(/plant\.hold\.lines\.map\(\(code\) => \(\s*<Link key=\{code\} href=\{plantLineHref\(code\)\}/);
  });
});

describe("the Supply chain page matches fabs at the BoM's own IPC class", () => {
  const fab = (code: string, ipcClass: 2 | 3): Vendor<BoardCapabilities> => ({ id: code, code, name: code, country: "IN", capabilities: { maxLayers: 8, thicknessMm: [0.4, 3.2], finishes: ["ENIG"], ipcClass, leadDays: { proto: 5, production: 15 } } as unknown as BoardCapabilities });
  const page = readFileSync(path.resolve(__dirname, "../../src/app/(app)/boms/[id]/supply/page.tsx"), "utf8");

  it("reads the class from the job, as the bare-board step does, and shows a default as a default", () => {
    expect(page).not.toMatch(/ipcClass: 2\b/);
    expect(page).not.toContain("(assumed)");
    expect(page).toContain("jobInEffect(readJobSpec(analysis.revision.pack)");
    expect(page).toContain("ipcClass: job.ipcClass");
    expect(page).toContain('job.classSet ? "" : " (default)"');
  });

  it("a class 2 fab then shows its gap for a class 3 BoM", () => {
    const need = (pack: unknown) => ({ layers: 4, thicknessMm: 1.6, finish: "ENIG", ipcClass: jobInEffect(readJobSpec(pack), undefined).ipcClass, production: false });
    const fabs = [fab("FAB-A", 2), fab("FAB-B", 3)];
    expect(matchFabs(need({ job: { ipcClass: 3 } }), fabs).map((f) => [f.code, f.fits, f.gaps])).toEqual([["FAB-B", true, []], ["FAB-A", false, ["IPC class 3 needed — builds to class 2"]]]);
    expect(matchFabs(need({}), fabs).every((f) => f.fits)).toBe(true);
  });
});
