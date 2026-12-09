import { describe, expect, it } from "vitest";
import { buildRoute, type RouteInput, type RouteLine, type RoutePart } from "@/lib/ops/route";
import { lineFits, markVerdicts, marksOk, type JobNeeds } from "@/lib/ops/planning";
import { LINE_CAP_FIELDS, buildNeeds, checkPlant, keepLineMarks, mergeCapability, type LineIn } from "@/lib/ops/machines";
import { checkProcess, orderIssues } from "@/lib/ops/process-check";
import { HAND_STEPS, processCosts } from "@/lib/costing/process";
import { quoteForQty } from "@/lib/costing/quote";
import { handStage, planCapacity } from "@/lib/feasibility/capacity";
import { estimatePcb } from "@/lib/costing/pcb";
import { DEFAULT_RATES, PCB_COST, PROCESS_CLASS_COST } from "@/data/costing";
import { ASSEMBLY } from "@/data/assembly";
import { CLASS_CRITERIA, MANUAL_OPS, SOLDER_PROCESSES, criteriaFor } from "@/knowledge/process-class";
import type { AsmPart } from "@/lib/feasibility/joints";

/**
 * Process and quality class carried into the route, the lines and the price (Phase 85, fix workbook RC-12: D-26,
 * D-27, D-29). A made-up board on a made-up plant: three SMT lines that differ only in their marks, a through-hole
 * line and a box-build line.
 */

const smtMachines = [
  { type: "STENCIL_PRINTER", vendor: "Acme", model: "P1" },
  { type: "SPI", vendor: "Acme", model: "S1" },
  { type: "PICK_AND_PLACE", vendor: "Acme", model: "M1" },
  { type: "REFLOW_OVEN", vendor: "Acme", model: "O1" },
  { type: "AOI", vendor: "Acme", model: "A1" },
  { type: "XRAY", vendor: "Acme", model: "X1" },
];
const cap = { minChip: "0201", minPitchMm: 0.3, bga: true, doubleSided: true, maxBoardMm: [400, 300] as [number, number] };
const smt = (code: string, marks: { leaded?: boolean; ipcClass3?: boolean }, capacityCph: number): RouteLine => ({ code, name: `SMT ${code}`, type: "SMT", capability: { ...cap, ...marks }, capacityCph, machines: smtMachines });

/** A1 is marked for leaded and class 3; A2 nobody has marked; A3 is marked lead-free only. */
const LINES: RouteLine[] = [
  smt("A1", { leaded: true, ipcClass3: true }, 40_000),
  smt("A2", {}, 60_000),
  smt("A3", { leaded: false, ipcClass3: true }, 50_000),
  { code: "T1", name: "Through-hole T1", type: "THT", capability: { wave: true, leaded: true, ipcClass3: true }, machines: [{ type: "WAVE_SOLDER", vendor: "Acme", model: "W1" }, { type: "WASHER", vendor: "Acme", model: "C1" }, { type: "FLYING_PROBE", vendor: "Acme", model: "F1" }] },
  { code: "B1", name: "Box build B1", type: "BOX_BUILD", capability: {}, machines: [{ type: "FCT", vendor: "Acme", model: "T1" }, { type: "INSPECTION_STATION", vendor: "Acme", model: "Q1" }, { type: "PACKING", vendor: "Acme", model: "K1" }] },
];
const asLineIn = (l: RouteLine, i: number): LineIn => ({ id: l.code, code: l.code, name: l.name, type: l.type, capability: l.capability, machines: l.machines.map((m, j) => ({ ...m, position: j + 1, specs: null })), active: i >= 0 });

