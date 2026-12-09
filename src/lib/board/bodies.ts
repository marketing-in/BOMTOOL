/**
 * Describes a component's 3D body from package data, independent of the renderer.
 * Units: mm. x = length (along pin rows), y = width, z = height above the board.
 */
import { PART_BODIES, type BodyLine } from "@/knowledge/part-bodies";
import type { ModuleOutline } from "@/knowledge/mechanical";

export type BodyKind = "chip" | "molded" | "gullwing" | "leadless" | "quad" | "array" | "power" | "can" | "module" | "crystal" | "connector" | "generic";

/**
 * What the part looks like, where the kind alone would draw the wrong thing: a relay is not a black block, a screw
 * terminal is not a capacitor can. Only the 3D renderer reads it; pads, routes and box cut-outs go by `kind`.
 */
export type BodyShape =
  | "relay"
  | "terminal"
  | "header"
  | "dip"
  | "led"
  | "to220"
  | "to92"
  | "hc49"
  | "electrolytic"
  | "axial"
  // Read from a BoM line's own words (bodyForLine, src/knowledge/part-bodies.ts).
  | "smdcan"
  | "tantalum"
  | "power-inductor"
  | "heatsink"
  | "transformer"
  | "ct-transformer"
  | "minifit"
  | "kk-header"
  | "box-header"
  | "latch-header"
  | "hc49-smd"
  | "sot223"
  | "dpak"
  | "fuse"
  // A round sounder standing on two pins (Phase 57).
  | "buzzer"
  /** A disc standing on its two leads: a varistor (MOV), a disc NTC, a radial PPTC fuse, a disc capacitor. */
  | "disc"
  /** A tactile switch on four pins at the corners of a rectangle: 6.5 × 4.5 mm (6 mm types), 12.5 × 5.0 (12 mm). */
  | "tact"
  /** A connector housing with no pins of its own to draw: it stands over the board's own drilled pins (a sealed automotive header). */
  | "housing"
  // Mechanical parts (Phase 67): screws, standoffs, nuts and washers, and a power module the board is mounted on.
  | "screw"
  | "standoff"
  | "nut"
  | "washer"
  | "power-module";

/** Shapes whose leads go through the board: their pads are drilled, and they are soldered after reflow. */
export const THROUGH_HOLE_SHAPES: ReadonlySet<BodyShape> = new Set<BodyShape>(["disc", "tact", "housing", "dip", "to220", "to92", "header", "terminal", "axial", "hc49", "relay", "electrolytic", "heatsink", "transformer", "ct-transformer", "minifit", "kk-header", "box-header", "latch-header", "buzzer"]);

