/**
 * Conversion cost from the product's own process route (src/lib/ops/route.ts): every step it goes through on our
 * lines, priced with the plant rates. SMT time per side = placements ÷ (line cph × efficiency), never faster than
 * the line's shortest cycle, at the line-hour rate; set-up per side per lot; the rest per part, board or unit.
 */
import { PROCESS_CLASS_COST, type Rates } from "@/data/costing";
import { ASSEMBLY } from "@/data/assembly";
import type { RouteStage } from "@/lib/ops/route";
import { pasteCostForSide, pasteRate } from "@/lib/feasibility/paste";
import { SOLDER_PROCESSES, type SolderProcessKey } from "@/knowledge/process-class";
import { SOLDER_ALLOYS, pasteWeightRatio } from "@/knowledge/solder-alloys";
import { effectiveCph, measuredCph, smtSecondsPerSide } from "@/lib/ops/line-time";

export type ProcessStepIn = {
  key: string;
  stage: RouteStage;
  title: string;
  side: "TOP" | "BOTTOM" | null;
  refs: number;
  line: string | null;
  /** Printing steps: grams of paste on one board (src/lib/feasibility/paste.ts). */
  pasteGrams?: number;
  /** Manual operations: points, parts or joints on one board. */
  units?: number;
};

export type ProcessCost = {
  key: string;
  stage: RouteStage;
  title: string;
  /** INR per board. */
  perBoard: number;
  /** INR once per lot (set-up, kitting). */
  perLot: number;
  /** Seconds per board where the step is machine-timed, or timed by hand (manual operations, class 3 inspection). */
  seconds: number | null;
  /** Hours once a lot that are not set-up of a placement side (the leaded changeover). */
  lotHours?: number;
  note: string;
  /** The step is on the route only because of the BoM's process, IPC class or manual operations (`stepsAddedByJob`): its whole cost is the job's. */
  byJob?: boolean;
  /**
   * A step every board has, made dearer or cheaper by the BoM's process: the part of its cost that is the process's.
   * Printing in leaded paste — the same deposit in a heavier alloy — against the same print in lead-free paste.
   */
  jobExtra?: { label: string; perBoard: number; perLot: number };
};

/** The steps the BoM's process, class and manual operations add: their time is hand work the capacity plan counts on its own (src/lib/feasibility/capacity.ts, handStage). */
export const HAND_STEPS = new Set(["leaded-changeover", "class3-inspect", "clean-smt", "heatsink", "mech-assembly", "cable-solder", "stake"]);

/** What the BoM says about how it is built that changes what its route costs (src/lib/bom/job-spec.ts). */
export type JobCostIn = {
  /** The soldering process: the alloy the paste is weighed and priced as. Left out: lead-free. */
  process?: SolderProcessKey;
  /** The manual operations on the BoM, by key. */
  manualOps?: readonly string[];
  /** The board spec itself names a conformal coating: the wash and the coating are then on the route whatever the BoM says. */
  specCoating?: boolean;
};

const COAT_STEPS = ["mask-coat", "coat", "demask-coat"];

/**
 * The steps of a route that are there only because of the BoM's process, IPC class or manual operations — what the
 * Estimate lists as put in the price by the job. Not the same set as `HAND_STEPS`: conformal coating asked for as a
 * manual operation brings a wash, the coating and its masking, which the capacity plan counts in its own stage.
 *
 * The rule follows the route (src/lib/ops/route.ts): the hand steps exist for no other reason; the coating steps are
 * the job's when the BoM asks for coating and the board spec names none; the wash after soldering is the job's when
 * the BoM asks for it or for that coating, and the board spec's own coating does not already need it.
 */
export function stepsAddedByJob(keys: readonly string[], job: Pick<JobCostIn, "manualOps" | "specCoating">): Set<string> {
  const ops = new Set(job.manualOps ?? []);
  const coat = ops.has("coat") && !job.specCoating;
  const wash = (ops.has("clean-tht") || ops.has("coat")) && !job.specCoating;
  return new Set(keys.filter((k) => HAND_STEPS.has(k) || (coat && COAT_STEPS.includes(k)) || (wash && k === "clean")));
}

