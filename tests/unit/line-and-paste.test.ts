import { describe, expect, it } from "vitest";
import { ASSEMBLY } from "@/data/assembly";
import { CHIP_BODIES } from "@/knowledge/chip-sizes";
import { kicadFootprint } from "@/knowledge/kicad-footprints";
import type { CopperPad } from "@/lib/board/copper-pads";
import { readCopper } from "@/lib/board/placement-snap";
import { planCapacity } from "@/lib/feasibility/capacity";
import type { AsmPart } from "@/lib/feasibility/joints";
import { allowanceNote, estimatePaste, padsOf, pasteForLot, stencilFor } from "@/lib/feasibility/paste";
import { chipSizeOf, chipSizeOfBody, smallestChip } from "@/lib/ops/chip-size";
import { chooseLines, effectiveCph, estimateAll, estimateOnLine, historyRow, lineNow, lotDateHours, lotHoursOn, measuredCph, smtSecondsPerSide, stagesOf, type JobIn, type LineIn, type LineOffer, type QueueIn } from "@/lib/ops/line-time";
import { buildNeeds } from "@/lib/ops/machines";
import { buildRoute, type RoutePart } from "@/lib/ops/route";

/**
 * The line and the process, as general rules (Phase 85, the Fix Workbook's RC-8, RC-13 and RC-14). Every lot, line and
 * board here is made up.
 */

const rates = { smtEfficiency: 0.35, smtMinCycleSec: 20, smtSetupHoursPerSide: 1.5, hoursPerShift: 6.8 };
/** One old mounter on two shifts; two fast mounters on three shifts; one fast mounter on two shifts. */
const A: LineIn = { id: "a", code: "A", name: "Line A", type: "SMT", shiftsPerDay: 2, capacityCph: 30_000, actualCph: 8_500 };
const B: LineIn = { id: "b", code: "B", name: "Line B — 2 mounters", type: "SMT", shiftsPerDay: 3, capacityCph: 190_000, actualCph: 132_000 };
const C: LineIn = { id: "c", code: "C", name: "Line C — 1 mounter", type: "SMT", shiftsPerDay: 2, capacityCph: 95_000, actualCph: 66_000 };
/** A two-sided board with many placements and a long through-hole and test stage (110 h), on a two-shift line. */
const job: JobIn = { qty: 1000, sides: [{ side: "TOP", placements: 300 }, { side: "BOTTOM", placements: 400 }], others: [{ setupHours: 1, hoursPerBoard: 0.109, shiftsPerDay: 2 }] };
const NO_HOLIDAY = { offDays: [] };
const now = new Date("2026-12-08T09:42:00Z");

