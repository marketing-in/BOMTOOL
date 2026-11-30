/**
 * A part's 3D body from its KiCad footprint (Phase 50): the library says what kind of part it is, the footprint how
 * large its body and its land pattern are. A footprint carries no height; that is the usual one for the family.
 */
import { kicadFootprint, type KicadFootprint } from "@/knowledge/kicad-footprints";
import { bodyFor, type BodySpec } from "./bodies";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const BLACK = "#1f1f22";

/** The family our bodies are drawn by (as in the Package table), the category that colours it, and the height. */
function family(f: KicadFootprint): { family: string | null; category?: string; height: number } {
  const lib = f.library;
  const n = f.name;
  const [L, W] = f.body;
  const chipHeight = clamp(0.25 * L + 0.15, 0.25, 0.65);
  if (lib === "Capacitor_SMD") {
    if (/^CP?_ELEC/.test(n)) return { family: "VCHIP", height: Number(n.match(/X(\d+(?:\.\d+)?)$/)?.[1] ?? L) };
    return /^C_\d{4}/.test(n) ? { family: "CHIP", category: "mlcc", height: clamp(W * 0.8, 0.3, 2.5) } : { family: null, height: clamp(W * 0.6, 0.8, 5) };
  }
  if (lib === "Capacitor_Tantalum_SMD") return { family: "MOLDED", height: clamp(W * 0.7, 1, 4.1) };
  if (lib === "Resistor_SMD") return /^R_(?:\d{4}_|MELF|MINIMELF|MICROMELF)/.test(n) ? { family: "CHIP", category: "resistor", height: chipHeight } : { family: null, height: 0.6 };
  if (lib.startsWith("Inductor_SMD")) return /^L_\d{4}_/.test(n) ? { family: "CHIP", category: "ferrite", height: clamp(W * 0.8, 0.3, 2) } : { family: null, category: "inductor", height: clamp(Math.min(L, W) * 0.55, 1, 8) };
  if (lib === "LED_SMD") return { family: "LED", height: clamp(W * 0.6, 0.4, 1.5) };
  if (lib === "Diode_SMD") return /^D_\d{4}_/.test(n) ? { family: "CHIP", height: chipHeight } : { family: "SOD", height: /SM[ABC]|DO-214|POWERDI/.test(n) ? 2.2 : 1.1 };
  if (lib === "Fuse") return /^FUSE_\d{4}_/.test(n) ? { family: "CHIP", height: chipHeight } : { family: null, height: clamp(Math.min(L, W) * 0.6, 1, 8) };
  if (lib === "Package_SO" || lib === "Package_SO_J-Lead") return /TSSOP|SSOP|MSOP|QSOP|TSOP/.test(n) ? { family: "TSSOP", height: 1.1 } : { family: "SOIC", height: 1.6 };
  if (lib === "Package_DFN_QFN" || lib === "Package_SON" || lib === "Package_LCC") return { family: "QFN", height: 0.85 };
  if (lib === "Package_QFP") return { family: "QFP", height: 1.4 };
  if (lib === "Package_BGA") return { family: "BGA", height: 1.2 };
  if (lib === "Package_CSP") return { family: "CSP", height: 0.6 };
  if (lib === "Package_LGA") return { family: "LGA", height: 1 };
  if (lib === "Package_DIP") return { family: "DIP", height: 3.6 };
  if (lib === "Package_TO_SOT_SMD") {
    if (/TO-?252|DPAK(?!.*D2)/.test(n)) return { family: "TO", height: 2.3 };
    if (/TO-?26[38]|D2PAK|D3PAK/.test(n)) return { family: "TO", height: 4.5 };
    return { family: "SOT", height: /SOT-?223/.test(n) ? 1.7 : /SOT-?89/.test(n) ? 1.5 : 1.1 };
  }
  if (lib === "Package_TO_SOT_THT") return { family: "TO", height: /HORIZONTAL/.test(n) ? 4.5 : /TO-?92/.test(n) ? 6.6 : /TO-?220|TO-?247|TO-?3P/.test(n) ? 15.5 : 8 };
  if (lib === "Crystal" || lib === "Oscillator") return { family: "XTAL", height: f.throughHole ? 3.6 : clamp(W * 0.35, 0.6, 2) };
  if (lib === "Capacitor_THT") return /RADIAL/.test(n) ? { family: "RADIAL", height: L * 1.4 } : /AXIAL/.test(n) ? { family: "AXIAL", height: W } : { family: null, height: clamp(L * 0.8, 3, 20) };
  if (lib === "Resistor_THT" || lib === "Diode_THT" || lib.startsWith("Inductor_THT") || lib === "Ferrite_THT") return /AXIAL.*HORIZONTAL/.test(n) ? { family: "AXIAL", height: W } : { family: null, category: lib.startsWith("Inductor") ? "inductor" : undefined, height: clamp(Math.max(L, W), 3, 20) };
  if (/^(Module|RF_|Converter_)/.test(lib) || lib === "RF") return { family: "MODULE", height: lib.startsWith("Converter") ? clamp(W * 0.5, 4, 12) : 3 };
  return { family: null, height: clamp(Math.min(L, W) * 0.5, 0.8, 10) };
}