export type BodySpec = {
  kind: BodyKind;
  shape?: BodyShape;
  length: number;
  width: number;
  height: number;
  /** Body colour; terminations/leads are drawn metal. */
  color: string;
  pins: number;
  pitch: number;
  /**
   * The land pattern's extent, pad edge to pad edge, along the body's length and across it, mm — when the footprint
   * itself is known (src/lib/board/kicad-body.ts); otherwise it is estimated from the body.
   */
  land?: [number, number];
  /**
   * A housing lying on the board, deeper than its pin field (a right-angle header): the side of its width its mating
   * face is on, away from its pins (+1 or −1 in the body's own frame). With `land` it is drawn as it is built: a
   * narrower block over the pins, the full width from the pins out to the face.
   */
  front?: 1 | -1;
  /**
   * A housing's own pins as the board's copper has them, for drawing its contacts and solder tails where they really
   * are: [along the body's length, across it, pad diameter], mm from the middle of its pin field. `across` is in the
   * drawing's own sense (the same as `front`). `over`: how far the body's middle lies from its pin field's, towards
   * the face.
   */
  pinsAt?: [number, number, number][];
  over?: number;
  /** A polarised axial part's band (a diode's cathode), its colour: drawn round the body's pin-1 end (−x). */
  band?: string;
  /**
   * A leaded resistor's colour bands in reading order, the tolerance last, as colours to paint (IEC 60062:
   * src/knowledge/resistor-colours.ts). The first band is at the body's pin-1 end (−x).
   */
  bands?: string[];
  /**
   * The solder pins in one row, when they are not one per pole: [how many, how far apart in mm]. A high-current
   * terminal block stands on two pins a pole; the land drilled for it says so (`terminalOnCopper`).
   */
  solder?: [number, number];
  /** A screw, standoff, nut or washer (src/knowledge/mechanical.ts): thread diameter, shank or body length, a standoff's male stud, its form. */
  hardware?: { d: number; length: number; stud: number; form: string };
  /** A part marked by hand as a name and a block ("Heatsink 20 × 20 × 10 mm", src/knowledge/mechanical.ts): its words say what it is. */
  marked?: boolean;
  /** A power module's outline (src/knowledge/mechanical.ts POWER_MODULES), for its terminals, holes and pins. */
  outline?: ModuleOutline;
  /**
   * A three-lead part whose middle lead is bent out of the row (a TO-92 on a triangle of holes): how far, mm, towards
   * the body's +width. The outer leads stand `pitch` either side of the middle (`leadsOnCopper`).
   */
  bend?: number;
  /**
   * A part nothing describes — drawn the size of the land it stands on, or as a small block where the file puts it
   * when it stands on none: it has no pin layout of its own. Its pins are the board's pads, and none are invented
   * for it (src/lib/board/drawn-body.ts).
   */
  noPins?: boolean;
  /**
   * The size is only the usual one for the part's kind: no library knew the footprint and its name gives no size
   * ("C", "R_SMD"). Drawn, but never read as the part's size (src/lib/ops/chip-size.ts).
   */
  assumed?: true;
};

/** Shapes that are mechanical parts: no pads, no leads, not soldered, not compared with a land. */
export const MECHANICAL_SHAPES: ReadonlySet<BodyShape> = new Set<BodyShape>(["screw", "standoff", "nut", "washer", "power-module"]);

/**
 * The 3D model (src/vendor/circuitflow/partModels.js) that draws each shape. The board studio and the box-build
 * view both read it, so a part looks the same in the two.
 */
export const SHAPE_MODEL: Partial<Record<BodyShape, string>> = {
  disc: "disc",
  tact: "switch",
  housing: "housing",
  smdcan: "smdcan",
  tantalum: "tantalum",
  "power-inductor": "powerind",
  heatsink: "heatsink",
  transformer: "transformer",
  "ct-transformer": "ct",
  minifit: "minifit",
  "kk-header": "kk",
  "box-header": "boxheader",
  "latch-header": "latchheader",
  "hc49-smd": "hc49smd",
  sot223: "sot223",
  dpak: "dpak",
  fuse: "fuse",
  header: "pinheader",
  to220: "to220v",
  electrolytic: "electrolytic",
  buzzer: "buzzer",
  axial: "axial",
  terminal: "terminal",
  screw: "screw",
  standoff: "standoff",
  nut: "nut",
  washer: "washer",
  "power-module": "econo",
};

type PkgLike = { family?: string | null; name?: string | null; lengthMm?: number | null; widthMm?: number | null; heightMm?: number | null; pinCount?: number | null; pitchMm?: number | null };

/**
 * The usual lead or pad pitch of a package family, in mm, for when neither the part nor its footprint name gives one:
 * QFN / DFN / SON / LGA and QFP 0.5, TSSOP / SSOP / MSOP 0.65, SOIC / SOP / SO 1.27. Null for anything else.
 */
export function familyPitch(name: string | null | undefined): number | null {
  const n = (name ?? "").toUpperCase();
  if (/\b(QFN|DFN|SON|WSON|VSON|LGA|UQFN|VQFN)|^(QFN|DFN|SON|LGA)/.test(n)) return 0.5;
  if (/(LQFP|TQFP|QFP)/.test(n)) return 0.5;
  if (/(TSSOP|SSOP|MSOP|VSSOP)/.test(n)) return 0.65;
  if (/(SOIC|SOP|\bSO-?\d)/.test(n)) return 1.27;
  return null;
}

