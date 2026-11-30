/**
 * Which KiCad 3D model a placed part is drawn with (Phase 51). The footprint's own model when the CAD data names a
 * KiCad footprint; otherwise the model of the nearest footprint of the same family and pin count, for the look only:
 * what the part is checked against stays the BoM line and the copper, never this choice. Pure.
 */
import { kicadFamily, kicadFootprint, type KicadFootprint } from "@/knowledge/kicad-footprints";
import type { BodySpec } from "./bodies";
import { signature } from "./footprint-match";

export type KicadLook = {
  /** The footprint whose model it is (its name in the library, upper case). */
  key: string;
  /** The part's own footprint: drawn at the model's size. Otherwise the model is fitted to the part's body. */
  exact: boolean;
  /** The body the model was made for, longer side first, mm: what a fitted model is scaled from. */
  body: [number, number];
  /** The next nearest footprints of the family, tried in turn when the first has no model in the models' release. */
  alts?: { key: string; body: [number, number] }[];
};

export type LookIn = { footprint?: string | null; pkg?: string | null; copper?: string | null; body: BodySpec; category?: string | null; /** The designator: with no catalogue part, its letter says what a chip is. */ refDes?: string | null };

const METRIC: Record<string, string> = { "0201": "0603", "0402": "1005", "0603": "1608", "0805": "2012", "1206": "3216", "1210": "3225", "1812": "4532", "2010": "5025", "2512": "6332" };

/** Package names every library shares, under KiCad's name for the usual footprint. */
const NAMED: Record<string, string> = {
  "SOT-23": "SOT-23",
  "SOT-23-5": "SOT-23-5",
  "SOT-23-6": "SOT-23-6",
  "SOT-223": "SOT-223-3_TabPin2",
  "SOT-89": "SOT-89-3",
  "SOT-323": "SOT-323_SC-70",
  "SOD-123": "D_SOD-123",
  "SOD-323": "D_SOD-323",
  "SOD-882": "D_SOD-882",
  "TO-220": "TO-220-3_Vertical",
  "TO-263": "TO-263-2",
  "TO-252": "TO-252-2",
  "TO-92": "TO-92_Inline",
  SMA: "D_SMA",
  SMB: "D_SMB",
  SMC: "D_SMC",
};

/** The ways KiCad starts the name of a family's footprints with `n` pins. */
const FAMILY: Record<string, (n: number) => string[]> = {
  SOIC: (n) => [`SOIC-${n}_`, `SOIC-${n}W_`, `SOP-${n}_`, `SO-${n}_`],
  TSSOP: (n) => [`TSSOP-${n}_`, `SSOP-${n}_`, `MSOP-${n}_`, `QSOP-${n}_`, `VSSOP-${n}_`],
  QFP: (n) => [`LQFP-${n}_`, `TQFP-${n}_`, `PQFP-${n}_`, `LQFP-${n}-1EP_`, `TQFP-${n}-1EP_`],
  QFN: (n) => [`QFN-${n}-1EP_`, `QFN-${n}_`, `DFN-${n}-1EP_`, `DFN-${n}_`, `VQFN-${n}-1EP_`, `WQFN-${n}-1EP_`, `UQFN-${n}-1EP_`, `UQFN-${n}_`],
  BGA: (n) => [`BGA-${n}_`, `LFBGA-${n}_`, `TFBGA-${n}_`, `UFBGA-${n}_`],
  DIP: (n) => [`DIP-${n}_W`],
};

const modelled = (f: KicadFootprint | null) => (f?.model ? f : null);

/** How far a footprint's body is from the part's, as a share of the part's size (0: the same). */
const apart = (f: KicadFootprint, b: BodySpec) => Math.abs(f.body[0] - b.length) / Math.max(0.1, b.length) + Math.abs(f.body[1] - b.width) / Math.max(0.1, b.width);

/**
 * The modelled footprint nearest the body's size among those whose names start one of these ways, when one is near
 * enough to pass for it. Of two as near, the earlier way of naming wins (the plain package before its variants).
 * `tall`: the name ends in the part's height ("CP_Elec_6.3x7.7"), which then counts too.
 */
