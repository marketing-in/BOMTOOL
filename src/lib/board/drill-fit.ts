/**
 * Reads a drill file the way its holes fit the copper (Phase 76).
 *
 * An Excellon file may come with no header at all (older PADS, CAM350 and CircuitCAM exports): nothing says whether
 * "X00202" is 0.202 in, 2.02 in or 2.02 mm, nor where its origin is — the drill and the artwork are often plotted from
 * different origins. Read by the usual default (2.4 inch) such a file gives holes a tenth of their distance apart, in
 * a corner of nowhere; the board then comes out as the box round both, several times too large, with no hole under
 * any pad.
 *
 * The copper settles it. Every plated hole has a pad flashed at the same place on the outer layers. So the file is
 * read in each of the formats such files are written in, and for each the one shift is looked for that puts the
 * holes on pad centres; the reading and shift under which nearly every hole stands on a pad is the file's. Fixed
 * rules, nothing guessed: with no reading that fits, the file is left as it came. Pure.
 */
import type { Hole } from "./gerber-write";

export type DrillReading = {
  unit: "in" | "mm";
  /** Digits before and after the decimal point of a coordinate written without one. */
  int: number;
  dec: number;
  /** Which zeros the file keeps: leading ("X0021" is 002.100) or trailing ("X2100" is 002.100). */
  zeros: "leading" | "trailing";
};

export type DrillFit = { holes: Hole[]; reading: DrillReading; dx: number; dy: number; share: number };

type Raw = { tool: number; x: string | null; y: string | null };
type RawFile = { tools: Map<number, number>; hits: Raw[]; unit: "in" | "mm" | null; zeros: "leading" | "trailing" | null; explicit: boolean };

/** The file's tools and hits as written, digits untouched. Null when it holds what this does not read (routed slots, repeats). */
function rawOf(text: string): RawFile | null {
  const tools = new Map<number, number>();
  const hits: Raw[] = [];
  let tool = 0;
  let unit: RawFile["unit"] = null;
  let zeros: RawFile["zeros"] = null;
  let explicit = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().toUpperCase();
    if (!line || line.startsWith(";") || line === "%" || /^M(30|48|95|00)$/.test(line)) continue;
    if (/^(INCH|METRIC)/.test(line)) {
      unit = line.startsWith("INCH") ? "in" : "mm";
      // The header names the zeros that are left out of... the other end: "LZ" keeps the leading ones.
      if (/,LZ/.test(line)) zeros = "leading";
      if (/,TZ/.test(line)) zeros = "trailing";
      continue;
    }
    if (/^M71$/.test(line)) unit = "mm";
    if (/^M72$/.test(line)) unit = "in";
    // Routing, slots and step-and-repeat: not a plain list of holes.
    if (/G85|^G0?[0123]X|^M1[5-7]|^R\d+[XY]|^M0?[28]X/.test(line)) return null;
    const t = line.match(/^T(\d+)(?:C(\d*\.?\d+))?/);
    if (t) {
      tool = Number(t[1]);
      if (t[2]) tools.set(tool, Number(t[2]));
      continue;
    }
    const c = line.match(/^(?:X([+-]?[\d.]+))?(?:Y([+-]?[\d.]+))?$/);
    if (c && (c[1] !== undefined || c[2] !== undefined)) {
      if ((c[1] ?? "").includes(".") || (c[2] ?? "").includes(".")) explicit = true;
      hits.push({ tool, x: c[1] ?? null, y: c[2] ?? null });
    }
  }
  return { tools, hits, unit, zeros, explicit };
}

/** One coordinate as a reading takes it. */
function valueOf(digits: string, r: DrillReading): number {
  if (digits.includes(".")) return Number(digits);
  const neg = digits.startsWith("-");
  const d = digits.replace(/^[+-]/, "");
  // Leading zeros kept: the first `int` digits are the whole part and the rest the fraction, however many are written
  // ("00202" is 002.02, "0059925" is 005.9925). Trailing zeros kept: the last `dec` digits are the fraction.
  const v = r.zeros === "leading" ? Number(`${d.slice(0, r.int) || "0"}.${d.slice(r.int) || "0"}`) : Number(d) / 10 ** r.dec;
  return neg ? -v : v;
}

/** The holes of a drill file under one reading, in millimetres. Null: not a plain list of holes. */
export function readDrillAs(text: string, r: DrillReading): Hole[] | null {
  const raw = rawOf(text);
  if (!raw) return null;
  const k = r.unit === "in" ? 25.4 : 1;
  let [x, y] = [0, 0];
  const out: Hole[] = [];
  for (const h of raw.hits) {
    if (h.x !== null) x = valueOf(h.x, r) * k;
    if (h.y !== null) y = valueOf(h.y, r) * k;
    const d = raw.tools.get(h.tool);
    if (d) out.push({ x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4, d: Math.round(d * k * 1e3) / 1e3 });
  }
  return out;
}

/** A hole is on a pad when their centres are this near, mm. */
const ON_PAD = 0.06;
const CELL = 0.25;

