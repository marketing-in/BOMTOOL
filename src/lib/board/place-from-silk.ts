/**
 * Where every part of a board sits when no pick-and-place file came with it (Phase 45). The copper says where the
 * footprints are (`findFootprints`), the silkscreen prints each part's designator beside or inside its footprint
 * (`readSilk`), and the BoM says what each designator is. Tying the three together gives one placement per part:
 * the footprint's own centre, its side, the way it lies, and what the copper under it reads as.
 *
 * A label is tied to a footprint by nearness and by fit together. Rows of chips with their names between them leave
 * a single label two or three footprints to choose from, so all labels and footprints of a neighbourhood are settled
 * in one assignment, and what the BoM line says the part is (a 144-pin QFP, an 0805, a two-pin heatsink at 25.4 mm)
 * breaks the ties. A designator whose label was not read takes a footprint only when the count of what is left
 * allows no other reading; it never takes one a read label holds.
 *
 * Everything is in Gerber millimetres, Y up. Pure: no Next.js, no database.
 */
import { pinsOf } from "./lands";
import { copperPads, type CopperPad } from "./copper-pads";
import { enclosedBy, findFootprints, type Footprint } from "./footprints";
import { openSilk, strokesFromSvg, type SilkLabel, type SilkOutline, type SilkStroke } from "./silk-read";
import { DESIGNATOR_PREFIXES } from "./designator-grammar";
import { lineMount, signature, signatureLabel } from "./footprint-match";
import { bodyForLine, pinsToCopper, THROUGH_HOLE_SHAPES, type BodySpec } from "./bodies";
import { kicadBody } from "./kicad-body";
import { bodyFromFacts, parseFacts } from "./distributor-body";
import type { FoundMark, FoundPart, FoundParts } from "./find-parts";
import { inferType, type CfType } from "@/vendor/circuitflow/gerber-entry";
import { boardRefs, compressRefs } from "@/lib/refdes";
import { parseDescription } from "@/lib/bom/describe";
import { decodeMpn } from "@/lib/bom/mpn-decode";

// ───────────────────────────── What goes in and what comes out ─────────────────────────────

/** One BoM line, as far as placing needs it. */
/** `facts`: what a distributor published about the matched part's body (src/lib/board/distributor-body.ts `factsText`). */
export type PlaceLine = { refDes: string | null; mpn?: string | null; description?: string | null; pkg?: string | null; dnp?: boolean; facts?: string | null };

/**
 * A small drawn sign that says which way a part lies: the "+" of a capacitor, a pin-1 dot or star, a cut corner of
 * an outline, the notch in the end of an IC's outline, a diode symbol.
 * `dx`, `dy` (a unit vector): for a notch the way it bulges, which is into the part; for a cathode the way the diode
 * symbol points, from anode to cathode.
 */
/** An "arrow" is a leader: at its tip, (dx, dy) the way it points, `len` its shaft (the tail is `len` back from the tip). */
export type SilkMark = { kind: "plus" | "dot" | "chamfer" | "notch" | "cathode" | "arrow"; x: number; y: number; dx?: number; dy?: number; len?: number };

/** What one silkscreen drawing gives (`readSilk`, and `silkMarks` over its strokes). */
export type SilkSide = { labels: SilkLabel[]; outlines: SilkOutline[]; marks?: SilkMark[] };

export type PlaceInput = {
  footprints: Footprint[];
  top?: SilkSide | null;
  bottom?: SilkSide | null;
  /** The BoM's lines. None (or empty): the board is read on its own, every lettered footprint keeps its letters. */
  lines?: PlaceLine[] | null;
};

export type SilkPlacement = {
  refDes: string;
  /** The footprint's own centre. */
  x: number;
  y: number;
  /** Degrees counter-clockwise, the body's length along the footprint's long axis (pin rows, or the two pads). */
  rotation: number;
  side: "TOP" | "BOTTOM";
  /** What the copper reads as ("0805", "QFP-144 0.5 mm", "2×10 through-hole, 2.54 mm"). */
  copper: string;
  pads: number;
  /** Extent of the pads along the part and across it, mm. */
  length: number;
  width: number;
  tht: boolean;
  /** The smallest drilled hole of its leads, mm; null for a surface-mount part. */
  drill?: number | null;
  kind: Footprint["kind"];
  /**
   * label: its designator is printed at this footprint; fit: its label was not read, and this is the only footprint
   * left that can be it; unlettered: no designator at the footprint, the name is a running number (Gerbers only).
   */
  how: "label" | "fit" | "unlettered";
  /**
   * What settled which way round the part lies: pads (a tab, or rows of unequal length), copper (one pad shaped
   * unlike the others), silkscreen (a "+", a dot, cut corners), neighbour (a standing power part against its
   * heatsink). Null: nothing said so — the rotation is only the footprint's axis (0 or 90) and may be half a turn off.
   */
  turn: "pads" | "copper" | "silkscreen" | "neighbour" | null;
  /** 0 – 1: how sure the tie between designator and footprint is. */
  confidence: number;
  dnp: boolean;
  footprintId: string;
  /**
   * A connector's pin field that is no plain row or grid (pin groups of different pitch, an odd pattern): every pin's
   * place, pad diameter and drill, mm on the board — what its housing's contacts and solder tails are drawn from.
   */
  pins?: [number, number, number, number][];
};

export type PlaceReport = {
  /** BoM designators with no footprint: the label was not read, or nothing near it can be the part. */
  missing: string[];
  /** Designators printed at a footprint that the BoM does not list. */
  extra: { refDes: string; x: number; y: number; side: "TOP" | "BOTTOM"; copper: string }[];
  /** Footprints nobody claimed (mounting holes, fiducials and lone pads left out). */
  unlettered: { id: string; x: number; y: number; side: "TOP" | "BOTTOM"; copper: string; kind: Footprint["kind"] }[];
  /** Placed parts whose BoM line and copper disagree. */
  mismatches: { refDes: string; bom: string; copper: string }[];
  /** Placed parts whose BoM line says nothing the land could be checked against: placed by their designator alone. */
  unchecked: string[];
  /**
   * BoM designators the board prints with a look-alike character (the BoM's DO1 is D01 on the silkscreen: letter O,
   * figure 0). The part is placed; the two documents should still be made to agree.
   */
  respelt?: { refDes: string; printed: string }[];
};

/**
 * A land that is no part (Phase 85): a fiducial — the mark a machine's camera finds the board by — or a test point,
 * one exposed pad to probe. Nothing is fitted there and no BoM line is owed for it, so it is no placement of a part;
 * it is still on the board, and a count of what the board carries includes it.
 */
export type BoardMark = {
  /**
   * Its name on the silkscreen ("FID2", "TP14"). With none printed at it, a name made up here, written so that no
   * designator can ever be the same: the number in brackets ("FID(3)", "PAD(1)"). A board's lettering has no
   * brackets and a BoM's designator cell drops them as remarks (src/lib/refdes.ts), so a made-up name never meets a
   * real one — not one printed that the reader missed, not one a BoM lists later.
   */
  refDes: string;
  /**
   * What it is, as far as something on the board says so. fiducial: named one, or a small round pad standing clear
   * of everything. test-point: named one — nothing else says that a pad is probed. pad: a bare pad the board draws
   * on its own (a box or a ring round the one pad) and names nothing: on the board, and what it is for is not known.
   */
  kind: "fiducial" | "test-point" | "pad";
  x: number;
  y: number;
  side: "TOP" | "BOTTOM";
  /** What the copper reads as ("1 pad, 1.5 × 1.5 mm"). */
  copper: string;
  /** label: its name is printed at it; unlettered: named here. */
  how: "label" | "unlettered";
  footprintId: string;
};

/**
 * `marks`: the fiducials, test points and bare pads among the lands, apart from the parts.
 * `lonePads`: pads standing alone that nothing names and nothing draws as an item of its own — halves of a land the
 * copper could not group, jumper pads, contacts. Counted, and no placement: nobody can say from the Gerbers what one is.
 */
export type PlaceResult = { placements: SilkPlacement[]; report: PlaceReport; marks?: BoardMark[]; lonePads?: number };

// ───────────────────────────── Geometry ─────────────────────────────

type Box = { x0: number; y0: number; x1: number; y1: number };

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const boxGap = (a: Box, b: Box) => Math.hypot(Math.max(a.x0 - b.x1, b.x0 - a.x1, 0), Math.max(a.y0 - b.y1, b.y0 - a.y1, 0));
const grow = (b: Box, by: number): Box => ({ x0: b.x0 - by, y0: b.y0 - by, x1: b.x1 + by, y1: b.y1 + by });
const inside = (b: Box, x: number, y: number) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;

/** A character of stroke lettering is about this much of its height wide, spacing included. */
const ADVANCE = 0.85;

/** The room a label takes on the board. */
function labelBox(l: SilkLabel): Box {
  const along = (l.text.length * l.height * ADVANCE) / 2;
  const across = l.height / 2;
  const [hx, hy] = l.rotation % 180 === 0 ? [along, across] : [across, along];
  return { x0: l.x - hx, y0: l.y - hy, x1: l.x + hx, y1: l.y + hy };
}

/** An outline is taken as a footprint's own when it reaches no further than this beyond the pads, mm. */
const OUTLINE_REACH = 12;

/** The smallest drawn outline that holds all of a footprint's pads: the part's body as the silkscreen shows it. */
function hullOf(f: Footprint, outlines: SilkOutline[]): Box | null {
  let best: Box | null = null;
  let bestArea = Infinity;
  for (const o of outlines) {
    if (o.x0 > f.box.x0 + 0.3 || o.y0 > f.box.y0 + 0.3 || o.x1 < f.box.x1 - 0.3 || o.y1 < f.box.y1 - 0.3) continue;
    if (f.box.x0 - o.x0 > OUTLINE_REACH || f.box.y0 - o.y0 > OUTLINE_REACH || o.x1 - f.box.x1 > OUTLINE_REACH || o.y1 - f.box.y1 > OUTLINE_REACH) continue;
    const area = (o.x1 - o.x0) * (o.y1 - o.y0);
    if (area < bestArea) [best, bestArea] = [{ x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1 }, area];
  }
  return best;
}

/** The body a BoM line describes, laid on a footprint: its length along the footprint's axis. */
function bodyBox(f: Footprint, body: BodySpec): Box {
  const [hx, hy] = f.rotation === 0 ? [body.length / 2, body.width / 2] : [body.width / 2, body.length / 2];
  return { x0: f.x - hx, y0: f.y - hy, x1: f.x + hx, y1: f.y + hy };
}

// ───────────────────────────── What a BoM line says the part is ─────────────────────────────

const CHIPS = ["01005", "0201", "0402", "0603", "0805", "1206", "1210", "1812", "2010", "2512"];
const CHIP_LENGTH: Record<string, number> = { "01005": 0.4, "0201": 0.6, "0402": 1, "0603": 1.6, "0805": 2, "1206": 3.2, "1210": 3.2, "1812": 4.5, "2010": 5, "2512": 6.3 };
const CHIP_WIDTH: Record<string, number> = { "01005": 0.2, "0201": 0.3, "0402": 0.5, "0603": 0.8, "0805": 1.25, "1206": 1.6, "1210": 2.5, "1812": 3.2, "2010": 2.5, "2512": 3.2 };

/** Named packages: how many pads their land has, and whether the leads go through the board. */
const NAMED_PADS: Record<string, { pins: number; tht: boolean; exact: boolean }> = {
  "SOT-23": { pins: 3, tht: false, exact: true },
  "SOT-23-5": { pins: 5, tht: false, exact: true },
  "SOT-23-6": { pins: 6, tht: false, exact: true },
  "SOT-323": { pins: 3, tht: false, exact: true },
  "SOT-223": { pins: 4, tht: false, exact: false },
  "SOT-89": { pins: 4, tht: false, exact: false },
  "SOD-123": { pins: 2, tht: false, exact: true },
  "SOD-323": { pins: 2, tht: false, exact: true },
  "SOD-882": { pins: 2, tht: false, exact: true },
  "TO-220": { pins: 3, tht: true, exact: false },
  "TO-92": { pins: 3, tht: true, exact: true },
  "TO-263": { pins: 4, tht: false, exact: false },
  "TO-252": { pins: 3, tht: false, exact: false },
  "DO-41": { pins: 2, tht: true, exact: true },
  SMA: { pins: 2, tht: false, exact: true },
  SMB: { pins: 2, tht: false, exact: true },
  SMC: { pins: 2, tht: false, exact: true },
  "HC-49": { pins: 2, tht: false, exact: false },
};

/**
 * Tab packages: the span over the lead tips and the tab, as a multiple of the body's width (SOT-223: 7.0 mm over a
 * 3.5 mm body; DPAK 9.9–10.4 over 6.1; D2PAK 15.3 over 9.15).
 */
const OVER_LEADS: Partial<Record<NonNullable<BodySpec["shape"]>, number>> = { sot223: 2, dpak: 1.65 };

/** Shapes that are soldered onto the surface whatever their kind says. */
const SURFACE_SHAPES = new Set<NonNullable<BodySpec["shape"]>>(["smdcan", "tantalum", "power-inductor", "hc49-smd", "sot223", "dpak", "fuse"]);
/** Kinds whose pin count is the number of pads on their land. */
const COUNTED_KINDS = new Set<BodySpec["kind"]>(["gullwing", "quad", "leadless", "array"]);
const COUNTED_SHAPES = new Set<NonNullable<BodySpec["shape"]>>(["header", "minifit", "kk-header", "box-header", "latch-header", "dip", "to92", "terminal"]);

type Want = {
  body: BodySpec | null;
  /** A chip size, for a two-terminal chip part. */
  chip: string | null;
  pins: number | null;
  /** The pin count is the pad count (an IC, a header), not a guide (a transformer's bobbin). */
  exact: boolean;
  tht: boolean | null;
  /** In words, for the report. */
  says: string;
};

function chipFromBody(b: BodySpec): string {
  return [...CHIPS].sort((p, q) => Math.abs(CHIP_LENGTH[p] - b.length) + Math.abs(CHIP_WIDTH[p] - b.width) - Math.abs(CHIP_LENGTH[q] - b.length) - Math.abs(CHIP_WIDTH[q] - b.width))[0];
}

/**
 * The body a footprint name gives when the line's own words name no package the part rules know: KiCad's library
 * (varistors, fuses, switches, inductors, capacitors, pin headers, terminal blocks — with its body and land, Phase 50),
 * by the footprint's exact name. A chip size alone is filed once per kind of part, told by the designator's letter.
 */
function libraryBody(pkg: string | null | undefined, ref: string): BodySpec | null {
  if (!pkg?.trim()) return null;
  const letter = ref.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? "";
  const body = kicadBody(pkg.trim(), letter === "C" ? "capacitor" : letter === "L" ? "inductor" : "resistor");
  // A connector with a shell (USB, RJ45, card sockets) counts its shell and mounting pins with its contacts, and its
  // land is read off the copper as several groups: its pin count says nothing about any one of them. Headers and
  // terminal blocks are plain rows of pins and keep theirs.
  if (!body || (body.kind === "connector" && !body.shape)) return null;
  // An IC package is read off its own copper, which may come in more than one group (an LGA's corner pads): a strict
  // pin count from the library would only send its name to another chip's land.
  if (["gullwing", "quad", "leadless", "array"].includes(body.kind) && !(body.shape && THROUGH_HOLE_SHAPES.has(body.shape))) return null;
  // The land is the footprint's, not the part's: the placer reads the land off the copper.
  const rest: BodySpec = { ...body };
  delete rest.land;
  return rest;
}

/** What a line's part number, description and package say its land must look like. Null: nothing readable. */
function wantOf(line: PlaceLine, ref: string): Want | null {
  // The part rules first (they know the part number), then the distributor's own figures for the part, then the CAD
  // library's body for the footprint name.
  const own = bodyForLine({ mpn: line.mpn, description: line.description, pkg: line.pkg, refDes: ref }) ?? bodyFromFacts(parseFacts(line.facts));
  // The description before the footprint name, as the body is read: a library's footprint name is the designer's own.
  const sig = signature(line.description) ?? signature(line.pkg);
  // The CAD library only where nothing else reads the line: a package name the reader knows (an LGA-12, a SOIC-8)
  // says what the land is, with room for copper read in more than one group.
  const library = own || sig ? null : libraryBody(line.pkg, ref);
  const body = own ?? library;
  // How the line's own words say it is mounted, over the package family's usual way: a socket for a PLCC ("PLCC-44
  // SOCKET, THROUGH HOLE") goes through the board though the chip it takes sits on the surface.
  const worded = lineMount(null, line.description);
  if (body) {
    // A chip by size: the name says so, or the body is a plain chip. A fuse or a moulded part of chip shape is not.
    // (A chip-shaped part with more than two terminals — a 4-pad LED such as a WS2812B-2020 — is no two-terminal chip.)
    if (body.kind === "chip" && body.pins <= 2 && (sig?.kind === "chip" || !body.shape)) {
      const chip = sig?.kind === "chip" ? sig.size : chipFromBody(body);
      return { body, chip, pins: 2, exact: true, tht: false, says: chip };
    }
    const through = body.shape ? THROUGH_HOLE_SHAPES.has(body.shape) : false;
    const surface = (body.shape ? SURFACE_SHAPES.has(body.shape) : false) || (COUNTED_KINDS.has(body.kind) && !through) || body.kind === "molded" || body.kind === "chip";
    // A CAD library footprint named by the line is that land: its pad count is the part's, whatever the kind (a 4-pad
    // LED cannot stand on two pads).
    const exact = ((COUNTED_KINDS.has(body.kind) || (body.shape ? COUNTED_SHAPES.has(body.shape) : false)) && body.pins >= 3) || (!!library && body.pins >= 3);
    const name = sig && sig.kind !== "chip" ? signatureLabel(sig) : (body.shape ?? body.kind);
    return { body, chip: null, pins: body.pins > 0 ? body.pins : null, exact, tht: worded ? worded === "THT" : through ? true : surface ? false : null, says: body.pins > 2 && !/\d$/.test(name) ? `${name}, ${body.pins} pins` : name };
  }
  if (!sig) return null;
  if (sig.kind === "chip") return { body: null, chip: sig.size, pins: 2, exact: true, tht: false, says: sig.size };
  if (sig.kind === "leaded") return { body: null, chip: null, pins: sig.pins, exact: true, tht: worded ? worded === "THT" : sig.family === "DIP", says: signatureLabel(sig) };
  const named = NAMED_PADS[sig.name];
  return named ? { body: null, chip: null, pins: named.pins, exact: named.exact, tht: named.tht, says: sig.name } : null;
}

