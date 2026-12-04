/**
 * A part's body from the figures a distributor publishes for its part number (Phase 74). When a BoM line's part is
 * looked up (Digi-Key, Nexar/Octopart, LCSC — src/server/sourcing), the answer carries the maker's package and size:
 * "Package / Case: Radial, Can", "Size / Dimension: 0.394" Dia (10.00mm)", "Height - Seated (Max): 0.689" (17.50mm)",
 * "Lead Spacing: 0.197" (5.00mm)", "Mounting Type: Through Hole". Those are kept with the part as one short line of
 * facts (`bodyFacts`), and the placer builds the body from them (`bodyFromFacts`) when no rule of
 * src/knowledge/part-bodies.ts knows the part number — so any part a distributor sells has its real size, whatever
 * its kind. Figures only, as published; nothing is guessed that the distributor did not say, except the usual
 * height of a shape whose height is not given.
 */
import { bodyFor, type BodySpec } from "./bodies";

/** What a distributor said about a part's body, in millimetres. */
export type BodyFacts = {
  /** The distributor's package words: "Radial, Can", "DO-214AB, SMC", "Disc 14mm", "0603 (1608 Metric)". */
  pkg: string | null;
  /** Diameter, for a round body. */
  dia: number | null;
  /** Length × width, for a rectangular one. */
  length: number | null;
  width: number | null;
  height: number | null;
  /** Lead or pin spacing. */
  pitch: number | null;
  mount: "THT" | "SMD" | null;
  pins: number | null;
};

/** The parameter names distributors give each figure under (Digi-Key, Nexar/Octopart, LCSC, Mouser). */
const NAMES: Record<Exclude<keyof BodyFacts, "dia" | "length" | "width">, string[]> & { size: string[]; dia: string[]; length: string[]; width: string[] } = {
  pkg: ["Package / Case", "Case/Package", "Case Package", "Package", "Supplier Device Package", "Package Type"],
  size: ["Size / Dimension", "Size", "Dimensions"],
  dia: ["Diameter", "Body Diameter", "Disc Diameter"],
  length: ["Length", "Body Length"],
  width: ["Width", "Body Width"],
  height: ["Height - Seated (Max)", "Height (Max)", "Height", "Thickness (Max)", "Thickness", "Seated Height"],
  pitch: ["Lead Spacing", "Lead Pitch", "Pitch", "Pin Pitch"],
  mount: ["Mounting Type", "Mount", "Mounting Style", "Termination Style"],
  pins: ["Number of Pins", "Number of Positions", "Number of Terminals", "Pin Count"],
};

const pick = (params: Record<string, string>, names: string[]): string | null => {
  for (const n of names) {
    const hit = Object.entries(params).find(([k]) => k.trim().toLowerCase() === n.toLowerCase());
    if (hit && hit[1]?.trim() && hit[1].trim() !== "-") return hit[1].trim();
  }
  return null;
};