describe("RC-8 · D-19: a lot has one line time on a line, and every figure says its line", () => {
  it("times a side by the rate the plant measured, else by rated speed × efficiency, never under the shortest cycle", () => {
    expect(effectiveCph(A, rates)).toEqual({ cph: 8_500, basis: "measured" });
    expect(effectiveCph({ capacityCph: 30_000, actualCph: null }, rates)).toEqual({ cph: 10_500, basis: "rated" });
    expect(effectiveCph({ capacityCph: null }, rates)).toBeNull();
    expect(smtSecondsPerSide(300, A, rates)).toBeCloseTo((300 / 8_500) * 3600, 6);
    expect(smtSecondsPerSide(300, { capacityCph: 30_000 }, rates)).toBeCloseTo((300 / 10_500) * 3600, 6);
    // A fast line is held at the shortest cycle: printing and reflow set the pace then.
    expect(smtSecondsPerSide(300, B, rates)).toBe(20);
    expect(smtSecondsPerSide(300, { capacityCph: null }, rates)).toBe(20);
  });

  /** Step 7's shifts (src/server/feasibility.ts): the route's line, each side timed by `seconds`. */
  const capacityOn = (line: LineIn, seconds: (placements: number) => number) =>
    planCapacity({
      qty: job.qty,
      smt: job.sides.map((s) => ({ side: s.side, line: line.code, placements: s.placements, secondsPerBoard: seconds(s.placements), setupHours: rates.smtSetupHoursPerSide, shiftsPerDay: line.shiftsPerDay })),
      tht: { parts: 40, joints: 160, selective: false, pressFitParts: 0, line: null, shiftsPerDay: 2 },
      coating: false,
      test: { nets: 300, ict: false, program: false, line: null, shiftsPerDay: 2 },
      box: null,
    });

  it("gives the planned line the same hours in step 4 (line fit) and in step 7 (shifts)", () => {
    const cap = capacityOn(A, (n) => smtSecondsPerSide(n, A, rates));
    const e = estimateOnLine(A, { qty: job.qty, sides: job.sides, others: stagesOf(cap) }, rates);
    expect(e.totalHours).toBeCloseTo(cap.totalHours, 1);
    expect(e.smtHours).toBeCloseTo(cap.stages.filter((s) => s.key.startsWith("smt-")).reduce((a, s) => a + s.hours, 0), 1);
    // And the same working days: each stage on its own line's shifts (review finding 65).
    expect(e.days).toBeCloseTo(cap.days, 1);
  });

  it("differed while step 7 timed the line at its rated speed and step 4 at its measured one", () => {
    // What it was: the shifts took the quote's seconds (rated × efficiency), the line fit the measured rate.
    const cap = capacityOn(A, (n) => smtSecondsPerSide(n, { capacityCph: A.capacityCph }, rates));
    const e = estimateOnLine(A, { qty: job.qty, sides: job.sides, others: stagesOf(cap) }, rates);
    expect(e.totalHours - cap.totalHours).toBeGreaterThan(10);
  });

  it("says what a line's hours hold: SMT and the other stages, which are the same on every line", () => {
    const [a, b, c] = estimateAll([A, B, C], job, rates, []);
    for (const e of [a, b, c]) {
      expect(e.otherHours).toBe(110);
      expect(e.totalHours).toBeCloseTo(e.smtHours + e.otherHours, 1);
      expect(e.smtHours).toBeCloseTo(e.setupHours + e.runHours, 1);
    }
    expect(a).toMatchObject({ code: "A", cph: 8_500, cphBasis: "measured" });
    // Two lines, two times: each is named by its line.
    expect(a.totalHours).toBeGreaterThan(b.totalHours);
  });
});

describe("RC-8 · D-20: the planned line and the earliest finish are two answers, each named", () => {
  const at = (iso: string) => new Date(iso);
  const offer = (code: string, finish: string, fits = true): LineOffer => ({ lineId: code.toLowerCase(), code, fits, hours: 60, freeAt: now, finishAt: at(finish) });

  it("names both when another line would finish first", () => {
    const pick = chooseLines([offer("A", "2026-12-16T02:00:00Z"), offer("B", "2026-12-12T11:00:00Z"), offer("C", "2026-12-14T11:00:00Z")], "A");
    expect(pick.planned?.code).toBe("A");
    expect(pick.earliest?.code).toBe("B");
    expect(pick.same).toBe(false);
  });

  it("is one answer when the planned line finishes first, or ties", () => {
    expect(chooseLines([offer("A", "2026-12-10T02:00:00Z"), offer("B", "2026-12-12T11:00:00Z")], "A")).toMatchObject({ same: true, earliest: { code: "A" } });
    expect(chooseLines([offer("B", "2026-12-12T11:00:00Z"), offer("A", "2026-12-12T11:00:00Z")], "A")).toMatchObject({ same: true, earliest: { code: "A" } });
  });

  it("never offers a line that cannot build the board as the earliest", () => {
    const pick = chooseLines([offer("A", "2026-12-16T02:00:00Z"), offer("B", "2026-12-09T11:00:00Z", false)], "A");
    expect(pick.earliest?.code).toBe("A");
    expect(chooseLines([offer("B", "2026-12-09T11:00:00Z", false)], null)).toEqual({ planned: null, earliest: null, same: false });
  });
});