/** The leads a footprint has: the count in its name for an IC (an exposed pad is not a lead), else its pads. */
function leadsOf(f: Footprint): number {
  const m = f.kind === "dual" || f.kind === "quad" || f.kind === "grid" || f.tht ? f.read.label.match(/^(?:SOIC|TSSOP|DFN|QFN|QFP|BGA|DIP)-(\d+)/) : null;
  return m ? Number(m[1]) : f.pads.length;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** A land is a little longer than the body on it; far shorter or far longer and it is for another part. 0 fits, 1 does not. */
const sizeCost = (body: number, land: number) => clamp01((Math.abs(Math.log(land / body) - 0.2) - 0.3) / 0.5);
const pitchCost = (a: number | null | undefined, b: number | null | undefined) => (a && b ? clamp01((Math.abs(Math.log(a / b)) - 0.1) / 0.4) : 0);

/**
 * How well an axial part fits holes this far apart: lying between them when they leave its body room (a small-size
 * part of the same rating is shorter, so a little too tight still counts), standing upright on holes close together,
 * and not on holes several body lengths apart.
 */
function axialCost(body: BodySpec, pitch: number | null | undefined): number {
  if (!pitch) return 0;
  if (pitch >= body.length * 0.75 + 1) return pitch > body.length * 4 + 8 ? 0.5 : 0;
  return pitch <= body.width + 3.5 ? 0.3 : 0.7;
}

/**
 * How well a radial can fits holes this far apart. A can of one diameter is sold on more than one lead spacing (an
 * Ø8 on 3.5 or 5 mm, an Ø10 on 5 or 7.5 mm): any spacing its leads can be formed to under the can fits.
 */
function canPitchCost(body: BodySpec, pitch: number | null | undefined): number {
  if (!pitch) return 0;
  const d = Math.max(body.length, body.width);
  if (pitch >= 0.25 * d && pitch <= 0.8 * d) return 0;
  return pitchCost(body.pitch, pitch);
}

/** What a designator's letters alone say the footprint should be: 0 the usual land for such a part … 1 an unlikely one; null: cannot be. */
function prefixFit(kind: CfType, ref: string, f: Footprint): number | null {
  const two = f.pads.length === 2;
  const ic = f.kind === "dual" || f.kind === "quad" || f.kind === "grid";
  // A fiducial's name stands at one lone pad with nothing through it, and at nothing else.
  if (FIDUCIAL_NAME.test(ref)) return (f.kind === "fiducial" || f.kind === "single") && !f.tht ? 0 : null;
  if (f.kind === "fiducial") return null;
  // A test point's name stands at a lone pad — one of a probe pad's size before a large one (a part's tab left on its
  // own, whose drawn outline may take the name in).
  if (/^(TP|TEST)\d/.test(ref)) return f.kind === "single" ? (!f.tht && Math.max(f.pads[0].w, f.pads[0].h) > MARK_PAD_MAX ? 0.6 : 0) : two || f.pads.length > 4 ? null : 0.9;
  // A lone pad is a test point; of lettered parts only a connector's own pad can stand alone.
  if (f.kind === "single") return kind === "connector" ? 0.9 : null;
  // A resistor network or pack (RN, RP) is several resistors in one body — or, where RP names a potentiometer, three
  // pins: never a two-pad land, whatever a single resistor's words on its line say. Through the board it stands on
  // the 0.1-inch grid (a SIP or DIP network, a trimmer on 2.54 or 5.08 mm), not on a 2 mm header's land.
  if (/^R[NP]\d/.test(ref)) {
    const pitch = f.read.pitch;
    if (f.tht && pitch && ![2.54, 5.08].some((p) => Math.abs(pitch - p) <= 0.1)) return null;
    return f.pads.length >= 3 ? 0 : null;
  }
  switch (kind) {
    case "resistor":
    case "capacitor":
    case "inductor":
    case "diode":
    case "led":
    case "fuse":
      if (f.kind === "quad" || f.kind === "grid") return null;
      return two ? 0 : f.kind === "sot" ? 0.4 : f.pads.length <= 8 ? 0.6 : 0.9;
    case "chip":
      return ic || f.kind === "sot" ? 0 : f.kind === "tht-grid" ? 0.2 : two ? 0.9 : 0.4;
    case "transistor":
      return f.kind === "sot" || (f.tht && f.pads.length === 3) ? 0 : f.kind === "dual" ? 0.2 : two ? 0.9 : 0.5;
    case "connector":
      return f.tht || f.kind === "other" ? 0 : f.kind === "dual" ? 0.3 : two ? 0.6 : 0.7;
    case "crystal":
      return f.kind === "two-pad" || (f.kind === "other" && f.pads.length === 4) || (f.tht && two) ? 0 : f.kind === "chip" ? 0.4 : 0.7;
    case "switch":
      return f.kind === "chip" ? 0.7 : 0.2;
    case "module":
      return two ? 0.8 : 0.1;
    default:
      return 0.3;
  }
}

/**
 * How well a footprint can be the part a line describes: 0 it is that land … 1 it hardly can be; null: it cannot
 * (a 144-pin part on two pads, a through-hole part on a surface land).
 */
function misfit(w: Want | null, kind: CfType, ref: string, f: Footprint): number | null {
  if (f.kind === "mount-hole") return null;
  // A fiducial is no part's land: only its own name is printed at it.
  if (f.kind === "fiducial" || FIDUCIAL_NAME.test(ref)) return prefixFit(kind, ref, f);
  if (!w) return prefixFit(kind, ref, f);
  if (w.tht !== null && w.tht !== f.tht) return null;
  if (f.pads.length === 1 && (w.pins ?? 2) >= 2) return null;
  const n = leadsOf(f);
  const long = Math.max(f.read.length, f.read.width);
  if (w.chip) {
    if (f.pads.length !== 2) return f.pads.length <= 4 ? 1 : null;
    if (f.kind !== "chip") return clamp01(0.3 + sizeCost(CHIP_LENGTH[w.chip], long));
    const d = Math.abs(CHIPS.indexOf(w.chip) - CHIPS.indexOf(f.read.label));
    return d === 0 ? 0 : d === 1 ? 0.5 : d === 2 ? 0.8 : 1;
  }
  if (w.pins === 2) {
    if (f.pads.length > 4) return null;
    const count = f.pads.length === 2 ? 0 : 0.6;
    // Through the board the pins say more than the body, which overhangs them; on the surface the land follows the body.
    // An axial part's leads are bent to the holes: any spacing its body fits between (or stands upright on) is its own.
    const size = f.tht ? (w.body?.shape === "axial" ? axialCost(w.body, f.read.pitch) : w.body?.shape === "electrolytic" ? canPitchCost(w.body, f.read.pitch) : pitchCost(w.body?.pitch, f.read.pitch)) : w.body ? sizeCost(w.body.length, long) : 0.2;
    return clamp01(count + size);
  }
  if (w.pins !== null && w.pins >= 3) {
    const off = Math.abs(n - w.pins);
    const pitch = f.tht ? pitchCost(w.body?.pitch, f.read.pitch) : 0;
    if (off === 0) return clamp01(pitch);
    // A tab or an exposed pad is a pad some names count and some do not.
    if (off === 1 && (f.kind === "sot" || f.read.ep || w.pins <= 4)) return clamp01(0.3 + pitch);
    // A connector's words count a key or a shell pin some lands leave out (a "5 PIN" header on four holes): its land
    // all the same, at a cost — and a difference `disagrees` reports, not a designator lost.
    if (off === 1 && w.body?.kind === "connector") return clamp01(0.6 + pitch);
    if (w.exact) return null;
    const share = off / Math.max(n, w.pins);
    return share > 0.67 ? null : clamp01(0.3 + share + pitch);
  }
  return 0.3;
}

/**
 * A plain disagreement between a BoM line and the land its part was placed on, worth telling a person: another chip
 * size, another count of leads, a body that cannot sit on these pads. Stricter than `misfit`, which only ranks.
 */
function disagrees(w: Want, f: Footprint): boolean {
  const long = Math.max(f.read.length, f.read.width);
  // A row of leads and a tab is four pads whatever the package: a SOT-223, a DPAK and a D2PAK differ in how far it is
  // from the lead tips to the far edge of the tab. The land is a little longer than the part, never shorter and
  // never half as long again.
  const over = w.body?.shape ? OVER_LEADS[w.body.shape] : undefined;
  if (over && f.kind === "sot" && f.pads.length >= 3 && f.pads.some((p) => f.pads.every((q) => q === p || p.w * p.h > 2.5 * q.w * q.h))) {
    const fill = f.read.width / (w.body!.width * over);
    if (fill < 0.9 || fill > 1.45) return true;
  }
  if (w.chip) return f.kind === "chip" ? f.read.label !== w.chip : f.pads.length !== 2 || sizeCost(CHIP_LENGTH[w.chip], long) >= 1;
  // An axial part drawn for two lead spacings has a third hole on its line: still that part's land. So is a leaded
  // crystal's with the pad its can is soldered to between the leads (footprints.ts, casePads).
  if (w.pins === 2 && (w.body?.shape === "axial" || w.body?.shape === "hc49") && f.tht && f.pads.length === 3) return false;
  if (w.pins === 2) return f.pads.length !== 2 || (!f.tht && !!w.body && sizeCost(w.body.length, long) >= 1);
  if (w.pins === null || w.pins < 3 || !w.exact) return false;
  const off = Math.abs(leadsOf(f) - w.pins);
  return off > 1 || (off === 1 && !(f.kind === "sot" || f.read.ep || w.pins <= 4));
}

// ───────────────────────────── One assignment per neighbourhood ─────────────────────────────

/** A label looks for its footprint no further than this from its own box, mm. */
const REACH = 6;
/** A full misfit weighs as much as this many millimetres between label and footprint. */
const FIT_WEIGHT = 2.5;
/** A tie whose nearness and misfit together cost more than this is not made. */
const MAX_COST = 6;
/** The centre-to-centre distance counts a little, to part labels that touch two footprints alike. */
const CENTRE_WEIGHT = 0.05;

/**
 * Minimum-cost assignment over the ties that are possible at all: `rows[i]` lists the columns row i can take and
 * what each costs (never negative); staying without a column costs `stay`. Returns each row's column, or -1.
 *
 * Shortest augmenting paths with potentials (Kuhn–Munkres on a sparse graph). A row's search spreads only through
 * the rows and columns it competes with, so time and memory follow the number of possible ties — a board of
 * thousands of alike chips, every label within reach of a dozen footprints, is no dense thousand-by-thousand table.
 */
export function assignSparse(rows: { col: number; cost: number }[][], columns: number, stay: number): number[] {
  const n = rows.length;
  // Column `columns + i` is row i's own way of staying without a footprint.
  const u = new Float64Array(n);
  const v = new Float64Array(columns + n);
  const rowOf = new Int32Array(columns + n).fill(-1);
  const colOf = new Int32Array(n).fill(-1);
  for (let start = 0; start < n; start++) {
    const dist = new Map<number, number>();
    const from = new Map<number, number>();
    const done: number[] = [];
    const closed = new Set<number>();
    // A binary heap of [distance, column]; stale entries are skipped when they come up.
    const heap: [number, number][] = [];
    const push = (d: number, col: number) => {
      heap.push([d, col]);
      for (let k = heap.length - 1; k > 0; ) {
        const up = (k - 1) >> 1;
        if (heap[up][0] <= heap[k][0]) break;
        [heap[up], heap[k]] = [heap[k], heap[up]];
        k = up;
      }
    };
    const pop = (): [number, number] => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let k = 0; ; ) {
          const [l, r] = [2 * k + 1, 2 * k + 2];
          let least = k;
          if (l < heap.length && heap[l][0] < heap[least][0]) least = l;
          if (r < heap.length && heap[r][0] < heap[least][0]) least = r;
          if (least === k) break;
          [heap[least], heap[k]] = [heap[k], heap[least]];
          k = least;
        }
      }
      return top;
    };
    const relax = (row: number, base: number) => {
      const offer = (col: number, cost: number) => {
        if (closed.has(col)) return;
        const d = base + cost - u[row] - v[col];
        if (d < (dist.get(col) ?? Infinity)) {
          dist.set(col, d);
          from.set(col, row);
          push(d, col);
        }
      };
      for (const e of rows[row]) offer(e.col, e.cost);
      offer(columns + row, stay);
    };
    relax(start, 0);
    let end = -1;
    let reach = 0;
    while (heap.length) {
      const [d, col] = pop();
      if (closed.has(col) || d > (dist.get(col) ?? Infinity)) continue;
      closed.add(col);
      done.push(col);
      if (rowOf[col] === -1) {
        [end, reach] = [col, d];
        break;
      }
      relax(rowOf[col], d);
    }
    // Every row can stay without a column, so a free column is always reached.
    for (const col of done) {
      const d = dist.get(col)!;
      if (rowOf[col] !== -1) u[rowOf[col]] += reach - d;
      v[col] -= reach - d;
    }
    u[start] += reach;
    for (let col = end; col !== -1; ) {
      const row = from.get(col)!;
      const before = colOf[row];
      rowOf[col] = row;
      colOf[row] = col;
      col = row === start ? -1 : before;
    }
  }
  return Array.from(colOf, (col) => (col < columns ? col : -1));
}

type Row = { label: SilkLabel; side: "TOP" | "BOTTOM"; ref: string; want: Want | null; kind: CfType; box: Box };
type Tie = { row: Row; f: Footprint; gap: number; fit: number; cost: number };

/** Footprints by where they are, for "which of them could a label here belong to". */
const NEAR_CELL = 8;
function cellsOf(b: Box, visit: (key: string) => void) {
  for (let i = Math.floor(b.x0 / NEAR_CELL); i <= Math.floor(b.x1 / NEAR_CELL); i++) for (let j = Math.floor(b.y0 / NEAR_CELL); j <= Math.floor(b.y1 / NEAR_CELL); j++) visit(`${i},${j}`);
}

/**
 * Ties labels to footprints: every label to at most one footprint and the other way round, so that nearness and
 * misfit, summed over each neighbourhood, are least.
 */
function tie(rows: Row[], footprints: Footprint[], hull: { TOP: (Box | null)[]; BOTTOM: (Box | null)[] }, taken: Set<Footprint>): Tie[] {
  // Each side's footprints, entered wherever a label could stand and still be within reach of their pads or their
  // drawn outline; and by their centres, for the body a BoM line describes, which is laid on the centre.
  const near = { TOP: new Map<string, number[]>(), BOTTOM: new Map<string, number[]>() };
  const centres = { TOP: new Map<string, number[]>(), BOTTOM: new Map<string, number[]>() };
  const enter = (m: Map<string, number[]>, key: string, j: number) => {
    const list = m.get(key);
    if (list) list.push(j);
    else m.set(key, [j]);
  };
  footprints.forEach((f, j) => {
    if (taken.has(f)) return;
    for (const side of ["TOP", "BOTTOM"] as const) {
      if (f.side !== side && !f.tht) continue;
      const own = hull[side][j];
      const room = own ? { x0: Math.min(f.box.x0, own.x0), y0: Math.min(f.box.y0, own.y0), x1: Math.max(f.box.x1, own.x1), y1: Math.max(f.box.y1, own.y1) } : f.box;
      cellsOf(grow(room, REACH), (key) => enter(near[side], key, j));
      enter(centres[side], `${Math.floor(f.x / NEAR_CELL)},${Math.floor(f.y / NEAR_CELL)}`, j);
    }
  });
  const edges: { col: number; cost: number; gap: number; fit: number }[][] = rows.map((r) => {
    const seen = new Set<number>();
    cellsOf(r.box, (key) => {
      for (const j of near[r.side].get(key) ?? []) seen.add(j);
    });
    const body = r.want?.body;
    if (body) {
      const half = Math.min(60, Math.max(body.length, body.width) / 2);
      cellsOf(grow(r.box, REACH + half), (key) => {
        for (const j of centres[r.side].get(key) ?? []) seen.add(j);
      });
    }
    const out: { col: number; cost: number; gap: number; fit: number }[] = [];
    // In the footprints' own order, so equal ties fall the same way on every run.
    for (const j of [...seen].sort((a, b) => a - b)) {
      const f = footprints[j];
      if (Math.abs(f.x - r.label.x) > 60 || Math.abs(f.y - r.label.y) > 60) continue;
      // The body is laid on the land to see how near the label is to it — but an axial body cannot lie on holes
      // closer together than itself: there it stands upright, and takes no more room than the land.
      const lies = body && !(body.shape === "axial" && f.tht && axialCost(body, f.read.pitch) > 0);
      const boxes = [f.box, hull[r.side][j], lies ? bodyBox(f, body) : null].filter((b): b is Box => !!b);
      const gap = Math.min(...boxes.map((b) => boxGap(r.box, b)));
      if (gap > REACH) continue;
      // A part printed askew is mounted askew: on the surface its pads lie askew too. (A through-hole part's leads
      // may be formed to holes any way round its body.) A level land beside a slanted name is another part's.
      if (r.label.angle !== undefined && !f.tht && slantOf(f) === null) continue;
      const fit = misfit(r.want, r.kind, r.ref, f);
      if (fit === null) continue;
      const cost = gap + CENTRE_WEIGHT * Math.hypot(f.x - r.label.x, f.y - r.label.y) + FIT_WEIGHT * fit;
      if (cost <= MAX_COST) out.push({ col: j, cost, gap, fit });
    }
    return out;
  });
  // Staying without a footprint is allowed, at more than any tie costs.
  const chosen = assignSparse(edges, footprints.length, MAX_COST + 1);
  const out: Tie[] = [];
  chosen.forEach((col, i) => {
    const e = col < 0 ? undefined : edges[i].find((x) => x.col === col);
    if (e) out.push({ row: rows[i], f: footprints[col], gap: e.gap, fit: e.fit, cost: e.cost });
  });
  return out;
}

