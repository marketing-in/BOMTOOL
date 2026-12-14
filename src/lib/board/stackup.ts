/**
 * The bare board's build — layers, thickness, finish, copper, mask and legend colour — with where each figure came
 * from (Phase 87, P0·4). A fab quotes from these figures: one that nobody said must not read like one the files said.
 * Each figure is, in this order of trust:
 *   - `spec`:    said by the BoM (its bare-board line or details sheet) or the project's board spec;
 *   - `file`:    read from a fab note that came with the Gerbers ("Read me.txt": "PCB Thickness: 1.6mm");
 *   - `gerbers`: counted in the Gerbers themselves (the copper layers);
 *   - `assumed`: nobody said — the usual value, to be confirmed before the board is ordered.
 * A figure kept on the board from an earlier upload or a quick look's form, other than the usual value, counts as said
 * by the project. Pure: no database, no Next.js.
 */
import { parseBoardSpec, type BoardSpecText } from "@/lib/bom/bare-board";

/** What a fab note says of the board's build: only what it says. */
export type NoteStack = Pick<BoardSpecText, "layers" | "thicknessMm" | "copperOz" | "finish" | "mask" | "silk" | "material" | "sizeMm">;

export type StackField = "layers" | "thicknessMm" | "finish" | "copperOz" | "mask" | "silk";
export type Said = { by: "spec" } | { by: "file"; file: string } | { by: "gerbers" } | { by: "assumed" };
export type StackSaid = Record<StackField, Said>;
export type StackValues = { layers: number; thicknessMm: number; finish: string; copperOz: number; mask: string; silk: string };

/** The usual board, taken when nobody says otherwise. */
export const USUAL_STACK: StackValues = { layers: 2, thicknessMm: 1.6, finish: "ENIG", copperOz: 1, mask: "green", silk: "white" };

/** A colour as the app draws it: "Matte Green" is green. */
const COLOUR = /\b(green|black|blue|red|white|yellow|purple)\b/i;

