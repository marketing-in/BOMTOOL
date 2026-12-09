/**
 * What a BoM says about how it is built, beyond its lines (Phase 85, fix workbook RC-12): the soldering process
 * (RoHS / Non-RoHS), the IPC class, batches of a part that must not be used, and the manual operations the customer's
 * process calls for. Pure: reading, checking and matching only.
 *
 * Where it is kept: under the key `job` of the revision's job-pack JSON (`BomRevision.pack`) — no column of its own,
 * so no migration. Two routines write that column: an upload (a new revision) and "replace the BoM file". Both go
 * through `packWithJob`, so the key outlives them; "bring up to date" (src/server/up-to-date.ts) never writes it.
 * A blocked lot is held by designator and part number, not by line id, because replacing the file makes new lines.
 *
 * A block is on a part. The designators say which places the customer named; the batch is a batch of one part, so
 * every line of that part is flagged and the part's lots with the blocked date or lot code are held, whichever line
 * asks for them. Held lots are taken out of the stock a line can count on in one place, the analysis
 * (src/server/bom-pipeline.ts), with `splitStock`; a work order reads its picks with `heldPicks`.
 *
 * A field nobody set reads as its default — RoHS, class 2 — and says it is a default.
 */
import { BLOCK_KINDS, isManualOpKey, type BlockKind, type IpcClassKey, type ManualOpKey, type SolderProcessKey } from "@/knowledge/process-class";
import { normaliseMpn } from "@/lib/normalise";
import { expandRefDes } from "@/lib/refdes";

export const JOB_KEY = "job";

export type BlockedLot = {
  id: string;
  /** The part number it was written against, as the BoM line had it. Null when the line had none. */
  mpn: string | null;
  /** The catalogue part that line was matched to when the block was written. Absent when it was not matched. */
  partId?: string;
  /** The designators it concerns, upper case. */
  designators: string[];
  kind: BlockKind;
  /** The code as given: "2231", "L4477-B", the marking on the part. */
  code: string;
  /** What to do or why, in the customer's words: "do not solder", "quarantined". */
  reason: string | null;
  at: string;
  by: string | null;
};

export type ManualOpChoice = { key: ManualOpKey; /** Points, parts or joints on one board; 1 for an operation done once a board. */ count: number; note: string | null };

export type JobSpec = {
  /** Null: nobody set it — the default applies. */
  process: SolderProcessKey | null;
  ipcClass: IpcClassKey | null;
  blockedLots: BlockedLot[];
  manualOps: ManualOpChoice[];
  /** The revision these were carried over from, when a new revision of the same BoM took them. */
  carriedFrom?: string | null;
};

export const EMPTY_JOB: JobSpec = Object.freeze({ process: null, ipcClass: null, blockedLots: Object.freeze([]) as unknown as JobSpec["blockedLots"], manualOps: Object.freeze([]) as unknown as JobSpec["manualOps"] });
/** A job with nothing set, with arrays of its own: a change to one BoM's job never reaches another's (Phase 85). */
const emptyJob = (): JobSpec => ({ process: null, ipcClass: null, blockedLots: [], manualOps: [] });

export const DEFAULT_PROCESS: SolderProcessKey = "ROHS";
export const DEFAULT_IPC_CLASS: IpcClassKey = 2;

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The most designators one blocked lot names: the same limit when it is checked, saved and read back. */
export const MAX_BLOCK_DESIGNATORS = 200;

/** One designator as it is compared: upper case, no spaces. */
export const refKey = (r: string) => r.trim().toUpperCase();