export type JobCostRow = { key: string; label: string; perBoard: number };

/**
 * What the BoM's process, IPC class and manual operations put in the price of one board at one quantity, row by row:
 * the class 3 bare board, every step the job added, and what leaded paste costs over lead-free. The rows of the steps
 * add up to what the job changed in the route's cost — the quote's own rows, never a second calculation.
 */
export function jobCostRows(q: { qty: number; rows: JobCostRow[] }, steps: ProcessCost[]): JobCostRow[] {
  const added = new Set(steps.filter((s) => s.byJob).map((s) => `p:${s.key}`));
  const out: JobCostRow[] = q.rows.filter((r) => r.key === "board-class3" || added.has(r.key)).map((r) => ({ key: r.key, label: r.label, perBoard: r.perBoard }));
  const extras = steps.flatMap((s) => (s.jobExtra ? [s.jobExtra] : []));
  const extra = extras.reduce((sum, e) => sum + e.perBoard + e.perLot / Math.max(1, q.qty), 0);
  if (Math.abs(extra) > 1e-9) out.push({ key: "j:paste", label: extras[0].label, perBoard: extra });
  return out;
}

export type NreItem = { key: string; label: string; amount: number };

const IN_LINE = /^(print|spi|reflow|aoi)-/;

/** A line as the price needs it: its rated speed, and the rate the plant measured on it (all its placers together) where on file. */
export type PriceLine = { code: string; capacityCph: number | null; actualCph?: number | null };

/**
 * Our lines as the price takes them, from their rows and their machines: the rated speed, and the rate measured on the
 * line (`measuredCph`: every placer states one) — the same rate step 4 and step 7 time the line by.
 */
export const priceLines = (lines: { code: string; capacityCph: number | null; machines: { type: string; specs: unknown }[] }[]): PriceLine[] =>
  lines.map((l) => ({ code: l.code, capacityCph: l.capacityCph, actualCph: measuredCph(l.machines) }));

/**
 * Placements an hour a placement step is priced at, and whose they are. The step's own line: its measured rate, else
 * its rated speed × the plant's efficiency — the rule step 4 and step 7 time it by (src/lib/ops/line-time.ts), so a
 * line has one time a board across the steps. A step with no line, or on a line with no speed on file, borrows the
 * first line that has one (or the plant's fallback figure) and says so: it is never priced silently at another line.
 */
function placementRate(code: string | null, lines: PriceLine[], r: Rates): { line: Pick<PriceLine, "capacityCph" | "actualCph">; words: string; borrowed: boolean } {
  const pct = `${Math.round(r.smtEfficiency * 100)} %`;
  const own = code ? lines.find((l) => l.code === code) : undefined;
  const rate = own ? effectiveCph(own, r) : null;
  if (own && rate) return { line: own, borrowed: false, words: rate.basis === "measured" ? `${Math.round(rate.cph).toLocaleString("en-IN")} placements an hour measured on ${own.code}` : `${pct} of ${own.code}'s ${own.capacityCph!.toLocaleString("en-IN")} cph` };
  const other = lines.find((l) => l.capacityCph);
  const rated = other?.capacityCph ?? ASSEMBLY.smt.fallbackCph;
  const whose = other ? `${other.code}'s rated ${rated.toLocaleString("en-IN")} cph` : `a typical line's rated ${rated.toLocaleString("en-IN")} cph`;
  const why = code ? `${code} has no speed on file` : "no SMT line is planned for this job";
  return { line: { capacityCph: rated }, borrowed: true, words: `${why}: priced at ${pct} of ${whose}` };
}

