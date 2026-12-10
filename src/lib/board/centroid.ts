import { normaliseHeader } from "@/lib/bom/columns";
import { decodeText, readSheets, utf16Of } from "@/lib/bom/parse";

export type PlacementRow = {
  refDes: string;
  x: number;
  y: number;
  rotation: number;
  side: "TOP" | "BOTTOM";
  footprint: string | null;
  value: string | null;
  /** The part's pin (pad) count, when the file gives it (PADS and Allegro reports: "Pins"). */
  pins?: number | null;
  /** Surface-mount or through-hole, when the file says ("SMD: Yes / No", "Mount: THT"). */
  mount?: "SMD" | "THT" | null;
};

export type CentroidField = "ref" | "x" | "y" | "rot" | "side" | "footprint" | "value" | "partNumber" | "description" | "board" | "pins" | "mount";
type Field = CentroidField;
/**
 * Header names of placement files, normalised (lower case, letters and digits only, a trailing unit removed):
 * Altium Pick Place, KiCad .pos, Eagle, EasyEDA, PADS, Mentor, Cadence Allegro's "Placed Component Report"
 * (REFDES, SYM_X, SYM_Y, SYM_ROTATE, SYM_MIRROR, SYM_NAME, COMP_VALUE) and the load lists an EMS line is
 * programmed from (Item Number, Item Description, RefDes, X, Y, R). A product's sheet of parts on several boards
 * ("Board | Ref | Side | X on board (mm)") names the board each part sits on.
 */
const SYN: Record<Field, string[]> = {
  ref: ["designator", "ref", "refdes", "reference", "referencedesignator", "refdesignator", "partreference", "part", "component", "name"],
  x: ["midx", "posx", "x", "centerx", "centrex", "refx", "locationx", "symx", "xpos", "xposition", "xcoord", "xcoordinate", "xloc", "xlocation", "placex", "compx", "xonboard", "xonpcb", "boardx", "pcbx"],
  y: ["midy", "posy", "y", "centery", "centrey", "refy", "locationy", "symy", "ypos", "yposition", "ycoord", "ycoordinate", "yloc", "ylocation", "placey", "compy", "yonboard", "yonpcb", "boardy", "pcby"],
  // PADS reports write "Orient." — the angle; missing it read every part at 0° and lost which way round each sits.
  rot: ["rotation", "rot", "angle", "orientation", "orient", "rotate", "symrotate", "theta", "r", "rotationdeg", "rotdeg", "deg", "degrees"],
  side: ["layer", "side", "tb", "mirror", "pcbside", "symmirror", "mirrored", "boardside", "placementside", "topbottom", "surface", "face"],
  footprint: ["footprint", "package", "pattern", "pcbfootprint", "symname", "packagename", "decal", "pcbdecal", "geometry", "shape"],
  value: ["comment", "value", "val", "compvalue", "partvalue"],
  partNumber: ["itemnumber", "partnumber", "partno", "pn", "mpn", "mfrpn", "mfrpartnumber", "manufacturerpartnumber", "itemcode"],
  description: ["itemdescription", "description", "desc", "partdescription"],
  board: ["board", "boardname", "pcb", "pcbname", "mountedon", "onboard", "subassembly"],
  pins: ["pins", "pincount", "noofpins", "numberofpins", "pinsno", "pincnt", "leads", "leadcount", "padcount", "nopins", "nofpins"],
  mount: ["smd", "smt", "smdtht", "smttht", "smtth", "tht", "pth", "mount", "mounttype", "mountingtype", "mounting", "technology", "assemblytype", "placementtype"],
};

/**
 * Surface-mount or through-hole, from a placement file's column: a word ("SMD", "THT", "Through Hole"), or yes / no
 * under a column named for one of them ("SMD: No" is through-hole).
 */
export function mountOf(header: string, value: string): "SMD" | "THT" | null {
  const t = value.trim().toLowerCase();
  if (!t) return null;
  if (/^(?:smd|smt|surface|surface[\s-]*mount(?:ed)?|s)$/.test(t)) return "SMD";
  if (/^(?:tht|th|pth|thru|through[\s-]*hole|t|leaded)$/.test(t)) return "THT";
  const yes = /^(?:yes|y|true|1|x)$/.test(t);
  const no = /^(?:no|n|false|0|-)$/.test(t);
  if (!yes && !no) return null;
  if (/^(?:smd|smt)$/.test(header)) return yes ? "SMD" : "THT";
  if (/^(?:tht|pth)$/.test(header)) return yes ? "THT" : "SMD";
  return null;
}