const FAMILY_PITCH: Record<string, number> = { QFN: 0.5, SON: 0.5, QFP: 0.5, BGA: 0.8, LGA: 0.5, CSP: 0.4, SSOP: 0.65, TSSOP: 0.65, SOIC: 1.27, SOT: 0.95 };

const BLACK = "#1f1f22";
const MLCC_TAN = "#b89466";
const RES_BLACK = "#2a2a2a";

export function bodyFor(pkg: PkgLike | null, opts: { category?: string | null; mpn?: string | null } = {}): BodySpec {
  const fam = pkg?.family ?? "";
  const L = pkg?.lengthMm ?? 0;
  const W = pkg?.widthMm ?? 0;
  const H = pkg?.heightMm ?? 0;
  const pins = pkg?.pinCount ?? 2;
  // No pitch on file: the family's usual one, so fine-pitch pads land under the body instead of 1.27 mm apart.
  const pitch = pkg?.pitchMm ?? FAMILY_PITCH[fam] ?? familyPitch(pkg?.name) ?? 1.27;
  const cat = opts.category ?? "";

  if (fam === "CHIP") {
    const isCap = /mlcc|cap/.test(cat);
    const isLed = /led/.test(cat);
    const isFerrite = /ferrite/.test(cat);
    return { kind: "chip", length: L, width: W, height: isCap ? Math.max(H, W * 0.8) : H, color: isLed ? "#e8f2e0" : isCap ? MLCC_TAN : isFerrite ? "#3a3a3a" : RES_BLACK, pins: 2, pitch };
  }
  if (fam === "MOLDED") return { kind: "molded", length: L, width: W, height: H, color: "#c9a227", pins: 2, pitch };
  if (fam === "SOD" || fam === "SMx") return { kind: "molded", length: L, width: W, height: H, color: BLACK, pins: 2, pitch };
  if (fam === "DIP") return { kind: "gullwing", shape: "dip", length: L, width: W, height: H, color: BLACK, pins, pitch };
  // Three leads and a tab, not two rows of leads: the same look the BoM line's own words give (part-bodies.ts).
  if (fam === "SOT" && /SOT-?223/i.test(pkg?.name ?? "")) return { kind: "gullwing", shape: "sot223", length: L, width: W, height: H, color: BLACK, pins, pitch };
  if (["SOT", "SOIC", "SSOP", "TSSOP", "TSOP"].includes(fam)) return { kind: "gullwing", length: L, width: W, height: H, color: BLACK, pins, pitch };
  if (["QFN", "SON"].includes(fam)) return { kind: "leadless", length: L, width: W, height: H, color: BLACK, pins, pitch };
  if (fam === "QFP") return { kind: "quad", length: L, width: W, height: H, color: BLACK, pins, pitch };
  if (["BGA", "LGA", "CSP"].includes(fam)) return { kind: "array", length: L, width: W, height: H, color: fam === "LGA" ? "#d6d6d0" : BLACK, pins, pitch };
  if (fam === "TO" && /TO-?220/i.test(pkg?.name ?? "")) return { kind: "power", shape: "to220", length: L, width: W, height: H, color: BLACK, pins, pitch };
  if (fam === "TO" && /TO-?92/i.test(pkg?.name ?? "")) return { kind: "power", shape: "to92", length: L, width: W, height: H, color: BLACK, pins, pitch };
  if (fam === "TO" && /TO-?26[38]|TO-?252|D2?-?PAK/i.test(pkg?.name ?? "")) return { kind: "power", shape: "dpak", length: L, width: W, height: H, color: BLACK, pins, pitch };
  if (fam === "TO") return { kind: "power", length: L, width: W, height: H, color: BLACK, pins, pitch };
  if (fam === "RADIAL") return { kind: "can", shape: "electrolytic", length: L, width: W, height: H, color: "#1f3a6e", pins: 2, pitch };
  if (fam === "VCHIP") return { kind: "can", shape: "smdcan", length: L, width: W, height: H, color: "#c9ccd2", pins: 2, pitch };
  if (fam === "MODULE") return { kind: "module", length: L, width: W, height: H, color: "#c9ccd2", pins, pitch };
  if (fam === "XTAL") return { kind: "crystal", length: L, width: W, height: H, color: "#c9ccd2", pins, pitch };
  if (fam === "LED") return { kind: "chip", length: L, width: W, height: H, color: "#f2f2ea", pins, pitch };
  if (fam === "AXIAL") return { kind: "can", shape: "axial", length: L, width: W, height: H, color: "#3b3b3b", pins: 2, pitch };

  // No package: guess from category so connectors, inductors and mechanics still look right.
  if (/connector|terminal|header|usb|rj45|m12|dsub|fpc|btb|wtb/.test(cat)) return { kind: "connector", shape: /terminal/.test(cat) ? "terminal" : /header/.test(cat) ? "header" : undefined, length: L || 10, width: W || 6, height: H || 6, color: /terminal/.test(cat) ? "#3f7f3f" : /usb|rj45|m12|dsub/.test(cat) ? "#b8bcc4" : "#ececec", pins, pitch };
  if (/inductor/.test(cat)) return { kind: "generic", length: L || 5, width: W || 5, height: H || 3, color: "#2c2c2c", pins: 2, pitch };
  if (/aluminium|supercap|film/.test(cat)) return { kind: "can", shape: /film/.test(cat) ? undefined : "electrolytic", length: L || 8, width: W || 8, height: H || 11, color: "#1f3a6e", pins: 2, pitch };
  if (/relay|buzzer|battery|switch|potentiometer/.test(cat)) return { kind: "generic", shape: /relay/.test(cat) ? "relay" : undefined, length: L || 10, width: W || 8, height: H || 8, color: /relay/.test(cat) ? "#2b4a8b" : BLACK, pins, pitch };
  if (/heatsink/.test(cat)) return { kind: "generic", length: L || 19, width: W || 13, height: H || 12, color: "#2a2a2a", pins: 0, pitch };
  return { kind: "generic", length: L || 3, width: W || 3, height: H || 1.5, color: BLACK, pins, pitch };
}

