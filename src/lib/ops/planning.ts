/** Pure planning maths: clear-to-build, line capability matching, feeder setups, FIFO reservation. */
import { chipBelowLimit } from "./chip-size";

export type CtbLine = {
  lineId: string;
  partId: string | null;
  required: number;
  dnp: boolean;
  /** Stock the job can count on. A blocked batch is not in it. */
  available: number;
  onOrder?: number;
  /** Pieces of this part that are a blocked batch (in stores, or picked for this job before the block was written). */
  held?: number;
};

export type CtbResult = {
  /** % of placeable lines fully covered by stock we hold. */
  pct: number;
  /** Same, counting stock on open PO drafts too. */
  pctWithOrders: number;
  /** BLOCKED_LOT: short, and stock that would have covered it (in part or in full) is a batch the BoM blocks. */
  blocking: { lineId: string; partId: string | null; short: number; reason: "UNMATCHED" | "SHORT" | "BLOCKED_LOT"; held?: number }[];
};

export function clearToBuild(lines: CtbLine[]): CtbResult {
  const counted = lines.filter((l) => !l.dnp && l.required > 0);
  if (!counted.length) return { pct: 100, pctWithOrders: 100, blocking: [] };
  const blocking: CtbResult["blocking"] = [];
  let ok = 0;
  let okWithOrders = 0;
  for (const l of counted) {
    if (!l.partId) {
      blocking.push({ lineId: l.lineId, partId: null, short: l.required, reason: "UNMATCHED" });
      continue;
    }
    const short = Math.max(0, l.required - l.available);
    if (short === 0) ok++;
    else if ((l.held ?? 0) > 0) blocking.push({ lineId: l.lineId, partId: l.partId, short, reason: "BLOCKED_LOT", held: l.held });
    else blocking.push({ lineId: l.lineId, partId: l.partId, short, reason: "SHORT" });
    if (Math.max(0, l.required - l.available - (l.onOrder ?? 0)) === 0) okWithOrders++;
  }
  return {
    pct: Math.round((ok / counted.length) * 100),
    pctWithOrders: Math.round((okWithOrders / counted.length) * 100),
    blocking: blocking.sort((a, b) => b.short - a.short),
  };
}

export type CoverLine = { lineId: string; partId: string | null; required: number; dnp: boolean; /** Free stock a line can count on (blocked batches left out). */ free: number; /** Free stock of this part that is a blocked batch. */ heldFree: number };

/**
 * What a work order can count on for each BoM line: free usable stock plus its own picks — but not a pick of a
 * blocked batch, which is held instead (`heldPicked`, by part). A held pick is counted as held, never as cover.
 */
export function coverLines(lines: CoverLine[], cover: Map<string, number>, heldPicked: Map<string, number>): CtbLine[] {
  return lines.map((l) => ({
    lineId: l.lineId,
    partId: l.partId,
    required: l.required,
    dnp: l.dnp,
    available: l.free + (l.partId ? cover.get(l.partId) ?? 0 : 0),
    onOrder: 0,
    held: l.heldFree + (l.partId ? heldPicked.get(l.partId) ?? 0 : 0),
  }));
}

export type LineCapability = {
  minChip?: string; // "0201"
  minPitchMm?: number;
  bga?: boolean;
  maxBoardMm?: [number, number];
  minBoardMm?: [number, number];
  doubleSided?: boolean;
  wave?: boolean;
  selective?: boolean;
  pressFit?: boolean;
  conformalCoat?: boolean;
  harness?: boolean;
  /** Tallest part the line can place and pass through its machines (src/lib/ops/machines.ts). */
  maxComponentHeightMm?: number;
  /**
   * Marks a person sets on the Lines page (Phase 85, fix workbook RC-12): the line may run leaded (Non-RoHS) solder;
   * the line is qualified to build IPC class 3. Not set means nobody has said — a leaded or class 3 job then treats
   * the line as not confirmed, never as able. No machine's limits can stand in for either.
   */
  leaded?: boolean;
  ipcClass3?: boolean;
};

/** What a job asks of a line beyond its machines' limits: leaded solder, IPC class 3. */
export type JobMarks = { leaded?: boolean; class3?: boolean };

export type MarkKey = "leaded" | "ipcClass3";
export type MarkVerdict = { key: MarkKey; state: "yes" | "no" | "unknown"; /** What the job needs, in a word or two. */ need: string; reason: string | null };

const MARK_WORDS: Record<MarkKey, { need: string; no: string; unknown: string }> = {
  leaded: { need: "leaded solder", no: "marked lead-free only: no leaded (Non-RoHS) work", unknown: "not confirmed for leaded (Non-RoHS) work — mark it on the Lines page" },
  ipcClass3: { need: "IPC Class 3", no: "marked as not qualified for IPC Class 3", unknown: "not confirmed for IPC Class 3 — mark it on the Lines page" },
};

/**
 * A line's marks against what the job asks. One verdict for each thing asked: "yes" (marked able), "no" (marked not
 * able) or "unknown" (nobody has marked the line). Only "yes" makes a line eligible; box-build lines solder nothing
 * and are not asked.
 */
export function markVerdicts(type: string, cap: Pick<LineCapability, "leaded" | "ipcClass3">, job: JobMarks): MarkVerdict[] {
  if (type === "BOX_BUILD") return [];
  const asked: MarkKey[] = [...(job.leaded ? (["leaded"] as const) : []), ...(job.class3 ? (["ipcClass3"] as const) : [])];
  return asked.map((key) => {
    const v = cap[key];
    const state = v === true ? "yes" : v === false ? "no" : "unknown";
    return { key, state, need: MARK_WORDS[key].need, reason: state === "yes" ? null : MARK_WORDS[key][state] };
  });
}