const part = (refDes: string, over: Partial<RoutePart> = {}): RoutePart => ({ refDes, side: "TOP", mount: "SMD", pkg: "0603", family: "CHIP", pitchMm: null, category: "resistor", msl: null, dnp: false, ...over });
const PARTS: RoutePart[] = [
  ...Array.from({ length: 40 }, (_, i) => part(`R${i + 1}`)),
  part("U1", { pkg: "QFN-32", family: "QFN", pitchMm: 0.5, category: "mcu" }),
  part("U2", { pkg: "SOIC-8", family: "SOIC", pitchMm: 1.27, category: "opamp" }),
  ...Array.from({ length: 6 }, (_, i) => part(`J${i + 1}`, { mount: "THT", pkg: "Header", family: "HEADER", category: "connector" })),
];
const base: RouteInput = { parts: PARTS, board: { layers: 4, finish: "ENIG", widthMm: 120, heightMm: 80 }, stage: "NPI", buildQty: 100, lines: LINES };
const route = (job?: RouteInput["job"], over: Partial<RouteInput> = {}) => buildRoute({ ...base, ...over, job });
const keys = (r: ReturnType<typeof buildRoute>) => r.map((s) => s.key);
const step = (r: ReturnType<typeof buildRoute>, key: string) => r.find((s) => s.key === key)!;

const costOf = (r: ReturnType<typeof buildRoute>) =>
  processCosts(r.map((s) => ({ key: s.key, stage: s.stage, title: s.title, side: s.side, refs: s.refs.length, line: s.where?.line ?? null, units: s.units })), LINES.map((l) => ({ code: l.code, capacityCph: l.capacityCph ?? null })), DEFAULT_RATES);
const quote = (r: ReturnType<typeof buildRoute>, board: { unit: number; nre: number; class3Extra?: number }) => quoteForQty({ qty: 100, board, components: { perBoard: 500, moqExcess: 0, unpriced: 0 }, box: null }, costOf(r), DEFAULT_RATES);

describe("the default job is the route it always was", () => {
  it("adds no step and names no class or alloy other than the lead-free ones", () => {
    const plain = buildRoute(base);
    expect(route({})).toEqual(plain);
    expect(route({ leaded: false, class3: false, manualOps: [] })).toEqual(plain);
    expect(keys(plain).filter((k) => HAND_STEPS.has(k))).toEqual([]);
    expect(step(plain, "reflow-top").checks[0]).toMatch(/SAC305/);
    expect(plain.some((s) => s.stage === "hand")).toBe(false);
  });
});