/** Footprint names from CAD files ("C_0603_1608Metric", "SOIC-8_3.9x4.9mm") → our package names. */
export function packageFromFootprint(footprint: string | null | undefined, known: string[]): string | null {
  if (!footprint) return null;
  const f = footprint.toUpperCase();
  const exact = known.find((k) => k.toUpperCase() === f);
  if (exact) return exact;
  const chip = f.match(/(?:^|[_-])(0201|0402|0603|0805|1206|1210|2512)(?:[_-]|$)/);
  if (chip) return chip[1];
  const named = known
    .filter((k) => k.length >= 4)
    .sort((a, b) => b.length - a.length)
    .find((k) => f.includes(k.toUpperCase()));
  return named ?? null;
}

/** What the copper under a part reads as (src/lib/board/placement-snap.ts), as stored with its placement. */
export type CopperFacts = { label: string; length: number | null; width: number | null; pads: number | null };

/**
 * A body sized from the copper a part sits on, for a part no package describes: the named package when the copper
 * reads as one we know ("0402", "SOT-23"), else a body of the land pattern's kind, the size of its pads' inner span.
 */
export function bodyFromCopper(c: CopperFacts, packages: PkgLike[], opts: { category?: string | null } = {}): BodySpec | null {
  const label = c.label.trim();
  const named = packages.find((p) => (p.name ?? "").toUpperCase() === label.toUpperCase());
  if (named) return bodyFor(named, opts);
  const L = c.length ?? 0, W = c.width ?? 0;
  if (!(L > 0) || !(W > 0)) return null;
  const pins = Number(label.match(/-(\d{1,4})/)?.[1] ?? c.pads ?? 2);
  const pitch = Number(label.match(/(\d+(?:\.\d+)?) mm$/)?.[1] ?? 1.27);
  const [long, short] = [Math.max(L, W), Math.min(L, W)];
  if (/^(?:QFP)/.test(label)) return { kind: "quad", length: Math.max(1, L - 2.6), width: Math.max(1, W - 2.6), height: 1.4, color: BLACK, pins, pitch };
  if (/^(?:QFN|DFN)/.test(label)) return { kind: "leadless", length: Math.max(1, L - 0.4), width: Math.max(1, W - 0.4), height: 0.85, color: BLACK, pins, pitch };
  if (/^BGA/.test(label)) return { kind: "array", length: L + 0.6, width: W + 0.6, height: 1.2, color: BLACK, pins, pitch };
  // Two rows of pads under 3.2 mm across are no gull-wing package (the narrowest stands on over 4 mm): a chip
  // resistor array or the like, drawn the size of its land by the caller.
  if (/^(?:SOIC|TSSOP)/.test(label)) return short < 3.2 ? null : { kind: "gullwing", length: long - 0.2, width: Math.max(1, short - 2.4), height: 1.5, color: BLACK, pins, pitch };
  if (/^4-pad/.test(label)) return { kind: "crystal", length: long, width: short, height: Math.max(0.45, short * 0.35), color: "#c9ccd2", pins: 4, pitch: Math.round(long * 60) / 100 };
  if (/through-hole/.test(label)) return null;
  return null;
}