/**
 * The body of a KiCad footprint, with its land pattern's extent, or null when the name is not in the library. The
 * part's own package, when a BoM line names one, still comes first: this is what the CAD data alone says.
 */
export function kicadBody(footprint: string | null | undefined, kind?: string | null): (BodySpec & { land: [number, number] }) | null {
  // A bare chip size is filed once per kind of part: the designator's kind says which.
  const f = kicadFootprint(footprint, kind === "capacitor" ? "C" : kind === "inductor" ? "L" : "R");
  if (!f) return null;
  const [L, W] = f.body;
  const pitch = f.pitch || 1.27;
  const land = f.land;
  const lib = f.library;
  // A pad with nothing on it: a test point, a solder jumper.
  if (lib === "TestPoint" || lib === "Jumper") return { kind: "generic", length: L, width: W, height: 0.05, color: "#c9a227", pins: f.pins, pitch, land };
  if (/^Connector_Pin(Header|Socket)/.test(lib)) return { kind: "connector", shape: "header", length: L, width: W, height: /HORIZONTAL/.test(f.name) ? Math.max(2.5, pitch) : pitch >= 2 ? 8.5 : 4.5, color: "#1c1c1f", pins: f.pins, pitch, land };
  if (lib.startsWith("TerminalBlock")) return { kind: "connector", shape: "terminal", length: L, width: W, height: 10, color: "#2f8a43", pins: f.pins, pitch, land };
  if (lib.startsWith("Connector")) return { kind: "connector", length: L, width: W, height: clamp(Math.min(L, W) * 0.6, 3, 13), color: /USB|RJ|Dsub|Coaxial|BarrelJack|Card|Video|SATA/.test(lib) ? "#b8bcc4" : "#ececec", pins: f.pins, pitch, land };
  if (lib === "LED_THT") return { kind: "can", shape: "led", length: Math.max(L, W), width: Math.max(L, W), height: 8.6, color: "#e23b2e", pins: f.pins, pitch, land };
  if (lib.startsWith("Relay")) return { kind: "generic", shape: "relay", length: L, width: W, height: clamp(W, 5, 16), color: "#2456a6", pins: f.pins, pitch, land };
  const fam = family(f);
  // Our own body for the family, at the footprint's size. The name goes with it: a SOT-223 or a TO-220 is drawn as one.
  const name = f.name.replace(/_/g, " ");
  const body = fam.family ? bodyFor({ family: fam.family, name, lengthMm: L, widthMm: W, heightMm: fam.height, pinCount: f.pins, pitchMm: pitch }, { category: fam.category }) : bodyFor({ lengthMm: L, widthMm: W, heightMm: fam.height, pinCount: f.pins, pitchMm: pitch }, { category: fam.category });
  return { ...body, color: body.color || BLACK, land };
}