describe("Non-RoHS: the leaded route (D-26)", () => {
  const leaded = route({ leaded: true });

  it("puts a changeover step before the first print, with the watch-out", () => {
    expect(keys(leaded).indexOf("leaded-changeover")).toBeGreaterThan(keys(leaded).indexOf("kitting"));
    expect(keys(leaded).indexOf("leaded-changeover")).toBeLessThan(keys(leaded).indexOf("print-top"));
    const s = step(leaded, "leaded-changeover");
    expect(s.watch).toMatch(/must not share a lead-free line's paste, stencil, wave pot or tools without a changeover/);
    expect(s.checks).toEqual(SOLDER_PROCESSES.NON_ROHS.rules);
  });

  it("names its own alloy, oven profile and solder pot", () => {
    expect(step(leaded, "print-top").why).toMatch(/Leaded paste \(Sn63Pb37\)/);
    const profile = step(leaded, "reflow-top").checks[0];
    expect(profile).toMatch(/peak 205–225 °C \(Sn63Pb37, melts at 183 °C\)/);
    expect(profile).not.toMatch(/SAC305/);
    expect(step(leaded, "wave").why).toMatch(/leaded pot \(Sn63Pb37, about 240–255 °C\)/);
    expect(step(leaded, "wave").checks).toContain("The pot is the leaded one");
    // A selective nozzle has its own figure, hotter than the wave pot: it is not given the wave's.
    const sel = step(route({ leaded: true }, { parts: [...PARTS, part("C99", { side: "BOTTOM" })] }), "selective");
    expect(sel.why).toMatch(/leaded pot \(Sn63Pb37, about 260–280 °C at the nozzle\)/);
    expect(sel.why).not.toMatch(/240–255/);
    expect(sel.checks).toContain("The pot is the leaded one");
    for (const k of ["ROHS", "NON_ROHS"] as const) expect(ASSEMBLY.solder.selectiveC[k][0], k).toBeGreaterThan(ASSEMBLY.solder.potC[k][0]);
    expect(ASSEMBLY.solder.selectiveC.NON_ROHS[1]).toBeLessThanOrEqual(ASSEMBLY.solder.selectiveC.ROHS[0]);
    // The plant data agrees with itself: tin-lead melts lower and peaks lower than lead-free.
    expect(ASSEMBLY.smt.profileLeaded.liquidusC).toBeLessThan(ASSEMBLY.smt.profile.liquidusC);
    expect(ASSEMBLY.smt.profileLeaded.peakC[1]).toBeLessThan(ASSEMBLY.smt.profile.peakC[0]);
  });

  it("goes on the line marked for leaded work, not the first or the fastest that fits", () => {
    expect(step(route(), "place-top").where?.line).toBe("A1");
    expect(step(leaded, "place-top").where?.line).toBe("A1");
    // A production run takes the fastest line — A2 — until the job is leaded: then only A1 is marked.
    expect(step(route(undefined, { stage: "PRODUCTION", buildQty: 5000 }), "place-top").where?.line).toBe("A2");
    expect(step(route({ leaded: true }, { stage: "PRODUCTION", buildQty: 5000 }), "place-top").where?.line).toBe("A1");
    expect(step(leaded, "leaded-changeover").watch).not.toMatch(/not marked/);
  });

  it("says so on the step when no line is marked yet — and still names a line the machines fit", () => {
    const unmarked = LINES.map((l) => ({ ...l, capability: { ...l.capability, leaded: undefined } }));
    const r = route({ leaded: true }, { lines: unmarked });
    expect(step(r, "place-top").where?.line).toBe("A1");
    expect(step(r, "leaded-changeover").watch).toMatch(/A1 and T1 are shown because the machines fit, but are not marked for this: mark the line on Factory → Lines & machines/);
  });

  it("warns about lead-free balls in a leaded process", () => {
    const r = route({ leaded: true }, { parts: [...PARTS, part("U9", { pkg: "BGA-256", family: "BGA", pitchMm: 0.8, category: "fpga-cpld" })] });
    expect(step(r, "reflow-top").watch).toMatch(/^U9: array parts usually come with lead-free balls/);
    expect(step(buildRoute({ ...base, parts: [...PARTS, part("U9", { pkg: "BGA-256", family: "BGA", pitchMm: 0.8 })] }), "reflow-top").watch).toBeNull();
  });
});

describe("IPC Class 3 in the route (D-27)", () => {
  const c3 = route({ class3: true });

  it("adds a workmanship inspection of every board before test, with the class 3 limits", () => {
    expect(keys(c3).indexOf("class3-inspect")).toBeGreaterThan(keys(c3).indexOf("wave"));
    expect(keys(c3).indexOf("class3-inspect")).toBeLessThan(keys(c3).indexOf("depanel"));
    const s = step(c3, "class3-inspect");
    expect(s.checks).toContain("Through-hole, wetting round the lead on the component side: 270°");
    expect(s.checks).toContain("Chip part, end joint width: at least 75 % of the termination");
    expect(s.checks).toContain("Rework recorded for each serial number");
  });

  it("sets AOI, X-ray, through-hole soldering, the bare board and the final inspection to class 3", () => {
    expect(step(c3, "aoi-top").checks).toContain("Limits set to IPC-A-610 Class 3");
    expect(step(c3, "aoi-top").why).toMatch(/on every board, judged to IPC-A-610 Class 3/);
    // X-ray is there because the board has a part with joints under its body, and on every board.
    expect(step(c3, "xray-top").checks).toContain("Every board, not a sample (Class 3)");
    expect(step(c3, "wave").checks).toEqual([...criteriaFor(3, "tht"), "Bridges and skips"]);
    expect(step(c3, "fab").why).toMatch(/to IPC-6012 Class 3/);
    expect(step(c3, "fab").checks).toContain("Copper in the plated holes, average: 25 µm");
    expect(step(c3, "inspect").why).toMatch(/IPC-A-610 Class 3 and the customer's drawing, on every board/);
  });

  it("adds no X-ray to a board with no hidden joints", () => {
    const r = route({ class3: true }, { parts: PARTS.filter((p) => p.refDes !== "U1") });
    expect(keys(r)).not.toContain("xray-top");
    expect(keys(r)).toContain("class3-inspect");
  });

  it("every criterion says what both classes ask, and class 3 is never the looser", () => {
    expect(CLASS_CRITERIA.every((c) => c.class2 && c.class3 && c.class2 !== c.class3)).toBe(true);
  });
});

describe("line eligibility (acceptance: Non-RoHS + Class 3 restricts the eligible lines)", () => {
  const job: JobNeeds = { smallestChip: "0603", finestPitchMm: 0.5, hasBga: false, boardMm: [120, 80], doubleSided: false, hasTht: true, smdLines: 42 };
  const eligible = (needs: JobNeeds) => LINES.filter((l) => l.type === "SMT" && lineFits(l.type, l.capability, needs).ok).map((l) => l.code);

  it("every SMT line fits the default job; only the marked one fits a leaded class 3 job", () => {
    expect(eligible(job)).toEqual(["A1", "A2", "A3"]);
    expect(eligible({ ...job, leaded: true })).toEqual(["A1"]);
    expect(eligible({ ...job, class3: true })).toEqual(["A1", "A3"]);
    expect(eligible({ ...job, leaded: true, class3: true })).toEqual(["A1"]);
  });

  it("a line nobody marked is unknown, not able; one marked no is refused", () => {
    const asked = { leaded: true, class3: true };
    expect(markVerdicts("SMT", {}, asked).map((v) => v.state)).toEqual(["unknown", "unknown"]);
    expect(markVerdicts("SMT", { leaded: false, ipcClass3: true }, asked).map((v) => v.state)).toEqual(["no", "yes"]);
    expect(markVerdicts("SMT", {}, asked)[0].reason).toMatch(/not confirmed for leaded \(Non-RoHS\) work — mark it on the Lines page/);
    expect(marksOk("SMT", {}, {})).toBe(true);
    expect(marksOk("SMT", {}, asked)).toBe(false);
    // A box-build line solders nothing: it is not asked.
    expect(markVerdicts("BOX_BUILD", {}, asked)).toEqual([]);
    expect(lineFits("SMT", cap, { ...job, leaded: true }).reasons).toEqual(["not confirmed for leaded (Non-RoHS) work — mark it on the Lines page"]);
  });

  const asm = (refDes: string, mount: AsmPart["mount"] = "SMT"): AsmPart => ({ refDes, side: "TOP", mount, kind: mount === "SMT" ? "chip" : "connector", pkg: mount === "SMT" ? "0603" : "Header", pins: 2, pitchMm: mount === "SMT" ? 0 : 2.54, lengthMm: 1.6, widthMm: 0.8 });
  const parts = [...Array.from({ length: 40 }, (_, i) => asm(`R${i + 1}`)), ...Array.from({ length: 6 }, (_, i) => asm(`J${i + 1}`, "THT"))];
  const needs = (flags: { leaded?: boolean; class3?: boolean }) => buildNeeds(parts, { widthMm: 120, heightMm: 80, thicknessMm: 1.6 }, flags);
  const plantLines = LINES.map(asLineIn);

  it("the machine check offers only marked lines, shows an unmarked one amber and a refused one red", () => {
    const plain = checkPlant(plantLines, needs({}));
    expect(plain.lines.filter((l) => l.type === "SMT").map((l) => [l.code, l.level, l.eligible])).toEqual([["A1", "green", true], ["A2", "green", true], ["A3", "green", true]]);
    expect(plain.hold).toBeNull();

    const strict = checkPlant(plantLines, needs({ leaded: true, class3: true }), { smt: "A2" });
    const byCode = new Map(strict.lines.map((l) => [l.code, l]));
    expect(byCode.get("A1")).toMatchObject({ level: "green", eligible: true });
    expect(byCode.get("A2")).toMatchObject({ level: "amber", eligible: false });
    expect(byCode.get("A3")).toMatchObject({ level: "red", eligible: false });
    expect(byCode.get("A2")!.steps.filter((s) => s.level === "amber").flatMap((s) => s.reasons)).toEqual([
      "A2 is not confirmed for leaded (Non-RoHS) work — mark it on the Lines page",
      "A2 is not confirmed for IPC Class 3 — mark it on the Lines page",
    ]);
    expect(byCode.get("A3")!.steps.find((s) => s.stage === "mark-leaded")!.reasons).toEqual(["A3 is marked lead-free only: no leaded (Non-RoHS) work"]);
    // A2 was the route's choice and fits by its machines — it is still not the line to use.
    expect(strict.use).toEqual({ smt: "A1", tht: "T1" });
    // With a marked line for each job, the marks add nothing to check at plant level.
    expect(strict.level).toBe(plain.level);
    expect(strict.hold).toBeNull();
  });

  it("with no line marked, nothing is offered: amber, and the way out is the Lines page", () => {
    const nobody = plantLines.map((l) => ({ ...l, capability: { ...(l.capability as object), leaded: undefined, ipcClass3: undefined } }));
    const r = checkPlant(nobody, needs({ leaded: true }));
    expect(r.use).toEqual({});
    expect(r.level).toBe("amber");
    expect(r.hold).toMatchObject({ need: "leaded solder", lines: ["A1", "A2", "A3", "T1"] });
    // Two jobs are held, each needing a line of its own, so each is named with the lines that would do it. (This read
    // "A1, A2, A3, T1 would fit: mark one" — marking one of the four leaves the other job held.)
    expect(r.hold!.roles.map((h) => [h.role, h.lines])).toEqual([["smt", ["A1", "A2", "A3"]], ["tht", ["T1"]]]);
    expect(r.summary).toBe(
      "No line is confirmed for leaded solder on the surface-mount side yet. A1, A2, A3 would fit: mark one on Factory → Lines & machines. " +
        "No line is confirmed for leaded solder on through-hole, coating and test yet. T1 would fit: mark it on Factory → Lines & machines.",
    );
    // A board with one job that asks keeps the plain sentence.
    const smtOnly = checkPlant(nobody, buildNeeds(parts.filter((x) => x.mount === "SMT"), { widthMm: 120, heightMm: 80, thicknessMm: 1.6 }, { leaded: true }));
    expect(smtOnly.summary).toBe("No line is confirmed for leaded solder yet. A1, A2, A3 would fit: mark one on Factory → Lines & machines.");
    // The same plant takes the default job on every line.
    expect(checkPlant(nobody, needs({})).use).toEqual({ smt: "A1", tht: "T1" });
  });

  it("every line marked no is a stop, not a question", () => {
    const refused = plantLines.map((l) => ({ ...l, capability: { ...(l.capability as object), leaded: false } }));
    const r = checkPlant(refused, needs({ leaded: true }));
    expect(r.level).toBe("red");
    expect(r.hold).toBeNull();
    expect(r.summary).toMatch(/every line is marked "no"/);
  });

  it("the two marks are on the line form for SMT and through-hole lines, and saved as yes, no or not set", () => {
    const fields = LINE_CAP_FIELDS.filter((f) => f.key === "leaded" || f.key === "ipcClass3");
    expect(fields.map((f) => [f.key, f.kind, f.roles.join("+")])).toEqual([["leaded", "bool", "smt+tht"], ["ipcClass3", "bool", "smt+tht"]]);
    expect(mergeCapability({ minChip: "0402" }, { leaded: true, ipcClass3: false })).toEqual({ minChip: "0402", leaded: true, ipcClass3: false });
    // "Not set" takes the mark off again.
    expect(mergeCapability({ leaded: true, ipcClass3: true }, { leaded: null })).toEqual({ ipcClass3: true });
  });

  it("a plant file brought into the database keeps the marks a person set, and a mark the file states wins", () => {
    expect(keepLineMarks({ minChip: "0603", leaded: true, ipcClass3: false }, { minChip: "0402" })).toEqual({ minChip: "0402", leaded: true, ipcClass3: false });
    expect(keepLineMarks({ leaded: true }, { leaded: false })).toEqual({ leaded: false });
    expect(keepLineMarks(null, { minChip: "0402" })).toEqual({ minChip: "0402" });
  });
});

describe("the price (acceptance: Non-RoHS + Class 3 changes the assembly cost)", () => {
  const board2 = estimatePcb({ widthMm: 120, heightMm: 80, layers: 4, thicknessMm: 1.6, finish: "ENIG", ipcClass: 2 }, 100);
  const board3 = estimatePcb({ widthMm: 120, heightMm: 80, layers: 4, thicknessMm: 1.6, finish: "ENIG", ipcClass: 3 }, 100);

  it("costs the changeover once a lot and the class 3 inspection on every board, each as its own row", () => {
    const before = quote(route(), { unit: board2.unit, nre: board2.tooling });
    const after = quote(route({ leaded: true, class3: true }), { unit: board3.unit, nre: board3.tooling, class3Extra: board3.unit - board2.unit });
    const row = (q: typeof after, key: string) => q.rows.find((r) => r.key === key)?.perBoard ?? 0;

    // Leaded: 1.5 h of SMT line + 1 h for the pot at the labour rate, over 100 boards.
    const k = PROCESS_CLASS_COST;
    const changeover = (k.leaded.smtChangeoverHours * DEFAULT_RATES.smtLinePerHour + k.leaded.thtChangeoverHours * 60 * DEFAULT_RATES.labourPerMinute) / 100;
    expect(row(after, "p:leaded-changeover")).toBeCloseTo(changeover, 6);
    expect(changeover).toBeCloseTo(51, 6);
    // Class 3: 45 s + 42 SMT parts × 0.4 s + 6 through-hole × 3 s = 79.8 s at ₹5 a minute.
    const seconds = k.class3.inspect.baseSec + 42 * k.class3.inspect.secPerSmtPart + 6 * k.class3.inspect.secPerThtPart;
    expect(row(after, "p:class3-inspect")).toBeCloseTo((seconds / 60) * DEFAULT_RATES.labourPerMinute, 6);
    expect(row(before, "p:leaded-changeover")).toBe(0);
    expect(row(before, "p:class3-inspect")).toBe(0);

    // The assembly group moves by exactly those two rows; nothing else in it changed.
    expect(after.byGroup.assembly - before.byGroup.assembly).toBeCloseTo(changeover + (seconds / 60) * DEFAULT_RATES.labourPerMinute, 6);
    expect(after.byGroup.assembly).toBeGreaterThan(before.byGroup.assembly);
    expect(after.byGroup.test).toBeCloseTo(before.byGroup.test, 6);
    expect(after.unitPrice).toBeGreaterThan(before.unitPrice);
  });

  it("shows what class 3 adds to the bare board as its own row, the two rows making the board's price", () => {
    expect(board3.factors.ipc).toBe(PCB_COST.ipcClass3);
    expect(board3.unit).toBeGreaterThan(board2.unit);
    const q = quote(route({ class3: true }), { unit: board3.unit, nre: board3.tooling, class3Extra: board3.unit - board2.unit });
    const base2 = q.rows.find((r) => r.key === "board")!.perBoard;
    const extra = q.rows.find((r) => r.key === "board-class3")!;
    expect(extra.label).toBe("Bare board — IPC Class 3");
    expect(base2).toBeCloseTo(board2.unit, 6);
    expect(base2 + extra.perBoard).toBeCloseTo(board3.unit, 6);
    expect(q.byGroup.board).toBeCloseTo(board3.unit, 6);
    // A class 2 board has one row.
    expect(quote(route(), { unit: board2.unit, nre: 0 }).rows.filter((r) => r.group === "board").map((r) => r.key)).toEqual(["board"]);
  });

  it("a leaded board with no through-hole soldering pays for the SMT changeover only", () => {
    const r = route({ leaded: true }, { parts: PARTS.filter((p) => p.mount !== "THT") });
    const c = costOf(r).steps.find((s) => s.key === "leaded-changeover")!;
    expect(c.perLot).toBe(PROCESS_CLASS_COST.leaded.smtChangeoverHours * DEFAULT_RATES.smtLinePerHour);
    expect(c.lotHours).toBe(PROCESS_CLASS_COST.leaded.smtChangeoverHours);
  });
});

describe("manual operations in the route (D-29)", () => {
  const ops: NonNullable<RouteInput["job"]>["manualOps"] = [
    { key: "stake", count: 8 },
    { key: "cable-solder", count: 4 },
    { key: "heatsink", count: 2 },
    { key: "mech-assembly", count: 1 },
    { key: "clean-smt", count: 1 },
    { key: "clean-tht", count: 1 },
  ];
  const r = route({ manualOps: ops });

  it("puts each one in its place, whatever order they were added in", () => {
    const k = keys(r);
    const at = (key: string) => k.indexOf(key);
    // After the SMT side and its inspection, before the through-hole parts go in.
    expect(at("clean-smt")).toBeGreaterThan(at("xray-top"));
    expect(at("clean-smt")).toBeLessThan(at("insert"));
    // Hand soldering is the last soldering, and the wash comes after it. (This had cable soldering after the only
    // wash: its flux stayed on the board, and on a coated board went under the coat.)
    expect(k.slice(at("wave") + 1, at("clean") + 1)).toEqual(["cable-solder", "clean"]);
    // Fitting and glue on the single, washed board, before test: fitted first, glued last. (They sat before
    // depanelling: heavy parts bend a panel when it is separated — src/knowledge/process-class.ts, MANUAL_SLOTS.)
    expect(k.slice(at("clean") + 1, at("flying-probe"))).toEqual(["depanel", "heatsink", "mech-assembly", "stake"]);
    expect(r.filter((s) => s.stage === "hand").map((s) => [s.key, s.units])).toEqual([["cable-solder", 4], ["heatsink", 2], ["mech-assembly", 1], ["stake", 8]]);
    expect(step(r, "stake").why).toMatch(/^8 points a board\./);
    expect(step(r, "mech-assembly").why).toMatch(/^1 part a board\./);
    expect(step(r, "clean").title).toBe("Cleaning after through-hole");
    // Cleaning after SMT does not count as another SMT pass.
    expect(new Set(r.filter((s) => s.stage === "smt").map((s) => s.side)).size).toBe(1);
  });

  it("keeps the route's order rules, and every new step is done on a machine or at a bench", () => {
    expect(orderIssues(r)).toEqual([]);
    const full = route({ leaded: true, class3: true, manualOps: [...ops, { key: "coat", count: 1 }] });
    expect(orderIssues(full)).toEqual([]);
    const check = checkProcess(full, LINES.map(asLineIn), [120, 80]);
    for (const key of ["leaded-changeover", "clean-smt", "heatsink", "mech-assembly", "cable-solder", "stake", "class3-inspect"]) expect(check.steps.find((s) => s.key === key)?.level, key).toBe("green");
    expect(check.steps.find((s) => s.key === "clean-smt")?.machines).toEqual(["T1 · Acme C1"]);
  });

  it("one wash after through-hole serves the customer's process and the coating that follows", () => {
    const both = route({ manualOps: [{ key: "clean-tht", count: 1 }, { key: "coat", count: 1 }] });
    expect(keys(both).filter((k) => k === "clean")).toHaveLength(1);
    expect(step(both, "clean").why).toMatch(/The coating needs a clean board too/);
    // Coating asked for as an operation, where the board spec names none.
    expect(step(both, "coat").title).toBe("Conformal coating (type to be confirmed)");
    expect(keys(both).indexOf("coat")).toBeGreaterThan(keys(both).indexOf("fct"));
    // The board spec's own coating keeps its name.
    expect(step(route({ manualOps: [{ key: "coat", count: 1 }] }, { coating: "acrylic" }), "coat").title).toBe("Conformal coating (acrylic)");
  });

  it("times and prices each from the plant data: seconds a board at the labour rate, plus what it uses up", () => {
    const costs = costOf(r).steps;
    const c = (key: string) => costs.find((s) => s.key === key)!;
    const m = ASSEMBLY.manual;
    const expected = (key: keyof typeof m, units: number) => ((m[key].baseSec + units * m[key].secPerUnit) / 60) * DEFAULT_RATES.labourPerMinute + units * m[key].materialInrPerUnit;
    expect(c("stake").seconds).toBe(10 + 8 * 6);
    expect(c("stake").perBoard).toBeCloseTo(expected("stake", 8), 6);
    expect(c("heatsink").seconds).toBe(15 + 2 * 60);
    expect(c("heatsink").perBoard).toBeCloseTo(expected("heatsink", 2), 6);
    expect(c("mech-assembly").perBoard).toBeCloseTo(expected("mech-assembly", 1), 6);
    expect(c("cable-solder").perBoard).toBeCloseTo(expected("cable-solder", 4), 6);
    expect(c("clean-smt").perBoard).toBe(DEFAULT_RATES.cleanPerBoard);
    expect(c("clean").perBoard).toBe(DEFAULT_RATES.cleanPerBoard);
    // Every one is a row of the estimate, in the assembly group.
    const q = quote(r, { unit: 100, nre: 0 });
    for (const key of ["stake", "heatsink", "mech-assembly", "cable-solder", "clean-smt", "clean"]) expect(q.rows.find((x) => x.key === `p:${key}`)?.group, key).toBe("assembly");
    expect(q.byGroup.assembly).toBeGreaterThan(quote(route(), { unit: 100, nre: 0 }).byGroup.assembly);
  });

  it("their time is in the lot's hours", () => {
    const full = route({ leaded: true, class3: true, manualOps: ops });
    const stage = handStage(costOf(full).steps, { line: "T1", shiftsPerDay: 2 })!;
    const m = ASSEMBLY.manual;
    const k = PROCESS_CLASS_COST;
    const inspect = Math.round(k.class3.inspect.baseSec + 42 * k.class3.inspect.secPerSmtPart + 6 * k.class3.inspect.secPerThtPart);
    // Two washes (after SMT, after through-hole: no coating here to count the second one), the four operations, the inspection.
    expect(stage.secondsPerBoard).toBe(2 * ASSEMBLY.time.cleanSecPerBoard + (m.heatsink.baseSec + 2 * m.heatsink.secPerUnit) + (m["mech-assembly"].baseSec + 90) + (m["cable-solder"].baseSec + 80) + (m.stake.baseSec + 48) + inspect);
    expect(stage.setupHours).toBe(k.leaded.smtChangeoverHours + k.leaded.thtChangeoverHours);
    const input = { qty: 100, smt: [], tht: null, coating: false, test: { nets: 50, ict: false, program: false, line: "T1", shiftsPerDay: 2 }, box: null };
    const without = planCapacity(input);
    const withHand = planCapacity({ ...input, hand: stage });
    expect(withHand.stages.map((s) => s.key)).toEqual(["hand", "test", "pack"]);
    expect(withHand.totalHours - without.totalHours).toBeCloseTo(stage.setupHours + (100 * stage.secondsPerBoard) / 3600 / ASSEMBLY.time.handBenches, 6);
    // With coating, the wash before it is already in the coating stage: counted once.
    const coated = handStage(costOf(route({ manualOps: [{ key: "clean-tht", count: 1 }, { key: "coat", count: 1 }] })).steps, { line: "T1", shiftsPerDay: 2 });
    expect(coated).toBeNull();
    // A default job has no such stage.
    expect(handStage(costOf(route()).steps, { line: "T1", shiftsPerDay: 2 })).toBeNull();
  });

  it("knows every operation it offers", () => {
    expect(MANUAL_OPS.map((o) => o.key)).toEqual(["clean-smt", "clean-tht", "heatsink", "mech-assembly", "cable-solder", "stake", "coat"]);
    for (const o of MANUAL_OPS.filter((x) => x.unit)) expect(ASSEMBLY.manual[o.key as keyof typeof ASSEMBLY.manual], o.key).toBeDefined();
  });
});