/** Millimetre figures in a distributor's text: the "(10.00mm)" or "(6.00mm x 6.00mm)" after the inches, else plain "mm" or inches. */
export function millimetres(text: string | null | undefined): number[] {
  if (!text) return [];
  const t = text.replace(/,(?=\d{3}\b)/g, "");
  const mm = [...t.matchAll(/(\d+(?:\.\d+)?)\s*mm\b/gi)].map((m) => Number(m[1]));
  if (mm.length) return mm;
  const inch = [...t.matchAll(/(\d*\.\d+|\d+)\s*(?:"|in\b|inch)/gi)].map((m) => Math.round(Number(m[1]) * 25.4 * 100) / 100);
  if (inch.length) return inch;
  // A bare number is a figure in millimetres only where the field is one (Nexar gives "10 mm" or "10").
  const bare = t.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
  return bare ? [Number(bare[1])] : [];
}

/** The facts of a distributor's parameters, or null when they say nothing about the body. */
export function factsFromParams(params: Record<string, string> | null | undefined): BodyFacts | null {
  if (!params) return null;
  const pkg = pick(params, NAMES.pkg);
  const size = pick(params, NAMES.size);
  const sizes = millimetres(size);
  const round = /\bdia/i.test(size ?? "") || /\bdisc\b|\bcan\b|\bradial\b/i.test(pkg ?? "");
  const dia = millimetres(pick(params, NAMES.dia))[0] ?? (round && sizes.length === 1 ? sizes[0] : null);
  const length = sizes.length >= 2 ? sizes[0] : (millimetres(pick(params, NAMES.length))[0] ?? null);
  const width = sizes.length >= 2 ? sizes[1] : (millimetres(pick(params, NAMES.width))[0] ?? null);
  const height = millimetres(pick(params, NAMES.height))[0] ?? (sizes.length >= 3 ? sizes[2] : null);
  const pitch = millimetres(pick(params, NAMES.pitch))[0] ?? null;
  const mountText = pick(params, NAMES.mount) ?? "";
  const mount = /through|thru|tht|radial|axial|pcb pin|solder pin|press/i.test(mountText) ? "THT" : /surface|smd|smt/i.test(mountText) ? "SMD" : null;
  const pins = Number(pick(params, NAMES.pins)?.match(/\d+/)?.[0]) || null;
  const facts: BodyFacts = { pkg, dia, length, width, height, pitch, mount, pins };
  return dia || length || height || pitch || pkg ? facts : null;
}

/** The facts as one short line to keep with the part: "pkg=Radial, Can; dia=10; h=17.5; pitch=5; mount=THT". */
export function factsText(f: BodyFacts): string {
  const parts: string[] = [];
  if (f.pkg) parts.push(`pkg=${f.pkg.replace(/;/g, ",")}`);
  if (f.dia) parts.push(`dia=${f.dia}`);
  if (f.length) parts.push(`l=${f.length}`);
  if (f.width) parts.push(`w=${f.width}`);
  if (f.height) parts.push(`h=${f.height}`);
  if (f.pitch) parts.push(`pitch=${f.pitch}`);
  if (f.mount) parts.push(`mount=${f.mount}`);
  if (f.pins) parts.push(`pins=${f.pins}`);
  return parts.join("; ");
}

/** The line read back. */
export function parseFacts(text: string | null | undefined): BodyFacts | null {
  if (!text?.trim()) return null;
  const kv = new Map(text.split(";").map((p) => p.split("=").map((s) => s.trim()) as [string, string]));
  const num = (k: string) => (kv.has(k) && Number.isFinite(Number(kv.get(k))) ? Number(kv.get(k)) : null);
  const mount = kv.get("mount");
  return { pkg: kv.get("pkg") ?? null, dia: num("dia"), length: num("l"), width: num("w"), height: num("h"), pitch: num("pitch"), mount: mount === "THT" || mount === "SMD" ? mount : null, pins: num("pins") };
}

/** The usual height of a shape the distributor gave no height for: half its smaller side, at least a millimetre. */
const usualHeight = (a: number, b: number) => Math.max(1, Math.min(a, b) / 2);

/**
 * A body from a distributor's facts: a can or disc by its diameter, a box by its length and width, standing on the
 * leads the facts give. Null when the facts give no size (a package name alone is left to the part rules, which
 * read package names).
 */
export function bodyFromFacts(facts: BodyFacts | null, category?: string | null): BodySpec | null {
  if (!facts) return null;
  const pkg = (facts.pkg ?? "").toUpperCase();
  const tht = facts.mount === "THT" || /RADIAL|AXIAL|DISC|THROUGH/.test(pkg) ? true : facts.mount === "SMD" ? false : null;
  const pins = facts.pins ?? 2;
  if (facts.dia) {
    const d = facts.dia;
    // A disc (a varistor, a ceramic or Y capacitor, an NTC) stands on edge: its diameter upright, its thickness across.
    if (/DISC/.test(pkg)) {
      const thick = facts.width ?? facts.length ?? Math.max(3, d * 0.3);
      return { kind: "generic", length: d, width: thick, height: facts.height ?? d + 2, color: "#2f4f8f", pins, pitch: facts.pitch ?? Math.round(d * 0.5 * 2) / 2 };
    }
    if (/AXIAL/.test(pkg)) return { kind: "can", shape: "axial", length: facts.length ?? facts.height ?? d * 2.5, width: d, height: d, color: "#3b3b3b", pins: 2, pitch: facts.pitch ?? (facts.length ?? d * 2.5) + 4 };
    if (tht === false) return { kind: "can", shape: "smdcan", length: d + 0.3, width: d + 0.3, height: facts.height ?? d, color: "#c9ccd2", pins: 2, pitch: Math.round(d * 0.6 * 10) / 10 };
    return { kind: "can", shape: "electrolytic", length: d, width: d, height: facts.height ?? d * 1.4, color: "#26272a", pins: 2, pitch: facts.pitch ?? (d <= 5 ? 2 : d <= 6.3 ? 2.5 : d <= 8 ? 3.5 : d <= 13 ? 5 : 7.5) };
  }
  if (facts.length && facts.width) {
    const [L, W] = [Math.max(facts.length, facts.width), Math.min(facts.length, facts.width)];
    const H = facts.height ?? usualHeight(L, W);
    const body = bodyFor({ lengthMm: L, widthMm: W, heightMm: H, pinCount: pins, pitchMm: facts.pitch }, { category });
    // Our drawing of the kind, at the distributor's size: a through-hole box is no SMD chip.
    return { ...body, length: L, width: W, height: H, pins, pitch: facts.pitch ?? body.pitch, ...(tht && body.kind === "chip" ? { kind: "generic" as const } : {}) };
  }
  return null;
}
