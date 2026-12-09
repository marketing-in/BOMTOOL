/**
 * What a placement is, from its own data (Phase 85). A placement file lists more than parts: fiducials (marks the
 * machine's camera finds the board by), test points (a bare pad to probe) and bare pads or holes (a mounting hole, a
 * wire pad). None of them is a part to fit, and none needs a BoM line. So every placement is classified from what
 * the file says of it — its pin count, its SMD / through-hole column, its name — before the BoM is looked at:
 *
 *   named a hole, a net tie, a solder jumper, a logo → bare pad or hole (nothing is ever fitted there)
 *   no pins                    → fiducial (a test point when it is named one)
 *   one pin, surface-mount     → test point, an exposed pad (a fiducial when it is named one)
 *   one pin, through-hole      → bare pad (a test point or a fiducial when it is named one)
 *   two pins or more           → component
 *
 * A file with no pin counts says less: only a name can tell a mark from a part there.
 *
 * The BoM then says what is fitted: a component is placed whether or not a line lists it (one with no line is a
 * shortage to settle, not a part to drop from the job); a do-not-populate line takes its parts out, each from the
 * pool it was in (SMD or through-hole, top or bottom); and a mark is a part only where a fitted line names a part
 * for it (a quick-fit terminal on one drilled pad, a 0 Ω link on a solder jumper). Pure.
 */

import { boardRefs } from "@/lib/refdes";

/**
 * component: a part with two pins or more. fiducial: no pins. test-point: one exposed pad. pad: one drilled pad or
 * hole, or a feature of the board its footprint names as no part (a mounting hole, a net tie, a solder jumper, a logo).
 */
export type PlacementKind = "component" | "fiducial" | "test-point" | "pad";

/** The kinds that are no part: nothing is fitted there unless a BoM line gives a part for it. */
export type MarkKind = Exclude<PlacementKind, "component">;

export const isMark = (k: PlacementKind): k is MarkKind => k !== "component";

export const PLACEMENT_KIND_LABEL: Record<PlacementKind, { one: string; many: string }> = {
  component: { one: "component", many: "components" },
  fiducial: { one: "fiducial", many: "fiducials" },
  "test-point": { one: "test point", many: "test points" },
  pad: { one: "bare pad or hole", many: "bare pads and holes" },
};

/**
 * A set of marks named for what is in it: "Fiducials & test points" when it holds only those, "Fiducials, test
 * points, bare pads and holes" when it holds drilled pads and holes too. Never a kind it does not hold.
 */