// ───────────────────────────── Names pointed at their parts ─────────────────────────────

/** A name is beside a leader's shaft within this many of its own heights. */
const BESIDE_SHAFT = 1.2;
/** Names of one block stand at most this many heights apart, in a row or a column. */
const BLOCK_GAP = 0.8;

/** The gap from a box to a straight segment, mm (0 where they touch). */
function segmentGap(b: Box, x0: number, y0: number, x1: number, y1: number): number {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.2));
  let best = Infinity;
  for (let i = 0; i <= n; i++) {
    const [x, y] = [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n];
    best = Math.min(best, Math.hypot(Math.max(b.x0 - x, x - b.x1, 0), Math.max(b.y0 - y, y - b.y1, 0)));
    if (!best) break;
  }
  return best;
}

/**
 * Blocks of names a leader arrow points from (a dense board's way of naming a cluster of small parts it has no room
 * to letter one by one): the names beside the arrow's shaft, and those standing with them in one row or column of
 * the same lettering — never a name beyond the arrow's tip, where the parts it points at carry their own.
 */
function leaderBlocks(sides: Record<"TOP" | "BOTTOM", SilkSide>, isName: (l: SilkLabel) => boolean): { side: "TOP" | "BOTTOM"; arrow: SilkMark; labels: SilkLabel[] }[] {
  const out: { side: "TOP" | "BOTTOM"; arrow: SilkMark; labels: SilkLabel[] }[] = [];
  for (const side of ["TOP", "BOTTOM"] as const) {
    const names = sides[side].labels.filter(isName);
    const arrows = (sides[side].marks ?? []).filter((m) => m.kind === "arrow" && m.dx !== undefined && m.dy !== undefined && !!m.len);
    if (!arrows.length || !names.length) continue;
    const ahead = (a: SilkMark, l: SilkLabel) => (l.x - a.x) * a.dx! + (l.y - a.y) * a.dy! >= 0;
    const across = (a: SilkMark, l: SilkLabel) => (l.x - a.x) * a.dy! - (l.y - a.y) * a.dx!;
    const shaftGap = (a: SilkMark, l: SilkLabel) => segmentGap(labelBox(l), a.x - a.dx! * a.len!, a.y - a.dy! * a.len!, a.x, a.y);
    // A name beside a shaft goes with the nearest one: blocks of names stand close, each by its own arrow. A block
    // stands on one side of its arrow's line (the side most of the names beside it are on): a name across the shaft
    // goes with the next arrow it stands beside, on that one's side.
    const beside = new Map(names.map((l) => [l, arrows.filter((a) => !ahead(a, l) && shaftGap(a, l) <= BESIDE_SHAFT * l.height).sort((p, q) => shaftGap(p, l) - shaftGap(q, l))]));
    const leanOf = new Map<SilkMark, number>();
    for (const [l, near] of beside) if (near.length) leanOf.set(near[0], (leanOf.get(near[0]) ?? 0) + across(near[0], l));
    const onSide = (a: SilkMark, l: SilkLabel) => !leanOf.get(a) || across(a, l) * Math.sign(leanOf.get(a)!) >= -0.75 * l.height;
    const seedsOf = new Map<SilkMark, SilkLabel[]>();
    for (const [l, near] of beside) {
      const a = near.find((n) => onSide(n, l));
      if (a) seedsOf.set(a, [...(seedsOf.get(a) ?? []), l]);
    }
    const seeded = new Set([...seedsOf.values()].flat());
    const used = new Set<SilkLabel>();
    for (const [a, seeds] of seedsOf) {
      const block = [...seeds];
      // The rest of the block: the same lettering, standing in a row or a column with a name already in it.
      for (let i = 0; i < block.length && block.length <= 12; i++) {
        const m = block[i];
        const box = labelBox(m);
        for (const l of names) {
          if (used.has(l) || seeded.has(l) || block.includes(l) || ahead(a, l) || !onSide(a, l) || l.rotation !== m.rotation || Math.abs(l.height - m.height) > 0.15 * m.height) continue;
          const lined = Math.abs(l.x - m.x) <= 0.5 * m.height || Math.abs(l.y - m.y) <= 0.5 * m.height;
          if (lined && boxGap(labelBox(l), box) <= BLOCK_GAP * m.height) block.push(l);
        }
      }
      if (!block.length || block.length > 12) continue;
      for (const l of block) used.add(l);
      out.push({ side, arrow: a, labels: block });
    }
  }
  return out;
}

/** Lands whose middles stand this close across a leader's line are one row of the parts it points at, mm. */
const ROW_BAND = 1;

/**
 * The ties of a block of names pointed at its parts. The parts stand in rows along the arrow, ahead of its tip: the
 * row nearest the arrow's line first, then the next, until there are as many free lands as names (each fitting one
 * of the names; of the last row, those nearest the tip). They are given to the names in the block's own arrangement
 * (the leftmost name to the leftmost land, the top row to the top row). Null when there are not that many such
 * lands, or a name fits none it would be given: the block is then tied by nearness after all.
 */
function pointedTies(rows: Row[], a: SilkMark, side: "TOP" | "BOTTOM", footprints: Footprint[], taken: Set<Footprint>): Tie[] | null {
  if (!rows.length || a.dx === undefined || a.dy === undefined) return rows.length ? null : [];
  const k = rows.length;
  const ahead = footprints
    .filter((f) => !taken.has(f) && (f.side === side || f.tht) && f.kind !== "mount-hole" && f.kind !== "fiducial")
    .map((f) => {
      const along = (f.x - a.x) * a.dx! + (f.y - a.y) * a.dy!;
      const across = (f.x - a.x) * a.dy! - (f.y - a.y) * a.dx!;
      return { f, along, across, gap: Math.hypot(Math.max(f.box.x0 - a.x, a.x - f.box.x1, 0), Math.max(f.box.y0 - a.y, a.y - f.box.y1, 0)) };
    })
    .filter((v) => v.along >= -1.5 && v.along <= 6 + 3 * k && Math.abs(v.across) <= 3 + 2 * k && rows.some((r) => (misfit(r.want, r.kind, r.ref, v.f) ?? 1) <= 0.6))
    .sort((p, q) => p.across - q.across);
  // The rows: lands standing at one distance across the arrow's line.
  const lines: (typeof ahead)[] = [];
  for (const v of ahead) {
    const last = lines[lines.length - 1];
    if (last && v.across - last[last.length - 1].across <= ROW_BAND) last.push(v);
    else lines.push([v]);
  }
  const nearLine = (l: typeof ahead) => Math.min(...l.map((v) => Math.abs(v.across)));
  const near: typeof ahead = [];
  for (const l of lines.sort((p, q) => nearLine(p) - nearLine(q))) {
    near.push(...[...l].sort((p, q) => p.along - q.along).slice(0, k - near.length));
    if (near.length >= k) break;
  }
  if (near.length < k) return null;
  // Both sets laid on a unit square, each by its own extent: the block's arrangement is the parts' arrangement.
  const norm = (vals: number[]) => {
    const [lo, hi] = [Math.min(...vals), Math.max(...vals)];
    return vals.map((v) => (hi - lo < 0.5 ? 0.5 : (v - lo) / (hi - lo)));
  };
  const [nx, ny, lx, ly] = [norm(rows.map((r) => r.label.x)), norm(rows.map((r) => r.label.y)), norm(near.map((v) => v.f.x)), norm(near.map((v) => v.f.y))];
  const edges = rows.map((r, i) =>
    near.flatMap((v, j) => {
      const fit = misfit(r.want, r.kind, r.ref, v.f);
      return fit === null || fit > 0.6 ? [] : [{ col: j, cost: Math.abs(nx[i] - lx[j]) + Math.abs(ny[i] - ly[j]) + 0.5 * fit }];
    }),
  );
  const chosen = assignSparse(edges, near.length, 100);
  if (chosen.some((c) => c < 0)) return null;
  return rows.map((row, i) => {
    const v = near[chosen[i]];
    const fit = misfit(row.want, row.kind, row.ref, v.f) ?? 0;
    return { row, f: v.f, gap: Math.min(REACH, v.gap), fit, cost: v.gap + FIT_WEIGHT * fit };
  });
}

// ───────────────────────────── Which way round ─────────────────────────────

/** Where things are on a body lying at rotation 0, x along its length: the conventions of the 3D models. */
const TAB = [0, -1] as const;
const FULL_ROW = [0, 1] as const;
const PIN_ONE = [-1, -1] as const;
const HEATSINK_FLAT = [0, 1] as const;
/** The end of a polarised two-pad body its "+" is at. */
const PLUS_END: Partial<Record<NonNullable<BodySpec["shape"]>, readonly [number, number]>> = { smdcan: [1, 0], tantalum: [-1, 0] };
/** The end of a diode's body its cathode band is at. */
const CATHODE_END = [-1, 0] as const;
/** The end of a two-row IC its outline's notch is at: the end pin 1 is at. */
const NOTCH_END = [-1, 0] as const;
/** The end of a pin row pin 1 is at. */
const ROW_START = [-1, 0] as const;
/**
 * Pin 1 of a standing power package (TO-220, TO-247, TO-126): seen from the moulded front the pins count from the
 * left, and the front faces away from the tab — so with the tab at the body's -y, pin 1 is at its +x end.
 */
const STANDING_PIN_ONE = [1, 0] as const;

/** A point of the body's own frame as an offset on the board, seen from the top: a bottom part is mirrored. */
function onBoard(side: "TOP" | "BOTTOM", deg: number, q: readonly [number, number]): [number, number] {
  const a = (deg * Math.PI) / 180;
  const x = q[0] * Math.cos(a) - q[1] * Math.sin(a);
  const y = q[0] * Math.sin(a) + q[1] * Math.cos(a);
  return [x, side === "BOTTOM" ? -y : y];
}

/** The rotation, of those allowed, that points a body direction the way a target lies from the centre. */
function turnTo(side: "TOP" | "BOTTOM", allowed: number[], q: readonly [number, number], tx: number, ty: number): number {
  const score = (deg: number) => {
    const [x, y] = onBoard(side, deg, q);
    return x * tx + y * ty;
  };
  return [...allowed].sort((a, b) => score(b) - score(a))[0];
}

const area = (p: CopperPad) => p.w * p.h;
const alike = (a: CopperPad, b: CopperPad) => a.shape === b.shape && Math.abs(a.w - b.w) < 0.05 && Math.abs(a.h - b.h) < 0.05;

type Turn = { rotation: number; by: SilkPlacement["turn"] };

/**
 * Which way round a part lies on its footprint. The footprint's axis gives 0 or 90; the copper and the silkscreen
 * say which of the two ways along it, when they say anything.
 */
function turnOf(f: Footprint, side: "TOP" | "BOTTOM", body: BodySpec | null, kind: CfType, marks: SilkMark[]): Turn {
  const base = f.rotation;
  // A moulded two-pad part, an axial part with a cathode band, or a diode by its letters when no line describes it.
  const diode = (body?.kind === "molded" && !body.shape) || !!body?.band || (!body && (kind === "diode" || kind === "led"));
  // A part standing on a row of two or three thick leads: a TO-220 by its line, or a transistor, a regulator or a
  // power diode by its letters when no line describes it.
  const standing = f.kind === "tht-row" && f.pads.length <= 3 && (body ? body.shape === "to220" : kind === "transistor" || kind === "diode" || kind === "chip");
  const both = [base, base + 180];
  const pads = [...f.pads].sort((a, b) => area(b) - area(a));
  const leads = pads.length >= 3 && area(pads[0]) > 2.5 * area(pads[1]) ? pads.slice(1) : pads;
  const mid = (list: CopperPad[]) => ({ x: list.reduce((s, p) => s + p.x, 0) / list.length, y: list.reduce((s, p) => s + p.y, 0) / list.length });

  // A tab off to one side of a row of leads: the body's back is at the tab.
  if (f.kind === "sot" && leads.length < pads.length) {
    const c = mid(leads);
    const [tx, ty] = [pads[0].x - c.x, pads[0].y - c.y];
    if (Math.hypot(tx, ty) > 0.5) return { rotation: turnTo(side, [0, 90, 180, 270], TAB, tx, ty), by: "pads" };
  }
  // Two rows of unequal length (SOT-23: two leads and one): the fuller row has its own side of the body.
  if ((f.kind === "sot" || f.kind === "dual") && leads.length === pads.length && pads.length >= 3 && pads.length % 2 === 1) {
    const across = (p: CopperPad) => (base === 0 ? p.y - f.y : p.x - f.x);
    const [up, down] = [pads.filter((p) => across(p) > 0.1), pads.filter((p) => across(p) < -0.1)];
    if (up.length !== down.length && up.length + down.length === pads.length) {
      const sign = up.length > down.length ? 1 : -1;
      const [tx, ty] = base === 0 ? [0, sign] : [sign, 0];
      return { rotation: turnTo(side, both, FULL_ROW, tx, ty), by: "pads" };
    }
  }

  const near = marks.filter((m) => inside(grow(f.box, 3.5), m.x, m.y));
  const nearestPad = (m: { x: number; y: number }, list: CopperPad[]) => {
    const d = (p: CopperPad) => Math.hypot(Math.max(Math.abs(p.x - m.x) - p.w / 2, 0), Math.max(Math.abs(p.y - m.y) - p.h / 2, 0));
    const sorted = [...list].sort((a, b) => d(a) - d(b));
    return { pad: sorted[0], gap: d(sorted[0]), next: sorted[1] ? d(sorted[1]) : Infinity };
  };

  if (pads.length === 2) {
    // A mark printed by one of the two pads, clearly nearer it than the other.
    const byOnePad = (what: SilkMark["kind"], reach: number) => near.filter((m) => m.kind === what).map((m) => nearestPad(m, pads)).filter((h) => h.gap <= reach && h.next - h.gap >= 1);
    const toward = (p: CopperPad, q: readonly [number, number], by: Turn["by"]): Turn => ({ rotation: turnTo(side, both, q, p.x - f.x, p.y - f.y), by });
    // Two pins, one square: pin 1 of a header or a wire-to-board connector.
    if (f.tht && (body ? body.kind === "connector" : kind === "connector") && (pads[0].shape === "rect") !== (pads[1].shape === "rect")) return toward(pads.find((p) => p.shape === "rect")!, ROW_START, "copper");
    if (standing) {
      const dots = byOnePad("dot", 1.5);
      return dots.length === 1 ? toward(dots[0].pad, STANDING_PIN_ONE, "silkscreen") : { rotation: base, by: null };
    }
    if (diode) {
      // The diode symbol drawn beside it (the marks handed in are this part's own), else a dot or a star at the
      // cathode pad: pin 1 of a diode is its cathode.
      const symbols = marks.filter((m) => m.kind === "cathode" && m.dx !== undefined && m.dy !== undefined && Math.abs(base === 0 ? m.dx : m.dy) > 0.9);
      const ways = new Set(symbols.map((m) => Math.sign(base === 0 ? m.dx! : m.dy!)));
      if (ways.size === 1) {
        const sign = [...ways][0];
        const [tx, ty] = base === 0 ? [sign, 0] : [0, sign];
        return { rotation: turnTo(side, both, CATHODE_END, tx, ty), by: "silkscreen" };
      }
      // Through the board, one hole of the two in a square pad: pin 1, the cathode.
      if (f.tht && (pads[0].shape === "rect") !== (pads[1].shape === "rect")) return toward(pads.find((p) => p.shape === "rect")!, CATHODE_END, "copper");
      const dots = byOnePad("dot", 1.5);
      return dots.length === 1 ? toward(dots[0].pad, CATHODE_END, "silkscreen") : { rotation: base, by: null };
    }
    const end = body?.shape ? PLUS_END[body.shape] : undefined;
    if (!end) return { rotation: base, by: null };
    // The "+" printed by one pad; else the cut corners of the outline, which are at the "+" end of a can.
    const plus = byOnePad("plus", 3);
    if (plus.length === 1) return { rotation: turnTo(side, both, end, plus[0].pad.x - f.x, plus[0].pad.y - f.y), by: "silkscreen" };
    const along = (m: SilkMark) => (base === 0 ? m.x - f.x : m.y - f.y);
    const cuts = marks.filter((m) => m.kind === "chamfer" && inside(grow(bodyBox(f, body!), 0.6), m.x, m.y) && Math.abs(along(m)) > 1);
    if (cuts.length >= 2 && (cuts.every((m) => along(m) > 0) || cuts.every((m) => along(m) < 0))) {
      const sign = along(cuts[0]) > 0 ? 1 : -1;
      const [tx, ty] = base === 0 ? [sign, 0] : [0, sign];
      return { rotation: turnTo(side, both, end, tx, ty), by: "silkscreen" };
    }
    return { rotation: base, by: null };
  }
  if (leads.length < 3) return { rotation: base, by: null };

  // Pin 1: the one pad shaped unlike all the others (a square pad among round ones), else the pad a dot is printed at.
  const square = Math.abs(f.box.x1 - f.box.x0 - (f.box.y1 - f.box.y0)) < 0.3 && (f.kind === "quad" || f.kind === "grid" || f.kind === "tht-grid");
  const allowed = square ? [0, 90, 180, 270] : both;
  const toPad = (p: CopperPad, by: Turn["by"]): Turn => ({ rotation: turnTo(side, allowed, standing ? STANDING_PIN_ONE : PIN_ONE, p.x - f.x, p.y - f.y), by });
  const odd = leads.filter((p) => leads.filter((q) => alike(p, q)).length === 1);
  if (odd.length === 1 && leads.filter((q) => alike(q, leads.find((p) => p !== odd[0])!)).length === leads.length - 1) {
    const [dx, dy] = [odd[0].x - f.x, odd[0].y - f.y];
    // Only a pad at an end of the land can be pin 1.
    if (Math.abs(dx) > (f.box.x1 - f.box.x0) / 2 - odd[0].w - 0.3 || Math.abs(dy) > (f.box.y1 - f.box.y0) / 2 - odd[0].h - 0.3) return toPad(odd[0], "copper");
  }
  // An end of a row: no lead beyond it on any line of three or more it stands in.
  const corner = (p: CopperPad) => {
    const ends = (line: CopperPad[], at: (q: CopperPad) => number) => line.length < 3 || at(p) === Math.min(...line.map(at)) || at(p) === Math.max(...line.map(at));
    return ends(leads.filter((q) => Math.abs(q.y - p.y) < 0.1), (q) => q.x) && ends(leads.filter((q) => Math.abs(q.x - p.x) < 0.1), (q) => q.y);
  };
  const dots = near.filter((m) => m.kind === "dot").map((m) => nearestPad(m, leads)).filter((h) => h.gap <= 1.5 && corner(h.pad));
  const pins = [...new Set(dots.map((h) => h.pad))];
  if (pins.length === 1) return toPad(pins[0], "silkscreen");
  // The notch in one end of a two-row IC's outline: a half circle in the middle of the end pin 1 is at, bulging in.
  if (f.kind === "dual" || (f.tht && /^DIP-/.test(f.read.label))) {
    const [along, across] = base === 0 ? (["x", "y"] as const) : (["y", "x"] as const);
    const half = { x: (f.box.x1 - f.box.x0) / 2, y: (f.box.y1 - f.box.y0) / 2 };
    const ends = marks
      .filter((m) => m.kind === "notch" && m.dx !== undefined && m.dy !== undefined && inside(grow(f.box, 1.2), m.x, m.y))
      .filter((m) => Math.abs(m[across] - f[across]) <= 0.4 * half[across] && Math.abs(m[along] - f[along]) >= 0.6 * half[along])
      .filter((m) => (along === "x" ? m.dx! : m.dy!) * Math.sign(m[along] - f[along]) < -0.7)
      .map((m) => Math.sign(m[along] - f[along]));
    if (ends.length && ends.every((e) => e === ends[0])) {
      const [tx, ty] = along === "x" ? [ends[0], 0] : [0, ends[0]];
      return { rotation: turnTo(side, both, NOTCH_END, tx, ty), by: "silkscreen" };
    }
  }
  return { rotation: base, by: null };
}

