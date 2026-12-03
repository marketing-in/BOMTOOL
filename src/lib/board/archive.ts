import { readFile } from "node:fs/promises";
import path from "node:path";
import { BOARD_LIMITS, MAX_ARCHIVE_DEPTH, unreadableArchive, unzipDeep, type UploadFile } from "./upload";

/**
 * The RAR reader's WebAssembly, read once from where the package keeps it and handed to the reader, so it does not
 * depend on the package finding its own file (it does not on Vercel). Undefined: let the package load it itself.
 */
let wasm: Promise<ArrayBuffer | undefined> | null = null;
const unrarWasm = () =>
  (wasm ??= readFile(path.join(process.cwd(), "node_modules", "node-unrar-js", "dist", "js", "unrar.wasm")).then(
    (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer,
    () => undefined,
  ));

/**
 * Customers send Gerbers as .rar about as often as .zip, and an archive often holds folders and other archives — a zip
 * inside the zip, a RAR inside it. This opens every zip and RAR among the uploaded files, and those inside them down to
 * MAX_ARCHIVE_DEPTH, and returns their files in their place with the folder each came from (`path`); everything else
 * is passed through untouched. The same caps hold throughout: hidden and oversized entries are left out, and the
 * whole may not unpack to more than the limit. Server only: the RAR reader (node-unrar-js, WebAssembly) is loaded on
 * first use.
 */
export async function openArchives(files: UploadFile[], limits = BOARD_LIMITS, budget = { expanded: 0 }, depth = 0): Promise<UploadFile[]> {
  const out: UploadFile[] = [];
  for (const f of unzipDeep(files, limits, budget, depth)) {
    if (unreadableArchive(f.bytes) !== "RAR") {
      out.push(f);
      continue;
    }
    if (depth >= MAX_ARCHIVE_DEPTH) throw new Error(`“${f.path ?? f.name}” holds archives more than ${MAX_ARCHIVE_DEPTH} deep — unpack it and upload the board files.`);
    const { createExtractorFromData } = await import("node-unrar-js");
    let inner: UploadFile[];
    try {
      const data = f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) as ArrayBuffer;
      const wasmBinary = await unrarWasm();
      const extractor = await createExtractorFromData(wasmBinary ? { data, wasmBinary } : { data });
      // The reader's iterators must be run to the end, or it keeps the archive open.
      const headers = [...extractor.getFileList().fileHeaders];
      if (headers.some((h) => h.flags.encrypted)) throw new Error("it is password-protected");
      const wanted = headers.filter((h) => !h.flags.directory && !/(^|[\\/])(\.|__MACOSX[\\/])/.test(h.name) && h.unpSize <= limits.entry);
      budget.expanded += wanted.reduce((s, h) => s + h.unpSize, 0);
      if (budget.expanded > limits.expanded) throw new Error(`it expands to more than ${Math.round(limits.expanded / 1048576)} MB — upload the board files only`);
      const names = new Set(wanted.map((h) => h.name));
      const extracted = [...extractor.extract({ files: (h) => names.has(h.name) }).files];
      inner = [];
      for (const x of extracted) {
        if (!x.extraction) continue;
        const rel = x.fileHeader.name.replace(/\\/g, "/");
        inner.push({ name: rel.split("/").pop() ?? rel, bytes: x.extraction, path: f.path ? `${f.path}/${rel}` : depth ? `${f.name}/${rel}` : rel });
      }
    } catch (e) {
      throw new Error(`“${f.path ?? f.name}” could not be opened: ${e instanceof Error && e.message ? e.message : "the RAR archive is damaged"}.`);
    }
    // What the RAR held may hold archives of its own.
    out.push(...(await openArchives(inner, limits, budget, depth + 1)));
  }
  return out;
}