function nearestFew(prefixes: string[], body: BodySpec, opts: { within?: number; tall?: boolean; only?: (f: KicadFootprint) => boolean } = {}): KicadFootprint[] {
  const found: { f: KicadFootprint; c: number; order: number }[] = [];
  let order = 0;
  for (const prefix of prefixes)
    for (const f of kicadFamily([prefix.toUpperCase()])) {
      if (!f.model || /HANDSOLDER|THERMALVIAS|_PAD\d/.test(f.name) || (opts.only && !opts.only(f))) continue;
      const h = opts.tall ? Number(f.name.match(/^CP_ELEC_[\d.]+X(\d+(?:\.\d+)?)/)?.[1] ?? NaN) : NaN;
      const c = apart(f, body) + (Number.isFinite(h) && body.height > 0 ? (0.5 * Math.abs(h - body.height)) / body.height : 0);
      if (c < (opts.within ?? 0.5)) found.push({ f, c, order: order++ });
    }
  // Different models only: several footprints share one (the same package with another exposed pad).
  const seen = new Set<string>();
  return found
    .sort((a, b) => a.c - b.c || a.order - b.order)
    .filter(({ f }) => !seen.has(`${f.model!.folder}/${f.model!.name}`) && !!seen.add(`${f.model!.folder}/${f.model!.name}`))
    .slice(0, 4)
    .map((x) => x.f);
}
const nearest = (...args: Parameters<typeof nearestFew>): KicadFootprint | null => nearestFew(...args)[0] ?? null;

/** The model for a part, or null: then its body is drawn from its package as before. */
export function kicadLook(p: LookIn): KicadLook | null {
  // What the part is: its catalogue category, else the letter of its designator (C12, L3, FB2, D4, LED1).
  const ref = (p.refDes ?? "").toUpperCase().match(/^[A-Z]+/)?.[0] ?? "";
  const cat = p.category || (ref === "C" ? "mlcc" : ref === "L" || ref === "FB" ? "inductor" : ref === "LED" ? "led" : ref === "D" ? "diode" : ref === "F" ? "fuse" : "");
  const letter = /cap|mlcc/.test(cat) ? "C" : /inductor|ferrite/.test(cat) ? "L" : "R";
  // 1. The CAD data's own footprint, or the package named the way KiCad names a footprint.
  for (const name of [p.footprint, p.pkg]) {
    const f = modelled(kicadFootprint(name, letter));
    if (f) return { key: f.name, exact: name === p.footprint, body: f.body };
  }
  const fit = (f: KicadFootprint | null): KicadLook | null => (f && apart(f, p.body) <= 0.6 ? { key: f.name, exact: false, body: f.body } : null);
  const words = [p.pkg, p.footprint, p.copper].filter((s): s is string => !!s);
  // 2. A chip: its size code, under what the part is.
  if (p.body.kind === "chip") {
    const size = words.map((w) => w.match(/(?:^|[^0-9])(0201|0402|0603|0805|1206|1210|1812|2010|2512)(?![0-9])/)?.[1]).find(Boolean);
    if (size) {
      const prefix = /led/.test(cat) ? "LED" : /diode/.test(cat) ? "D" : /fuse/.test(cat) ? "Fuse" : letter;
      const hit = fit(modelled(kicadFootprint(`${prefix}_${size}_${METRIC[size]}Metric`))) ?? fit(modelled(kicadFootprint(`R_${size}_${METRIC[size]}Metric`)));
      if (hit) return hit;
    }
  }
  // 3. A shape the body names: these say more than a package name does.
  const b = p.body;
  if (b.shape === "header" && b.pitch > 0) {
    const rows = Math.max(1, Math.min(2, Math.round(b.width / b.pitch)));
    const hit = modelled(kicadFootprint(`PinHeader_${rows}x${String(Math.max(1, Math.round(b.pins / rows))).padStart(2, "0")}_P${b.pitch.toFixed(2)}mm_Vertical`));
    if (hit) return { key: hit.name, exact: false, body: hit.body };
  }
  if (b.shape === "smdcan") return fit(nearest(["CP_Elec_"], b, { tall: true }));
  if (b.shape === "electrolytic") return fit(nearest(["CP_Radial_D"], b, { within: 0.3, only: (f) => !/TANTAL/.test(f.name) }));
  if (b.shape === "tantalum") return fit(nearest(["CP_EIA-"], b));
  if (b.shape === "sot223") return fit(modelled(kicadFootprint(NAMED["SOT-223"])));
  if (b.shape === "dpak") return fit(modelled(kicadFootprint(b.length < 8.5 ? "TO-252-2" : "TO-263-2")));
  if (b.shape === "to220") return fit(modelled(kicadFootprint(NAMED["TO-220"])));
  if (b.kind === "crystal" && !b.shape) return fit(nearest(["Crystal_SMD_"], b, { within: 0.25, only: (f) => f.pins === b.pins }));
  // 4. A package name every library shares; a family and a pin count, nearest in size.
  for (const w of words) {
    const sig = signature(w);
    if (sig?.kind === "named" && NAMED[sig.name]) {
      const hit = fit(modelled(kicadFootprint(NAMED[sig.name])));
      if (hit) return hit;
    }
    if (sig?.kind === "leaded" && FAMILY[sig.family]) {
      const [first, ...rest] = nearestFew(FAMILY[sig.family](sig.pins), b);
      const hit = fit(first ?? null);
      if (hit) return { ...hit, alts: rest.filter((f) => apart(f, b) <= 0.6).map((f) => ({ key: f.name, body: f.body })) };
    }
  }
  return null;
}