/**
 * The small signs of a silkscreen drawing that say which way a part lies:
 * - a "+": two short lines crossing at their middles;
 * - a dot: a tiny closed ring, a pen touched down, or a star (three or more short lines crossing at one point);
 * - cut corners: a short diagonal between two straight runs of an outline;
 * - a notch: a half circle standing on a straight side of an outline, bulging into the part;
 * - a diode symbol: a triangle, drawn as its three sides or filled with a fan of lines, with a bar across its tip.
 * Lettering has diagonals, bowls and rings too (a "K" is a diode symbol without the triangle's base); the caller
 * leaves out what lies inside a read label.
 */
export function silkMarks(strokes: SilkStroke[]): SilkMark[] {
  const out: SilkMark[] = [];
  const bars: { x: number; y: number; len: number; flat: boolean }[] = [];
  const starred = stars(strokes, out);
  diodeSymbols(strokes, out);
  // An arrow's head is no chamfer or bar of anything else.
  const pointing = leaderArrows(strokes, out);
  for (const s of strokes) {
    if (starred.has(s) || pointing.has(s)) continue;
    const xs = s.pts.map((p) => p[0]);
    const ys = s.pts.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const [w, h] = [x1 - x0, y1 - y0];
    const first = s.pts[0];
    const last = s.pts[s.pts.length - 1];
    const closed = Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.05;
    if (w + s.width <= 0.9 && h + s.width <= 0.9 && (Math.max(w, h) < 0.05 || (closed && s.pts.length >= 8 && Math.abs(w - h) < 0.1))) {
      out.push({ kind: "dot", x: r3((x0 + x1) / 2), y: r3((y0 + y1) / 2) });
      continue;
    }
    if (s.pts.length === 2) {
      const len = Math.max(w, h);
      if (Math.min(w, h) < 0.03 && len >= 0.4 && len <= 3) bars.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, len, flat: w > h });
      continue;
    }
    // A half circle whose ends lie on one line along x or y: every point as far from the middle of that line as its
    // ends are.
    if (s.pts.length >= 7 && (Math.abs(first[0] - last[0]) < 0.05 || Math.abs(first[1] - last[1]) < 0.05)) {
      const [cx, cy] = [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2];
      const r = Math.hypot(first[0] - last[0], first[1] - last[1]) / 2;
      const top = s.pts[s.pts.length >> 1];
      const bulge = Math.hypot(top[0] - cx, top[1] - cy);
      if (r >= 0.2 && r <= 1.6 && bulge >= 0.8 * r && s.pts.every((p) => Math.abs(Math.hypot(p[0] - cx, p[1] - cy) - r) <= 0.12 * r)) {
        out.push({ kind: "notch", x: r3(cx), y: r3(cy), dx: r3((top[0] - cx) / bulge), dy: r3((top[1] - cy) / bulge) });
        continue;
      }
    }
    for (let i = 1; i + 2 < s.pts.length; i++) {
      const [a, b, c, d] = [s.pts[i - 1], s.pts[i], s.pts[i + 1], s.pts[i + 2]];
      const [dx, dy] = [Math.abs(c[0] - b[0]), Math.abs(c[1] - b[1])];
      if (Math.min(dx, dy) < 0.3 || Math.max(dx, dy) > 2.5 || Math.abs(dx - dy) > 0.25 * Math.max(dx, dy)) continue;
      // Straight runs before and after it, at right angles to each other, each longer than the cut.
      const run = (p: [number, number], q: [number, number]) => (Math.abs(p[0] - q[0]) < 0.03 ? "y" : Math.abs(p[1] - q[1]) < 0.03 ? "x" : null);
      const [before, after] = [run(a, b), run(c, d)];
      if (before && after && before !== after && Math.hypot(a[0] - b[0], a[1] - b[1]) > dx && Math.hypot(c[0] - d[0], c[1] - d[1]) > dx) out.push({ kind: "chamfer", x: r3((b[0] + c[0]) / 2), y: r3((b[1] + c[1]) / 2) });
    }
  }
  // A "+": an upright bar crossing a flat one at their middles. The upright ones are kept by where they are, so a
  // drawing hatched with tens of thousands of short lines costs each flat line its own surroundings only.
  const CELL = 0.5;
  const upright = new Map<string, typeof bars>();
  for (const b of bars) {
    if (b.flat) continue;
    const k = `${Math.floor(b.x / CELL)},${Math.floor(b.y / CELL)}`;
    const list = upright.get(k);
    if (list) list.push(b);
    else upright.set(k, [b]);
  }
  for (const a of bars) {
    if (!a.flat) continue;
    // Bars are at most 3 mm long, so the other's middle is within 0.45 mm: this cell or one beside it.
    const [i, j] = [Math.floor(a.x / CELL), Math.floor(a.y / CELL)];
    let b: (typeof bars)[number] | undefined;
    for (let di = -1; di <= 1 && !b; di++) for (let dj = -1; dj <= 1 && !b; dj++) b = upright.get(`${i + di},${j + dj}`)?.find((q) => Math.abs(q.len - a.len) <= 0.4 * a.len && Math.hypot(q.x - a.x, q.y - a.y) <= 0.15 * a.len);
    if (b) out.push({ kind: "plus", x: r3((a.x + b.x) / 2), y: r3((a.y + b.y) / 2) });
  }
  return out;
}

type Pt = readonly [number, number];
const sameSpot = (a: Pt, b: Pt, tol = 0.03) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;

/** A leader's shaft is at least this long, mm; each barb of its head at most this long and at most `BARB_SHARE` of the shaft. */
const SHAFT_MIN = 1.2;
const BARB_MAX = 1.2;
const BARB_SHARE = 0.6;

/**
 * Leader arrows: a straight shaft ending in a head of two short barbs swept back either side of it, at 15 – 70° to
 * the shaft and alike — drawn as two lines from the tip, or as a small triangle closed on it. A dense board points
 * from a block of names to the parts they name this way ("R11 R12" over "R13 R14" in a box, an arrow to the four resistors).
 * Each is given at its tip, (dx, dy) the way it points, and its shaft's length. The strokes that drew one are returned.
 */
function leaderArrows(strokes: SilkStroke[], out: SilkMark[]): Set<SilkStroke> {
  type End = { to: Pt; len: number; s: SilkStroke };
  const at = new Map<string, { p: Pt; ends: End[] }>();
  const key = (p: Pt) => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;
  for (const s of strokes) {
    if (s.pts.length > 12) continue;
    for (let i = 1; i < s.pts.length; i++) {
      const [a, b] = [s.pts[i - 1], s.pts[i]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.1 || len > 60) continue;
      for (const [p, q] of [[a, b], [b, a]] as const) {
        const k = key(p);
        const v = at.get(k);
        if (v) v.ends.push({ to: q, len, s });
        else at.set(k, { p, ends: [{ to: q, len, s }] });
      }
    }
  }
  const used = new Set<SilkStroke>();
  const [cosWide, cosNarrow] = [Math.cos((70 * Math.PI) / 180), Math.cos((15 * Math.PI) / 180)];
  // Shafts by where they end, for a head drawn as an open triangle with the shaft meeting its back ("─▷").
  const SHAFT_CELL = 0.5;
  const shafts = new Map<string, { p: Pt; e: End }[]>();
  for (const { p, ends } of at.values())
    for (const e of ends) {
      if (e.len < SHAFT_MIN) continue;
      const k = `${Math.floor(p[0] / SHAFT_CELL)},${Math.floor(p[1] / SHAFT_CELL)}`;
      const list = shafts.get(k);
      if (list) list.push({ p, e });
      else shafts.set(k, [{ p, e }]);
    }
  for (const { p: tip, ends } of at.values()) {
    if (ends.length === 2 && ends.every((e) => e.len >= 0.15 && e.len <= BARB_MAX) && Math.max(ends[0].len, ends[1].len) <= 1.6 * Math.min(ends[0].len, ends[1].len)) {
      // The two sides of a head and nothing else at its tip: its shaft, if it has one, ends on the middle of its back.
      const u = ends.map((e) => [(e.to[0] - tip[0]) / e.len, (e.to[1] - tip[1]) / e.len] as const);
      const between = u[0][0] * u[1][0] + u[0][1] * u[1][1];
      if (between > Math.cos((30 * Math.PI) / 180) || between < Math.cos((140 * Math.PI) / 180)) continue;
      const [sx, sy] = [u[0][0] + u[1][0], u[0][1] + u[1][1]];
      const norm = Math.hypot(sx, sy);
      const [dx, dy] = [-sx / norm, -sy / norm];
      const depth = (ends[0].len * -(u[0][0] * dx + u[0][1] * dy) + ends[1].len * -(u[1][0] * dx + u[1][1] * dy)) / 2;
      const [mx, my] = [tip[0] - dx * depth, tip[1] - dy * depth];
      let shaft: { p: Pt; e: End } | undefined;
      for (let i = -1; i <= 1 && !shaft; i++)
        for (let j = -1; j <= 1 && !shaft; j++)
          shaft = shafts.get(`${Math.floor(mx / SHAFT_CELL) + i},${Math.floor(my / SHAFT_CELL) + j}`)?.find(
            (c) => Math.hypot(c.p[0] - mx, c.p[1] - my) <= 0.25 && -((c.e.to[0] - c.p[0]) * dx + (c.e.to[1] - c.p[1]) * dy) / c.e.len >= 0.97,
          );
      if (!shaft) continue;
      out.push({ kind: "arrow", x: r3(tip[0]), y: r3(tip[1]), dx: r3(dx) || 0, dy: r3(dy) || 0, len: r3(shaft.e.len + depth) });
      for (const s of [shaft.e.s, ends[0].s, ends[1].s]) used.add(s);
      continue;
    }
    if (ends.length < 3) continue;
    for (const shaft of ends) {
      if (shaft.len < SHAFT_MIN) continue;
      const [dx, dy] = [(tip[0] - shaft.to[0]) / shaft.len, (tip[1] - shaft.to[1]) / shaft.len];
      const barbs = ends
        .filter((e) => e !== shaft && e.len >= 0.15 && e.len <= Math.min(BARB_MAX, BARB_SHARE * shaft.len))
        .map((e) => {
          const [ux, uy] = [(e.to[0] - tip[0]) / e.len, (e.to[1] - tip[1]) / e.len];
          return { e, back: -(ux * dx + uy * dy), cross: dx * uy - dy * ux };
        })
        .filter((b) => b.back >= cosWide && b.back <= cosNarrow);
      const left = barbs.find((b) => b.cross > 0);
      const right = left && barbs.find((b) => b.cross < 0 && Math.abs(b.back - left.back) <= 0.2 && Math.max(b.e.len, left.e.len) <= 1.6 * Math.min(b.e.len, left.e.len));
      if (!left || !right) continue;
      out.push({ kind: "arrow", x: r3(tip[0]), y: r3(tip[1]), dx: r3(dx) || 0, dy: r3(dy) || 0, len: r3(shaft.len) });
      for (const s of [shaft.s, left.e.s, right.e.s]) used.add(s);
      break;
    }
  }
  return used;
}

/**
 * Stars: three or more short single lines crossing at their middles, not all one way. Adds a dot at each and gives
 * back the strokes they are made of, which are then no part of a "+".
 */
function stars(strokes: SilkStroke[], out: SilkMark[]): Set<SilkStroke> {
  const CELL = 0.1;
  const at = new Map<string, { s: SilkStroke; x: number; y: number; way: number }[]>();
  for (const s of strokes) {
    if (s.pts.length !== 2) continue;
    const [a, b] = s.pts;
    const len = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (len < 0.2 || len > 0.9) continue;
    const [x, y] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // The line's direction as an angle in half a turn, in steps of 15 degrees.
    const way = Math.round((((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI + 360) % 180) / 15) % 12;
    const k = `${Math.round(x / CELL)},${Math.round(y / CELL)}`;
    const list = at.get(k);
    if (list) list.push({ s, x, y, way });
    else at.set(k, [{ s, x, y, way }]);
  }
  const used = new Set<SilkStroke>();
  for (const [key, list] of at) {
    const [i, j] = key.split(",").map(Number);
    for (const first of list) {
      if (used.has(first.s)) continue;
      const rays = [];
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (const q of at.get(`${i + di},${j + dj}`) ?? []) if (!used.has(q.s) && Math.hypot(q.x - first.x, q.y - first.y) <= 0.06) rays.push(q);
      if (rays.length < 3 || new Set(rays.map((q) => q.way)).size < 3) continue;
      for (const q of rays) used.add(q.s);
      out.push({ kind: "dot", x: r3(rays.reduce((n, q) => n + q.x, 0) / rays.length), y: r3(rays.reduce((n, q) => n + q.y, 0) / rays.length) });
    }
  }
  return used;
}

/**
 * Diode symbols: a triangle whose tip touches the middle of a bar. The triangle's base is a drawn line along x or
 * y; two or more lines run from the tip to the base (its two sides, or a fan that fills it); the bar crosses the
 * tip, parallel to the base and about as long. The symbol points from anode to cathode.
 */
function diodeSymbols(strokes: SilkStroke[], out: SilkMark[]) {
  // The straight pieces of short strokes: a symbol is drawn as single lines or as one short polyline.
  const segs: [Pt, Pt][] = [];
  for (const s of strokes) if (s.pts.length <= 5) for (let i = 1; i < s.pts.length; i++) if (Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]) >= 0.2) segs.push([s.pts[i - 1], s.pts[i]]);
  const CELL = 0.1;
  const key = (p: Pt) => `${Math.round(p[0] / CELL)},${Math.round(p[1] / CELL)}`;
  // Bars along x or y by their middle, and every piece by each of its ends.
  const bars = new Map<string, { mid: Pt; len: number; upright: boolean }[]>();
  const ends = new Map<string, { at: Pt; other: Pt }[]>();
  const enter = <T,>(m: Map<string, T[]>, k: string, v: T) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  for (const [a, b] of segs) {
    const upright = Math.abs(a[0] - b[0]) < 0.03;
    if (upright || Math.abs(a[1] - b[1]) < 0.03) {
      const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      enter(bars, key(mid), { mid, len: Math.hypot(a[0] - b[0], a[1] - b[1]), upright });
    }
    enter(ends, key(a), { at: a, other: b });
    enter(ends, key(b), { at: b, other: a });
  }
  const around = <T,>(m: Map<string, T[]>, p: Pt): T[] => {
    const [i, j] = [Math.round(p[0] / CELL), Math.round(p[1] / CELL)];
    const found: T[] = [];
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) found.push(...(m.get(`${i + di},${j + dj}`) ?? []));
    return found;
  };
  const seen = new Set<string>();
  for (const list of bars.values())
    for (const bar of list) {
      if (bar.len < 0.4 || bar.len > 3.5) continue;
      // Along the symbol (across the bar) and across it.
      const [u, v] = bar.upright ? ([0, 1] as const) : ([1, 0] as const);
      const tip = bar.mid;
      const rays = around(ends, tip).filter((e) => sameSpot(e.at, tip, 0.05) && Math.abs(e.other[u] - tip[u]) >= 0.3);
      for (const way of [-1, 1]) {
        const far = rays.filter((e) => Math.sign(e.other[u] - tip[u]) === way);
        if (far.length < 2) continue;
        const base = far[0].other[u];
        if (!far.every((e) => Math.abs(e.other[u] - base) <= 0.03)) continue;
        const span = far.map((e) => e.other[v]);
        const [lo, hi] = [Math.min(...span), Math.max(...span)];
        const wide = hi - lo;
        // The tip stands over the middle of the base, the bar is about as long as the base, and the base is drawn.
        if (wide < 0.4 || wide > 3.5 || Math.abs((lo + hi) / 2 - tip[v]) > 0.15 * wide || bar.len < 0.6 * wide || bar.len > 1.6 * wide) continue;
        const corner: Pt = u === 0 ? [base, lo] : [lo, base];
        const drawn = around(ends, corner).some((e) => sameSpot(e.at, corner, 0.05) && Math.abs(e.other[u] - base) <= 0.03 && Math.abs(e.other[v] - hi) <= 0.05);
        const id = `${r3(tip[0])},${r3(tip[1])}`;
        if (!drawn || seen.has(id)) continue;
        seen.add(id);
        out.push({ kind: "cathode", x: r3(tip[0]), y: r3(tip[1]), dx: u === 0 ? -way : 0, dy: u === 1 ? -way : 0 });
      }
    }
}