/**
 * A pin header (or socket strip) laid out the way its drilled pads are. A BoM line seldom says whether its twelve
 * positions are one row or two; the copper under the part always does. Only when the copper is a plain
 * rows × columns grid of as many pads as the body has pins: any other body, and any other copper, comes back as is.
 */
export function headerOnCopper(body: BodySpec, copper: Pick<CopperFacts, "label"> | null | undefined): BodySpec {
  const pitch = body.pitch || 2.54;
  const strip = body.shape === "header" || (body.kind === "connector" && !body.shape && Math.abs(body.length * body.width - body.pins * pitch * pitch) < 0.1);
  // One post cut off a long strip, standing on one hole (a test pin): one post.
  if (strip && body.pins >= 20 && copper?.label === "1 through-hole pad") return { ...body, length: pitch, width: pitch, pins: 1 };
  const grid = strip ? copper?.label.match(/^(\d+)×(\d+) through-hole, (\d+(?:\.\d+)?) mm/) : null;
  if (!grid) return body;
  const [rows, cols, at] = [Number(grid[1]), Number(grid[2]), Number(grid[3])];
  const r2 = (v: number) => Math.round(v * 100) / 100;
  // A strip sold long to be cut to the board ("1 X 36 BERG STRIP", a fraction of a strip per board): as many posts as
  // the land has holes, in its own rows and at its own pitch. A header of a set count (12 ways) on fewer holes is
  // another matter — left as it is, for the footprint check to report.
  if (body.pins >= 20 && rows === Math.round(body.width / pitch) && rows * cols < body.pins && Math.abs(at - pitch) <= 0.1) return { ...body, length: r2(cols * pitch), width: r2(rows * pitch), pins: rows * cols };
  if (rows * cols !== body.pins || Math.round(body.width / pitch) === rows) return body;
  return { ...body, length: r2(cols * pitch), width: r2(rows * pitch) };
}

/** What the copper under a part says, as far as its pins go: the label always, the land's extent where it is kept. */
type OnCopper = Pick<CopperFacts, "label"> & Partial<CopperFacts>;

/** Radial parts standing on two leads: a can, a disc, a leaded LED, a buzzer, a crystal can. */
const RADIAL_LEADS: ReadonlySet<BodyShape> = new Set<BodyShape>(["electrolytic", "disc", "led", "buzzer", "hc49"]);

