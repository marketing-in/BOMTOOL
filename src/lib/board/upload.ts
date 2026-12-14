import { unzipSync } from "fflate";
import { classifyLayer, fileFunctionFor, fromX2, looksExcellon, looksGerber, readLayerReport, type LayerInfo, type LayerReport } from "./layers";
import { normaliseBoardSet } from "./normalise";
import { mapCentroidHeader, placementsCsv, plainPlacementFile, readPlacementFile, type PlacementRow } from "./centroid";
import { readSheets } from "@/lib/bom/parse";
import { autoMap, detectHeaderRow } from "@/lib/bom/columns";

/**
 * A placement (XY / pick-and-place) file given where the BoM goes: its table has designators and X and Y, and no
 * column a BoM is read by — no part number, description or value. Its header says so ("RefDes | Layer | Orient. | X |
 * Y"), whatever tool wrote it. Such a file places the parts; it is not the BoM.
 */
export function isPlacementOnly(f: UploadFile): boolean {
  if (!/\.(xlsx|xlsm|xls|csv|tsv|txt|pos|mnt|mnb)$/i.test(f.name)) return false;
  if (/\.(pos|mnt|mnb)$/i.test(f.name)) return true;
  try {
    const sheets = readSheets(f.bytes, f.name).filter((s) => s.rows.length > 1);
    return (
      sheets.length > 0 &&
      sheets.every((s) => {
        const at = s.rows.slice(0, 40).findIndex((r) => {
          const m = mapCentroidHeader(r);
          return m.ref !== undefined && m.x !== undefined && m.y !== undefined;
        });
        if (at < 0) return false;
        const h = detectHeaderRow(s.rows);
        const fields = autoMap(s.rows[h] ?? [], s.rows.slice(h + 1)).mapping;
        return !fields.some((x) => x === "mpn" || x === "description" || x === "value" || x === "customerPn");
      })
    );
  } catch {
    return false;
  }
}

/** Does a spreadsheet hold a table with designators and X/Y (on any sheet)? */
function holdsPlacements(f: UploadFile): boolean {
  if (!/\.(xlsx|xlsm|xls|csv|tsv)$/i.test(f.name)) return false;
  try {
    return readSheets(f.bytes, f.name).some((s) =>
      s.rows.slice(0, 40).some((r) => {
        const m = mapCentroidHeader(r);
        return m.ref !== undefined && m.x !== undefined && m.y !== undefined;
      }),
    );
  } catch {
    return false;
  }
}
import type { PanelFacts } from "./panel";

/** Uploads are capped before and after unzipping (a small zip can expand enormously). */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** Two readings of one board come out the same size; another board's Gerbers do not (a tenth of a millimetre apart at most). */
export function sameBoardSize(a: { widthMm: number; heightMm: number }, b: { width: number; height: number }): boolean {
  return Math.abs(a.widthMm - b.width) <= 0.1 && Math.abs(a.heightMm - b.height) <= 0.1;
}
const MAX_EXPANDED_BYTES = 80 * 1024 * 1024;
const MAX_ENTRY_BYTES = 25 * 1024 * 1024;

/** `path`: where it was inside the archives it came from ("Gerbers/Top.gbr", "fab.zip/out/Top.gbr"); absent at the top. */
export type UploadFile = { name: string; bytes: Uint8Array; path?: string };
export type BoardFiles = {
  gerbers: { name: string; text: string }[];
  centroid: UploadFile | null;
  /** Files that were neither a fabrication layer nor a centroid (readme, drawings, BoM…). */
  skipped: string[];
  /** Set when the Gerbers were a panel: `gerbers` then hold one board of it. */
  panel: PanelFacts | null;
  /** What the upload did to make the set readable (a panel cut to one board, a drill file rewritten). */
  notes: string[];
};

const isZip = (b: Uint8Array) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const starts = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((v, i) => b[i] === v);

