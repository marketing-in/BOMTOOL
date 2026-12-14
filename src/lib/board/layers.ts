/**
 * Says what a fabrication file is. In order of trust: the Gerber X2 attribute, a KiCad name, the extension, the
 * file's own format (Excellon), a comment in its head that names the layer, and its bare name. The names live in
 * one table (cam-names.ts).
 */
import { CAM_COMMENTS, GERBER_EXTENSIONS, layerFromExtension, layerFromWords } from "./cam-names";
import { readFabNote, type NoteStack } from "./stackup";

export type LayerType = "outline" | "copper" | "soldermask" | "silkscreen" | "solderpaste" | "drill" | "drawing" | "unknown";
export type LayerSide = "top" | "bottom" | "inner" | "all";
/**
 * What an outline layer is for (Phase 87, P1·5): the board's `profile` (Gerber X2 `Profile`, KiCad Edge.Cuts, Altium
 * .GM), or a `keep-out` or `mechanical` layer that may draw the edge and more besides (keep-out lines, dimensions, a
 * frame). Where a set has a profile, it alone is the board.
 */
export type EdgeRole = "profile" | "keep-out" | "mechanical";
/**
 * `label` names a layer the picture leaves out ("Via plugging", "Drill drawing"). `stack`: a fab note among the files
 * (a plain-text read-me), with what it says of the board's build — thickness, finish, copper (src/lib/board/stackup.ts).
 */
export type LayerInfo = { type: LayerType; side: LayerSide; index?: number; label?: string; edge?: EdgeRole; stack?: NoteStack };

/** A CAD tool's layer report: what each extension in the set is, in the tool's own words (".GM" → "Profile"). */
export type LayerReport = Map<string, string>;

const KICAD: [RegExp, LayerInfo][] = [
  [/F[._-]Cu/i, { type: "copper", side: "top" }],
  [/B[._-]Cu/i, { type: "copper", side: "bottom" }],
  [/In(\d+)[._-]Cu/i, { type: "copper", side: "inner" }],
  [/F[._-]Mask/i, { type: "soldermask", side: "top" }],
  [/B[._-]Mask/i, { type: "soldermask", side: "bottom" }],
  [/F[._-]Silk/i, { type: "silkscreen", side: "top" }],
  [/B[._-]Silk/i, { type: "silkscreen", side: "bottom" }],
  [/F[._-]Paste/i, { type: "solderpaste", side: "top" }],
  [/B[._-]Paste/i, { type: "solderpaste", side: "bottom" }],
  [/Edge[._-]Cuts/i, { type: "outline", side: "all", edge: "profile" }],
];

/** RS-274X: a format statement, a unit or an aperture definition near the top. */
export const looksGerber = (text: string) => /%FS[LTD]?[AI]?X\d\dY\d\d|%MO(MM|IN)\*%|%ADD\d+[A-Za-z]/.test(text.slice(0, 6000));

/** Excellon: the M48 header, or tool definitions with a diameter, in a file that is not a Gerber. */
export const looksExcellon = (text: string) => {
  const head = text.slice(0, 4000);
  return !looksGerber(head) && (/^\s*M48\b/m.test(head) || (/^T\d+(?:[FS][\d.]+)*C[\d.]+/m.test(head) && /^(?:X[+-]?[\d.]+)?Y?[+-]?[\d.]+\s*$/m.test(text.slice(0, 20000))));
};