/**
 * A TO-92 on the holes drilled for it. Its three leads leave the body 1.27 mm apart and are formed to the board: in
 * a row at 1.27 or 2.54 mm, or — on most hand-soldered and older boards — the outer two 5.08 mm apart with the
 * middle one bent 2.54 mm out of the row (a triangle of holes, room for a track between them). The land says which:
 * a row reads "1×3 through-hole, 2.54 mm"; a triangle, read along its outer two, "3 through-hole pads, 5.08 mm" with
 * an extent across that is the bend plus one pad.
 */
function bentOnCopper(body: BodySpec, copper: OnCopper | null | undefined): BodySpec {
  if (body.pins !== 3 || !copper) return body;
  const row = copper.label.match(/^1×3 through-hole, (\d+(?:\.\d+)?) mm/);
  if (row) return Number(row[1]) >= 1.2 && Number(row[1]) <= 2.6 ? { ...body, pitch: Number(row[1]) } : body;
  const outer = copper.label.match(/^3 through-hole pads, (\d+(?:\.\d+)?) mm/);
  if (!outer || !copper.length || !copper.width) return body;
  const span = Number(outer[1]);
  const pad = copper.length - span;
  const bend = Math.round((copper.width - pad) * 100) / 100;
  if (!(span >= 2.4 && span <= 5.2) || !(pad > 0.5) || !(bend >= 1 && bend <= 3)) return body;
  return { ...body, pitch: span / 2, bend };
}

/**
 * An axial part on the holes drilled for it. Its leads are bent to the board, so the spacing of its pins is the
 * land's and never the part's own: a quarter-watt resistor sits on 7.5, 10 or 15 mm as the designer chose. The body
 * keeps its size, shortened only when the holes leave less room than the family's usual body needs (a small-size
 * 2 W resistor on 15 mm). Only on a two-hole land; any other body, and any other copper, comes back as it is.
 */
export function leadsOnCopper(body: BodySpec, copper: OnCopper | null | undefined): BodySpec {
  if (body.shape === "to92") return bentOnCopper(body, copper);
  const m = copper?.label.match(/^1×2 through-hole, (\d+(?:\.\d+)?) mm/);
  const pitch = m ? Number(m[1]) : 0;
  // A TO-220 on two holes 5.08 mm apart is the two-lead kind (a diode, a power resistor): its outer leads, no middle one.
  if (body.shape === "to220") {
    if (body.pins === 3 && Math.abs(pitch - 5.08) <= 0.3) return { ...body, pins: 2, pitch };
    // Three leads in a row 5.45 mm apart are the larger case (TO-247 / TO-3P): 15.9 × 5 mm, standing 24.5 mm.
    const wide = copper?.label.match(/^1×3 through-hole, (\d+(?:\.\d+)?) mm/);
    if (body.pins === 3 && wide && Math.abs(Number(wide[1]) - 5.45) <= 0.25 && Math.abs(body.pitch - 5.45) > 0.25) return { ...body, pitch: 5.45, length: 15.9, width: 5, height: 24.5 };
    return body;
  }
  // A radial part's two leads are wires too: formed out to holes a little wider than the part, never further than
  // they can reach (a 5 mm can on 5 mm holes; not on 10 mm ones — that land is another part's, and stays a fault).
  if (body.shape && RADIAL_LEADS.has(body.shape) && body.pins <= 2) return pitch >= 1.5 && pitch <= Math.max(body.length, body.width) + 2.5 && Math.abs(pitch - body.pitch) > 0.05 ? { ...body, pitch } : body;
  if (body.shape !== "axial") return body;
  if (!(pitch >= 2)) return body;
  // Room for the bend at each end: a lead leaves the body straight for about a millimetre before it turns down.
  const room = pitch - 2.4;
  const length = body.length > room && room >= body.width ? Math.round(room * 100) / 100 : body.length;
  return { ...body, pitch, length };
}

