import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { getBuild } from "@/server/build";
import { buildNeeds, checkPlant, effectiveCapability, readSpecs, specCoverage, type LineIn, type LineTake, type PlantCheck } from "@/lib/ops/machines";
import { checkProcess, type ProcessCheck } from "@/lib/ops/process-check";
import type { RouteStep } from "@/lib/ops/route";

/** Every line with its machines in flow order — active and retired — for the setup page and the assistant. */
export const loadLines = cache(async () => {
  const lines = await db.line.findMany({
    orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
    include: {
      machines: { orderBy: { position: "asc" } },
      workOrders: { where: { status: { notIn: ["DONE", "CANCELLED"] } }, orderBy: { plannedStart: "asc" }, take: 6, select: { id: true, number: true, buildQty: true, clearToBuildPct: true, project: { select: { name: true } } } },
      _count: { select: { workOrders: true } },
    },
  });
  return lines.map((l) => ({ ...l, effective: effectiveCapability(l) }));
});

export type LoadedLine = Awaited<ReturnType<typeof loadLines>>[number];

const asLineIn = (l: LoadedLine): LineIn => ({ id: l.id, code: l.code, name: l.name, type: l.type, active: l.active, capability: l.capability, machines: l.machines });

/**
 * Can our machines build this BoM revision? Its parts (with heights from the 3D bodies), the board from the Gerbers
 * or the project spec, and the steps the process route asks for, judged line by line and machine by machine.
 */
export const lineFitFor = cache(async (revisionId: string): Promise<PlantCheck | null> => {
  const [b, lines] = await Promise.all([getBuild(revisionId), loadLines()]);
  if (!b) return null;
  const height = new Map(b.viewer.parts.map((p) => [p.refDes, p.body.height]));
  const route = new Set(b.viewer.route.map((s) => s.key));
  const needs = buildNeeds(
    b.assembly.parts.map((p) => ({ ...p, heightMm: height.get(p.refDes) ?? null })),
    { widthMm: b.board.facts.widthMm, heightMm: b.board.facts.heightMm, thicknessMm: b.board.facts.thicknessMm },
    // Leaded solder and IPC class 3 come from the BoM's own fields: only a line marked for them is offered.
    { coating: route.has("coat"), ict: route.has("ict"), box: !!b.box.chosen, leaded: b.job.now.leaded, class3: b.job.now.class3 },
  );
  // The line the route planned for each job wins a tie, so this check and the route name the same line; it is also
  // the check's `planned` — the line the price and the shifts follow. The SMT line is the one the route places on.
  const planned = (pick: (s: RouteStep) => boolean) => b.viewer.route.find((s) => pick(s) && s.where)?.where?.line;
  return checkPlant(lines.map(asLineIn), needs, { smt: planned((s) => s.key.startsWith("place-")), tht: planned((s) => s.stage === "tht" || s.stage === "post" || s.key === "ict" || s.key === "flying-probe"), box: planned((s) => s.stage === "box") });
});

/**
 * May each of our lines take this BoM revision's job — leaded solder, IPC class 3? The one rule's answer (lineMayTake,
 * src/lib/ops/machines.ts) by line id, as step 4 shows it and the schedule goes by it: "yes", "not-confirmed" (nobody
 * has marked the line) or "refused" (marked "no"), with the reasons. For any view that lists lines for a job — a work
 * order's line picker — so it does not judge the marks a second way.
 */
export const lineAnswersFor = cache(async (revisionId: string): Promise<Map<string, LineTake> | null> => {
  const plant = await lineFitFor(revisionId);
  return plant ? new Map(plant.lines.map((c) => [c.lineId, c.take])) : null;
});

/**
 * The whole process for this BoM revision against our plant: every route step — masking, coating, test, final
 * inspection, packing, dispatch included — with the machine or bench that does it, and the order checked.
 */
export const processCheckFor = cache(async (revisionId: string): Promise<{ check: ProcessCheck; route: RouteStep[]; needs: PlantCheck["needs"] } | null> => {
  const [b, lines, plant] = await Promise.all([getBuild(revisionId), loadLines(), lineFitFor(revisionId)]);
  if (!b || !plant) return null;
  const route = b.viewer.route as RouteStep[];
  const boardMm: [number, number] | null = b.board.facts.widthMm && b.board.facts.heightMm ? [b.board.facts.widthMm, b.board.facts.heightMm] : null;
  return { check: checkProcess(route, lines.map(asLineIn), boardMm), route, needs: plant.needs };
});

/**
 * The process route of a BoM revision as the build makes it from the BoM as it is now — for an answer about what a
 * change did to the route ("added to the route", or why it is not in it). Null when the revision is gone.
 */
export async function routeOf(revisionId: string): Promise<RouteStep[] | null> {
  const b = await getBuild(revisionId);
  return b ? (b.viewer.route as RouteStep[]) : null;
}

/** The lines as the assistant reads them: machines, their limits and where those came from. */
export async function linesForAssistant() {
  const lines = await loadLines();
  return lines.map((l) => ({
    code: l.code,
    name: l.name,
    type: l.type,
    active: l.active,
    shiftsPerDay: l.shiftsPerDay,
    capability: Object.fromEntries(Object.entries(l.effective).filter(([k]) => k !== "fromMachines")),
    capabilityFromMachines: l.effective.fromMachines,
    machines: l.machines.map((m) => {
      const { specs, source } = readSpecs(m.specs);
      const cover = specCoverage(m.type, specs);
      return { position: m.position, type: m.type, make: m.vendor, model: m.model, limits: specs, limitsOnFile: `${cover.have} of ${cover.of}`, limitsFrom: source?.by ?? null };
    }),
  }));
}