describe("RC-8 · D-21: a line with more mounters and more shifts does not finish later from the same free time", () => {
  /** The only finished job on file ran on line B: a small board with a long through-hole stage, so slow per placement. */
  const old = historyRow({ id: "w", number: "WO-OLD", project: "Another product", revision: "A", lineId: "b", lineCode: "B", shiftsPerDay: 3, qty: 400, placementsPerBoard: 60, start: new Date("2026-09-07T06:00:00Z"), end: new Date("2026-09-09T10:00:00Z"), basis: "actual", sameProject: false }, rates.hoursPerShift);
  const finish = (line: LineIn, hours: number, queue: QueueIn[] = []) => lineNow(line, queue, hours, now, rates.hoursPerShift, NO_HOLIDAY);

  it("adds the mounters of one line: two of a kind place twice as many an hour", () => {
    const placer = (actualCph: number) => ({ type: "PICK_AND_PLACE", specs: { cph: 95_000, actualCph } });
    expect(measuredCph([placer(66_000), placer(66_000), { type: "REFLOW_OVEN", specs: {} }])).toBe(132_000);
    expect(measuredCph([placer(66_000)])).toBe(66_000);
    // One placer with no measured rate: the line has none, and falls back to its rated speed.
    expect(measuredCph([placer(66_000), { type: "PICK_AND_PLACE", specs: { cph: 95_000 } }])).toBeNull();
    // More placements an hour is never more seconds a side.
    expect(smtSecondsPerSide(2_000, B, rates)).toBeLessThan(smtSecondsPerSide(2_000, C, rates));
  });

  it("dates every line by the same estimate, whatever older jobs are on file", () => {
    const [b, c] = estimateAll([B, C], job, rates, [old]);
    // The older job is still reported for line B — and only for B — as a comparison.
    expect(b.fromHistory).toMatchObject({ jobs: 1 });
    expect(c.fromHistory).toBeNull();
    expect(lotHoursOn(b)).toBe(b.totalHours);
    expect(lotHoursOn(b)).toBeLessThanOrEqual(lotHoursOn(c));
    const [doneB, doneC] = [finish(B, lotDateHours(b)), finish(C, lotDateHours(c))];
    expect(doneB.freeAt).toEqual(doneC.freeAt);
    expect(doneB.finishAt.getTime()).toBeLessThanOrEqual(doneC.finishAt.getTime());
    // The lines differ by their SMT hours on their own shifts only: the through-hole and test stage takes the same days
    // after either. This said "about two thirds of the days" for three shifts against two — true only while that
    // stage was worked at the SMT line's shifts, which step 7 never did (review finding 65).
    const days = (d: Date) => (d.getTime() - now.getTime()) / 86_400_000;
    const smtDays = (e: typeof b, l: LineIn) => e.smtHours / (l.shiftsPerDay * rates.hoursPerShift);
    expect(days(doneC.finishAt) - days(doneB.finishAt)).toBeCloseTo(smtDays(c, C) - smtDays(b, B), 1);
    expect(b.days - smtDays(b, B)).toBeCloseTo(c.days - smtDays(c, C), 1);
  });

  it("was weeks late while the line with history was re-priced from it and the other was not", () => {
    const [b, c] = estimateAll([B, C], job, rates, [old]);
    // What it was: a 60-placement job's whole-lot seconds a placement, scaled to this board's 700 placements.
    expect(b.fromHistory!.totalHours).toBeGreaterThan(5 * b.totalHours);
    const was = finish(B, b.fromHistory!.totalHours);
    expect(was.finishAt.getTime()).toBeGreaterThan(finish(C, c.totalHours).finishAt.getTime() + 20 * 86_400_000);
  });

  it("holds for any lot: the faster line with more shifts is never later", () => {
    for (const qty of [10, 100, 1000, 20_000])
      for (const placements of [40, 700, 6000]) {
        const j: JobIn = { qty, sides: [{ side: "TOP", placements }], others: [{ setupHours: 0.5, hoursPerBoard: 0.05, shiftsPerDay: 2 }] };
        const [b, c] = estimateAll([B, C], j, rates, [old]);
        expect(finish(B, lotDateHours(b)).finishAt.getTime(), `${qty} × ${placements}`).toBeLessThanOrEqual(finish(C, lotDateHours(c)).finishAt.getTime());
      }
  });

  it("a later date on the faster line is its queue, and the line says so", () => {
    const [b, c] = estimateAll([B, C], job, rates, []);
    const queue: QueueIn[] = [{ id: "q", number: "WO-RUN", project: "Another product", lineId: "b", status: "IN_PROGRESS", qty: 800, start: new Date("2026-12-01T06:00:00Z"), end: new Date("2026-12-28T06:00:00Z"), startedAt: new Date("2026-12-01T06:00:00Z") }];
    const [doneB, doneC] = [finish(B, lotDateHours(b), queue), finish(C, lotDateHours(c), queue)];
    expect(doneB.finishAt.getTime()).toBeGreaterThan(doneC.finishAt.getTime());
    expect(doneB.running).toMatchObject({ number: "WO-RUN", overrun: false });
    expect(doneB.freeAt.toISOString()).toBe("2026-12-28T06:00:00.000Z");
    expect(doneC.freeAt).toEqual(now);
  });
});