/** "Center-X(mm)" and "Mid X (mil)" name the same column as "Center-X" and "Mid X". */
const stripUnit = (n: string) => (n.length >= 3 ? n.replace(/(mm|mils?|inch(es)?|thou)$/, "") : n);
/** A unit in brackets after a column's name — "X (in)", "Y [mm]" — is not part of the name. */
const UNIT_IN_BRACKETS = /[([]\s*(?:mm|mils?|in|inch(?:es)?|thou|")\s*[)\]]/gi;

export function mapCentroidHeader(headers: string[]): Partial<Record<Field, number>> {
  const out: Partial<Record<Field, number>> = {};
  headers.forEach((h, i) => {
    const n = stripUnit(normaliseHeader(String(h ?? "").replace(UNIT_IN_BRACKETS, " ")));
    for (const f of Object.keys(SYN) as Field[]) {
      if (out[f] === undefined && SYN[f].includes(n)) {
        out[f] = i;
        break;
      }
    }
  });
  return out;
}

/** "12.5mm", "492mil", "12.5" → mm. Bare numbers use the file-level unit guess. */
function toMm(text: string, defaultUnit: "mm" | "mil" | "in"): number | null {
  const m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*(mm|mil|in|")?$/i);
  if (!m) return null;
  const v = Number(m[1]);
  const unit = (m[2]?.toLowerCase() as "mm" | "mil" | "in" | '"' | undefined) ?? defaultUnit;
  return unit === "mil" ? v * 0.0254 : unit === "in" || unit === '"' ? v * 25.4 : v;
}

/** Rows of a placement list that are no part: vias, copper fills, holes, logos, lone signs. */
const NOT_A_PART = /^(?:via|copper\s*fill|hole|logo|image|text|silkscreen)\s*\d*$|^[^A-Za-z0-9]+$/i;

/**
 * Parses Altium Pick Place, KiCad .pos (whitespace or CSV) and generic centroid tables.
 * Finds the header row, maps columns, detects mm vs mil, normalises side and rotation (0–360).
 */
export function parseCentroid(rows: string[][]): { placements: PlacementRow[]; unit: "mm" | "mil" | "in"; skipped: number } {
  const headerIdx = rows.findIndex((r) => {
    const m = mapCentroidHeader(r);
    return m.ref !== undefined && m.x !== undefined && m.y !== undefined;
  });
  if (headerIdx < 0) throw new Error("No header with designator and X/Y columns found.");
  const cols = mapCentroidHeader(rows[headerIdx]);
  const headerText = rows[headerIdx].join(" ").toLowerCase();
  const mountHeader = cols.mount !== undefined ? stripUnit(normaliseHeader(String(rows[headerIdx][cols.mount] ?? ""))) : "";
  const fileText = rows.slice(0, headerIdx).flat().join(" ").toLowerCase();
  // A layout tool that lists everything it drew (Fritzing: "Via37", "Copper Fill78", a "+") lists more than parts.
  const data = rows.slice(headerIdx + 1).filter((r) => r[cols.ref!]?.trim() && !NOT_A_PART.test(r[cols.ref!].trim()));

  // Unit: explicit suffixes win; else header hints; else magnitude (mil values are ~40× larger).
  let unit: "mm" | "mil" | "in" = /\bmils?\b|\(mils?\)|\bthou\b/.test(headerText + fileText) ? "mil" : /\binch(es)?\b|\(in\)/.test(headerText + fileText) ? "in" : "mm";
  if (unit === "mm" && !/mm/.test(headerText + fileText)) {
    const maxV = Math.max(...data.map((r) => Math.abs(Number((r[cols.x!] ?? "").replace(/[^\d.-]/g, "")) || 0)));
    if (maxV > 1500) unit = "mil";
  }

  const placements: PlacementRow[] = [];
  let skipped = 0;
  for (const r of data) {
    const x = toMm(r[cols.x!] ?? "", unit);
    const y = toMm(r[cols.y!] ?? "", unit);
    if (x === null || y === null) {
      skipped++;
      continue;
    }
    const sideText = cols.side !== undefined ? (r[cols.side] ?? "").toLowerCase() : "top";
    const side = /^(b|bot|bottom|bottomlayer|back|yes|mirror)/.test(sideText.replace(/\s/g, "")) ? "BOTTOM" : "TOP";
    const rotRaw = cols.rot !== undefined ? Number((r[cols.rot] ?? "0").replace(/[^\d.-]/g, "")) : 0;
    const pins = cols.pins !== undefined ? Number((r[cols.pins] ?? "").trim()) : NaN;
    const mount = cols.mount !== undefined ? mountOf(mountHeader, r[cols.mount] ?? "") : null;
    placements.push({
      refDes: r[cols.ref!].trim().toUpperCase(),
      x: Math.round(x * 1000) / 1000,
      y: Math.round(y * 1000) / 1000,
      rotation: (((Number.isFinite(rotRaw) ? rotRaw : 0) % 360) + 360) % 360,
      side,
      footprint: cols.footprint !== undefined ? r[cols.footprint]?.trim() || null : null,
      value: cols.value !== undefined ? r[cols.value]?.trim() || null : null,
      ...(Number.isInteger(pins) && pins >= 1 && pins <= 4000 ? { pins } : {}),
      ...(mount ? { mount } : {}),
    });
  }
  return { placements, unit, skipped };
}

const NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mm|mils?|in|")?$/i;

/**
 * A table whose columns are lined up with spaces: KiCad's .pos ("# Ref Val Package PosX PosY Rot Side") and
 * Altium's "Pick Place for ….txt" ("Designator Footprint Mid X Mid Y … TB Rotation Comment"). Split on white space,
 * with what that breaks put back: a two-word column name ("Mid X") is one header, and a row with more words than
 * the header has columns has a value or a comment with spaces in it ("1uF, 10V, X5R, 0402", "600R, 2A") — the words
 * are given back to the one column that leaves the coordinates as numbers.
 */
export function splitAlignedTable(text: string): string[][] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^#\s*/, "").trim())
    .filter((l) => l && !/^##/.test(l))
    .map((l) => l.split(/\s+/));
  let header: string[] | null = null;
  let cols: ReturnType<typeof mapCentroidHeader> = {};
  const out: string[][] = [];
  for (const t of lines) {
    if (!header) {
      const merged: string[] = [];
      for (let i = 0; i < t.length; i++) {
        if (/^(?:mid|ref|pad|center|centre|pos|loc|location)$/i.test(t[i]) && /^[xy]$/i.test(t[i + 1] ?? "")) merged.push(`${t[i]} ${t[++i]}`);
        else merged.push(t[i]);
      }
      const m = mapCentroidHeader(merged);
      if (m.ref !== undefined && m.x !== undefined && m.y !== undefined) {
        header = merged;
        cols = m;
        out.push(merged);
      } else out.push(t);
      continue;
    }
    const fits = (c: string[]) => NUMBER.test(c[cols.x!] ?? "") && NUMBER.test(c[cols.y!] ?? "") && (cols.rot === undefined || NUMBER.test(c[cols.rot] ?? ""));
    if (t.length <= header.length && fits(t)) {
      out.push(t);
      continue;
    }
    // The free-text column: the value or comment first, then the footprint, then any other. It took `extra` words
    // too many — as many as the row is longer than the header, or more when a later column (the comment) is empty.
    const order = [...new Set([cols.value, cols.footprint, header.length - 1, ...header.map((_, i) => i)].filter((c): c is number => c !== undefined && c !== cols.x && c !== cols.y))];
    let cells: string[] | undefined;
    const least = Math.max(1, t.length - header.length);
    for (let extra = least; extra <= least + 3 && !cells; extra++) cells = order.map((c) => [...t.slice(0, c), t.slice(c, c + extra + 1).join(" "), ...t.slice(c + extra + 1)]).find(fits);
    out.push(cells ?? t);
  }
  return out;
}

/** KiCad .pos files are whitespace-separated with a "# Ref Val Package PosX PosY Rot Side" header. */
export const splitPosFile = splitAlignedTable;

/** Eagle's mount files (.mnt top, .mnb bottom): "C1 12.70 5.08 90 100n 0603" a line, millimetres, no header. */
export function parseEagleMount(text: string, side: "TOP" | "BOTTOM"): PlacementRow[] {
  const out: PlacementRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    const [x, y, rot] = [Number(t[1]), Number(t[2]), Number(t[3])];
    if (t.length < 4 || !/^[A-Za-z]/.test(t[0]) || ![x, y, rot].every(Number.isFinite)) continue;
    out.push({ refDes: t[0].toUpperCase(), x, y, rotation: ((rot % 360) + 360) % 360, side, value: t[4] ?? null, footprint: t[5] ?? null });
  }
  return out;
}

/**
 * The placements of one pick-and-place file, whatever tool wrote it: a spreadsheet or CSV (any sheet), a table lined
 * up with spaces (KiCad .pos, Altium .txt), a UTF-16 file (EasyEDA), Eagle's .mnt / .mnb. A file for one side that
 * has no side column says the side in its name ("…-bottom-pos.csv"). Throws when nothing in it reads as placements.
 */
export function readPlacementFile(bytes: Uint8Array, name: string): { placements: PlacementRow[]; unit: "mm" | "mil" | "in"; skipped: number } {
  const spreadsheet = /\.(xlsx|xlsm|xls)$/i.test(name);
  const text = spreadsheet ? "" : decodeText(bytes);
  if (/\.mn[tb]$/i.test(name)) {
    const placements = parseEagleMount(text, /\.mnb$/i.test(name) ? "BOTTOM" : "TOP");
    if (!placements.length) throw new Error("No placements in the mount file.");
    return { placements, unit: "mm", skipped: 0 };
  }
  const tables: string[][][] = [];
  if (!/\.pos$/i.test(name)) {
    try {
      tables.push(...readSheets(bytes, /\.[a-z0-9]{2,5}$/i.test(name) && /\.(xlsx|xlsm|xls|csv|tsv|txt)$/i.test(name) ? name : `${name}.txt`).map((s) => s.rows));
    } catch {
      // Not a sheet this reader opens: the aligned-text reading below may still take it.
    }
  }
  if (!spreadsheet) {
    tables.push(splitAlignedTable(text));
    // A list with notes above its header ("*Pick And Place List", "*Company=" …, then "*No;Value;Package;X;Y;…"):
    // the notes hide the separator from a reader that guesses it from the first lines, so each is tried outright.
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    for (const sep of [";", "\t", ","]) if (lines.some((l) => l.split(sep).length >= 4)) tables.push(lines.map((l) => l.replace(/^\*/, "").split(sep).map((c) => c.trim().replace(/^"(.*)"$/, "$1"))));
  }
  let best: ReturnType<typeof parseCentroid> | null = null;
  let failure: unknown = null;
  for (const rows of tables) {
    try {
      const r = parseCentroid(rows);
      if (r.placements.length > (best?.placements.length ?? 0)) best = r;
    } catch (e) {
      failure ??= e;
    }
  }
  if (!best) throw failure instanceof Error ? failure : new Error("No header with designator and X/Y columns found.");
  if (best.placements.every((p) => p.side === "TOP") && /bot|back|[-_.]b[-_.]|b_cu/i.test(name) && !/top/i.test(name)) best = { ...best, placements: best.placements.map((p) => ({ ...p, side: "BOTTOM" as const })) };
  return best;
}

/**
 * A placement file as the plain text the Gerber part finder reads (src/lib/board/find-parts.ts): a text file as it
 * is; a workbook, UTF-16 text or a format of its own as one table in millimetres. An Excel file decoded as text is
 * noise, and the finder then read the board as if it had no placement file.
 */
export function placementText(name: string, bytes: Uint8Array): { name: string; text: string } {
  if (plainPlacementFile(bytes, name) && !/\.(xlsx|xlsm|xls)$/i.test(name)) return { name, text: new TextDecoder().decode(bytes) };
  try {
    return { name: `${name.replace(/\.[a-z0-9]{2,5}$/i, "")}.csv`, text: placementsCsv(readPlacementFile(bytes, name).placements) };
  } catch {
    return { name, text: new TextDecoder().decode(bytes) };
  }
}

/** Whether the old plain reading (UTF-8 text or a workbook, one table) would take the file as it is. */
export const plainPlacementFile = (bytes: Uint8Array, name: string) => !utf16Of(bytes) && /\.(xlsx|xlsm|xls|csv|tsv|pos)$/i.test(name);

/** Placements as one plain table in millimetres: what several files (one a side), or a file in a format of its own, are brought to. */
export function placementsCsv(rows: PlacementRow[]): string {
  const cell = (v: string | number | null) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return ["Designator,Mid X (mm),Mid Y (mm),Rotation,Layer,Footprint,Comment,Pins,Mount", ...rows.map((p) => [p.refDes, p.x, p.y, p.rotation, p.side === "BOTTOM" ? "Bottom" : "Top", p.footprint, p.value, p.pins ?? null, p.mount ?? null].map(cell).join(","))].join("\n") + "\n";
}
