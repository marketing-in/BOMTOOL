/**
 * KiCad's official footprint library as knowledge (Phase 50): for a footprint name a customer's CAD data carries
 * ("C_0402_1005Metric", "SOIC-8_3.9x4.9mm_P1.27mm", "PinHeader_2x05_P2.54mm_Vertical"), how the part is mounted, how
 * many pins it has, how far its land pattern reaches, its pad pitch and its body size.
 *
 * The table (src/knowledge/data/kicad-footprints.data.ts) is made by scripts/kicad-footprints.ts from a release of
 * the library; the release is the version. The library is CC-BY-SA 4.0 with KiCad's exception
 * (https://www.kicad.org/libraries/license/); the table carries the same licence. Read on the server only.
 */
import { KICAD_FOOTPRINTS_JSON } from "./data/kicad-footprints.data";

export type KicadFootprint = {
  /** The name it is filed under in the library, upper case. */
  name: string;
  /** The library it is in: "Capacitor_SMD", "Package_SO", "Connector_PinHeader_2.54mm" … */
  library: string;
  throughHole: boolean;
  pins: number;
  /** The land pattern's extent, pad edge to pad edge, along the body's longer side and across it, mm. */
  land: [number, number];
  /** The usual distance between neighbouring pins, mm (0 for a one-pin part). */
  pitch: number;
  /** The body as drawn on the fabrication layer, longer side first, mm. */
  body: [number, number];
  exposedPad: boolean;
  /** The middle of the land pattern from the footprint's own origin (a header's origin is its pin 1), y down, mm. */
  landCentre: [number, number];
  /** The body's longer side lies along the footprint's x (false: along its y, as a SOIC's does). */
  longAlongX: boolean;
  /** Its 3D model in kicad-packages3D — the folder (without ".3dshapes") and the file's name — or null when none. */
  model: { folder: string; name: string } | null;
};

type Row = [number, number, number, number, number, number, number, number, number, number, number, number, string];
/** `footprints` is keyed by the library's own spelling; `upper` finds that spelling from a name in any case. */
type Table = { version: string; source: string; licence: string; libraries: string[]; footprints: Record<string, Row>; upper: Map<string, string> };

let table: Table | null = null;
function load(): Table {
  if (!table) {
    const t = JSON.parse(KICAD_FOOTPRINTS_JSON) as Omit<Table, "upper">;
    table = { ...t, upper: new Map(Object.keys(t.footprints).map((k) => [k.toUpperCase(), k])) };
  }
  return table;
}

/** The release of the library the table was made from, and how much it holds. */
export const kicadLibrary = () => {
  const t = load();
  return { version: t.version, source: t.source, licence: t.licence, libraries: t.libraries.length, footprints: Object.keys(t.footprints).length };
};

/** Chip sizes as KiCad names them: the inch code, then the metric one ("R_0603_1608Metric"). */
const METRIC: Record<string, string> = { "0201": "0603", "0402": "1005", "0603": "1608", "0805": "2012", "1206": "3216", "1210": "3225", "1812": "4532", "2010": "5025", "2512": "6332" };

/** Package names every CAD library shares, under the one name KiCad files them. Only names with one meaning. */
const SAME: Record<string, string> = {
  SOT223: "SOT-223",
  "SOT-89": "SOT-89-3",
  "TO-252": "TO-252-2",
  DPAK: "TO-252-2",
  "TO-263": "TO-263-2",
  D2PAK: "TO-263-2",
  SOT23: "SOT-23",
  "SOT-23-3": "SOT-23",
};

/**
 * The names a footprint may go by in the library, most exact first: the name itself; the name without what a
 * distributor adds in brackets ("0603 (1608 metric)", "SMB (DO-214AA)"); a chip size under its KiCad name, by what the
 * part is (`chip`: R, C or L — a bare "0603" is filed three times); a diode outline under "D_"; the shared names above.
 */
function candidates(raw: string, chip: "R" | "C" | "L"): string[] {
  const exact = raw.slice(raw.lastIndexOf(":") + 1).trim().toUpperCase();
  const bare = exact.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  const out = [exact, bare];
  const size = bare.match(/^(?:([RCL])[_ -]?)?(\d{4})$/);
  if (size && METRIC[size[2]]) out.push(`${size[1] ?? chip}_${size[2]}_${METRIC[size[2]]}METRIC`);
  const diode = bare.match(/^(SOD-?\d{3}[A-Z]{0,2}|SM[ABC]|MINIMELF|MELF)$/);
  if (diode) out.push(`D_${diode[1].replace(/^SOD(\d)/, "SOD-$1")}`);
  if (SAME[bare]) out.push(SAME[bare]);
  return out;
}

/**
 * The KiCad footprint of this name, or null. The name is taken as CAD data writes it: with or without its library
 * ("Capacitor_SMD:C_0402_1005Metric"), in any case, and under the few other names that mean one footprint only
 * (see `candidates`). A near name is another footprint: nothing is guessed.
 */
export function kicadFootprint(name: string | null | undefined, chip: "R" | "C" | "L" = "R"): KicadFootprint | null {
  const raw = (name ?? "").trim();
  if (raw.length < 3) return null;
  const t = load();
  const key = candidates(raw, chip).find((k) => t.upper.has(k));
  return key ? entry(t, t.upper.get(key)!) : null;
}

function entry(t: Table, key: string): KicadFootprint {
  const [lib, tht, pins, landL, landW, pitch, bodyL, bodyW, ep, cx, cy, alongX, model] = t.footprints[key];
  // The model: the footprint's own name in its library's folder unless the row names another.
  const at = model === "-" ? null : model ? { folder: model.slice(0, model.indexOf("/")), name: model.slice(model.indexOf("/") + 1) } : { folder: t.libraries[lib], name: key };
  return { name: key.toUpperCase(), library: t.libraries[lib], throughHole: tht === 1, pins, land: [landL, landW], pitch, body: [bodyL, bodyW], exposedPad: ep === 1, landCentre: [cx, cy], longAlongX: alongX === 1, model: at };
}

/**
 * The footprints whose name starts one of these ways (upper case: "SOIC-8_", "QFN-32-"), for choosing the nearest
 * in size. Kept per prefix list: a board asks for the same families again and again.
 */
const families = new Map<string, KicadFootprint[]>();
export function kicadFamily(prefixes: string[]): KicadFootprint[] {
  const id = prefixes.join("|");
  let hit = families.get(id);
  if (!hit) {
    const t = load();
    hit = [...t.upper].filter(([k]) => prefixes.some((p) => k.startsWith(p))).map(([, k]) => entry(t, k));
    families.set(id, hit);
  }
  return hit;
}