/**
 * An archive this tool cannot open, by its first bytes (the name can lie): "RAR", "7-Zip", "gzip / tar". null for
 * everything else. sortBoardFiles unpacks .zip itself; a RAR is unpacked before it by openArchives()
 * (src/lib/board/archive.ts). Anything left would be taken for one unknown file and dropped without a word.
 */
export function unreadableArchive(bytes: Uint8Array): string | null {
  if (starts(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return "RAR";
  if (starts(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return "7-Zip";
  if (starts(bytes, [0x1f, 0x8b])) return "gzip / tar";
  return null;
}
const decoder = new TextDecoder("utf-8");
const OFFICE_FILE = /[.](xlsx|xlsm|xlsb|docx|pptx|ods|odt)$/i;

const LIMITS = { expanded: MAX_EXPANDED_BYTES, entry: MAX_ENTRY_BYTES };
/** The caps on what an archive may unpack to (also for RAR: src/lib/board/archive.ts). */
export const BOARD_LIMITS = LIMITS;

/** How deep archives inside archives are opened (a zip in a zip in a zip …). */
export const MAX_ARCHIVE_DEPTH = 4;

/** A zip that is an archive of files (not a workbook or a document, which are zips inside). */
export const isFileZip = (f: UploadFile) => isZip(f.bytes) && !OFFICE_FILE.test(f.name);

/**
 * Opens the zips among the files — and the zips inside those, down to MAX_ARCHIVE_DEPTH — and returns every file in
 * their place with the folder it came from in `path`. Folders, hidden files and macOS's own copies are left out, and
 * the whole may not unpack to more than the limit. A RAR or 7-Zip found inside is passed on as it is (openArchives
 * opens RARs; anything else is refused by name).
 */
export function unzipDeep(files: UploadFile[], limits = LIMITS, budget = { expanded: 0 }, depth = 0): UploadFile[] {
  const out: UploadFile[] = [];
  for (const f of files) {
    if (!isFileZip(f)) {
      out.push(f);
      continue;
    }
    if (depth >= MAX_ARCHIVE_DEPTH) throw new Error(`“${f.name}” holds archives more than ${MAX_ARCHIVE_DEPTH} deep — unpack it and upload the board files.`);
    const entries = unzipSync(f.bytes, {
      filter: (e) => !e.name.endsWith("/") && !e.name.startsWith("__MACOSX/") && !/(^|\/)\./.test(e.name) && e.originalSize <= limits.entry,
    });
    const inner: UploadFile[] = [];
    for (const [path, bytes] of Object.entries(entries)) {
      budget.expanded += bytes.length;
      if (budget.expanded > limits.expanded) throw new Error(`The zip expands to more than ${Math.round(limits.expanded / 1048576)} MB — upload the board files only.`);
      // The archive's own name is part of the path only below the top: a zip uploaded on its own is the set itself.
      inner.push({ name: path.split("/").pop() ?? path, bytes, path: f.path ? `${f.path}/${path}` : depth ? `${f.name}/${path}` : path });
    }
    out.push(...unzipDeep(inner, limits, budget, depth + 1));
  }
  return out;
}

/**
 * A report a CAD tool writes beside its Gerbers — Altium's layer report (.EXTREP), Gerber and drill reports (.REP,
 * .DRR), layer pairs (.LDP), aperture lists (.APR, .APR_LIB), "Status Report.Txt", a design-rule check — or a document
 * (.html, .pdf, .log). Never a placement file and never a layer, whatever words it holds ("Top Designator" in a layer
 * report is a layer's name, not a column of designators). The layer report is read for the layers' roles.
 */
const REPORT_NAME = /\.(extrep|rep|drr|ldp|apr|apr_lib|drc|html?|pdf|log|lst|rul|out)$/i;
const REPORT_TEXT = /Gerber File Extension Report|NCDrill File Report|Layer Pairs Export File|^\s*Output\s*:.*\n(?:.*\n)*?\s*Files Generated\s*:|^\s*Generating\s*:.*\n\s*File\s*:|AutoAperture\s*=|Design Rule (?:Check|Verification) Report/im;
export function isCamReport(name: string, text: string): boolean {
  const head = text.slice(0, 3000);
  if (looksGerber(head) || looksExcellon(head)) return false;
  return REPORT_NAME.test(name) || REPORT_TEXT.test(head);
}

/** An X2 field holds no comma, star or percent sign. */
const field = (s: string) => s.replace(/[*%,]+/g, " ").replace(/\s+/g, " ").trim();
/** A profile layer that draws something: an empty one does not outrank the layers that do draw the edge. */
const draws = (text: string) => /D0?1\*|G36\*/.test(text);

/**
 * The set's layers with their roles settled (Phase 87, P1·5), written into each file as its Gerber X2 file function so
 * every reader after the upload — the drawing, the part reader, a later measurement — reads them the same:
 *   1. what the CAD tool's layer report says a file is (Altium's .EXTREP: ".GM Profile", ".GM2 Mechanical 2") wins over
 *      its extension;
 *   2. where the set has a profile that draws (Gerber X2 `Profile`, KiCad Edge.Cuts, Altium .GM), it alone is the
 *      board's edge: a keep-out or mechanical layer beside it — the same edge plus keep-out lines, dimensions, a frame —
 *      is a drawing, named and kept out of the board.
 * A file whose own file function the reader understands is left as it is; one with a function it does not (X2
 * `Other,…`) gets the settled one written before it, which both readers take. Pure.
 */
export function layerRoles<T extends { name: string; text: string }>(files: T[], report: LayerReport | null): { files: T[]; note: string | null } {
  const infos = files.map((f) => classifyLayer(f.name, f.text, report ?? undefined));
  const profile = infos.some((i, k) => i.type === "outline" && i.edge === "profile" && draws(files[k].text));
  const copperLayers = infos.filter((i) => i.type === "copper").length;
  const demoted: string[] = [];
  const out = files.map((f, k) => {
    let info: LayerInfo = infos[k];
    if (profile && info.type === "outline" && info.edge !== "profile") {
      info = { type: "drawing", side: "all", label: info.edge === "keep-out" ? "Keep-out layer" : info.edge === "mechanical" ? "Mechanical layer" : "Outline drawing" };
      demoted.push(f.name);
    }
    if (fromX2(f.text.slice(0, 4000)) || !looksGerber(f.text)) return f;
    const plain = classifyLayer(f.name, f.text);
    const same = plain.type === info.type && plain.side === info.side && plain.edge === info.edge && plain.label === info.label;
    if (same) return f;
    const fn = info.type === "drawing" ? `OtherDrawing,${field(info.label ?? "Drawing")}` : fileFunctionFor(info, copperLayers);
    return fn ? { ...f, text: `%TF.FileFunction,${fn}*%\n${f.text}` } : f;
  });
  const note = demoted.length ? `The board's edge is the profile layer; ${demoted.join(", ")} ${demoted.length === 1 ? "is a keep-out or mechanical layer and was" : "are keep-out or mechanical layers and were"} not used for the board's size.` : null;
  return { files: out, note };
}

/** The folder a file came from ("" at the top of the archive). */
const folderOf = (f: { path?: string }) => (f.path?.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "");

/** Folder names that say "the board's layers" and names that say "not these" (a panel, an old revision, a stencil). */
const GOOD_FOLDER = /gerber|gbr|\bfab|fabricat|\bcam\b|manufactur|production|\bpcb\b|output/i;
const POOR_FOLDER = /panel|array|\bold\b|archive|backup|\bprev|obsolete|superseded|stencil|\bpaste\b|\bassy|assembl|\bdoc|drawing|\bpdf|3d|step\b/i;

/**
 * Archives that hold more than one set of layers (the board and its panel, this revision and the last, the CAM output
 * and a copy): the set to read is the folder with the most of the board's layers, a folder named for the Gerbers
 * before one named for a panel, an old revision or a stencil. A folder that draws the same copper, mask or legend
 * again is another set and is left out; others join it only with kinds it has none of (a drill folder beside the
 * Gerber folder); exact copies are dropped. One set: everything as it was.
 */
export function pickLayerSet<T extends { name: string; text: string; folder: string }>(files: T[]): { files: T[]; note: string | null } {
  const keyOf = (f: T) => {
    const l = classifyLayer(f.name, f.text);
    return `${l.type}:${l.side}:${l.index ?? ""}`;
  };
  const keyed = files.map((f) => ({ f, key: keyOf(f) }));
  const folders = [...new Set(keyed.map((k) => k.f.folder))];
  const repeats = new Set<string>();
  const seen = new Map<string, string>();
  for (const k of keyed) {
    const at = seen.get(k.key);
    if (at !== undefined && at !== k.f.folder) repeats.add(k.key);
    else seen.set(k.key, k.f.folder);
  }
  if (folders.length < 2 || !repeats.size) return { files, note: null };
  const score = (folder: string) => {
    const keys = new Set(keyed.filter((k) => k.f.folder === folder).map((k) => k.key));
    const base = folder.split("/").pop() ?? folder;
    return [...keys].filter((k) => /^(copper|soldermask|silkscreen|outline|drill):/.test(k)).length * 2 + keys.size + (GOOD_FOLDER.test(base) ? 3 : 0) - (POOR_FOLDER.test(folder) ? 6 : 0);
  };
  const order = [...folders].sort((a, b) => score(b) - score(a) || a.length - b.length);
  const kept: T[] = [];
  const have = new Set<string>();
  /** Each kept layer's drawing and its folder: the same drawing in another folder is a copy. */
  const texts = new Map<string, string>();
  const dropped = new Set<string>();
  for (const folder of order) {
    const inHere = keyed.filter((k) => k.f.folder === folder);
    const first = folder === order[0];
    // A folder that draws the board's copper, mask or legend again is another set (a panel, an old revision): none of
    // it is used. One that only adds a kind the set lacks (its drills) fills in.
    if (!first && inHere.some((k) => /^(copper|soldermask|silkscreen):/.test(k.key) && have.has(k.key))) {
      dropped.add(folder || "(top)");
      continue;
    }
    for (const k of inHere) {
      const copyOf = texts.get(k.f.text);
      if (copyOf !== undefined && copyOf !== folder) continue;
      if (!first && have.has(k.key)) {
        dropped.add(folder || "(top)");
        continue;
      }
      kept.push(k.f);
      texts.set(k.f.text, folder);
    }
    for (const k of inHere) have.add(k.key);
  }
  const chosen = order[0] || "the top of the archive";
  const note = dropped.size ? `The archive holds more than one set of layers: read the set in “${chosen}”; left out the repeated layers in ${[...dropped].map((d) => `“${d}”`).join(", ")}.` : null;
  return { files: kept, note };
}

/**
 * Opens zips (and zips inside them), then sorts every file into Gerber/drill layers and one centroid file. The layers
 * come back readable: named, one set where the archive holds several (pickLayerSet), a panel cut to one board, a
 * Gerber-format drill file as Excellon (normalise.ts).
 */
export function sortBoardFiles(files: UploadFile[], limits = LIMITS): BoardFiles {
  for (const f of files) {
    const archive = unreadableArchive(f.bytes);
    if (archive) throw new Error(`“${f.path ?? f.name}” is a ${archive} archive. This tool opens .zip and .rar archives: unpack it and upload the files inside, or pack them again as a .zip.`);
  }
  const flat = unzipDeep(files, limits);
  for (const f of flat) {
    const archive = unreadableArchive(f.bytes);
    if (archive) throw new Error(`“${f.path ?? f.name}” is a ${archive} archive inside the upload. This tool opens .zip and .rar archives: unpack it and upload the files inside, or pack them again as a .zip.`);
  }

  const out: BoardFiles = { gerbers: [], centroid: null, skipped: [], panel: null, notes: [] };
  const layerFiles: { name: string; text: string; folder: string }[] = [];
  const placementFiles: UploadFile[] = [];
  const read = flat.map((f) => ({ f, text: decoder.decode(f.bytes.subarray(0, Math.min(f.bytes.length, limits.entry))) }));
  // The CAD tool's layer report, when it wrote one: it says what each layer file is (layerRoles).
  const report = read.map(({ f, text }) => (/\.extrep$|report/i.test(f.name) || /Gerber File Extension Report/i.test(text.slice(0, 2000)) ? readLayerReport(f.name, text) : null)).find((r) => r) ?? null;
  /** Fab notes (a read-me with the board's thickness, finish, copper): kept with the set, read for its build. */
  const fabNotes: { name: string; text: string }[] = [];
  for (const { f, text } of read) {
    const head = text.slice(0, 2000);
    // A CAD tool's report or a document: neither placements nor a layer, whatever words it holds.
    if (isCamReport(f.name, text)) {
      out.skipped.push(f.name);
      continue;
    }
    // By its name (Eagle's .mnt / .mnb mount files among them) or by what its first lines hold.
    const looksCentroid = /pick|place|centroid|\.pos$|\.mn[tb]$|xy|position|(^|[-_ .])cpl([-_ .]|$)/i.test(f.name) || /designator|refdes|mid x|posx/i.test(head);
    if ((looksCentroid || holdsPlacements(f)) && !/%FS|M48/.test(text.slice(0, 500))) {
      placementFiles.push(f);
      continue;
    }
    const layer = classifyLayer(f.name, text, report ?? undefined);
    if (layer.stack) fabNotes.push({ name: f.name, text });
    else if (layer.type !== "unknown") layerFiles.push({ name: f.name, text, folder: folderOf(f) });
    else out.skipped.push(f.name);
  }
  const set = pickLayerSet(layerFiles);
  const roles = layerRoles(set.files.map(({ name, text }) => ({ name, text })), report);
  out.gerbers = roles.files;
  if (set.note) out.notes.push(set.note);
  if (roles.note) out.notes.push(roles.note);
  // One plain file is used as it is. Several (one a side, as KiCad and Eagle write them), or one in a format of its
  // own (UTF-16 from EasyEDA, a table lined up with spaces from Altium, Eagle's mount files), are read here and
  // handed on as one plain table — so both sides arrive, whatever wrote them.
  if (placementFiles.length === 1 && plainPlacementFile(placementFiles[0].bytes, placementFiles[0].name)) out.centroid = placementFiles[0];
  else if (placementFiles.length) {
    const rows = new Map<string, PlacementRow>();
    const used: string[] = [];
    for (const f of placementFiles) {
      try {
        const before = rows.size;
        for (const p of readPlacementFile(f.bytes, f.name).placements) if (!rows.has(p.refDes)) rows.set(p.refDes, p);
        if (rows.size > before) used.push(f.name);
      } catch {
        out.skipped.push(f.name);
      }
    }
    if (rows.size) {
      out.centroid = { name: used.length === 1 ? used[0].replace(/\.[^.]+$/, "") + ".csv" : "placements.csv", bytes: new TextEncoder().encode(placementsCsv([...rows.values()])) };
      if (used.length > 1) out.notes.push(`${used.length} placement files read as one: ${used.join(", ")}.`);
    } else out.centroid = placementFiles[0];
  }
  if (out.gerbers.length) {
    const set = normaliseBoardSet(out.gerbers);
    out.gerbers = set.gerbers;
    out.panel = set.panel;
    out.notes = [...out.notes, ...set.notes];
  }
  // A fab note goes with a set of layers (it is kept in the board's file list, read for the board's build — see
  // src/lib/board/stackup.ts); without layers there is no board for it to describe.
  if (out.gerbers.some((g) => classifyLayer(g.name, g.text).type !== "drawing")) out.gerbers.push(...fabNotes);
  else out.skipped.push(...fabNotes.map((n) => n.name));
  return out;
}