function padIndex(pads: { x: number; y: number }[]) {
  const cells = new Map<string, { x: number; y: number }[]>();
  for (const p of pads) {
    const key = `${Math.round(p.x / CELL)},${Math.round(p.y / CELL)}`;
    const list = cells.get(key);
    if (list) list.push(p);
    else cells.set(key, [p]);
  }
  return (x: number, y: number) => {
    const [i, j] = [Math.round(x / CELL), Math.round(y / CELL)];
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const p of cells.get(`${a},${b}`) ?? []) if (Math.abs(p.x - x) <= ON_PAD && Math.abs(p.y - y) <= ON_PAD) return true;
    return false;
  };
}

/** The share of holes that stand on a pad centre as they are. */
export function shareOnPads(holes: { x: number; y: number }[], pads: { x: number; y: number }[]): number {
  if (!holes.length || !pads.length) return 0;
  const at = padIndex(pads);
  return holes.filter((h) => at(h.x, h.y)).length / holes.length;
}

/** The shift that puts the most holes on pads: a few holes are tried on every pad, and the shifts they agree on are counted. */
function bestShift(holes: Hole[], pads: { x: number; y: number }[], at: (x: number, y: number) => boolean): { dx: number; dy: number; share: number } {
  // The holes that say most: of the rarest sizes (a via's pad is one of thousands alike), spread over the file.
  const bySize = new Map<number, Hole[]>();
  for (const h of holes) bySize.set(h.d, [...(bySize.get(h.d) ?? []), h]);
  const rare = [...bySize.values()].sort((a, b) => a.length - b.length).flat();
  const sample = [rare[0], rare[Math.floor(rare.length / 5)], rare[Math.floor(rare.length / 2)], holes[0], holes[holes.length - 1], holes[Math.floor(holes.length / 3)]].filter((h, i, all) => h && all.indexOf(h) === i);
  const votes = new Map<string, { dx: number; dy: number; n: number }>();
  for (const h of sample)
    for (const p of pads) {
      const [dx, dy] = [p.x - h.x, p.y - h.y];
      const key = `${Math.round(dx / 0.02)},${Math.round(dy / 0.02)}`;
      const v = votes.get(key);
      if (v) v.n++;
      else votes.set(key, { dx, dy, n: 1 });
    }
  let best = { dx: 0, dy: 0, share: 0 };
  for (const v of [...votes.values()].sort((a, b) => b.n - a.n).slice(0, 8)) {
    const share = holes.filter((h) => at(h.x + v.dx, h.y + v.dy)).length / holes.length;
    if (share > best.share) best = { dx: v.dx, dy: v.dy, share };
  }
  return best;
}

/** The formats a headerless drill file is written in, the commonest first. */
const READINGS: DrillReading[] = (
  [
    ["in", 2, 4],
    ["in", 3, 3],
    ["in", 2, 3],
    ["in", 2, 5],
    ["mm", 3, 3],
    ["mm", 4, 2],
    ["mm", 3, 2],
    ["mm", 4, 3],
    ["mm", 2, 4],
  ] as const
).flatMap(([unit, int, dec]) => (["leading", "trailing"] as const).map((zeros) => ({ unit, int, dec, zeros })));

/** Nearly every hole on a pad: the reading is the file's. (Non-plated tooling holes have no pad.) */
const FITS = 0.85;

/**
 * The reading and shift under which a drill file's holes stand on the copper's pads, or null when none does (or the
 * file is not a plain list of holes). `pads`: the centres of the pads flashed on the outer copper layers, mm.
 */
export function fitDrillToCopper(text: string, pads: { x: number; y: number }[]): DrillFit | null {
  const raw = rawOf(text);
  if (!raw || raw.hits.length < 8 || pads.length < 8) return null;
  const at = padIndex(pads);
  let best: DrillFit | null = null;
  let second = 0;
  for (const reading of READINGS) {
    // What the file itself says is kept: its unit, its zeros, its decimal points.
    if (raw.unit && raw.unit !== reading.unit) continue;
    if (raw.zeros && raw.zeros !== reading.zeros) continue;
    if (raw.explicit && !(reading.int === 2 && reading.dec === 4 && reading.zeros === "leading")) continue;
    const holes = readDrillAs(text, reading);
    if (!holes || holes.length < 8) continue;
    const shift = bestShift(holes, pads, at);
    if (!best || shift.share > best.share) {
      second = best?.share ?? 0;
      best = { holes: holes.map((h) => ({ ...h, x: Math.round((h.x + shift.dx) * 1e4) / 1e4, y: Math.round((h.y + shift.dy) * 1e4) / 1e4 })), reading, dx: shift.dx, dy: shift.dy, share: shift.share };
    } else if (shift.share > second && !sameHoles(readDrillAs(text, best.reading)!, holes)) second = shift.share;
  }
  // Clearly this reading and no other: two that fit alike say nothing.
  return best && best.share >= FITS && best.share - second >= 0.2 ? best : null;
}

/** Two readings that give the same holes (a file whose coordinates are all full length reads alike with either zeros). */
function sameHoles(a: Hole[], b: Hole[]): boolean {
  return a.length === b.length && a.every((h, i) => Math.abs(h.x - b[i].x) < 1e-6 && Math.abs(h.y - b[i].y) < 1e-6);
}

/** A reading in words, for the note on the board. */
export function readingWords(r: DrillReading): string {
  return `${r.unit === "in" ? "inches" : "millimetres"}, ${r.int}.${r.dec} digits, ${r.zeros === "leading" ? "trailing zeros left out" : "leading zeros left out"}`;
}