export function processCosts(steps: ProcessStepIn[], lines: PriceLine[], r: Rates, job: JobCostIn = {}): { steps: ProcessCost[]; nre: NreItem[] } {
  const solderProcess = job.process ?? "ROHS";
  const added = stepsAddedByJob(steps.map((s) => s.key), job);
  // What the whole board carries, for the steps priced by it (class 3 inspection, the leaded changeover).
  const smtParts = steps.filter((s) => s.key.startsWith("place-")).reduce((n, s) => n + s.refs, 0);
  const thtParts = steps.filter((s) => s.key === "insert" || s.key === "press-fit").reduce((n, s) => n + s.refs, 0);
  const thtSolder = steps.some((s) => s.key === "wave" || s.key === "selective");
  const inr = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString("en-IN")}`;
  const out: ProcessCost[] = steps.map((s): ProcessCost => {
    const base = { key: s.key, stage: s.stage, title: s.title, perBoard: 0, perLot: 0, seconds: null as number | null };
    if (s.key.startsWith("place-")) {
      const rate = placementRate(s.line, lines, r);
      const seconds = smtSecondsPerSide(s.refs, rate.line, r);
      return {
        ...base,
        seconds: Math.round(seconds * 10) / 10,
        perBoard: (seconds / 3600) * r.smtLinePerHour,
        perLot: r.smtSetupHoursPerSide * r.smtLinePerHour,
        note: rate.borrowed
          ? `${s.refs} placements — ${rate.words}, ${seconds.toFixed(0)} s a board; set-up ${r.smtSetupHoursPerSide} h a lot`
          : `${s.refs} placements on ${s.line} — ${seconds.toFixed(0)} s a board at ${rate.words}; set-up ${r.smtSetupHoursPerSide} h a lot`,
      };
    }
    if (s.key.startsWith("print-") && s.pasteGrams) {
      // The paste of the job's alloy at that alloy's rate (src/knowledge/solder-alloys.ts). `pasteGrams` is already
      // the alloy's weight; the same deposit in lead-free paste is that weight ÷ the alloys' weight ratio.
      const rate = pasteRate(solderProcess, r);
      const c = pasteCostForSide(s.pasteGrams, rate.inrPerKg, ASSEMBLY, solderProcess);
      const note = `${s.pasteGrams.toFixed(2)} g of ${SOLDER_ALLOYS[solderProcess].alloy} paste a board at ₹${rate.inrPerKg.toLocaleString("en-IN")}/kg, plus one stencil load a lot; printing time is in the SMT line rate${rate.note ? `. ${rate.note}` : ""}`;
      if (solderProcess === "ROHS") return { ...base, perBoard: c.perBoard, perLot: c.perLot, note };
      const leadFree = pasteCostForSide(s.pasteGrams / pasteWeightRatio(solderProcess), pasteRate("ROHS", r).inrPerKg, ASSEMBLY, "ROHS");
      const jobExtra = { label: `${SOLDER_PROCESSES[solderProcess].short} paste (${SOLDER_ALLOYS[solderProcess].alloy}), over lead-free`, perBoard: c.perBoard - leadFree.perBoard, perLot: c.perLot - leadFree.perLot };
      return { ...base, perBoard: c.perBoard, perLot: c.perLot, note, jobExtra };
    }
    if (IN_LINE.test(s.key)) return { ...base, note: "Included in the SMT line rate" };
    switch (s.key.replace(/-(top|bottom)$/, "")) {
      case "fab":
        return { ...base, note: "Bare board — priced in step 1" };
      case "kitting":
        return { ...base, perLot: r.kittingPerLot, note: "Picking, counting and verifying the kit, once a lot" };
      case "insert":
        return { ...base, perBoard: s.refs * r.thtPerPart, note: `${s.refs} through-hole parts × ₹${r.thtPerPart}` };
      case "press-fit":
        return { ...base, perBoard: s.refs * r.pressFitPerPart, note: `${s.refs} press-fit parts × ₹${r.pressFitPerPart}` };
      case "xray":
        return { ...base, perBoard: r.xrayPerBoard, note: "Hidden joints (BGA, QFN) on every board" };
      case "clean":
        return { ...base, perBoard: r.cleanPerBoard, seconds: ASSEMBLY.time.cleanSecPerBoard, note: "Flux residue washed off" };
      case "clean-smt":
        // A wash of its own after SMT is on the route only when something is soldered after it: through-hole parts,
        // or cables soldered by hand (src/lib/ops/route.ts). The note names what follows.
        return { ...base, perBoard: r.cleanPerBoard, seconds: ASSEMBLY.time.cleanSecPerBoard, note: `Flux removal after SMT, before ${thtParts || thtSolder ? "through-hole work" : steps.some((x) => x.key === "cable-solder") ? "the hand soldering" : "what follows"}` };
      case "leaded-changeover": {
        // Leaded work on a lead-free plant: the SMT line stands while it is cleared and cleaned, and the leaded pot is
        // brought up for through-hole soldering (src/data/costing.ts, PROCESS_CLASS_COST — an estimate).
        const k = PROCESS_CLASS_COST.leaded;
        const smt = smtParts ? k.smtChangeoverHours : 0;
        const tht = thtSolder ? k.thtChangeoverHours : 0;
        return {
          ...base,
          perLot: smt * r.smtLinePerHour + tht * 60 * r.labourPerMinute,
          lotHours: smt + tht,
          note: `Estimate, once a lot: ${[smt ? `${smt} h of SMT line at ${inr(r.smtLinePerHour)}/h` : null, tht ? `${tht} h for the leaded pot at ${inr(r.labourPerMinute)}/min` : null].filter(Boolean).join(" + ") || "nothing to change over"}`,
        };
      }
      case "class3-inspect": {
        const k = PROCESS_CLASS_COST.class3.inspect;
        const seconds = k.baseSec + smtParts * k.secPerSmtPart + thtParts * k.secPerThtPart;
        return { ...base, seconds: Math.round(seconds), perBoard: (seconds / 60) * r.labourPerMinute, note: `Estimate: ${Math.round(seconds)} s of inspection a board (${k.baseSec} s + ${smtParts} SMT parts × ${k.secPerSmtPart} s + ${thtParts} through-hole × ${k.secPerThtPart} s) at ${inr(r.labourPerMinute)}/min` };
      }
      case "heatsink":
      case "mech-assembly":
      case "cable-solder":
      case "stake": {
        // A manual operation: one operator's seconds on one board at the labour rate, plus what the operation uses up
        // (src/data/assembly.ts, ASSEMBLY.manual — indicative until timed on our floor).
        const k = ASSEMBLY.manual[s.key as keyof typeof ASSEMBLY.manual];
        const units = Math.max(1, s.units ?? 1);
        const seconds = k.baseSec + units * k.secPerUnit;
        const material = units * k.materialInrPerUnit;
        return { ...base, seconds, perBoard: (seconds / 60) * r.labourPerMinute + material, note: `Estimate: ${units} × ${k.secPerUnit} s + ${k.baseSec} s = ${seconds} s a board at ${inr(r.labourPerMinute)}/min${material ? `, plus ${inr(material)} of material` : ""}` };
      }
      case "coat":
        return { ...base, perBoard: r.coatingPerBoard, note: "Conformal coat with masking" };
      case "depanel":
        return { ...base, perBoard: r.depanelPerBoard, note: "Router or v-score break-out" };
      case "program":
        return { ...base, perBoard: r.programPerBoard, note: "Firmware load and serial number" };
      case "fct":
        return { ...base, perBoard: r.testPerBoard, note: "Functional test" };
      case "assemble":
        return { ...base, perBoard: r.boxBuildMinutes * r.labourPerMinute, note: `${r.boxBuildMinutes} min × ₹${r.labourPerMinute}/min` };
      case "system-test":
        return { ...base, perBoard: r.systemTestPerUnit, note: "Finished-product test" };
      case "pack":
        return { ...base, perBoard: r.packingPerUnit, note: "ESD bag, carton and label" };
      default:
        return { ...base, note: "" };
    }
  });
  const sides = steps.filter((s) => s.key.startsWith("place-")).length;
  const nre: NreItem[] = [
    ...(sides ? [{ key: "stencil", label: `Stencil${sides > 1 ? "s" : ""} (${sides} side${sides > 1 ? "s" : ""})`, amount: r.nre.stencilPerSide * sides }] : []),
    ...(sides ? [{ key: "programming", label: "Placement and AOI programmes", amount: r.nre.programming }] : []),
    { key: "first-article", label: "First-article inspection", amount: r.nre.firstArticle },
    ...(steps.some((s) => s.key === "fct") && r.nre.testFixture > 0 ? [{ key: "fixture", label: "Functional test fixture", amount: r.nre.testFixture }] : []),
  ];
  return { steps: out.map((s) => (added.has(s.key) ? { ...s, byJob: true } : s)), nre };
}