const part = (refDes: string, o: Partial<AsmPart> = {}): AsmPart => ({ refDes, side: "TOP", mount: "SMT", kind: "chip", pkg: null, pins: 2, pitchMm: 1.2, lengthMm: 1.6, widthMm: 0.8, ...o });

describe("RC-13 · D-30: paste for a lot = paste a board × boards + a named stencil allowance, in whole jars", () => {
  const board = [...Array.from({ length: 30 }, (_, i) => part(`C${i + 1}`, { pkg: "0603" })), ...Array.from({ length: 12 }, (_, i) => part(`R${i + 1}`, { pkg: "0805", side: "BOTTOM", lengthMm: 2, widthMm: 1.25 }))];
  const est = estimatePaste(board, null);

  it("scales what the boards carry with the lot, and keeps the allowance out of it", () => {
    const [small, large] = [pasteForLot(est, 100, { TOP: 0.2, BOTTOM: 0.2 }, 6500), pasteForLot(est, 1000, { TOP: 0.9, BOTTOM: 0.9 }, 6500)];
    expect(small.printedG).toBeCloseTo(est.gramsPerBoard * 100, 9);
    expect(large.printedG).toBeCloseTo(10 * small.printedG, 9);
    // The bead is the same for 100 boards and for 1,000 printed inside a shift: one a stencil.
    expect(small.beadG).toBe(2 * ASSEMBLY.paste.beadGPerSidePerShift);
    expect(large.beadG).toBe(small.beadG);
    for (const l of [small, large]) {
      expect(l.allowanceG).toBeCloseTo(l.wipeG + l.beadG, 9);
      expect(l.issueG - l.allowanceG).toBeCloseTo(l.printedG, 9);
      expect(l.jars).toBe(Math.ceil(l.issueG / ASSEMBLY.paste.jarG));
    }
    // On a small lot the allowance is nearly all of the issue: why it is its own figure.
    expect(small.allowanceG / small.issueG).toBeGreaterThan(0.9);
  });

  it("charges each stencil for the shifts its own side is printed, not for the other side's", () => {
    const lot = pasteForLot(est, 50_000, { TOP: 2.4, BOTTOM: 0.6 }, 6500);
    expect(lot.stencils).toEqual([
      { side: "TOP", shifts: 3, beadG: 3 * ASSEMBLY.paste.beadGPerSidePerShift },
      { side: "BOTTOM", shifts: 1, beadG: ASSEMBLY.paste.beadGPerSidePerShift },
    ]);
    // What it was: both stencils charged for every SMT shift of the lot (2 × 150 g × 3 shifts).
    expect(lot.beadG).toBe(4 * ASSEMBLY.paste.beadGPerSidePerShift);
    expect(allowanceNote(lot)).toBe(`${ASSEMBLY.paste.beadGPerSidePerShift} g bead × 4 stencil-shifts + ${ASSEMBLY.paste.wipeLossPct} % wipes`);
  });

  it("issues nothing for a board with no surface-mount parts", () => {
    expect(pasteForLot(estimatePaste([], null), 100, { TOP: 1 }, 6500)).toMatchObject({ printedG: 0, allowanceG: 0, issueG: 0, jars: 0, stencils: [] });
  });
});