/** The X2 file function, from the attribute itself or from the comment form KiCad and others also write. */
export function fromX2(head: string): LayerInfo | null {
  const x2 = head.match(/%TF\.FileFunction,([^*]+)\*%/) ?? head.match(/G04\s*#@!\s*TF\.FileFunction,([^*]+)\*/);
  if (!x2) return null;
  const f = x2[1].split(",").map((s) => s.trim());
  const side: LayerSide = /Top/i.test(x2[1]) ? "top" : /Bot/i.test(x2[1]) ? "bottom" : /Inr/i.test(x2[1]) ? "inner" : "all";
  const idx = f[1]?.match(/^L(\d+)$/)?.[1];
  if (f[0] === "Copper") return { type: "copper", side, index: idx ? Number(idx) : undefined };
  if (f[0] === "Soldermask") return { type: "soldermask", side };
  if (f[0] === "Legend") return { type: "silkscreen", side };
  if (f[0] === "Paste") return { type: "solderpaste", side };
  if (f[0] === "Profile") return { type: "outline", side: "all", edge: "profile" };
  if (/^(Plated|NonPlated)$/.test(f[0])) return { type: "drill", side: "all" };
  // Drawings by the specification's own names (Gerber Layer Format Specification, §5.6.3 .FileFunction): never the
  // board's copper or its edge. The upload writes `OtherDrawing` into a keep-out or mechanical layer a profile outranks.
  const drawn = DRAWING_FUNCTIONS[f[0]];
  if (drawn) return { type: "drawing", side: "all", label: f[0] === "OtherDrawing" && f[1] ? f.slice(1).join(", ") : drawn };
  return null;
}

const DRAWING_FUNCTIONS: Record<string, string> = {
  Drillmap: "Drill drawing",
  FabricationDrawing: "Fabrication drawing",
  AssemblyDrawing: "Assembly drawing",
  ArrayDrawing: "Panel drawing",
  Vcutmap: "V-score drawing",
  OtherDrawing: "Drawing",
};

/**
 * The layer a CAD tool's layer report gives a file (Altium's .EXTREP: ".GM  Profile", ".GKO  Keep-Out Layer"), by its
 * extension. Words this reader knows give the layer; a mechanical, designator, pad-master or drill-guide layer is a
 * drawing; anything else is left to the extension. Null when the report does not name the file.
 */
function fromReport(base: string, report: LayerReport | undefined): LayerInfo | null {
  const ext = base.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  const said = ext ? report?.get(ext) : undefined;
  if (!said) return null;
  // An assembly drawing by its short names first ("ASM TOP", "ASSY BOT"): the words reader would take "ASM" for a solder
  // mask, and a second mask over the copper hides the pads (a 12-layer board lost half its lands so).
  if (/\b(asm|assy|assembly)\b/i.test(said)) return { type: "drawing", side: "all", label: said.trim() };
  const known = layerFromWords(said);
  if (known) {
    // The extension's reading keeps its layer number when the report agrees with it.
    const byExt = layerFromExtension(ext!);
    return byExt && byExt.type === known.type && byExt.side === known.side && byExt.edge === known.edge ? byExt : known;
  }
  if (/mechanical|mech\b|designator|pad\s*master|drill\s*(guide|drawing)|assembly|courtyard|component\s*(outline|centre|center)|dimension/i.test(said)) return { type: "drawing", side: "all", label: said.trim() };
  return null;
}

/**
 * Reads a CAD tool's layer report among the files, or null: Altium's Gerber File Extension Report (.EXTREP), a table of
 * extension and layer — ".GTO   Top Overlay", ".GM   Profile". Other report files are not layer files and are not
 * read for this.
 */
export function readLayerReport(name: string, text: string): LayerReport | null {
  if (!/\.extrep$/i.test(name) && !/Gerber File Extension Report/i.test(text.slice(0, 2000))) return null;
  const out: LayerReport = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*\.([A-Za-z0-9]{1,6})\s{2,}(\S.*?)\s*$/);
    if (m) out.set(m[1].toLowerCase(), m[2]);
  }
  return out.size ? out : null;
}