/**
 * A terminal block on a row of holes that is a whole multiple of its poles: two (or three) solder pins a pole, as
 * high-current blocks have. The poles stay what the line says; the pins stand where the holes are.
 */
export function terminalOnCopper(body: BodySpec, copper: Pick<CopperFacts, "label"> | null | undefined): BodySpec {
  if (body.shape !== "terminal" || body.pins < 1) return body;
  const m = copper?.label.match(/^1×(\d+) through-hole, (\d+(?:\.\d+)?) mm/);
  const [holes, pitch] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  if (!(pitch > 0) || holes === body.pins || holes % body.pins !== 0 || holes / body.pins > 3) return body;
  return { ...body, solder: [holes, pitch] };
}

/** A body corrected by the copper it sits on, where the copper knows better: a header's rows, an axial part's lead spacing, a terminal block's solder pins. */
export const fitToCopper = (body: BodySpec, copper: OnCopper | null | undefined): BodySpec => terminalOnCopper(leadsOnCopper(headerOnCopper(body, copper), copper), copper);

/** The same without touching a header's rows: where the pins stand on this land. */
export const pinsToCopper = (body: BodySpec, copper: OnCopper | null | undefined): BodySpec => terminalOnCopper(leadsOnCopper(body, copper), copper);

/**
 * Package names as people type them, written the way the part rules read them: "SOT 23" is SOT-23, "TO 92" TO-92,
 * "DO 41" DO-41, and "S014" (a zero for the letter O) is SO14. Only the registered numbers of each family are joined,
 * so "5 TO 12V" stays as it is.
 */
export function packageSpelling(t: string): string {
  return t
    .replace(/(?<![A-Z0-9])(SOT|TSOT)\s+(23|25|26|89|143|223|323|353|363|416|523|563|666)(?![0-9])/g, "$1-$2")
    .replace(/(?<![A-Z0-9])SOD\s+(80C?|123F?|323|523|128|110)(?![0-9])/g, "SOD-$1")
    .replace(/(?<![A-Z0-9])TO\s+(92|126|220|247|252|263|264|3P)(?![0-9])/g, "TO-$1")
    .replace(/(?<![A-Z0-9])DO\s+(35|41|15|201|213|214)(?![0-9])/g, "DO-$1")
    .replace(/(?<![A-Z0-9])SC\s+(59|70|74|76|79|88|89)(?![0-9])/g, "SC-$1")
    .replace(/(?<![A-Z0-9])S0(8|14|16|20|24|28)(?![0-9])/g, "SO$1");
}

/**
 * The body a BoM line's own words describe: an aluminium can, a finned heatsink, a Mini-Fit header, a 144-pin LQFP.
 * Read with the recognisers of src/knowledge/part-bodies.ts — the part number first, then the description, then the
 * footprint name, because that is how far each can be trusted. Null when nothing in the line says what the part
 * looks like; the caller then falls back to the catalogue package or the copper.
 */
export function bodyForLine(line: { mpn?: string | null; description?: string | null; pkg?: string | null; refDes?: string | null }): BodySpec | null {
  const clean = (v: string | null | undefined) => (v ?? "").toUpperCase().replace(/\s+/g, " ").trim();
  const mpn = clean(line.mpn);
  const description = packageSpelling(clean(line.description));
  const pkg = packageSpelling(clean(line.pkg));
  const l: BodyLine = { mpn, description, pkg, refDes: clean(line.refDes), text: [mpn, description, pkg].filter(Boolean).join(" ") };
  for (const field of ["mpn", "description", "pkg"] as const) {
    if (!l[field]) continue;
    for (const r of PART_BODIES) {
      const pattern = r[field];
      const hit = pattern ? l[field].match(pattern) : null;
      const body = hit ? r.body(l, hit) : null;
      if (body) return body;
    }
  }
  return null;
}