describe("RC-14 · D-32: the smallest chip is read from every chip, named or not", () => {
  it("knows each standard chip by its body, in either order, and nothing in between", () => {
    for (const c of CHIP_BODIES) {
      expect(chipSizeOfBody(c.lengthMm, c.widthMm), c.code).toBe(c.code);
      expect(chipSizeOfBody(c.widthMm, c.lengthMm), c.code).toBe(c.code);
      // A maker's tolerance does not change the size.
      expect(chipSizeOfBody(c.lengthMm * 1.05, c.widthMm * 0.95), c.code).toBe(c.code);
    }
    expect(chipSizeOfBody(1.3, 0.65)).toBeNull();
    expect(chipSizeOfBody(2.7, 1.6)).toBeNull();
    expect(chipSizeOfBody(0, 0)).toBeNull();
  });

  it("takes the package name first, then the body; a part of another kind is no chip", () => {
    expect(chipSizeOf({ pkg: "C_0402_1005Metric", kind: "chip" })).toBe("0402");
    expect(chipSizeOf({ pkg: "0603" })).toBe("0603");
    expect(chipSizeOf({ pkg: null, kind: "chip", pins: 2, lengthMm: 1.6, widthMm: 0.8 })).toBe("0603");
    expect(chipSizeOf({ pkg: null, kind: "molded", pins: 2, lengthMm: 1.6, widthMm: 0.8 })).toBeNull();
    expect(chipSizeOf({ pkg: null, kind: "chip", pins: 8, lengthMm: 3.2, widthMm: 1.6 })).toBeNull();
    expect(chipSizeOf({ pkg: "SOD-123", kind: "chip" })).toBeNull();
    // Not known to be a chip, and no name: nothing is claimed from a size alone.
    expect(chipSizeOf({ pkg: null, lengthMm: 1.6, widthMm: 0.8 })).toBeNull();
  });

  const named = [part("R1", { pkg: "0805", lengthMm: 2, widthMm: 1.25 }), part("R2", { pkg: "0805", lengthMm: 2, widthMm: 1.25 })];
  const unnamed = [part("C1"), part("C2"), part("U1", { kind: "gullwing", pins: 8, lengthMm: 4.9, widthMm: 3.9 })];

  it("reports the smaller, unnamed chips: for the line fit and its smallest-chip limit", () => {
    expect(smallestChip([...named, ...unnamed])).toBe("0603");
    expect(buildNeeds([...named, ...unnamed], { widthMm: 100, heightMm: 60, thicknessMm: 1.6 }).smt.smallestChip).toBe("0603");
    // A board with no package name at all still has a smallest chip.
    expect(buildNeeds(unnamed, { widthMm: 100, heightMm: 60, thicknessMm: 1.6 }).smt.smallestChip).toBe("0603");
    expect(buildNeeds([part("U1", { kind: "gullwing", pins: 8 })], { widthMm: 100, heightMm: 60, thicknessMm: 1.6 }).smt.smallestChip).toBeNull();
  });

  it("reports them in the process route when the route is given each chip's size", () => {
    const routePart = (refDes: string, pkg: string | null, chip: string | null): RoutePart => ({ refDes, side: "TOP", mount: "SMD", pkg, chip, family: null, pitchMm: null, category: null, msl: null, dnp: false });
    const why = (parts: RoutePart[]) => buildRoute({ parts, board: { layers: 2, finish: "HASL", widthMm: 100, heightMm: 60 }, stage: "PROTOTYPE", buildQty: 100 }).find((s) => s.key === "place-top")!.why;
    expect(why([routePart("R1", "0805", null), routePart("C1", null, "0603")])).toMatch(/chips down to 0603/);
    expect(why([routePart("R1", "0805", null), routePart("C1", null, null)])).toMatch(/chips down to 0805/);
    expect(why([routePart("C1", null, "0201")])).toMatch(/chips down to 0201/);
  });

  it("prints an unnamed chip like a named one, through the foil its size calls for", () => {
    expect(padsOf(part("C1"))).toEqual(padsOf(part("C1", { pkg: "0603" })));
    // An 0402 with no package name still asks for the 120 µm foil.
    expect(stencilFor([part("C1", { lengthMm: 1.0, widthMm: 0.5 })])).toBe(ASSEMBLY.stencilUm.standard);
    expect(stencilFor([part("C1")])).toBe(ASSEMBLY.stencilUm.coarse);
  });

  it("reads KiCad's IPC-7351 nominal lands of 0402, 0603, 0805 and 1206 as their own size", () => {
    // The banding of a two-pad land (src/lib/board/placement-snap.ts) against real land patterns, resistor and capacitor.
    for (const [inch, metric] of [["0402", "1005"], ["0603", "1608"], ["0805", "2012"], ["1206", "3216"]])
      for (const kind of ["R", "C"] as const) {
        const f = kicadFootprint(`${kind}_${inch}_${metric}Metric`, kind)!;
        expect(f, `${kind}_${inch}`).toBeTruthy();
        const [length, across] = f.land;
        const along = length - f.pitch;
        const pad = (x: number): CopperPad => ({ x, y: 0, w: along, h: across, shape: "rect", hole: 0 });
        expect(readCopper([pad(-f.pitch / 2), pad(f.pitch / 2)])?.label, `${kind}_${inch}`).toBe(inch);
      }
  });
});