/** The layer a comment at the top of the file names ("G04 -- layer:tl*"), as written. */
export function layerComment(content: string | undefined): string | null {
  const head = content?.slice(0, 4000) ?? "";
  for (const re of CAM_COMMENTS) {
    const m = head.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return null;
}

/**
 * PADS Layout's CAM output names its layers by level, not by side: "art001.pho" … "art004.pho" are the routing
 * (copper) layers 1 to 4; "sst001026.pho", "sm004028.pho", "sp001…" are the silkscreen, solder mask and paste of
 * level 1 (top) or the last level (bottom) — the first three figures are the level; "dd…" is the drill drawing,
 * "asm/ast/asb…" the assembly drawing. The side of the last copper level is only known from the whole set: copper
 * above level 1 is read as inner here, and the set makes its highest level the bottom (normaliseBoardSet).
 */
function padsLayer(base: string): LayerInfo | null {
  const m = base.match(/^(art|sst|ssb|smt|smb|sm|spt|spb|sp|dd|asm|ast|asb)(\d{3})\d*\.pho$/i);
  if (!m) return null;
  const kind = m[1].toLowerCase();
  const level = Number(m[2]);
  // The level decides (PADS writes "sst004…" for the bottom silkscreen): level 1 is the top, any other the bottom.
  const outer = (type: LayerType): LayerInfo => ({ type, side: level === 1 ? "top" : "bottom" });
  if (kind === "art") return level === 1 ? { type: "copper", side: "top", index: 1 } : { type: "copper", side: "inner", index: level };
  if (kind.startsWith("ss")) return outer("silkscreen");
  if (kind.startsWith("sm")) return outer("soldermask");
  if (kind.startsWith("sp")) return outer("solderpaste");
  if (kind === "dd") return { type: "drawing", side: "all", label: "Drill drawing" };
  return { type: "drawing", side: "all", label: "Assembly drawing" };
}

/**
 * `report`: the set's layer report (readLayerReport), when the CAD tool wrote one: it names each file's layer in the
 * tool's own words and is trusted after the X2 attribute, before the file's name.
 */
export function classifyLayer(filename: string, content?: string, report?: LayerReport): LayerInfo {
  const head = content?.slice(0, 4000) ?? "";
  const x2 = fromX2(head);
  if (x2) return x2;

  const base = filename.split(/[\\/]/).pop() ?? filename;
  const ext = base.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  const excellon = content !== undefined && looksExcellon(content);
  if (report && (content === undefined || looksGerber(content))) {
    const said = fromReport(base, report);
    if (said) return said;
  }

  for (const [re, info] of KICAD) {
    const m = filename.match(re);
    if (m) return { ...info, index: info.side === "inner" ? Number(m[1]) + 1 : undefined };
  }

  const pads = padsLayer(base);
  if (pads) return pads;
  const stem = ext ? base.slice(0, -(ext.length + 1)) : base;

  if (ext) {
    const byExt = layerFromExtension(ext);
    // A .txt (or .drl) that is not a drill file is a note, not a layer.
    if (byExt && !(byExt.type === "drill" && ext === "txt" && content !== undefined && !excellon && !looksGerber(content))) return byExt;
  }
  if (excellon) return { type: "drill", side: "all" };

  // A plain-text fab note beside the layers ("Read me.txt": thickness, finish, copper …): kept for what it says of the
  // board's build, never drawn (src/lib/board/stackup.ts).
  if (content !== undefined && !looksGerber(content)) {
    const stack = readFabNote(content);
    if (stack) return { type: "drawing", side: "all", label: "Fab note", stack };
  }

  // Only a Gerber can be named by a comment or by its name: given the content, it must be one; given only the
  // name, it must have no extension or a plain Gerber one ("readme.pdf" is not a layer).
  if (content !== undefined ? !looksGerber(content) : !!ext && !GERBER_EXTENSIONS.has(ext)) return { type: "unknown", side: "all" };
  const named = layerComment(content);
  const byComment = named ? layerFromWords(named) : null;
  if (byComment) return byComment;
  return layerFromWords(stem) ?? { type: "unknown", side: "all" };
}

/** The X2 file function for a layer we recognised, to write into a file that carries none. */
export function fileFunctionFor(info: LayerInfo, copperLayers = 2): string | null {
  const side = info.side === "top" ? "Top" : info.side === "bottom" ? "Bot" : null;
  switch (info.type) {
    case "copper":
      if (info.side === "top") return "Copper,L1,Top";
      if (info.side === "bottom") return `Copper,L${Math.max(2, copperLayers)},Bot`;
      return `Copper,L${info.index ?? 2},Inr`;
    case "soldermask":
      return side ? `Soldermask,${side}` : null;
    case "silkscreen":
      return side ? `Legend,${side}` : null;
    case "solderpaste":
      return side ? `Paste,${side}` : null;
    case "outline":
      return "Profile,NP";
    default:
      return null;
  }
}