/** A code as it is compared: letters and digits only, upper case — "22-31", "2231 " and "22 31" are one date code. */
export const codeKey = (c: string | null | undefined) => (c ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

function readBlocked(raw: unknown): BlockedLot | null {
  if (!isObj(raw)) return null;
  const code = str(raw.code, 60);
  const kind = typeof raw.kind === "string" && raw.kind in BLOCK_KINDS ? (raw.kind as BlockKind) : null;
  const id = str(raw.id, 40);
  if (!code || !kind || !id || !codeKey(code)) return null;
  const designators = Array.isArray(raw.designators) ? [...new Set(raw.designators.filter((d): d is string => typeof d === "string" && !!d.trim()).map(refKey))].slice(0, MAX_BLOCK_DESIGNATORS) : [];
  const partId = str(raw.partId, 40);
  return { id, mpn: str(raw.mpn, 80), ...(partId ? { partId } : {}), designators, kind, code, reason: str(raw.reason, 200), at: str(raw.at, 40) ?? "", by: str(raw.by, 80) };
}

function readOp(raw: unknown): ManualOpChoice | null {
  if (!isObj(raw) || !isManualOpKey(raw.key)) return null;
  const n = typeof raw.count === "number" && Number.isFinite(raw.count) ? Math.round(raw.count) : 1;
  return { key: raw.key, count: Math.min(999, Math.max(1, n)), note: str(raw.note, 200) };
}

/** The job's own fields from a revision's pack JSON, ignoring anything malformed. */
export function readJobSpec(pack: unknown): JobSpec {
  const raw = isObj(pack) ? pack[JOB_KEY] : null;
  if (!isObj(raw)) return emptyJob();
  const ops = (Array.isArray(raw.manualOps) ? raw.manualOps : []).map(readOp).filter((o): o is ManualOpChoice => !!o);
  return {
    process: raw.process === "ROHS" || raw.process === "NON_ROHS" ? raw.process : null,
    ipcClass: raw.ipcClass === 2 || raw.ipcClass === 3 ? raw.ipcClass : null,
    blockedLots: (Array.isArray(raw.blockedLots) ? raw.blockedLots : []).map(readBlocked).filter((b): b is BlockedLot => !!b),
    // One entry an operation: the first one given stands.
    manualOps: ops.filter((o, i) => ops.findIndex((x) => x.key === o.key) === i),
    carriedFrom: str(raw.carriedFrom, 40),
  };
}

export const jobIsEmpty = (j: JobSpec) => j.process === null && j.ipcClass === null && !j.blockedLots.length && !j.manualOps.length;

/**
 * The pack JSON to store: the file's own summary (or what was there) with the job's fields under their key. Null when
 * there is neither — the column stays empty, as before. This is the one way the column is written.
 */
export function packWithJob(pack: unknown, job: JobSpec): Record<string, unknown> | null {
  const base: Record<string, unknown> = isObj(pack) ? { ...pack } : {};
  delete base[JOB_KEY];
  if (!jobIsEmpty(job)) base[JOB_KEY] = { process: job.process, ipcClass: job.ipcClass, blockedLots: job.blockedLots, manualOps: job.manualOps, ...(job.carriedFrom ? { carriedFrom: job.carriedFrom } : {}) };
  return Object.keys(base).length ? base : null;
}

/** What a new revision of the same BoM starts with: the product's process, class, operations and blocked lots, marked as carried over. */
export function carriedJob(previous: JobSpec, fromRevision: string): JobSpec {
  return jobIsEmpty(previous) ? emptyJob() : { ...previous, blockedLots: [...previous.blockedLots], manualOps: [...previous.manualOps], carriedFrom: fromRevision };
}

export type JobInEffect = {
  process: SolderProcessKey;
  /** False: nobody chose it, the default applies. */
  processSet: boolean;
  ipcClass: IpcClassKey;
  classSet: boolean;
  leaded: boolean;
  class3: boolean;
};

/**
 * The process and class a job is built to. The class nobody set on the BoM is the one the customer's file gave the
 * board spec, when it gave one (`fileClass`), else the default.
 */
export function jobInEffect(job: JobSpec, fileClass?: unknown): JobInEffect {
  const fromFile = fileClass === 2 || fileClass === 3 ? (fileClass as IpcClassKey) : null;
  const process = job.process ?? DEFAULT_PROCESS;
  const ipcClass = job.ipcClass ?? fromFile ?? DEFAULT_IPC_CLASS;
  return { process, processSet: job.process !== null, ipcClass, classSet: job.ipcClass !== null || fromFile !== null, leaded: process === "NON_ROHS", class3: ipcClass === 3 };
}

// ── Blocked lots against the BoM's lines

export type BlockLineIn = { id: string; lineNo: number; refDes: string | null; mpn: string | null; dnp?: boolean; /** The catalogue part the line is matched to, when the caller knows it. */ partId?: string | null };

export type BlockFlag = {
  block: BlockedLot;
  /** The designators of this line the block names; every designator of the line when it is flagged by its part. */
  designators: string[];
  /** How the line was found: by a designator the block names, or by carrying the block's part elsewhere on the board. */
  by: "designator" | "part";
  /**
   * The part number the block was written for, when this place now carries another one (an alternate was chosen, or
   * the file was replaced). The flag stays — the place is what the customer named — and a person checks it still applies.
   */
  writtenFor?: string;
  /** Designators the block names that no line of the BoM carries now. The same list on every flag of the block. */
  missing?: string[];
};

export type BlockCheck = {
  /** Blocks that concern each line, by line id. */
  byLine: Map<string, BlockFlag[]>;
  /** Blocks no line of the BoM carries any more: neither a designator they name nor their part. */
  orphans: BlockedLot[];
  /** For a block some line still carries: the designators it names that left the BoM (renamed or removed), by block id. */
  missing: Map<string, string[]>;
};

const mpnKey = (m: string | null | undefined) => (m ? normaliseMpn(m) : "");

/**
 * Is a line's part the block's part? "same": the same catalogue part, or the same part number as written — a
 * quarantine notice names a part number, so one number is one part here even when the catalogue holds it twice.
 * "other": both are matched to the catalogue, to different parts with different numbers. "unknown": the numbers are
 * written differently and one side is not matched — a raw number and its catalogue number can be one part, so
 * nothing is concluded.
 */
function partMatch(block: BlockedLot, l: Pick<BlockLineIn, "mpn" | "partId">): "same" | "other" | "unknown" {
  if (block.partId && l.partId && block.partId === l.partId) return "same";
  const a = mpnKey(block.mpn);
  if (a && a === mpnKey(l.mpn)) return "same";
  return block.partId && l.partId ? "other" : "unknown";
}

/**
 * Which lines each blocked lot concerns. A block flags the lines carrying the designators it names, and every other
 * line of its part: a batch is a batch of one part, and the same reel feeds every place the part is used. A
 * designator that has moved to another part since the block was written is still flagged, with the part it was
 * written for. Designators that left the BoM are listed, so nobody takes a renamed place for a covered one.
 */
export function blockedByLine(lines: BlockLineIn[], blocks: BlockedLot[]): BlockCheck {
  const byLine = new Map<string, BlockFlag[]>();
  const orphans: BlockedLot[] = [];
  const missing = new Map<string, string[]>();
  const refsOf = new Map(lines.map((l) => [l.id, expandRefDes(l.refDes).map(refKey)]));
  const onBom = new Set([...refsOf.values()].flat());
  for (const block of blocks) {
    const flags: BlockFlag[] = [];
    for (const l of lines) {
      const refs = refsOf.get(l.id)!;
      const named = refs.filter((r) => block.designators.includes(r));
      const match = partMatch(block, l);
      if (!named.length && match !== "same") continue;
      const flag: BlockFlag = named.length
        ? { block, designators: named, by: "designator", ...(block.mpn && match !== "same" ? { writtenFor: block.mpn } : {}) }
        : { block, designators: refs, by: "part" };
      flags.push(flag);
      byLine.set(l.id, [...(byLine.get(l.id) ?? []), flag]);
    }
    if (!flags.length) {
      orphans.push(block);
      continue;
    }
    const gone = block.designators.filter((r) => !onBom.has(r));
    if (!gone.length) continue;
    missing.set(block.id, gone);
    for (const f of flags) f.missing = gone;
  }
  return { byLine, orphans, missing };
}

/** "date code 2231 — do not solder". */
export function blockText(b: Pick<BlockedLot, "kind" | "code" | "reason">): string {
  return `${BLOCK_KINDS[b.kind].short} ${b.code}${b.reason ? ` — ${b.reason}` : ""}`;
}

// ── Blocked lots against stock

export type StockLotIn = { id: string; dateCode: string | null; lotCode: string | null };

/**
 * Is a lot in our stores one of the blocked batches? A date or lot code is compared with what stores recorded at
 * receipt. A top marking is on the part, not on the label: stores hold no record of it, so no lot can be cleared or
 * blocked by it here — `byEye` says the parts must be looked at.
 */
export function stockBlock(lot: StockLotIn, blocks: BlockedLot[]): { blocked: BlockedLot | null; byEye: BlockedLot[] } {
  const blocked =
    blocks.find((b) => (b.kind === "DATE_CODE" && !!codeKey(lot.dateCode) && codeKey(lot.dateCode) === codeKey(b.code)) || (b.kind === "LOT_CODE" && !!codeKey(lot.lotCode) && codeKey(lot.lotCode) === codeKey(b.code))) ?? null;
  return { blocked, byEye: blocks.filter((b) => !BLOCK_KINDS[b.kind].onLabel) };
}

/** The lots of a part that may be picked for a job: every lot but the blocked batches. */
export function usableLots<T extends StockLotIn>(lots: T[], blocks: BlockedLot[]): { usable: T[]; held: { lot: T; block: BlockedLot }[] } {
  const usable: T[] = [];
  const held: { lot: T; block: BlockedLot }[] = [];
  for (const lot of lots) {
    const b = stockBlock(lot, blocks).blocked;
    if (b) held.push({ lot, block: b });
    else usable.push(lot);
  }
  return { usable, held };
}

/**
 * Does a block's code hold the lots of the part a line carries? Not when the block was written for one catalogue
 * part and the place now carries another, under another number: the customer never blocked that part's date code.
 * In every other case — the same part, the same number, or either side not matched — the hold stands, because
 * releasing a quarantined batch is the worse error.
 */
export const holdsPart = (block: BlockedLot, line: Pick<BlockLineIn, "mpn" | "partId">) => partMatch(block, line) !== "other";

/**
 * The blocks that hold each part's lots, by catalogue part. Lots are kept by part, not by BoM line, so a block
 * that concerns one line of a part holds that part's batch for every line of it.
 */
export function blocksByPart(lines: Pick<BlockLineIn, "id" | "mpn" | "partId">[], check: Pick<BlockCheck, "byLine">): Map<string, BlockedLot[]> {
  const out = new Map<string, BlockedLot[]>();
  for (const l of lines) {
    if (!l.partId) continue;
    for (const f of check.byLine.get(l.id) ?? []) {
      if (!holdsPart(f.block, l)) continue;
      const list = out.get(l.partId) ?? [];
      if (!list.some((b) => b.id === f.block.id)) out.set(l.partId, [...list, f.block]);
    }
  }
  return out;
}

/** A revision's blocked lots read once: against its lines, and as the blocks that hold each part's stock. */
export function revisionBlocks(lines: BlockLineIn[], pack: unknown): BlockCheck & { byPart: Map<string, BlockedLot[]> } {
  const check = blockedByLine(lines, readJobSpec(pack).blockedLots);
  return { ...check, byPart: blocksByPart(lines, check) };
}

export type StoresLotIn = StockLotIn & { qty: number; reservedQty: number };

export type StockSplit<T> = {
  /** Lots a job may count on and pick from. */
  usable: T[];
  /** Their free quantity (on hand less what is reserved). */
  usableQty: number;
  /** The date codes of the usable lots that have free stock, oldest first, each once. */
  dateCodes: string[];
  /** Lots of a blocked batch, with the block that holds each and their free quantity. */
  held: { lot: T; block: BlockedLot; qty: number }[];
  heldQty: number;
};

/**
 * A part's lots in our stores, split by the blocks that hold them: what a job can count on, and what is a blocked
 * batch. Every lot is looked at, not the first one. This is the one rule for "stock a line can count on": the
 * analysis, the stores row of a line and a work order's pick all read it.
 */
export function splitStock<T extends StoresLotIn>(lots: T[], blocks: BlockedLot[]): StockSplit<T> {
  const free = (l: StoresLotIn) => Math.max(0, l.qty - l.reservedQty);
  const { usable, held } = usableLots(lots, blocks);
  const dateCodes = [...new Set(usable.filter((l) => free(l) > 0 && !!l.dateCode?.trim()).map((l) => l.dateCode!.trim()))].sort((a, b) => a.localeCompare(b));
  const heldRows = held.map((h) => ({ ...h, qty: free(h.lot) }));
  return { usable, usableQty: usable.reduce((s, l) => s + free(l), 0), dateCodes, held: heldRows, heldQty: heldRows.reduce((s, h) => s + h.qty, 0) };
}

/** "DC 2231" / "lot L4477-B": a held lot's code as a stores row or a kit list shows it. */
export const heldCode = (b: Pick<BlockedLot, "kind" | "code">) => `${b.kind === "DATE_CODE" ? "DC" : "lot"} ${b.code}`;

// ── Blocked lots against a work order's picks

export type PickIn = { id: string; partId: string; qty: number; issued: boolean; lot: StockLotIn };

/**
 * A work order's picks against the blocks: which are of a blocked batch (a pick can be older than the block), and
 * what the rest cover of each part. A held pick is not cover and is not issued to the line; reserving again puts it
 * back and picks a usable lot in its place.
 */
export function heldPicks<T extends PickIn>(picks: T[], byPart: Map<string, BlockedLot[]>): { held: { pick: T; block: BlockedLot }[]; cover: Map<string, number> } {
  const held: { pick: T; block: BlockedLot }[] = [];
  const cover = new Map<string, number>();
  for (const pick of picks) {
    const block = stockBlock(pick.lot, byPart.get(pick.partId) ?? []).blocked;
    if (block) held.push({ pick, block });
    else cover.set(pick.partId, (cover.get(pick.partId) ?? 0) + pick.qty);
  }
  return { held, cover };
}

// ── Reading what a person typed

/** "U3, U4 u21; R1-R3" → ["U3", "U4", "U21", "R1", "R2", "R3"]. */
export function parseDesignators(text: string): string[] {
  return [...new Set(expandRefDes(text).map(refKey).filter(Boolean))];
}

export type NewBlock = { designators: string[]; kind: BlockKind; code: string; reason?: string | null };

/**
 * A new blocked lot checked against the BoM before it is saved: its designators must be on the BoM and be one part —
 * a batch is a batch of one part number. Returns the block's part number (and catalogue part, when the lines are
 * matched), or why it cannot be saved. The block then covers every line of that part, named or not.
 */
export function checkNewBlock(input: NewBlock, lines: BlockLineIn[]): { ok: true; mpn: string | null; partId?: string; designators: string[] } | { ok: false; error: string } {
  if (!codeKey(input.code)) return { ok: false, error: "Give the code that must not be used." };
  const wanted = [...new Set(input.designators.map(refKey).filter(Boolean))];
  if (!wanted.length) return { ok: false, error: "Give the designators it concerns, e.g. U3, U4." };
  // The same limit as on reading back: a longer list would be cut the next time the BoM is opened.
  if (wanted.length > MAX_BLOCK_DESIGNATORS) return { ok: false, error: `A blocked lot takes up to ${MAX_BLOCK_DESIGNATORS} designators; these are ${wanted.length}. Add it in two parts.` };
  const owner = new Map<string, BlockLineIn>();
  for (const l of lines) for (const r of expandRefDes(l.refDes).map(refKey)) owner.set(r, l);
  const missing = wanted.filter((r) => !owner.has(r));
  if (missing.length) return { ok: false, error: `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not on this BoM.` };
  const parts = new Map<string, string | null>();
  for (const r of wanted) {
    const l = owner.get(r)!;
    parts.set(mpnKey(l.mpn) || `line ${l.lineNo}`, l.mpn);
  }
  if (parts.size > 1) return { ok: false, error: `Those designators are ${parts.size} different parts (${[...parts.values()].map((m) => m ?? "no part number").join(", ")}). A blocked lot is one part: add one for each.` };
  // The catalogue part, when every named line is matched to the same one: what lets a later change of part be told for certain.
  const ids = new Set(wanted.map((r) => owner.get(r)!.partId ?? ""));
  const partId = ids.size === 1 ? [...ids][0] : "";
  return { ok: true, mpn: [...parts.values()][0], ...(partId ? { partId } : {}), designators: wanted };
}
