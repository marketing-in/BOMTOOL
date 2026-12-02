import { unzipSync } from "fflate";
import { classifyLayer } from "./layers";
import { normaliseBoardSet } from "./normalise";
import { mapCentroidHeader, placementsCsv, plainPlacementFile, readPlacementFile, type PlacementRow } from "./centroid";
import { readSheets } from "@/lib/bom/parse";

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
const MAX_EXPANDED_BYTES = 80 * 1024 * 1024;
const MAX_ENTRY_BYTES = 25 * 1024 * 1024;

export type UploadFile = { name: string; bytes: Uint8Array };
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

/**
 * Opens zips (one level deep), then sorts every file into Gerber/drill layers and one centroid file. The layers
 * come back readable: named, a panel cut to one board, a Gerber-format drill file as Excellon (normalise.ts).
 */
export function sortBoardFiles(files: UploadFile[], limits = LIMITS): BoardFiles {
  const flat: UploadFile[] = [];
  let expanded = 0;
  for (const f of files) {
    const archive = unreadableArchive(f.bytes);
    if (archive) throw new Error(`“${f.name}” is a ${archive} archive. This tool opens .zip and .rar archives: unpack it and upload the files inside, or pack them again as a .zip.`);
    // A workbook is a zip inside, but it is one file: it may hold the placement table.
    if (!isZip(f.bytes) || OFFICE_FILE.test(f.name)) {
      flat.push(f);
      continue;
    }
    const entries = unzipSync(f.bytes, {
      filter: (e) => !e.name.endsWith("/") && !e.name.startsWith("__MACOSX/") && !/(^|\/)\./.test(e.name) && e.originalSize <= limits.entry,
    });
    for (const [path, bytes] of Object.entries(entries)) {
      expanded += bytes.length;
      if (expanded > limits.expanded) throw new Error(`The zip expands to more than ${Math.round(limits.expanded / 1048576)} MB — upload the board files only.`);
      flat.push({ name: path.split("/").pop() ?? path, bytes });
    }
  }

  const out: BoardFiles = { gerbers: [], centroid: null, skipped: [], panel: null, notes: [] };
  const placementFiles: UploadFile[] = [];
  for (const f of flat) {
    const text = decoder.decode(f.bytes.subarray(0, Math.min(f.bytes.length, limits.entry)));
    const head = text.slice(0, 2000);
    // By its name (Eagle's .mnt / .mnb mount files among them) or by what its first lines hold.
    const looksCentroid = /pick|place|centroid|\.pos$|\.mn[tb]$|xy|position|(^|[-_ .])cpl([-_ .]|$)/i.test(f.name) || /designator|refdes|mid x|posx/i.test(head);
    if ((looksCentroid || holdsPlacements(f)) && !/%FS|M48/.test(text.slice(0, 500))) placementFiles.push(f);
    else if (classifyLayer(f.name, text).type !== "unknown") out.gerbers.push({ name: f.name, text });
    else out.skipped.push(f.name);
  }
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
  return out;
}