/** The line is marked for everything the job asks (a job that asks nothing makes every line eligible). */
export const marksOk = (type: string, cap: Pick<LineCapability, "leaded" | "ipcClass3">, job: JobMarks) => markVerdicts(type, cap, job).every((v) => v.state === "yes");

export type JobNeeds = {
  smallestChip: string | null; // imperial code
  finestPitchMm: number | null;
  hasBga: boolean;
  boardMm: [number, number] | null;
  doubleSided: boolean;
  hasTht: boolean;
  smdLines: number;
  /** The job is leaded (Non-RoHS) or IPC class 3: only a line marked for it fits. */
  leaded?: boolean;
  class3?: boolean;
};

export type LineFit = { ok: boolean; reasons: string[] };

/** Can this line build this job? Reasons explain every blocker. SMT lines only judge SMT needs. */
export function lineFits(type: string, cap: LineCapability, job: JobNeeds): LineFit {
  const reasons: string[] = [];
  if (type === "SMT" || type === "MIXED") {
    // One chip order (src/knowledge/chip-sizes.ts): an 1812 or 2010 is no longer "smaller" than every limit.
    if (chipBelowLimit(job.smallestChip, cap.minChip)) reasons.push(`smallest chip ${job.smallestChip} < line minimum ${cap.minChip}`);
    if (job.finestPitchMm && cap.minPitchMm && job.finestPitchMm < cap.minPitchMm) reasons.push(`pitch ${job.finestPitchMm} mm < line minimum ${cap.minPitchMm} mm`);
    if (job.hasBga && !cap.bga) reasons.push("BGA needs X-ray-capable line");
    if (job.doubleSided && cap.doubleSided === false) reasons.push("double-sided reflow not supported");
    if (job.boardMm && cap.maxBoardMm) {
      const [w, h] = [...job.boardMm].sort((a, b) => b - a);
      const [mw, mh] = [...cap.maxBoardMm].sort((a, b) => b - a);
      if (w > mw || h > mh) reasons.push(`board ${job.boardMm.join("×")} mm exceeds ${cap.maxBoardMm.join("×")} mm`);
    }
  } else if (type === "THT") {
    if (!job.hasTht) reasons.push("job has no through-hole parts");
  } else if (type === "BOX_BUILD") {
    // Box-build follows assembly; always eligible as a downstream step.
  }
  for (const v of markVerdicts(type, cap, job)) if (v.reason) reasons.push(v.reason);
  return { ok: reasons.length === 0, reasons };
}

/**
 * How a line's answer is shown. Green: it fits. Red: a machine limit, or the line is marked "no". Amber: the only
 * thing in the way is a mark nobody has set — we cannot tell, so the job is not planned there, and it is not a
 * refusal. `unset` are those reasons, to be shown amber with the way to the Lines page; `hard` are the red ones.
 */
export function fitLevel(fit: LineFit, marks: MarkVerdict[]): { level: "green" | "amber" | "red"; hard: string[]; unset: string[] } {
  const unset = marks.filter((v) => v.state === "unknown" && v.reason).map((v) => v.reason!);
  const hard = fit.reasons.filter((r) => !unset.includes(r));
  return { level: fit.ok ? "green" : hard.length ? "red" : "amber", hard, unset: fit.reasons.filter((r) => unset.includes(r)) };
}

/** Feeder setups: unique SMD part numbers vs available slots (8 mm tape ≈ 1 slot; bigger parts ≈ 2). */
export function feederSetups(uniqueSmdParts: { wide: boolean }[], slots: number | null) {
  const needed = uniqueSmdParts.reduce((s, p) => s + (p.wide ? 2 : 1), 0);
  if (!slots) return { needed, slots: null, setups: needed ? 1 : 0, fits: true };
  const setups = Math.max(1, Math.ceil(needed / slots));
  return { needed, slots, setups, fits: needed <= slots };
}

export type Lot = { id: string; free: number; dateCode: string | null; receivedAt: Date; mslHoursLeft: number | null; consignedFor: string | null };

/**
 * Picks lots for a reservation: customer's consigned stock first, then FIFO by date code / receipt,
 * preferring moisture-sensitive lots with the least floor life left (use them before they expire).
 */
export function pickLots(lots: Lot[], qty: number, customerId: string): { lotId: string; qty: number }[] {
  const usable = lots.filter((l) => l.free > 0 && (!l.consignedFor || l.consignedFor === customerId));
  usable.sort((a, b) => {
    if (!!a.consignedFor !== !!b.consignedFor) return a.consignedFor ? -1 : 1;
    const am = a.mslHoursLeft ?? Infinity;
    const bm = b.mslHoursLeft ?? Infinity;
    if (am !== bm) return am - bm;
    const dc = (a.dateCode ?? "9999").localeCompare(b.dateCode ?? "9999");
    return dc || a.receivedAt.getTime() - b.receivedAt.getTime();
  });
  const out: { lotId: string; qty: number }[] = [];
  let left = qty;
  for (const l of usable) {
    if (left <= 0) break;
    const take = Math.min(l.free, left);
    out.push({ lotId: l.id, qty: take });
    left -= take;
  }
  return out;
}