export function markKindsLabel(kinds: Partial<Record<MarkKind, number>>): string {
  const names = (["fiducial", "test-point", "pad"] as const).filter((k) => kinds[k]).map((k) => PLACEMENT_KIND_LABEL[k].many);
  const text = !names.length ? "marks of the board" : names.length === 2 && !kinds.pad ? names.join(" & ") : names.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * What a board picture draws as not fitted, in two counts that are different things: parts whose BoM line says do
 * not populate, and marks of the board (nothing was ever going to be fitted there). `judged`: upper-case designators
 * the footprint check judged with a fitted line — drawn fitted, so in neither count.
 */
export function notFittedCounts(parts: { refDes: string; dnp: boolean; mark?: MarkKind }[], judged: ReadonlySet<string> = new Set()): { dnp: number; marks: Record<MarkKind, number> & { total: number } } {
  const out = { dnp: 0, marks: { fiducial: 0, "test-point": 0, pad: 0, total: 0 } };
  for (const p of parts) {
    if (!p.dnp || judged.has(p.refDes.toUpperCase())) continue;
    if (p.mark) {
      out.marks[p.mark]++;
      out.marks.total++;
    } else out.dnp++;
  }
  return out;
}

/** What a placement says of itself: the file's pin count and SMD / THT column where it has them, and its names. */
export type OwnData = { refDes: string; pins?: number | null; mount?: string | null; footprint?: string | null; value?: string | null };

/**
 * Whether the placements carry pin counts: a file with a "Pins" column gives one for nearly every row, so a row of
 * such a file with none (blank, or 0) is a row with no pins. A file with no such column says nothing by leaving it out.
 */
export function givesPins(rows: Pick<OwnData, "pins">[]): boolean {
  const counted = rows.filter((r) => (r.pins ?? 0) >= 1).length;
  return rows.length > 0 && counted >= 0.5 * rows.length;
}

const FIDUCIAL_REF = /^(?:FID|FIDUCIAL)[-_]?\d+[A-Z]?$/i;
const FIDUCIAL_WORDS = /FIDUCIAL|(?:^|[^A-Z])FID(?:[^A-Z]|$)/i;
const TEST_POINT_REF = /^TP[-_]?\d+[A-Z]?$/i;
const TEST_POINT_WORDS = /TEST[\s_-]?P(?:OIN)?TS?(?:[^A-Z]|$)|TEST[\s_-]?PADS?|(?:^|[^A-Z])TP(?:[-_ ]|$)/i;

/**
 * Footprint and value names for what is no part at all, whatever its pin count: CAD libraries carry these as
 * footprints so they can be drawn, and a position file lists them among the parts. Each is read at the start of the
 * name (a module called "…_WithMountingHoles" is a module). [what it is, pattern]. A logo also by the designator
 * it is given ("LOGO2", or "G***", a graphic left unnumbered).
 */
const NO_PART: [string, RegExp][] = [
  ["mounting hole", /^(?:MOUNTING|MTG|MOUNT)[\s_-]?HOLE|^HOLE(?:[^A-Z]|$)/i],
  ["net tie", /^NET[\s_-]?TIE/i],
  ["solder jumper", /^SOLDER[\s_-]?(?:JUMPER|BRIDGE|LINK)/i],
  ["logo", /^LOGO(?:[^A-Z]|$)/i],
  // A lone pad a board read off its copper could not name (src/server/board.ts saves it under these words).
  ["bare pad", /^(?:BARE|LONE|UNNAMED)[\s_-]?PAD/i],
];
const LOGO_REF = /^(?:LOGO\d*|G\*+)$/i;

/** A CAD name without its library ("MountingHole:MountingHole_3.2mm_M3" → "MountingHole_3.2mm_M3"). */
const bare = (name: string | null | undefined) => (name ?? "").trim().replace(/^[^:]*:/, "");

/**
 * What a placement that is no part is called by its own footprint or value: "mounting hole", "net tie", "solder
 * jumper", "logo", "bare pad" — or null when its names do not say.
 */
export function noPartName(p: OwnData): string | null {
  if (LOGO_REF.test(p.refDes.trim())) return "logo";
  const names = [bare(p.footprint), bare(p.value)].filter(Boolean);
  return NO_PART.find(([, re]) => names.some((n) => re.test(n)))?.[0] ?? null;
}

/** What the designator and the footprint or value name say it is, when they say. */
function named(p: OwnData): MarkKind | null {
  const ref = p.refDes.trim();
  const words = `${p.footprint ?? ""} ${p.value ?? ""}`;
  if (FIDUCIAL_REF.test(ref) || FIDUCIAL_WORDS.test(words)) return "fiducial";
  if (TEST_POINT_REF.test(ref) || TEST_POINT_WORDS.test(words)) return "test-point";
  return noPartName(p) ? "pad" : null;
}

/**
 * The kind of one placement. `filePins`: the file gives pin counts (givesPins over all its rows). With pin counts
 * the count decides between a part and a mark, and a name the placement gives itself decides inside the marks (a
 * fiducial drawn as one surface-mount pad is a fiducial); without them only a name can tell (FID3, TP12, a footprint
 * called "Fiducial_1mm"). A footprint named for what is no part at all (a mounting hole, a net tie) is none at any count.
 */
export function classifyPlacement(p: OwnData, filePins: boolean): PlacementKind {
  const pins = p.pins ?? 0;
  const name = named(p);
  if (name === "pad") return "pad";
  if (pins >= 2) return "component";
  if (pins === 1) return name ?? (String(p.mount ?? "").toUpperCase() === "SMD" ? "test-point" : "pad");
  if (filePins) return name ?? "fiducial";
  return name ?? "component";
}

/** Each placement's kind, by designator (upper case). */
export function classifyPlacements(rows: OwnData[]): Map<string, PlacementKind> {
  const filePins = givesPins(rows);
  return new Map(rows.map((r) => [r.refDes.toUpperCase(), classifyPlacement(r, filePins)]));
}

/** The file's own SMD / THT column as the two words the route plans with, or null when it gives none. */
export function fileMount(mount: string | null | undefined): "SMD" | "THT" | null {
  const m = String(mount ?? "").toUpperCase();
  return m === "SMD" || m === "THT" ? m : null;
}

/**
 * What the job needs to know of a placement's BoM line. `mpn`: the part number the line stands on — the customer's
 * own, or a catalogue part a person confirmed for it; never a catalogue guess.
 */
export type JobLine = { dnp: boolean; mpn?: string | null; description?: string | null };

/** A BoM line as the database keeps it, as far as the job needs it. */
export type StoredLine = { dnp: boolean; rawMpn?: string | null; rawDescription?: string | null; partId?: string | null; needsReview?: boolean | null; part?: { mpn?: string | null } | null };

/**
 * The job's view of a stored BoM line, for one of its designators. The part number is the customer's own, else the
 * catalogue part's when the match is confirmed (an exact number, or a person chose it): a "TEST POINT" line a buyer
 * gave a part to is a line for a bought part. `fittedElsewhere`: the designator is also on a fitted line — step 3
 * judges it with that one (and lists the contradiction), so a do-not-populate line does not take it out here.
 */
export function jobLineOf(line: StoredLine, fittedElsewhere = false): JobLine {
  const confirmed = line.partId && !line.needsReview ? (line.part?.mpn ?? null) : null;
  return { dnp: line.dnp && !fittedElsewhere, mpn: line.rawMpn?.trim() ? line.rawMpn : confirmed, description: line.rawDescription };
}

/** A line written for marks, not for a part to buy: "TEST POINTS", "FIDUCIAL", "THROUGH HOLE WIRE PAD". */
const MARK_LINE = /\bTEST[\s-]*P(?:OIN)?TS?\b|\bTEST[\s-]*PADS?\b|\bFIDUCIALS?\b|\bPADS?\b|\bHOLES?\b|\bSOLDER[\s-]*LINKS?\b/i;

/**
 * Whether a BoM line lists marks of the board: no part number, and words that name a test point, a pad or a hole
 * ("through hole" is how a part is mounted, not a hole).
 */
export const lineIsForMarks = (l: JobLine): boolean => !l.mpn?.trim() && MARK_LINE.test((l.description ?? "").replace(/\bTHR(?:OUGH|U)[\s-]*HOLE\b/gi, " "));

/**
 * What the build does with a placement:
 *  - fit: a part to place or insert, on a BoM line.
 *  - no-line: a component on the board that no BoM line lists. It is still placed; the missing line is a shortage.
 *  - dnp: its BoM line says do not populate.
 *  - mark: a fiducial, test point or bare pad: nothing to fit.
 */
export type JobRole = "fit" | "no-line" | "dnp" | "mark";

export function jobRole(kind: PlacementKind, line: JobLine | null): JobRole {
  if (line?.dnp) return "dnp";
  if (kind === "component") return line ? "fit" : "no-line";
  return line && !lineIsForMarks(line) ? "fit" : "mark";
}

/**
 * What the 3D view and the process route carry for a placement (src/server/board-view.ts). dnp: not fitted — its line
 * says so, or it is a mark of the board; mark: which kind, for a mark; noLine: a component the placement file gives
 * that no BoM line lists, on a BoM that does name the file's designators (`bomNamesTheFile`: a BoM with no designator
 * column says nothing of what is missing) and that is no hardware marked by hand. It is placed all the same.
 */
export function buildFacts(kind: PlacementKind, line: JobLine | null, opts: { fromFile: boolean; bomNamesTheFile: boolean; hardware?: boolean }): { dnp: boolean; mark?: MarkKind; noLine?: true } {
  const role = jobRole(kind, line);
  return {
    dnp: role === "dnp" || role === "mark",
    ...(role === "mark" && isMark(kind) ? { mark: kind } : {}),
    ...(role === "no-line" && opts.fromFile && opts.bomNamesTheFile && !opts.hardware ? { noLine: true as const } : {}),
  };
}

/**
 * The designators a BoM with no placements is laid out and routed by (the approximate layout): those its lines name
 * that a board can carry. A remark written in the designator cell ("R20 - reworked", "see drawing") and the name of
 * hardware ("WASHERS") are no places on the board, so no part is drawn or counted for them.
 */
export function layoutRefs<L extends { refDes: string | null }>(lines: L[]): { ref: string; line: L }[] {
  return lines.flatMap((line) => boardRefs(line.refDes).map((ref) => ({ ref, line })));
}