/** "1.6mm", "62 mil", "0.062 in" → mm; null when the value is no thickness. */
function thicknessOf(v: string): number | null {
  const m = v.match(/(\d+(?:\.\d+)?)\s*(mm|mil|thou|in(?:ch(?:es)?)?|")?/i);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? "").toLowerCase();
  const mm = unit === "mil" || unit === "thou" ? n * 0.0254 : unit.startsWith("in") || unit === '"' ? n * 25.4 : n;
  return mm >= 0.1 && mm <= 10 ? Math.round(mm * 100) / 100 : null;
}

/** "1 oz", "1/2 oz", "35 µm", "35 Microns" → oz, to the half ounce. */
function copperOf(v: string): number | null {
  const t = v.replace(/µ|μ/g, "u");
  const oz = t.match(/(\d+(?:\.\d+)?|\d\/\d)\s*oz/i);
  if (oz) return oz[1].includes("/") ? Number(oz[1].split("/")[0]) / Number(oz[1].split("/")[1]) : Number(oz[1]);
  const um = t.match(/(\d+(?:\.\d+)?)\s*(?:um|micro?n\w*)/i);
  if (um) return Math.max(0.5, Math.round((Number(um[1]) / 35) * 2) / 2);
  return null;
}

/**
 * What a plain-text fab note says of the board, or null when the text is no fab note. A note is a list of statements
 * "<what> : <value>" (a colon, a semicolon, an equals sign or a tab between) of which at least two name the board's
 * build — "PCB Thickness: 1.6mm", "Finish : ENIG", "Finished copper: 35 Microns", "Number of layers: 4", "Mask color:
 * Green". Copper is the finished copper where the note gives both it and the start (base) copper. Pure.
 */
export function readFabNote(text: string): NoteStack | null {
  if (text.length > 64_000 || /[\x00-\x08\x0e-\x1f]/.test(text.slice(0, 2000))) return null;
  const out: NoteStack = {};
  let copper: { oz: number; rank: number } | null = null;
  let facts = 0;
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Za-z][A-Za-z .()/_-]{1,40}?)\s*[:;=\t]\s*(\S.*?)\s*$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2];
    if (/thick/.test(key) && !/copper|\bcu\b|mask|silk|legend|plating|gold|nickel|stencil/.test(key)) {
      const v = thicknessOf(value);
      if (v !== null && out.thicknessMm === undefined) {
        out.thicknessMm = v;
        facts++;
      }
    } else if (/copper|\bcu\b/.test(key) && !/clearance|spacing|pour|fill|area/.test(key)) {
      const oz = copperOf(value);
      // The finished (outer, final) copper first, then a plain "copper weight", then the start (base) copper.
      const rank = /finish|final|outer|plated|after/.test(key) ? 3 : /start|base|initial|inner/.test(key) ? 1 : 2;
      if (oz !== null && (!copper || rank > copper.rank)) {
        if (!copper) facts++;
        copper = { oz, rank };
      }
    } else if (/finish|surface/.test(key)) {
      const f = parseBoardSpec(value).finish;
      if (f && out.finish === undefined) {
        out.finish = f;
        facts++;
      }
    } else if (/layer/.test(key) && !/silk|mask|paste|legend|overlay/.test(key)) {
      const n = value.match(/^\s*(\d{1,2})\b/);
      if (n && Number(n[1]) >= 1 && Number(n[1]) <= 40 && out.layers === undefined) {
        out.layers = Number(n[1]);
        facts++;
      }
    } else if (/mask|resist/.test(key)) {
      const c = value.match(COLOUR)?.[1];
      if (c && out.mask === undefined) {
        out.mask = c.toLowerCase();
        facts++;
      }
    } else if (/silk|legend|ident|overlay|marking/.test(key)) {
      const c = value.match(COLOUR)?.[1];
      if (c && out.silk === undefined) {
        out.silk = c.toLowerCase();
        facts++;
      }
    } else if (/material|laminate|substrate/.test(key)) {
      const mat = parseBoardSpec(value).material;
      if (mat && out.material === undefined) {
        out.material = mat;
        facts++;
      }
    } else if (/size|dimension/.test(key)) {
      const s = value.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
      if (s && out.sizeMm === undefined) out.sizeMm = [Number(s[1]), Number(s[2])];
    }
  }
  if (copper) out.copperOz = copper.oz;
  // Two statements of the build at least: one line "Thickness: 1.6" in some other text is not a fab note.
  return facts >= 2 ? out : null;
}

/** The fab notes among a board's kept files (BoardModel.files): each with the file's name. */
export function notesOf(files: unknown): { file: string; stack: NoteStack }[] {
  if (!Array.isArray(files)) return [];
  return files.flatMap((f) => (f && typeof f === "object" && typeof (f as { name?: unknown }).name === "string" && (f as { stack?: unknown }).stack && typeof (f as { stack?: unknown }).stack === "object" ? [{ file: (f as { name: string }).name, stack: (f as { stack: NoteStack }).stack }] : []));
}

/** Copper layers among a board's kept files. */
const copperIn = (files: unknown) => (Array.isArray(files) ? files.filter((f) => f && typeof f === "object" && (f as { type?: unknown }).type === "copper").length : 0);

const sameText = (a: string, b: string) => a.trim().toLowerCase().replace(/[\s_-]+/g, "") === b.trim().toLowerCase().replace(/[\s_-]+/g, "");

/**
 * The board's build and where each figure came from. `spec`: the project's board spec (what the BoM said); `board`:
 * what is kept on the board (null when there is none); `files`: the board's kept file list, which holds any fab note.
 */