// ───────────────────────────── A part's pins on its land ─────────────────────────────

/** A pin stands on a pad when it is inside it, or no further outside than this, mm. */
const ON_PAD = 0.35;

/**
 * Where a part must sit for its own pins (src/lib/board/lands.ts) to stand on the pads of its land, when they do not
 * with the part in the land's middle. Tried: the part as turned, and half a turn round, each shifted so that one of
 * its pins is on one of the pads; the seat with the most pins on copper wins, the nearest of equals. Null: it sits
 * right already, nothing seats it better, or its pins are not known well enough to move it by.
 */
/** A two-pad land's angle, degrees 0 – 180, when its pads lie off both axes by more than 8°; null otherwise. */
function slantOf(f: Footprint): number | null {
  if (f.pads.length !== 2) return null;
  const [a, b] = f.pads;
  const deg = ((((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) % 180) + 180) % 180;
  return Math.min(deg, Math.abs(90 - deg), 180 - deg) > 8 ? Math.round(deg * 10) / 10 : null;
}

export function seatByPins(f: Footprint, side: "TOP" | "BOTTOM", body: BodySpec, rotation: number): { x: number; y: number; rotation: number } | null {
  const pins = pinsOf(body);
  if (pins.length < 2 || pins.length > 40 || f.pads.length < 2) return null;
  const lay = (deg: number) =>
    pins.map((q) => {
      // A bottom part is seen through the board: its frame is mirrored and turns the other way.
      const [x, y, a] = side === "BOTTOM" ? [q.x, -q.y, (-deg * Math.PI) / 180] : [q.x, q.y, (deg * Math.PI) / 180];
      return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
    });
  const padAt = (x: number, y: number) => f.pads.find((q) => Math.abs(x - q.x) <= q.w / 2 + ON_PAD && Math.abs(y - q.y) <= q.h / 2 + ON_PAD);
  const score = (pts: { x: number; y: number }[], cx: number, cy: number) => pts.filter((q) => padAt(cx + q.x, cy + q.y)).length / pts.length;
  const good = (s: number) => (pins.length <= 2 ? s === 1 : s >= 0.8);
  const at = lay(rotation);
  const now = score(at, f.x, f.y);
  if (good(now)) return null;
  const reach = Math.max(4, Math.max(f.box.x1 - f.box.x0, f.box.y1 - f.box.y0) / 2);
  let best: { s: number; d: number; x: number; y: number; rotation: number } | null = null;
  for (const extra of [0, 180]) {
    const pts = extra ? lay(rotation + extra) : at;
    for (const pin of pts.slice(0, 6))
      for (const pad of f.pads) {
        let [cx, cy] = [pad.x - pin.x, pad.y - pin.y];
        if (Math.hypot(cx - f.x, cy - f.y) > reach) continue;
        // Settle on the pads: the mean of how far each seated pin is from the middle of its own pad.
        const off = pts.map((q) => ({ q, pad: padAt(cx + q.x, cy + q.y) })).filter((m) => m.pad);
        if (off.length) {
          cx += off.reduce((sum, m) => sum + (m.pad!.x - (cx + m.q.x)), 0) / off.length;
          cy += off.reduce((sum, m) => sum + (m.pad!.y - (cy + m.q.y)), 0) / off.length;
        }
        const s = score(pts, cx, cy);
        const d = Math.hypot(cx - f.x, cy - f.y) + (extra ? 0.01 : 0);
        if (!best || s > best.s + 1e-9 || (Math.abs(s - best.s) < 1e-9 && d < best.d)) best = { s, d, x: cx, y: cy, rotation: (((rotation + extra) % 360) + 360) % 360 };
      }
  }
  if (!best || !good(best.s) || best.s < now + 0.25) return null;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return { x: r3(best.x), y: r3(best.y), rotation: best.rotation };
}

// ───────────────────────────── The whole board ─────────────────────────────

const DESIGNATOR = /^([A-Z]{1,3})([0-9]{1,4})$/;
/** A designator's letters and its number as written (leading zeros kept), a letter after the number allowed ("X3B"). */
const NUMBERED = /^([A-Z]{1,4})([0-9]{1,4})[A-Z]?$/;
/** Letters that start a reference designator (src/lib/board/designator-grammar.ts). */
const PREFIXES = DESIGNATOR_PREFIXES;

/** The names a board gives its fiducials and its test points: "FID3", "FD1"; "TP12", "TPT4", "TEST2". */
const FIDUCIAL_NAME = /^(?:FID|FD)\d+$/;
const TEST_POINT_NAME = /^(?:TP|TPT|TEST)\d+$/;

/**
 * A designator with the characters a silkscreen font draws alike folded together (O and 0, I and 1, S and 5, B and 8,
 * Z and 2), after its first letter: DO1 and D01 are the same word to the eye.
 */
const lookAlike = (ref: string) => ref[0] + ref.slice(1).replace(/O/g, "0").replace(/I/g, "1").replace(/S/g, "5").replace(/B/g, "8").replace(/Z/g, "2");

/** The letters a mark's made-up name starts with, by what it is. */
const MADE_UP_LETTERS: Record<BoardMark["kind"], string> = { fiducial: "FID", "test-point": "TP", pad: "PAD" };
/**
 * The name of a mark nothing is printed at: its kind's letters and a running number in brackets — "FID(3)", "PAD(1)".
 * No real designator is written so: the silkscreen reader knows no bracket, and a BoM's designator cell drops what
 * stands in brackets as a remark (`expandRefDes`). So a made-up name can never be, or become, the name of a part.
 */
export const madeUpMarkName = (kind: BoardMark["kind"], n: number): string => `${MADE_UP_LETTERS[kind]}(${n})`;
/** Whether a placement's name is one the reader made up for a mark (`madeUpMarkName`). */
export const isMadeUpMarkName = (ref: string): boolean => /^[A-Z]+\(\d+\)$/.test(ref);

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
/** Footprints that are not parts on their own: a screw hole, a fiducial, a lone pad (a test point, an open via). */
const notAPart = (f: Footprint) => f.kind === "mount-hole" || f.kind === "fiducial" || f.kind === "single";

/** The running name of a footprint nobody lettered, by what it most likely holds — as a CAD tool would number it. */
/** Screw-terminal block pitches, mm. */
const TERMINAL_PITCH = [3.5, 3.81, 5, 5.08, 7.5, 7.62];

/**
 * A screw terminal block's land: one row of 2 – 12 leads at a terminal block's pitch, drilled 1.1 mm or more (pin
 * headers and small cans are drilled 0.8 – 1.0 mm). Whether the part is one is for its letters (or, unlettered, the
 * outline round it) to say. `copper` is the copper's reading ("1×2 through-hole, 5 mm").
 */
export function terminalLand(copper: string, drill: number | null | undefined): { ways: number; pitch: number } | null {
  const m = copper.match(/^1×(\d+) through-hole, (\d+(?:\.\d+)?) mm/);
  if (!m || drill == null || drill < 1.1 || drill >= 3) return null;
  const [ways, pitch] = [Number(m[1]), Number(m[2])];
  return ways >= 2 && ways <= 12 && TERMINAL_PITCH.some((v) => Math.abs(v - pitch) <= 0.06) ? { ways, pitch } : null;
}

/** The smallest drilled hole of a footprint's leads, mm (to 0.01); null when nothing is drilled. */
function drillOf(f: Footprint): number | null {
  const holes = f.pads.map((p) => p.hole).filter((h) => h > 0);
  return holes.length ? Math.round(Math.min(...holes) * 100) / 100 : null;
}

/** The letter an unlettered footprint is numbered under. `round`: a circle is drawn round it (a can, a coil). */
function runningPrefix(f: Footprint, round = false): string {
  if (f.tht && !round && terminalLand(f.read.label, drillOf(f))) return "J";
  if (f.tht) return f.pads.length === 2 ? (f.read.pitch && f.read.pitch >= 7 ? "R" : "C") : f.pads.length === 3 && f.kind === "tht-row" ? "Q" : /^DIP/.test(f.read.label) ? "U" : "J";
  if (f.pads.length === 2) return "P";
  if (f.kind === "sot") return f.pads.length === 3 ? "Q" : "U";
  if (f.kind === "dual" || f.kind === "quad" || f.kind === "grid") return "U";
  if (f.kind === "other" && f.pads.length === 4) return "Y";
  return f.kind === "other" ? "J" : "X";
}

/**
 * One placement per part, from the footprints, the silkscreen of both sides and (when there is one) the BoM.
 * With a BoM, its designators are placed and everything else is reported. Without one, every lettered footprint
 * keeps its letters and the rest are numbered by kind.
 */
/**
 * The pin groups of a joined land in words: "2 × 1×3 at 4.2 mm (Ø1.5 holes) + 3×6 at 3.33 mm (Ø1.1 holes)". Each group
 * by what its own copper reads as (rows × columns, pitch) and its drill, alike groups counted once.
 */
function groupWords(run: Footprint[]): string {
  const words = run.map((g) => {
    const grid = g.read.label.match(/^(\d+×\d+) through-hole, (\d+(?:\.\d+)?) mm$/);
    const drill = drillOf(g);
    return `${grid ? `${grid[1]} at ${grid[2]} mm` : `${g.pads.length} pins`}${drill ? ` (Ø${drill} holes)` : ""}`;
  });
  const count = new Map<string, number>();
  for (const w of words) count.set(w, (count.get(w) ?? 0) + 1);
  return [...count].map(([w, n]) => (n > 1 ? `${n} × ${w}` : w)).join(" + ");
}

/** A part-number-like word in a description: letters and at least two digits, five characters or more ("LM2903", "74HC04"). */
const PART_WORD = /\b(?=[A-Z0-9-]*[A-Z])(?=(?:[A-Z-]*\d){2})[A-Z0-9][A-Z0-9-]{4,}\b/g;
const plain = (t: string | null | undefined) => (t ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Whether a description and another line's part number share a part's own name: six characters or more in a row, with
 * a letter and two digits among them ("74HC04", "LM2903"), that this line's own part number does not have.
 */
function sharedPartWord(text: string, other: string, own: string): boolean {
  if (other.length < 6 || other === own) return false;
  for (let i = 0; i + 6 <= other.length; i++)
    for (let n = other.length - i; n >= 6; n--) {
      const w = other.slice(i, i + n);
      if (!text.includes(w)) continue;
      if (/[A-Z]/.test(w) && (w.match(/\d/g) ?? []).length >= 2 && !own.includes(w)) return true;
      break;
    }
  // Five characters with three digits is a part's name too ("LM339").
  for (let i = 0; i + 5 <= other.length; i++) {
    const w = other.slice(i, i + 5);
    if (/[A-Z]/.test(w) && (w.match(/\d/g) ?? []).length >= 3 && text.includes(w) && !own.includes(w)) return true;
  }
  return false;
}

/**
 * BoM lines whose description is not their own. A BoM typed or pasted by hand can have its descriptions a row out of
 * step with its part numbers over a block of lines; each such description then tells of the next line's part. Two
 * signs, both from the BoM alone:
 *   - the description names a part number that is another line's and not this line's ("LM2903 DUAL COMPARATOR"
 *     beside the part number STM32F103C8T6, on a BoM where another line's part number is LM2903DR);
 *   - a passive's designators (R, C, L) on a line whose words describe a part of three or more leads (a "TO-220").
 */
export function wordsOfAnother(lines: PlaceLine[]): Set<PlaceLine> {
  return new Set(slipSteps(lines).keys());
}

/**
 * For each line whose words are another's (`wordsOfAnother`): the description that is its own, where the run it
 * slipped in says which — rows that slipped by one step give each line's words to the line `step` away, so a line's
 * own words stand on the line `-step` from it, when that line slipped the same way. Null where nothing says which
 * words are its own (the end of a run, a single slip): the line is then tied by its part number and package alone.
 */
export function ownWords(lines: PlaceLine[]): Map<PlaceLine, string | null> {
  const steps = slipSteps(lines);
  const out = new Map<PlaceLine, string | null>();
  for (const [line, step] of steps) {
    const at = lines.indexOf(line);
    const from = step === null ? undefined : lines[at - step];
    out.set(line, from && steps.get(from) === step && from.description?.trim() ? from.description : null);
  }
  return out;
}

/** A passive's value as its words say it: the kind and the value in ohms, farads or henries. */
function valueSaid(text: string | null | undefined): { kind: string; value: number } | null {
  if (!text?.trim()) return null;
  const d = parseDescription(text);
  const value = d.kind === "resistor" ? d.resistance : d.kind === "capacitor" ? d.capacitance : d.kind === "inductor" ? d.inductance : undefined;
  return value !== undefined && d.kind ? { kind: d.kind, value } : null;
}
const sameValue = (a: { kind: string; value: number }, b: { kind: string; value: number }) => a.kind === b.kind && Math.abs(a.value - b.value) <= Math.max(Math.abs(a.value), Math.abs(b.value)) * 0.01;

/** The lines whose words are not their own, each with the step its run slipped by (null: not known). */
function slipSteps(lines: PlaceLine[]): Map<PlaceLine, number | null> {
  const out = new Set<PlaceLine>();
  /** How many lines away the line is whose part a slipped description tells of. */
  const step = new Map<PlaceLine, number>();
  // A passive's value: what its part number says (makers that build the value into the number) against what its words
  // say. Words that give the value of a neighbour's part number and not their own line's, on two lines in a row the
  // same way, are a run of rows slipped against their part numbers ("47K" beside a 2.2 kΩ number, "2.2K" on the next
  // line beside a 100 kΩ one). One such line alone is a typing slip, not a run: it is left to the line checks.
  const coded = lines.map((l) => {
    const d = decodeMpn(l.mpn);
    return d ? { kind: d.kind, value: d.value } : null;
  });
  const valueStep = lines.map((l, i) => {
    const said = valueSaid(l.description);
    const own = coded[i];
    if (!said || !own || sameValue(said, own)) return null;
    const ks = [-2, -1, 1, 2].filter((k) => coded[i + k] && sameValue(said, coded[i + k]!));
    return ks.length === 1 ? ks[0] : null;
  });
  valueStep.forEach((k, i) => {
    if (k === null || (valueStep[i - 1] !== k && valueStep[i + 1] !== k)) return;
    out.add(lines[i]);
    step.set(lines[i], k);
  });
  const numbers = lines.map((l) => plain(l.mpn)).filter((m) => m.length >= 5);
  for (const line of lines) {
    const description = (line.description ?? "").toUpperCase();
    if (!description || out.has(line)) continue;
    const own = plain(line.mpn);
    const names = (description.match(PART_WORD) ?? []).map(plain).filter((w) => w.length >= 5 && !/^\d+(?:MM|PIN|V|W|A|R|K|E|UF|NF|PF|MHZ|KHZ)$/.test(w));
    const named = own ? names.find((w) => !own.includes(w) && !w.includes(own) && numbers.some((m) => m !== own && m.startsWith(w))) : undefined;
    if (named) {
      out.add(line);
      // Its step, when the line it tells of is a neighbour: what a run of slipped rows is known by.
      const here = lines.indexOf(line);
      const of = lines.findIndex((o, k) => o !== line && Math.abs(k - here) <= 2 && plain(o.mpn).startsWith(named));
      if (of >= 0) step.set(line, of - here);
      continue;
    }
    // The same with the part written apart ("IC 74 HC 04 SOP14" beside a neighbour's SN74HC04DR): rows slip against
    // their neighbours, so only the lines just before and after are looked at.
    const at = lines.indexOf(line);
    const text = plain(description);
    const from = own ? lines.slice(Math.max(0, at - 2), at + 3).find((o) => o !== line && sharedPartWord(text, plain(o.mpn), own)) : undefined;
    if (from) {
      out.add(line);
      step.set(line, lines.indexOf(from) - at);
      continue;
    }
    const refs = boardRefs(line.refDes);
    if (refs.length && refs.every((r) => /^[RCL]\d/.test(r))) {
      const body = bodyForLine({ description: line.description, refDes: refs[0] });
      if (body && body.pins >= 3 && (body.kind === "power" || body.kind === "gullwing" || body.kind === "quad" || body.kind === "leadless" || body.kind === "array")) out.add(line);
    }
  }
  // Rows slip in runs: a line between two slipped lines of one run (the same step, no more than three lines either
  // way), whose description does not name its own part, has slipped with them ("CD 4053, SO16" beside TL074CDR, in a
  // block where every description around it tells of the line before).
  lines.forEach((line, at) => {
    if (out.has(line) || !line.description || !plain(line.mpn)) return;
    const near = (range: PlaceLine[]) => range.map((o) => step.get(o)).filter((v): v is number => v !== undefined);
    const [before, after] = [near(lines.slice(Math.max(0, at - 3), at)), near(lines.slice(at + 1, at + 4))];
    const run = before.find((v) => after.includes(v));
    if (run === undefined) return;
    const own = plain(line.mpn);
    if (sharedPartWord(plain(line.description.toUpperCase()), own, "")) return;
    out.add(line);
    step.set(line, run);
  });
  return new Map([...out].map((line) => [line, step.get(line) ?? null]));
}

/**
 * A connector whose power and signal pins stand at different spacings (an automotive header: a column of big pins
 * either side of a grid of small ones) is read off the copper as several pin groups side by side. Where a BoM line
 * names a connector of N pins, no one land beside its label has N pins, and pin groups next to each other in one
 * band beside the label have N between them, they are that connector's one land. So are a tactile switch's two pairs
 * of pins, a body's width apart.
 */
function joinPinGroups(footprints: Footprint[], labels: SilkLabel[], lines: PlaceLine[]): Footprint[] {
  const wanted: { label: SilkLabel; pins: number; gap: number; tact?: boolean }[] = [];
  for (const line of lines)
    for (const ref of boardRefs(line.refDes)) {
      const w = wantOf(line, ref);
      // The pin count: a connector body's, else what a connector's own line says ("24 WAY", "24 PIN", "12 POS").
      const said = !w?.body && /^(?:J|P|X|CN|CON)\d/i.test(ref) ? Number((line.description ?? "").match(/(?:^|[^0-9.])(\d{1,3})\s?-?\s?(?:WAYS?|POS(?:ITIONS?)?|PINS?|CIRCUITS?|CKT)\b/i)?.[1]) || null : null;
      // A tactile switch's four pins come off the copper as two pairs, a body's width apart.
      if (w?.body?.shape === "tact") {
        for (const label of labels) if (label.text === ref) wanted.push({ label, pins: 4, gap: w.body.pitch, tact: true });
        continue;
      }
      const pins = w?.pins && w.tht !== false && w.body?.kind === "connector" && (w.exact || w.body.shape === "housing") ? w.pins : said;
      if (!pins || pins < 6) continue;
      for (const label of labels) if (label.text === ref) wanted.push({ label, pins, gap: 4 });
    }
  if (!wanted.length) return footprints;
  const groups = footprints.filter((f) => f.tht && (f.kind === "tht-row" || f.kind === "tht-grid" || f.kind === "tht-other") && f.pads.length >= 2);
  const joined = new Set<Footprint>();
  const extra: Footprint[] = [];
  for (const { label, pins, gap: apart, tact } of wanted) {
    const box = labelBox(label);
    const near = (f: Footprint) => boxGap(box, f.box) <= REACH;
    if (!tact && footprints.some((f) => f.tht && f.pads.length === pins && near(f))) continue;
    let best: { run: Footprint[]; gap: number } | null = null;
    for (const axis of ["x", "y"] as const) {
      const [lo, hi, a0, a1] = axis === "x" ? (["y0", "y1", "x0", "x1"] as const) : (["x0", "x1", "y0", "y1"] as const);
      for (const anchor of groups) {
        if (joined.has(anchor)) continue;
        // In one band: the same extent across the line the groups stand along.
        const band = groups.filter((g) => !joined.has(g) && Math.abs(g.box[lo] - anchor.box[lo]) <= 0.6 && Math.abs(g.box[hi] - anchor.box[hi]) <= 0.6).sort((p, q) => p.box[a0] - q.box[a0]);
        const start = band.indexOf(anchor);
        // Next to each other: a few millimetres between neighbouring groups at most.
        let count = 0;
        const run: Footprint[] = [];
        for (let k = start; k < band.length; k++) {
          if (k > start && band[k].box[a0] - band[k - 1].box[a1] > apart) break;
          run.push(band[k]);
          count += band[k].pads.length;
          if (count >= pins) break;
        }
        if (run.length < 2 || count !== pins) continue;
        // A switch's two pairs: one body pitch apart, centre to centre.
        if (tact && (run.length !== 2 || run.some((g) => g.pads.length !== 2) || Math.abs(Math.abs(axis === "x" ? run[1].x - run[0].x : run[1].y - run[0].y) - apart) > 0.6)) continue;
        const merged = { x0: Math.min(...run.map((g) => g.box.x0)), y0: Math.min(...run.map((g) => g.box.y0)), x1: Math.max(...run.map((g) => g.box.x1)), y1: Math.max(...run.map((g) => g.box.y1)) };
        const gap = boxGap(box, merged);
        if (gap <= REACH && (!best || gap < best.gap)) best = { run, gap };
      }
    }
    if (!best) continue;
    const pads = best.run.flatMap((g) => g.pads);
    const b = { x0: Math.min(...best.run.map((g) => g.box.x0)), y0: Math.min(...best.run.map((g) => g.box.y0)), x1: Math.max(...best.run.map((g) => g.box.x1)), y1: Math.max(...best.run.map((g) => g.box.y1)) };
    const along = b.x1 - b.x0 >= b.y1 - b.y0;
    for (const g of best.run) joined.add(g);
    extra.push({
      id: best.run.map((g) => g.id).join("+"),
      side: best.run[0].side,
      x: r3((b.x0 + b.x1) / 2),
      y: r3((b.y0 + b.y1) / 2),
      rotation: along ? 0 : 90,
      pads,
      read: { pads: pads.length, length: r3(along ? b.x1 - b.x0 : b.y1 - b.y0), width: r3(along ? b.y1 - b.y0 : b.x1 - b.x0), pitch: null, ep: false, tht: true, label: `${pads.length} through-hole pins in ${best.run.length} groups: ${groupWords(best.run)}` },
      kind: "tht-grid",
      tht: true,
      box: b,
    } as Footprint);
  }
  return extra.length ? [...footprints.filter((f) => !joined.has(f)), ...extra] : footprints;
}

/** A drawn body outline is the part's own when it is no smaller than this share of the body the line describes, and no larger than its inverse: a socket's frame round a PLCC, a connector's housing. */
const OWN_BODY = 0.6;

/**
 * A part of many pins whose pins come off the copper as several groups — a through-hole socket for a PLCC (two
 * staggered rows on each of four sides), a pin grid in blocks — is one land when the silkscreen draws its body round
 * them: a closed outline by its label, of about the size of the body its line describes, that holds whole groups whose
 * pads add up to exactly the part's pin count. Only for a line that counts its pins exactly (an IC, a socket, a
 * connector) and only where no one land by the label already has that many pads.
 */
function joinInOutlines(footprints: Footprint[], sides: Record<"TOP" | "BOTTOM", SilkSide>, lines: PlaceLine[]): Footprint[] {
  const joined = new Set<Footprint>();
  const extra: Footprint[] = [];
  for (const line of lines)
    for (const ref of boardRefs(line.refDes)) {
      const w = wantOf(line, ref);
      if (!w?.exact || !w.pins || w.pins < 6) continue;
      const pins = w.pins;
      const mountOk = (f: Footprint) => (w.tht === null || f.tht === w.tht) && f.kind !== "mount-hole" && f.kind !== "fiducial";
      for (const side of ["TOP", "BOTTOM"] as const)
        for (const label of sides[side].labels) {
          if (label.text !== ref) continue;
          const box = labelBox(label);
          const onSide = (f: Footprint) => f.side === side || f.tht;
          // A land of its own by the label: nothing to join.
          if (footprints.some((f) => !joined.has(f) && onSide(f) && mountOk(f) && boxGap(box, f.box) <= REACH && f.pads.length >= pins && f.pads.length <= pins + 1)) continue;
          let best: { inside: Footprint[]; area: number; o: SilkOutline } | null = null;
          for (const o of sides[side].outlines) {
            if (!o.closed || o.round || boxGap(box, o) > REACH) continue;
            const [ow, oh] = [o.x1 - o.x0, o.y1 - o.y0];
            if (w.body) {
              const [bl, bw] = [Math.max(w.body.length, w.body.width), Math.min(w.body.length, w.body.width)];
              const [ol, os] = [Math.max(ow, oh), Math.min(ow, oh)];
              if (ol < OWN_BODY * bl || ol > bl / OWN_BODY || os < OWN_BODY * bw || os > bw / OWN_BODY) continue;
            }
            const inside = footprints.filter((f) => !joined.has(f) && onSide(f) && f.box.x0 >= o.x0 - 0.5 && f.box.y0 >= o.y0 - 0.5 && f.box.x1 <= o.x1 + 0.5 && f.box.y1 <= o.y1 + 0.5);
            if (inside.length < 2 || !inside.every(mountOk) || inside.reduce((s, f) => s + f.pads.length, 0) !== pins) continue;
            if (!best || ow * oh < best.area) best = { inside, area: ow * oh, o };
          }
          if (!best) continue;
          const run = best.inside;
          const pads = run.flatMap((g) => g.pads);
          const b = { x0: Math.min(...run.map((g) => g.box.x0)), y0: Math.min(...run.map((g) => g.box.y0)), x1: Math.max(...run.map((g) => g.box.x1)), y1: Math.max(...run.map((g) => g.box.y1)) };
          const along = b.x1 - b.x0 >= b.y1 - b.y0;
          const tht = run[0].tht;
          for (const g of run) joined.add(g);
          extra.push({
            id: run.map((g) => g.id).join("+"),
            side: tht ? "TOP" : side,
            x: r3((b.x0 + b.x1) / 2),
            y: r3((b.y0 + b.y1) / 2),
            rotation: along ? 0 : 90,
            pads,
            read: { pads: pads.length, length: r3(along ? b.x1 - b.x0 : b.y1 - b.y0), width: r3(along ? b.y1 - b.y0 : b.x1 - b.x0), pitch: null, ep: false, tht, label: tht ? `${pads.length} through-hole pins in ${run.length} groups: ${groupWords(run)}` : `${pads.length} pads in ${run.length} groups` },
            kind: tht ? "tht-grid" : "other",
            tht,
            box: b,
          } as Footprint);
        }
    }
  return extra.length ? [...footprints.filter((f) => !joined.has(f)), ...extra] : footprints;
}

/**
 * One pad as a land of its own, read as the copper reader reads any lone pad. Undefined for a pad too thin to stand
 * alone (a fine-pitch lead, under a quarter of a millimetre wide): the copper reader makes no land of one.
 */
const loneLand = (pad: CopperPad, side: "TOP" | "BOTTOM"): Footprint | undefined => findFootprints(side === "TOP" ? { top: [pad], bottom: [] } : { top: [], bottom: [pad] })[0];

/** A mark's name is printed right at its pad: no further from it than this, mm. */
const MARK_REACH = 3;
/** An outline is a pad's own when it stands no further than this from the pad all round, mm. */
const OWN_OUTLINE = 1.2;
/** The largest pad that is a fiducial, a test point or a bare pad of its own when nothing names it, mm: probe pads are 0.8 – 2.5 mm, fiducials 1 – 3 mm. */
const MARK_PAD_MAX = 3.2;

const padBox = (p: CopperPad): Box => ({ x0: p.x - p.w / 2, y0: p.y - p.h / 2, x1: p.x + p.w / 2, y1: p.y + p.h / 2 });
const isMarkName = (text: string) => TEST_POINT_NAME.test(text) || FIDUCIAL_NAME.test(text);

/**
 * Test points standing side by side at a chip's spacing: the copper alone pairs two alike lone pads into one two-pad
 * land. Where each of the two pads has a mark's own name printed at it (TP1 at one, TP2 at the other; the name's
 * nearest pad on the whole side is that pad), they are two marks and not one part.
 *
 * Only where everything says so. A test point's name also stands beside a part it probes — over each end of a sense
 * resistor, the test points themselves vias or pads on the other side. So the land stays one part when its own
 * designator is printed at it, when paste is printed on a pad (a part is soldered there), when a pad is larger than
 * a probe pad or too thin to stand alone, or when the two names are not one for each pad.
 */
function splitNamedMarks(footprints: Footprint[], sides: Record<"TOP" | "BOTTOM", SilkSide>): Footprint[] {
  const named = new Map<CopperPad, string[]>();
  const partNamed = new Set<Footprint>();
  for (const side of ["TOP", "BOTTOM"] as const) {
    const labels = sides[side].labels;
    if (!labels.some((l) => isMarkName(l.text))) continue;
    const lands = footprints.filter((f) => f.side === side || f.tht);
    for (const l of labels) {
      const mark = isMarkName(l.text);
      if (!mark && !l.designator) continue;
      const box = labelBox(l);
      let best: { f: Footprint; pad: CopperPad } | null = null;
      let gap = MARK_REACH;
      for (const f of lands) {
        if (boxGap(box, f.box) > gap) continue;
        for (const p of f.pads) {
          const d = boxGap(box, padBox(p));
          if (d < gap) [best, gap] = [{ f, pad: p }, d];
        }
      }
      if (!best) continue;
      // A mark's name names the pad it stands at; any other designator names the land it stands at.
      if (mark) named.set(best.pad, [...(named.get(best.pad) ?? []), l.text]);
      else partNamed.add(best.f);
    }
  }
  if (!named.size) return footprints;
  return footprints.flatMap((f) => {
    if (f.tht || f.pads.length !== 2 || partNamed.has(f)) return [f];
    const [a, b] = f.pads.map((p) => named.get(p) ?? []);
    if (a.length !== 1 || b.length !== 1 || a[0] === b[0]) return [f];
    if (f.pads.some((p) => p.paste === true || Math.max(p.w, p.h) > MARK_PAD_MAX)) return [f];
    const lone = f.pads.map((p) => loneLand(p, f.side));
    return lone.every((k): k is Footprint => !!k) ? lone : [f];
  });
}

/**
 * Whether the two pads of a land each stand in a drawn outline of their own — a box or a ring round the one pad that
 * does not take in the other. One of the two outlines must be the pad's own size; the other may have run into a
 * neighbour's. (A part's outline goes round both its pads; a "+" box round one pad leaves the other in no outline.)
 * Some parts are drawn so too — a box round each pad of a diode, of a power jack — so this says something only of a
 * land that no designator names, with pads of a probe pad's size and no paste on them.
 */
function boxedApart(f: Footprint, closed: SilkOutline[]): boolean {
  if (f.tht || f.pads.length !== 2 || f.pads.some((p) => p.paste === true || Math.max(p.w, p.h) > MARK_PAD_MAX)) return false;
  const [a, b] = f.pads;
  const ownSize = (o: SilkOutline, p: CopperPad) => o.x1 - o.x0 <= p.w + 2 * OWN_OUTLINE && o.y1 - o.y0 <= p.h + 2 * OWN_OUTLINE;
  const round = (p: CopperPad, q: CopperPad) => closed.filter((o) => enclosedBy(o, p.x, p.y) && !enclosedBy(o, q.x, q.y));
  const [ra, rb] = [round(a, b), round(b, a)];
  return ra.length > 0 && rb.length > 0 && (ra.some((o) => ownSize(o, a)) || rb.some((o) => ownSize(o, b)));
}

export function placeFromSilk(input: PlaceInput): PlaceResult {
  const sides = { TOP: input.top ?? { labels: [], outlines: [] }, BOTTOM: input.bottom ?? { labels: [], outlines: [] } };
  // A slipped line is tied by its own words where the run it slipped in says which they are (`ownWords`), else by
  // its part number and package alone.
  const notOwn = ownWords(input.lines ?? []);
  const asWorded = (input.lines ?? []).map((l) => (notOwn.has(l) ? { ...l, description: notOwn.get(l) ?? null } : l));
  const footprints = splitNamedMarks(joinInOutlines(joinPinGroups(input.footprints, [...sides.TOP.labels, ...sides.BOTTOM.labels], asWorded), sides, asWorded), sides);
  const hull = {
    TOP: footprints.map((f) => (f.side === "TOP" ? hullOf(f, sides.TOP.outlines) : null)),
    BOTTOM: footprints.map((f) => (f.side === "BOTTOM" || f.tht ? hullOf(f, sides.BOTTOM.outlines) : null)),
  };

  // The BoM by designator. A designator listed twice keeps its first line.
  const lineOf = new Map<string, PlaceLine>();
  for (const l of input.lines ?? []) for (const ref of boardRefs(l.refDes)) if (!lineOf.has(ref)) lineOf.set(ref, l);
  const withBom = lineOf.size > 0;
  // Lines whose words are not their own (`wordsOfAnother`): tied by their part number, package column and letters, as
  // if the description were blank, and reported — the board is what is built, the BoM is what needs correcting.
  const offBom = new Set<string>();
  const wordsOf = (line: PlaceLine | undefined) => (line && notOwn.has(line) ? notOwn.get(line) : line?.description) ?? null;
  const wants = new Map<PlaceLine, Want | null>();
  /** What a slipped line's printed words (another line's) say the part is. */
  const said = new Map<PlaceLine, Want>();
  const wantFor = (ref: string) => {
    const line = lineOf.get(ref);
    if (!line) return null;
    if (!wants.has(line)) {
      const own = wantOf(line, ref);
      if (notOwn.has(line)) {
        if (own) said.set(line, own);
        wants.set(line, wantOf({ ...line, description: wordsOf(line) }, ref));
      } else wants.set(line, own);
    }
    if (notOwn.has(line)) offBom.add(ref);
    return wants.get(line) ?? null;
  };
  // The BoM's own way of naming parts: the letters its designators start with, and whether a letter follows the
  // number ("X1A"). A board is lettered by one convention; a name printed in it that the BoM does not list (V9 on a
  // board whose diodes are V1 … V40, X3B beside X3A) is a part of this board too — not fitted, or left out.
  const formOf = (ref: string) => {
    const m = ref.match(/^([A-Z]{1,3})\d{1,4}([A-Z])?$/);
    return m ? `${m[1]}#${m[2] ? "A" : ""}` : null;
  };
  const bomForms = new Set([...lineOf.keys()].map(formOf).filter((v): v is string => !!v));
  const bomWay = (text: string) => withBom && bomForms.has(formOf(text) ?? "");
  // What kind of part each of the BoM's letters names here, where all its lines with those letters agree.
  const kindOfLetters = new Map<string, CfType | null>();
  for (const [ref, line] of lineOf) {
    const letters = ref.match(/^[A-Z]+/)?.[0];
    if (!letters) continue;
    const kind = inferType(ref, line.pkg ?? "", wordsOf(line) ?? "") as CfType;
    kindOfLetters.set(letters, kindOfLetters.has(letters) && kindOfLetters.get(letters) !== kind ? null : kind);
  }
  const kindFor = (ref: string) => {
    const line = lineOf.get(ref);
    if (!line && withBom) {
      const known = kindOfLetters.get(ref.match(/^[A-Z]+/)?.[0] ?? "");
      if (known) return known;
    }
    return inferType(ref, line?.pkg ?? "", wordsOf(line) ?? "");
  };

  // A designator the board spells with a look-alike character: the BoM's DO1 printed D01. Only for a BoM designator
  // printed nowhere as written, and lettering that is no BoM designator itself.
  const printedAs = new Map<string, string>();
  // The BoM's numbering, which a name the board prints and the BoM does not list is held against: whether any BoM
  // designator is numbered 0 or written with a leading zero, and the highest number it gives each prefix.
  const numbering = { zero: false, leading: false, top: new Map<string, number>() };
  for (const ref of lineOf.keys()) {
    const m = ref.match(NUMBERED);
    if (!m) continue;
    if (/^0+$/.test(m[2])) numbering.zero = true;
    else if (m[2].startsWith("0")) numbering.leading = true;
    numbering.top.set(m[1], Math.max(numbering.top.get(m[1]) ?? 0, Number(m[2])));
  }
  const printedNames = new Set((["TOP", "BOTTOM"] as const).flatMap((side) => sides[side].labels.filter((l) => l.designator).map((l) => l.text)));
  /**
   * A printed name the BoM's own numbering rules out as one of its parts: numbered 0 ("R0", a word "LO" read as L0)
   * or written with a leading zero ("TP03") where no BoM designator is; or a number of more digits than the BoM gives
   * its letter, past twice its highest, with no printed name of that letter numbered near it ("U181" where the BoM's
   * U stop at U18) — a pin or net name, or a name with a mark run on. A block of names numbered apart
   * (R101 … R110 beside R1 … R45) is a sheet of the design, and stays.
   */
  const outsideNumbering = (text: string) => {
    if (!withBom || lineOf.has(text)) return false;
    const m = text.match(NUMBERED);
    if (!m) return false;
    if (/^0+$/.test(m[2])) return !numbering.zero;
    if (m[2].startsWith("0")) return !numbering.leading;
    const top = numbering.top.get(m[1]);
    if (top === undefined || top < 5 || m[2].length <= String(top).length || Number(m[2]) <= 2 * top) return false;
    const n = Number(m[2]);
    return ![...printedNames].some((t) => {
      const o = t.match(NUMBERED);
      return !!o && t !== text && o[1] === m[1] && Math.abs(Number(o[2]) - n) <= 10;
    });
  };
  if (withBom) {
    const byLook = new Map<string, string[]>();
    for (const ref of lineOf.keys()) if (!printedNames.has(ref)) byLook.set(lookAlike(ref), [...(byLook.get(lookAlike(ref)) ?? []), ref]);
    for (const text of printedNames) {
      const refs = lineOf.has(text) ? undefined : byLook.get(lookAlike(text));
      if (refs?.length === 1) printedAs.set(text, refs[0]);
    }
  }
  // A pin-1 mark printed just after a name runs on into it ("U18" and a "1" read as "U181"): a name the BoM's
  // numbering rules out, that is a BoM designator printed nowhere with its last "1" taken off, is that designator.
  const runOn = new Map<string, string>();
  for (const text of printedNames) {
    const shorter = text.match(/^([A-Z]+\d+)1$/)?.[1];
    if (shorter && !printedAs.has(text) && lineOf.has(shorter) && !printedNames.has(shorter) && outsideNumbering(text)) runOn.set(text, shorter);
  }
  const refOf = (text: string) => printedAs.get(text) ?? runOn.get(text) ?? text;
  const rowOf = (label: SilkLabel, side: "TOP" | "BOTTOM", kind: (ref: string) => CfType = kindFor): Row => ({ label, side, ref: refOf(label.text), want: wantFor(refOf(label.text)), kind: kind(refOf(label.text)), box: labelBox(label) });
  // Names in a block pointed at their parts by a leader arrow are tied by the arrow (`leaderBlocks`), not by nearness.
  const blocks = withBom ? leaderBlocks(sides, (l) => (l.designator || bomWay(l.text)) && lineOf.has(refOf(l.text))) : [];
  const pointed = new Set(blocks.flatMap((b) => b.labels));
  const rowsOf = (keep: (text: string) => boolean, kind: (ref: string) => CfType = kindFor): Row[] =>
    (["TOP", "BOTTOM"] as const).flatMap((side) => sides[side].labels.filter((l) => !pointed.has(l) && (l.designator || bomWay(l.text)) && keep(refOf(l.text))).map((label) => rowOf(label, side, kind)));
  const startsLikeOne = (text: string) => PREFIXES.has(text.match(DESIGNATOR)?.[1] ?? "") || bomWay(text);

  // A designator printed twice (once by the part, once in a table or a pin list) is the part where it ties best.
  const best = (ties: Tie[]) => {
    const byRef = new Map<string, Tie>();
    for (const t of ties) {
      const had = byRef.get(t.row.ref);
      if (!had || t.cost < had.cost) byRef.set(t.row.ref, t);
    }
    return [...byRef.values()];
  };
  const taken = new Set<Footprint>();
  const own = best(tie(rowsOf((t) => (withBom ? lineOf.has(t) : startsLikeOne(t))), footprints, hull, taken));
  for (const t of own) taken.add(t.f);
  // Then each block of names a leader arrow points from takes the free lands ahead of the arrow's tip, in the block's
  // own arrangement. (Before the names printed by their own parts, it took lands they hold: measured worse.) A block
  // that cannot be laid out so is tied by nearness after all.
  if (blocks.length) {
    const tied = new Set(own.map((t) => t.row.ref));
    const leftover: Row[] = [];
    for (const b of blocks) {
      const rows = b.labels.map((l) => rowOf(l, b.side)).filter((r) => !tied.has(r.ref));
      const got = pointedTies(rows, b.arrow, b.side, footprints, taken);
      if (!got) {
        leftover.push(...rows);
        continue;
      }
      for (const t of got) {
        own.push(t);
        taken.add(t.f);
        tied.add(t.row.ref);
      }
    }
    for (const t of best(tie(leftover.filter((r) => !tied.has(r.ref)), footprints, hull, taken))) {
      own.push(t);
      taken.add(t.f);
    }
  }
  // Then what else is lettered, on the footprints still free. With a BoM these are designators it does not list.
  // Without one they are letters no designator usually starts with ("RC13"): they name a footprint that is left for
  // them, and never make a part of a lone pad — most such lettering is pin and net names.
  // A name the BoM's own numbering rules out ("R0", "TP03") is lettering, not a part the BoM forgot: it takes no land.
  const others = best(tie(rowsOf((t) => !lineOf.has(t) && (withBom ? startsLikeOne(t) && !outsideNumbering(t) : !startsLikeOne(t)), withBom ? kindFor : () => "other"), footprints, hull, taken));
  for (const t of others) taken.add(t.f);

  const labelBoxes = { TOP: sides.TOP.labels.map((l) => grow(labelBox(l), 0.2)), BOTTOM: sides.BOTTOM.labels.map((l) => grow(labelBox(l), 0.2)) };
  const marksOf = (side: "TOP" | "BOTTOM") => (sides[side].marks ?? []).filter((m) => !labelBoxes[side].some((b) => inside(b, m.x, m.y)));
  const marks = { TOP: marksOf("TOP"), BOTTOM: marksOf("BOTTOM") };

  // The body a designator's part has: what its BoM line describes; on a board read alone, what its letters and its
  // land say between them (a C on two long thin pads is an aluminium can, and has a "+").
  const bodyAt = (ref: string, f: Footprint) => {
    const body = withBom ? (wantFor(ref)?.body ?? null) : bodyOnLand(ref, { label: f.read.label, length: f.read.length, width: f.read.width, pads: f.pads.length, drill: drillOf(f) });
    // An axial part's pins stand where this land's holes are, whatever spacing its family usually has; so do a
    // terminal block's when the land has two holes a pole.
    return body ? pinsToCopper(body, f.read) : null;
  };
  // A diode symbol is drawn beside its diode, often in the gap to the next part: it is the nearest diode's, and
  // nobody's when two are about as near.
  const owner = new Map<SilkMark, Footprint>();
  for (const side of ["TOP", "BOTTOM"] as const) {
    const diodes = [...own, ...others].filter((t) => (t.f.tht ? t.row.side : t.f.side) === side && t.f.pads.length === 2).filter((t) => {
      const body = bodyAt(t.row.ref, t.f);
      return body ? (body.kind === "molded" && !body.shape) || !!body.band : ["diode", "led"].includes(kindFor(t.row.ref));
    });
    for (const m of marks[side]) {
      if (m.kind !== "cathode") continue;
      const point = { x0: m.x, y0: m.y, x1: m.x, y1: m.y };
      // On the line through the diode's two pads, within 3 mm of them.
      const by = diodes
        .filter((t) => Math.abs(t.f.rotation === 0 ? m.y - t.f.y : m.x - t.f.x) <= (t.f.rotation === 0 ? t.f.box.y1 - t.f.box.y0 : t.f.box.x1 - t.f.box.x0) / 2 + 0.6)
        .map((t) => ({ f: t.f, gap: boxGap(point, t.f.box) }))
        .filter((c) => c.gap <= 3)
        .sort((a, b) => a.gap - b.gap);
      if (by.length && (by.length === 1 || by[1].gap - by[0].gap >= 0.5)) owner.set(m, by[0].f);
    }
  }

  const bodies = new Map<SilkPlacement, BodySpec | null>();
  const place = (ref: string, f: Footprint, side: "TOP" | "BOTTOM", how: SilkPlacement["how"], confidence: number): SilkPlacement => {
    const body = bodyAt(ref, f);
    const turn = turnOf(f, side, body, kindFor(ref), marks[side].filter((m) => m.kind !== "cathode" || owner.get(m) === f));
    const p: SilkPlacement = {
      refDes: ref,
      x: f.x,
      y: f.y,
      rotation: ((turn.rotation % 360) + 360) % 360,
      side,
      copper: f.read.label,
      pads: f.pads.length,
      length: f.read.length,
      width: f.read.width,
      tht: f.tht,
      drill: f.tht ? drillOf(f) : null,
      kind: f.kind,
      how,
      turn: turn.by,
      confidence: Math.round(clamp01(confidence) * 100) / 100,
      dnp: lineOf.get(ref)?.dnp ?? false,
      footprintId: f.id,
    };
    if (f.tht && f.pads.length >= 6 && HOUSING_LAND.test(f.read.label) && kindFor(ref) === "connector")
      p.pins = f.pads.map((q) => [r3(q.x), r3(q.y), r3(Math.max(q.w, q.h)), r3(q.hole)]);
    // A two-lead part on holes set at an angle (a fuse or a varistor turned to fit) lies along them, not along an axis.
    const slant = slantOf(f);
    if (slant !== null) {
      // Of the two ways along the holes, the one nearer what was worked out (the + end, the band end).
      const along = [slant, (slant + 180) % 360];
      const off = (a: number) => Math.min(Math.abs(a - p.rotation), 360 - Math.abs(a - p.rotation));
      p.rotation = Math.round((off(along[0]) <= off(along[1]) ? along[0] : along[1]) * 10) / 10;
    }
    // Its own pins on the land's pads: a part whose pins do not all stand on copper where the land's middle puts
    // them is moved to where they do (an axial resistor on the pair of holes its lead spacing fits), or turned
    // half a turn when only that seats it.
    const seated = body ? seatByPins(f, side, body, p.rotation) : null;
    if (seated) {
      p.x = seated.x;
      p.y = seated.y;
      if (seated.rotation !== p.rotation) {
        p.rotation = seated.rotation;
        p.turn = "pads";
      }
    }
    bodies.set(p, body);
    return p;
  };
  const sure = (t: Tie) => t.row.label.confidence * (1 - 0.4 * t.fit) * (1 - 0.4 * Math.min(1, t.gap / REACH));
  // A board read on its own: a lettered lone pad is a test point, not a part to buy and place.
  const placements = (withBom ? own : [...own, ...others].filter((t) => !notAPart(t.f))).map((t) => place(t.row.ref, t.f, t.f.tht ? t.row.side : t.f.side, "label", sure(t)));

  // A mark's land: one exposed pad with no paste on it. A fiducial has nothing through it either (a camera finds it
  // by its bare copper); a test point may be drilled — a loop or a pin to clip a probe on — and is one only by name.
  const lonePad = (f: Footprint) => (f.kind === "single" || f.kind === "fiducial") && f.pads.length === 1 && f.pads[0].paste !== true;
  const isMark = (f: Footprint) => lonePad(f) && !f.tht;
  const markName = (ref: string): "fiducial" | "test-point" | null => (FIDUCIAL_NAME.test(ref) ? "fiducial" : TEST_POINT_NAME.test(ref) ? "test-point" : null);
  const isNamedMark = (t: Tie) => {
    const kind = markName(t.row.ref);
    return kind === "test-point" ? lonePad(t.f) : kind === "fiducial" ? isMark(t.f) : false;
  };

  const report: PlaceReport = { missing: [], extra: [], unlettered: [], mismatches: [], unchecked: [] };
  if (withBom) {
    // Designators whose label was not read. One takes a footprint only when the footprints still free that fit its
    // line are exactly as many as the line still needs and no other line could want them: then it does not matter
    // which of the line's designators goes where — they are the same part.
    const placed = new Set(placements.map((p) => p.refDes));
    const open = new Map<PlaceLine, string[]>();
    for (const [ref, line] of lineOf) if (!placed.has(ref)) open.set(line, [...(open.get(line) ?? []), ref]);
    const free = footprints.filter((f) => !taken.has(f) && !notAPart(f));
    const fitting = new Map<PlaceLine, Footprint[]>();
    for (const [line, refs] of open) {
      const want = wantFor(refs[0]);
      fitting.set(line, want ? free.filter((f) => (misfit(want, "other", refs[0], f) ?? 1) <= 0.25) : []);
    }
    const claims = new Map<Footprint, number>();
    for (const list of fitting.values()) for (const f of list) claims.set(f, (claims.get(f) ?? 0) + 1);
    for (const [line, refs] of open) {
      const list = fitting.get(line) ?? [];
      if (list.length !== refs.length || list.some((f) => claims.get(f) !== 1)) continue;
      [...refs].sort(natural).forEach((ref, i) => {
        placements.push(place(ref, list[i], list[i].side, "fit", 0.4));
        taken.add(list[i]);
        placed.add(ref);
      });
    }
    report.missing = [...lineOf.keys()].filter((ref) => !placed.has(ref)).sort(natural);
    // A fiducial or a test point by name, at a lone pad, is no part the BoM forgot: it is listed with the marks.
    report.extra = others
      .filter((t) => !isNamedMark(t))
      .map((t) => ({ refDes: t.row.ref, x: t.f.x, y: t.f.y, side: t.f.tht ? t.row.side : t.f.side, copper: t.f.read.label }))
      .sort((a, b) => natural(a.refDes, b.refDes));
    const byId = new Map(footprints.map((f) => [f.id, f]));
    for (const p of placements) {
      const want = wantFor(p.refDes);
      const f = byId.get(p.footprintId)!;
      const line = lineOf.get(p.refDes);
      // A slipped line's printed words are reported where they say another land than the part stands on (an SO16's
      // words at a 14-lead land); words that tell of the same package (a run of 0805 resistors a row out of step)
      // leave the land as it is — their values are the line checks' to report.
      if (offBom.has(p.refDes) && line && said.has(line) && disagrees(said.get(line)!, f)) report.mismatches.push({ refDes: p.refDes, bom: `${said.get(line)!.says} (the description is another line's)`, copper: p.copper });
      else if (!want) report.unchecked.push(p.refDes);
      else if (disagrees(want, f)) report.mismatches.push({ refDes: p.refDes, bom: want.says, copper: p.copper });
    }
    report.mismatches.sort((a, b) => natural(a.refDes, b.refDes));
    report.unchecked.sort(natural);
  }
  const left = footprints.filter((f) => !taken.has(f) && !notAPart(f));
  report.unlettered = left.map((f) => ({ id: f.id, x: f.x, y: f.y, side: f.side, copper: f.read.label, kind: f.kind }));

  // The marks: lone exposed pads with no paste on them, each said to be only what something on the board says it is.
  //  - A fiducial's or a test point's name printed at it: that. (A name the BoM lists is a placement already.)
  //  - No name, a small round pad standing clear of everything (the copper reader's own rule): a fiducial.
  //  - No name, and the board draws the pad as an item of its own — a box or a ring round this one pad: a bare pad.
  //    It is on the board; nothing says it is probed, so it is not called a test point.
  // Any other lone pad is counted and no more (`lonePads`): half of a land the copper could not group, a jumper pad,
  // a contact — and one with another part's name printed at it (W1, BT1) is that part's, not a mark. A larger lone pad
  // is a part's (a tab, a shield's land).
  const boardMarks: BoardMark[] = [];
  const markAt = (f: Footprint, side: "TOP" | "BOTTOM", kind: BoardMark["kind"], refDes: string | null): BoardMark => ({ refDes: refDes ?? "", kind, x: f.x, y: f.y, side, copper: f.read.label, how: refDes ? "label" : "unlettered", footprintId: f.id });
  const marked = new Set<Footprint>();
  for (const t of withBom ? others : [...own, ...others]) {
    if (!isNamedMark(t)) continue;
    // A drilled pad is on both sides: it is probed from the side its name is printed on.
    boardMarks.push(markAt(t.f, t.f.tht ? t.row.side : t.f.side, markName(t.row.ref)!, t.row.ref));
    marked.add(t.f);
  }
  const closed = { TOP: sides.TOP.outlines.filter((o) => o.closed), BOTTOM: sides.BOTTOM.outlines.filter((o) => o.closed) };
  const padsOn = { TOP: footprints.filter((f) => f.side === "TOP" || f.tht).flatMap((f) => f.pads), BOTTOM: footprints.filter((f) => f.side === "BOTTOM" || f.tht).flatMap((f) => f.pads) };
  /** A drawn outline of the pad's own size goes round this pad and round no other. */
  const drawnAlone = (p: CopperPad, side: "TOP" | "BOTTOM") =>
    closed[side].some((o) => o.x1 - o.x0 <= p.w + 2 * OWN_OUTLINE && o.y1 - o.y0 <= p.h + 2 * OWN_OUTLINE && enclosedBy(o, p.x, p.y) && !padsOn[side].some((q) => q !== p && enclosedBy(o, q.x, q.y)));
  /**
   * Another part's designator is printed at the land — a name that found no land of its own (a wire pad's W1, a
   * battery contact's BT1: no part's name is tied to a lone pad), nearer to this land than to any other and within a
   * mark's reach.
   */
  const tiedLabels = new Set([...own, ...others].map((t) => t.row.label));
  const otherwiseNamed = new Set<Footprint>();
  for (const side of ["TOP", "BOTTOM"] as const)
    for (const l of sides[side].labels) {
      if (!l.designator || isMarkName(l.text) || tiedLabels.has(l)) continue;
      const box = labelBox(l);
      let best: Footprint | null = null;
      let gap = MARK_REACH;
      for (const f of footprints) {
        if (f.side !== side && !f.tht) continue;
        const d = boxGap(box, f.box);
        if (d < gap) [best, gap] = [f, d];
      }
      if (best) otherwiseNamed.add(best);
    }
  let lonePads = 0;
  for (const f of footprints) {
    if (taken.has(f) || marked.has(f) || !isMark(f) || Math.max(f.pads[0].w, f.pads[0].h) > MARK_PAD_MAX || otherwiseNamed.has(f)) continue;
    if (f.kind === "fiducial") boardMarks.push(markAt(f, f.side, "fiducial", null));
    else if (drawnAlone(f.pads[0], f.side)) boardMarks.push(markAt(f, f.side, "pad", null));
    else lonePads++;
  }
  // On a board read on its own, a land nobody named is no part to fit where the board says so: each of its two pads
  // stands in a drawn box or ring of its own (two bare pads), or the stencil leaves all its pads bare (the paste
  // layer is on file and has paste elsewhere) — pads of a probe pad's size, not the fine leads of a connector nobody
  // named, which stay the land they are.
  const padSized = (f: Footprint) => f.pads.every((p) => Math.max(p.w, p.h) <= MARK_PAD_MAX && !!loneLand(p, f.side));
  const bare = withBom ? new Set<Footprint>() : new Set(left.filter((f) => !f.tht && (f.pads.every((p) => p.paste === false) || boxedApart(f, closed[f.side])) && padSized(f)));
  for (const f of bare) {
    const boxed = boxedApart(f, closed[f.side]);
    for (const p of f.pads) {
      if (boxed || drawnAlone(p, f.side)) boardMarks.push(markAt(loneLand(p, f.side)!, f.side, "pad", null));
      else lonePads++;
    }
  }
  // A name made up here is written as no designator is — the number in brackets — so it can meet none: not one the
  // board prints and the reader missed, not one a BoM lists. Fiducials go on after the highest number the board (or
  // the BoM) uses for one, so "FID(3)" reads as the third; bare pads have a run of their own.
  const numbered = { fiducial: 0, "test-point": 0, pad: 0 };
  const count = (text: string) => {
    const kind = markName(text);
    if (kind) numbered[kind] = Math.max(numbered[kind], Number(text.match(/\d+$/)![0]));
  };
  for (const side of ["TOP", "BOTTOM"] as const) for (const l of sides[side].labels) count(l.text);
  for (const ref of lineOf.keys()) count(ref);
  const byPlace = (a: { side: string; x: number; y: number }, b: { side: string; x: number; y: number }) => (a.side === b.side ? b.y - a.y || a.x - b.x : a.side === "TOP" ? -1 : 1);
  for (const m of boardMarks.filter((k) => k.how === "unlettered").sort(byPlace)) m.refDes = madeUpMarkName(m.kind, ++numbered[m.kind]);
  // In the order of their names, a made-up one after the printed ones of its number: FID1, FID2, FID(3).
  const plain = (m: BoardMark) => m.refDes.replace(/[()]/g, "");
  boardMarks.sort((a, b) => natural(plain(a), plain(b)) || Number(a.how === "unlettered") - Number(b.how === "unlettered"));

  if (!withBom) {
    // Numbered top-left to bottom-right, after the highest number the silkscreen already uses for the prefix.
    const next = new Map<string, number>();
    for (const p of placements) {
      const m = p.refDes.match(DESIGNATOR);
      if (m) next.set(m[1], Math.max(next.get(m[1]) ?? 0, Number(m[2])));
    }
    for (const f of left.filter((k) => !bare.has(k)).sort(byPlace)) {
      const round = [...sides.TOP.outlines, ...sides.BOTTOM.outlines].some((o) => o.round && o.x1 - o.x0 <= 40 && enclosedBy(o, f.x, f.y));
      const prefix = runningPrefix(f, round);
      const n = (next.get(prefix) ?? 0) + 1;
      next.set(prefix, n);
      placements.push(place(`${prefix}${n}`, f, f.side, "unlettered", 0.3));
    }
  }

  // A standing power part turns its tab to the heatsink it is bolted to, and the heatsink its flat to the part.
  const standing = placements.filter((p) => bodies.get(p)?.shape === "to220");
  const sinks = placements.filter((p) => bodies.get(p)?.shape === "heatsink");
  const nearest = (p: SilkPlacement, list: SilkPlacement[]) => {
    // Across the part's own row of pins: that is where a tab or a flat faces.
    const off = (q: SilkPlacement) => (p.rotation % 180 === 0 ? [Math.abs(q.x - p.x), q.y - p.y] : [Math.abs(q.y - p.y), q.x - p.x]);
    const reach = (q: SilkPlacement) => Math.max(bodies.get(q)!.length, bodies.get(p)!.length) / 2 + 2;
    return list.filter((q) => q.side === p.side && off(q)[0] <= reach(q) && Math.abs(off(q)[1]) <= 12 && Math.abs(off(q)[1]) > 0.5).sort((a, b) => Math.abs(off(a)[1]) - Math.abs(off(b)[1]))[0];
  };
  const face = (p: SilkPlacement, q: SilkPlacement, dir: readonly [number, number]) => {
    const [tx, ty] = p.rotation % 180 === 0 ? [0, q.y - p.y] : [q.x - p.x, 0];
    const base = p.rotation % 180;
    p.rotation = turnTo(p.side, [base, base + 180], dir, tx, ty);
    p.turn = "neighbour";
  };
  for (const p of standing) {
    const sink = nearest(p, sinks);
    if (sink) face(p, sink, TAB);
  }
  for (const p of sinks) {
    const part = nearest(p, standing);
    if (part) face(p, part, HEATSINK_FLAT);
  }

  placements.sort((a, b) => natural(a.refDes, b.refDes));
  const placedRefs = new Set(placements.map((p) => p.refDes));
  const respelt = [...printedAs].filter(([, ref]) => placedRefs.has(ref)).map(([printed, refDes]) => ({ refDes, printed }));
  if (respelt.length) report.respelt = respelt.sort((a, b) => natural(a.refDes, b.refDes));
  return { placements, report, marks: boardMarks, lonePads };
}

type Layer = { type: string; side: string; svg: string };

/**
 * The same from a board's stored layer drawings (outer copper, solder mask, drill and silkscreen of both sides):
 * reads the silkscreen with the BoM's designators as what it is expected to say, finds the footprints with the
 * drawn outlines as hints, and places.
 */
/**
 * The steps of reading a board from its layer drawings, each kept: the lettering and outlines of both silkscreens,
 * the footprints the copper was grouped into, and the placing. `placeFromLayers` gives the result alone; the tools
 * that draw or score a reading (scripts/placement-picture.ts, scripts/board-sweep.ts) need the steps, and take them
 * from here so that what they show is what the application does.
 */
export function readBoardOnSilk(layers: Layer[] | null | undefined, lines?: PlaceLine[] | null): { footprints: Footprint[]; top: SilkSide; bottom: SilkSide; result: PlaceResult } {
  const svg = (side: string) => layers?.find((l) => l.type === "silkscreen" && l.side === side)?.svg;
  const lexicon = [...new Set((lines ?? []).flatMap((l) => boardRefs(l.refDes)))];
  // A bottom legend is drawn as seen through the board, mirrored; one drawn to be read from above is read so.
  const open = (side: "top" | "bottom") => {
    const drawing = svg(side);
    return drawing ? { drawing, ...openSilk(drawing, { lexicon, usual: side === "bottom" }) } : null;
  };
  // Both legends are opened before either is settled: how the board writes a 1 is told from the two together, and
  // no name is made on the bottom that the top already says.
  const [a, b] = [open("top"), open("bottom")];
  const side = (own: typeof a, other: typeof a, said?: string[]): SilkSide =>
    own ? { ...own.finish({ others: other ? [other.evidence] : [], said }), marks: silkMarks(strokesFromSvg(own.drawing)) } : { labels: [], outlines: [], marks: [] };
  const top = side(a, b);
  const bottom = side(b, a, top.labels.map((l) => l.text));
  // A part's outline holds at most its own designator; a frame round a group of parts holds several.
  const partOutlines = (s: SilkSide) =>
    s.outlines.filter((o) => s.labels.filter((l) => l.designator && enclosedBy(o, l.x, l.y)).length <= 1);
  const footprints = findFootprints(copperPads(layers), { outlines: { top: partOutlines(top), bottom: partOutlines(bottom) } });
  return { footprints, top, bottom, result: placeFromSilk({ footprints, top, bottom, lines }) };
}

export function placeFromLayers(layers: Layer[] | null | undefined, lines?: PlaceLine[] | null): PlaceResult & { footprints: number; labels: number } {
  const { footprints, top, bottom, result } = readBoardOnSilk(layers, lines);
  return { ...result, footprints: footprints.length, labels: [...top.labels, ...bottom.labels].filter((l) => l.designator).length };
}

// ───────────────────────────── As parts found on a board (quick looks) ─────────────────────────────

/** A footprint's name the way the rest of the app reads footprints: headers and leaded parts by their usual names. */
function foundPackage(p: SilkPlacement, kind: CfType): string {
  if (!p.tht) return p.copper;
  const terminal = kind === "connector" ? terminalLand(p.copper, p.drill) : null;
  if (terminal) return `${terminal.ways}-way terminal block, ${terminal.pitch} mm`;
  const pitch = p.copper.match(/, (\d+(?:\.\d+)?) mm/)?.[1];
  const grid = p.copper.match(/^(\d+)×(\d+) through-hole/);
  if (!grid) return /^DIP/.test(p.copper) ? p.copper : `${p.pads}-pin through-hole${pitch ? `, ${pitch} mm` : ""}`;
  const [rows, cols] = [Number(grid[1]), Number(grid[2])];
  // Two leads: a radial can or an axial part when the letters say so; anything else is named by its pins.
  // An axial part's holes are as far apart as its leads are bent: up to 30 mm for a power resistor.
  if (rows === 1 && cols === 2 && pitch && Number(pitch) <= 30 && (kind === "resistor" || kind === "diode" || kind === "inductor" || kind === "fuse")) return `Axial, ${pitch} mm lead pitch`;
  if (rows === 1 && cols === 2 && pitch && Number(pitch) <= 12.7 && kind === "capacitor") return `Radial, ${pitch} mm lead pitch`;
  if (rows === 1 && cols === 2 && kind !== "connector") return `2-pin through-hole${pitch ? `, ${pitch} mm` : ""}`;
  if (rows === 1 && cols === 3 && kind === "transistor") return "TO-92 / TO-220 (3 leads)";
  return `Header ${rows}x${cols}${pitch ? `, ${pitch} mm` : ""}`;
}

/** Standard aluminium can diameters, mm. */
const CAN_DIAMETERS = [4, 5, 6.3, 8, 10, 12.5, 16, 18];

/**
 * What a lettered part on a land no package name fits most likely is, in the words a BoM line would use, so the
 * body table (src/knowledge/part-bodies.ts) can draw it: a capacitor on two long thin pads is an SMD aluminium can,
 * an inductor on two large pads a shielded power inductor, a crystal on two long pads an HC-49 lying flat.
 * Null: the land's name says enough, or nothing can be said.
 */
export function landWords(f: Pick<FoundPart, "kind" | "package" | "pads" | "tht" | "w" | "d"> & { drill?: number | null }): { description: string; pkg: string } | null {
  if (f.tht) {
    // A connector on a screw terminal's land (named so by the quick look, or read off the copper with its drills).
    if (f.kind !== "connector") return null;
    const named = f.package.match(/^(\d+)-way terminal block, (\d+(?:\.\d+)?) mm$/);
    const t = named ? { ways: Number(named[1]), pitch: Number(named[2]) } : terminalLand(f.package, f.drill);
    return t ? { description: `TERMINAL BLOCK ${t.ways} POS ${t.pitch}MM`, pkg: "" } : null;
  }
  if (f.pads !== 2 || !/^2 pads /.test(f.package)) return null;
  const long = Math.max(f.w, f.d);
  if (f.kind === "capacitor" && long >= 5) {
    // The pads reach past the base on both sides: the can is about 0.7 of the land.
    const dia = [...CAN_DIAMETERS].reverse().find((d) => d <= long * 0.72) ?? 4;
    return { description: "CAP ALUM SMD", pkg: `DIA ${dia}` };
  }
  if (f.kind === "inductor" && long >= 4) {
    const side = Math.round(long * 9) / 10;
    return { description: `INDUCTOR POWER SMD ${side}X${side}`, pkg: "" };
  }
  if (f.kind === "crystal" && long >= 9) return { description: "CRYSTAL HC-49 SMD", pkg: "" };
  return null;
}

/**
 * The same for a placement stored with what its pads are, when its BoM line says nothing a body could be read from
 * (a BoM made from a quick look: "value and part number are not in the Gerbers"). The quick look draws a C on two
 * long thin pads as a can; the BoM made from it must not turn the can into a chip. Null: nothing can be said.
 */
export function bodyOnLand(refDes: string, copper: { label: string; length: number | null; width: number | null; pads: number | null; drill?: number | null }): BodySpec | null {
  const kind = inferType(refDes, "", "");
  const land = landWords({ kind, package: copper.label, pads: copper.pads ?? 0, tht: /through-hole|^DIP-/.test(copper.label), w: copper.length ?? 0, d: copper.width ?? 0, drill: copper.drill });
  if (land) return bodyForLine({ refDes, description: land.description, pkg: land.pkg });
  return kind === "connector" ? housingOnPins(copper) : null;
}

/**
 * A connector nothing describes, on a field of drilled pins that is no plain row or grid (pin groups of different
 * pitch joined into one land, an odd pattern): a housing over its pins, a little plastic round the field, as tall as
 * such connectors usually are. The maker's own body comes first wherever it is known; this is what the copper alone
 * can say, and it says so in the 3D view by its plain shape.
 */
/** A drilled land that is no plain row or grid: pin groups joined into one, or a pattern nothing names. */
const HOUSING_LAND = /^\d+ through-hole (?:pins in \d+ groups\b.*|pads)$/;

function housingOnPins(copper: { label: string; length: number | null; width: number | null; pads: number | null }): BodySpec | null {
  const [l, w, pads] = [copper.length ?? 0, copper.width ?? 0, copper.pads ?? 0];
  if (pads < 6 || !(l > 0) || !(w > 0) || !HOUSING_LAND.test(copper.label)) return null;
  const [long, short] = [Math.max(l, w) + 2.5, Math.min(l, w) + 2.5];
  return { kind: "connector", shape: "housing", length: Math.round(long * 100) / 100, width: Math.round(short * 100) / 100, height: Math.round(Math.max(4, Math.min(13, short * 0.6)) * 100) / 100, color: "#1c1c1f", pins: pads, pitch: 2.54 };
}

/** `marks`: the board's fiducials, test points and bare pads, beside its parts — they are on the board and no BoM line is owed for them. */
export type FoundOnBoard = FoundParts & { marks: FoundMark[] };

const MARK_WORDS: Record<BoardMark["kind"], [string, string]> = { fiducial: ["fiducial", "fiducials"], "test-point": ["test point", "test points"], pad: ["bare pad", "bare pads"] };
const listed = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * What a reading says of the board's marks, for a person: each kind's count, the names the board prints, and how
 * many carry no name. A made-up name is not shown as if the board printed it.
 */
export function marksNote(marks: Pick<FoundMark, "ref" | "kind" | "named">[], lonePads = 0): string[] {
  const said = (["fiducial", "test-point", "pad"] as const).flatMap((kind) => {
    const of = marks.filter((m) => m.kind === kind);
    if (!of.length) return [];
    const printed = of.filter((m) => m.named).map((m) => m.ref);
    const unnamed = of.length - printed.length;
    const names =
      kind === "pad"
        ? `drawn on ${of.length === 1 ? "its" : "their"} own, no name printed`
        : printed.length
          ? `${compressRefs(printed)}${unnamed ? ` and ${unnamed} with no name printed` : ""}`
          : "no name printed";
    return [`${of.length} ${MARK_WORDS[kind][of.length === 1 ? 0 : 1]} (${names})`];
  });
  const left = lonePads === 1 ? "1 lone pad was left out: nothing on the board names it or draws it as an item of its own." : `${lonePads} lone pads were left out: nothing on the board names them or draws them as items of their own.`;
  return [...(said.length ? [`Also on the board, and no parts to fit: ${listed(said)}.`] : []), ...(lonePads ? [left] : [])];
}

/** Placements of a board read on its own, as the parts the quick look and the "components from the Gerbers" BoM use. */
export function foundFromSilk(res: PlaceResult): FoundOnBoard {
  const parts: FoundPart[] = res.placements.map((p) => {
    const lettered = p.how !== "unlettered";
    const twoPad = !p.tht && p.pads === 2;
    const byShape: CfType = p.tht ? (p.pads === 2 ? (/^J/.test(p.refDes) ? "connector" : /^R/.test(p.refDes) ? "resistor" : "capacitor") : /^J/.test(p.refDes) && terminalLand(p.copper, p.drill) ? "connector" : /^DIP/.test(p.copper) ? "chip" : p.pads === 3 && p.kind === "tht-row" ? "transistor" : "connector") : p.kind === "dual" || p.kind === "quad" || p.kind === "grid" ? "chip" : p.kind === "sot" ? (p.pads === 3 ? "transistor" : "chip") : p.kind === "other" ? (p.pads === 4 ? "crystal" : "connector") : "other";
    const kind = lettered ? inferType(p.refDes, p.copper, "") : byShape;
    return {
      ref: p.refDes,
      x: p.x,
      y: p.y,
      rotation: p.rotation,
      side: p.side,
      package: foundPackage(p, kind),
      kind,
      value: null,
      mpn: null,
      manufacturer: null,
      pads: p.pads,
      tht: p.tht,
      passive: !lettered && twoPad,
      // In the part's own frame: the viewer turns the body by the rotation.
      w: p.length,
      d: p.width,
    };
  });
  const lettered = res.placements.filter((p) => p.how !== "unlettered").length;
  const notes = parts.length ? [lettered ? `${lettered} of ${parts.length} parts carry the designator printed beside them; the rest are numbered by kind.` : "No designators could be read off the silkscreen; the parts are numbered by kind."] : [];
  const marks: FoundMark[] = (res.marks ?? []).map((m) => ({ ref: m.refDes, kind: m.kind, x: m.x, y: m.y, side: m.side, named: m.how === "label" }));
  // Said beside the parts: the marks are on the board too, and nobody should look for them in the BoM.
  if (parts.length) notes.push(...marksNote(marks, res.lonePads ?? 0));
  return { source: !parts.length ? "none" : lettered ? "silkscreen" : "guessed", parts, notes, reader: "silk", marks };
}