export function stackupOf(input: {
  spec: Partial<Pick<BoardSpecText, "layers" | "thicknessMm" | "finish" | "copperOz" | "mask" | "silk">> | null | undefined;
  board: { source?: string; layerCount?: number | null; thicknessMm?: number | null; finish?: string | null; maskColor?: string | null; silkColor?: string | null } | null | undefined;
  files?: unknown;
}): { values: StackValues; said: StackSaid } {
  const spec = input.spec ?? {};
  const board = input.board ?? null;
  const note = notesOf(input.files)[0] ?? null;
  const fromNote = (k: keyof NoteStack) => (note && note.stack[k] !== undefined && note.stack[k] !== null ? note : null);

  const pick = <T extends string | number>(field: StackField, specV: T | undefined, noteV: T | undefined, kept: T | null | undefined, usual: T, same: (a: T, b: T) => boolean): { value: T; said: Said } => {
    if (specV !== undefined && specV !== null && specV !== "") return { value: specV, said: { by: "spec" } };
    const n = fromNote(field as keyof NoteStack);
    if (n && noteV !== undefined) return { value: noteV, said: { by: "file", file: n.file } };
    if (kept !== undefined && kept !== null && kept !== "" && !same(kept, usual)) return { value: kept, said: { by: "spec" } };
    return { value: kept ?? usual, said: { by: "assumed" } };
  };
  const num = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const txt = (a: string, b: string) => sameText(a, b);

  // Layers: counted in the Gerbers when they hold copper; otherwise as for the rest.
  const counted = board?.source === "gerber" ? copperIn(input.files) : 0;
  const layers = counted > 0 ? { value: board?.layerCount || counted, said: { by: "gerbers" } as Said } : pick("layers", spec.layers, note?.stack.layers, board?.layerCount, USUAL_STACK.layers, num);
  const thicknessMm = pick("thicknessMm", spec.thicknessMm, note?.stack.thicknessMm, board?.thicknessMm, USUAL_STACK.thicknessMm, num);
  const finish = pick("finish", spec.finish, note?.stack.finish, board?.finish, USUAL_STACK.finish, txt);
  const copperOz = pick("copperOz", spec.copperOz, note?.stack.copperOz, undefined, USUAL_STACK.copperOz, num);
  const mask = pick("mask", spec.mask, note?.stack.mask, board?.maskColor, USUAL_STACK.mask, txt);
  const silk = pick("silk", spec.silk, note?.stack.silk, board?.silkColor, USUAL_STACK.silk, txt);
  return {
    values: { layers: layers.value, thicknessMm: thicknessMm.value, finish: finish.value, copperOz: copperOz.value, mask: mask.value, silk: silk.value },
    said: { layers: layers.said, thicknessMm: thicknessMm.said, finish: finish.said, copperOz: copperOz.said, mask: mask.said, silk: silk.said },
  };
}

/** A few words for where a figure came from: "read from Read me.txt", "assumed". */
export function saidWords(s: Said | null | undefined): string {
  if (!s) return "";
  if (s.by === "file") return `read from ${s.file}`;
  if (s.by === "gerbers") return "counted in the Gerbers";
  if (s.by === "spec") return "from the BoM / project spec";
  return "assumed";
}

export const isAssumed = (s: Said | null | undefined) => s?.by === "assumed";

const FIELD_WORD: Record<StackField, string> = { layers: "layers", thicknessMm: "thickness", finish: "finish", copperOz: "copper", mask: "mask colour", silk: "legend colour" };

/**
 * The figures grouped by where they came from, in the order of trust, for the line under the board's figures:
 * [{ said: "read from Read me.txt", fields: ["thickness", "finish"] }, { said: "assumed", fields: [...] }].
 */
export function saidGroups(said: Partial<StackSaid> | null | undefined, fields: StackField[] = ["layers", "thicknessMm", "copperOz", "finish", "mask", "silk"]): { said: Said; words: string; fields: string[] }[] {
  if (!said) return [];
  const groups = new Map<string, { said: Said; words: string; fields: string[] }>();
  for (const f of fields) {
    const s = said[f];
    if (!s) continue;
    const key = s.by === "file" ? `file:${s.file}` : s.by;
    const g = groups.get(key) ?? { said: s, words: saidWords(s), fields: [] };
    g.fields.push(FIELD_WORD[f]);
    groups.set(key, g);
  }
  const order = (s: Said) => (s.by === "gerbers" ? 0 : s.by === "file" ? 1 : s.by === "spec" ? 2 : 3);
  return [...groups.values()].sort((a, b) => order(a.said) - order(b.said));
}
