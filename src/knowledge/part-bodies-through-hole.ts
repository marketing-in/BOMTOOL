/**
 * Bodies of the through-hole and industrial parts an older board is full of (Phase 78): what a line names that is no
 * part at all (a test point, a solder jumper, a cut-lead wire link), DIP opto-couplers, friction-lock wire-to-board
 * headers by their words, and bodies whose size the line itself writes ("14.7MM X 4.3MM (L X D)", "(OD)7 x (H)10mm",
 * "FERRITE BEAD 6 X 4mm"). Figures from makers' drawings are cited in each `source`; a size the line writes is the
 * line's own. Merged into PART_BODIES (src/knowledge/part-bodies.ts).
 */
import type { BodySpec, BodyShape } from "@/lib/board/bodies";
import type { BodyLine, BodyRecogniser } from "./part-bodies";

const round = (v: number) => Math.round(v * 100) / 100;
const body = (kind: BodySpec["kind"], shape: BodyShape | null, length: number, width: number, height: number, color: string, pins: number, pitch: number): BodySpec => ({
  kind,
  ...(shape ? { shape } : {}),
  length: round(length),
  width: round(width),
  height: round(height),
  color,
  pins,
  pitch,
});

const BLACK = "#1f1f22";
const TIN = "#c9cdd1";
const NYLON = "#e9e4d4";
const OPTO_WHITE = "#e9e6dc";
const FERRITE = "#2b2b2e";
const WIND = "#3a3d40";
const FILM_TAN = "#c8a77a";

const TRIM_BLUE = "#2456a6";
const MOX_BLUE = "#2f6db5";
const RELAY_WHITE = "#ecebe6";
const GDT_WHITE = "#e8e6df";
const DISC_ORANGE = "#d9822b";
const DISC_YELLOW = "#e3b505";
const DISC_BLUE = "#2f6db5";

/** Bourns trimmers by series and style: length, width, height seated (mm), from the maker's drawings. */
const TRIMMERS: Record<string, (style: string) => [number, number, number]> = {
  // W / X / Y / Z stand; P lies on its 9.53 × 10.03 face.
  "3296": (s) => (s === "P" ? [9.53, 10.03, 4.83] : [9.53, 4.83, 10.03]),
  "3299": (s) => (s === "P" ? [9.53, 10.03, 6.1] : [9.53, 6.1, 10.03]),
  "3266": (s) => (s === "P" ? [6.71, 6.78, 4.5] : [6.71, 4.5, 7.24]),
  // Top-adjust styles lie flat, side-adjust ones stand.
  "3386": (s) => (/[FGKPRUVY]/.test(s) ? [9.53, 9.53, 4.83] : [9.53, 4.83, 9.53]),
  "3362": (s) => (/[FHPRU]/.test(s) ? [6.6, 6.99, 4.88] : [6.6, 4.88, 6.99]),
  "3006": () => [19.05, 4.83, 6.35],
  "3009": () => [19.05, 4.83, 8.98],
};
/** Ohmite Slim-Mox: length, lead spacing. */
const SLIM_MOX: Record<string, [number, number]> = { "2": [14.73, 10.16], "3": [21.08, 15.24], "4": [27.43, 22.86], "8": [52.83, 48.26] };
/** Leaded resistors by series code: length, diameter. */
const MCMF: Record<string, [number, number]> = { "0W8": [3.5, 1.85], "0W4": [6.8, 2.5], "006": [6.8, 2.5], "0W2": [10, 3.6], "01W": [12, 5], "02W": [16, 5.5], "03W": [17.5, 6.5] };
const ROX: Record<string, [number, number]> = { "05": [10, 3.5], "05S": [7.5, 2.5], "1S": [10, 3.5], "2S": [12, 5], "3S": [16, 5.5] };
const CW: Record<string, [number, number]> = { "01": [10.31, 2.39], "02": [15.87, 6.35], "05": [22.22, 7.92], "10": [45.24, 9.52] };
const FW: Record<string, [number, number]> = { "10": [12, 5], "20": [12, 6], "30": [16, 6.5], "50": [18, 7.5], "70": [26, 9.5] };
/** High-voltage discs whose part number names no size: diameter, thickness, lead spacing, colour. */
const HV_DISCS: Record<string, [number, number, number, string]> = {
  "564R60GAT47": [10.2, 7.4, 9.5, DISC_ORANGE],
  "564R60GAT22": [10.2, 6.7, 9.5, DISC_ORANGE],
  "CK45-E3FD472ZYGNA": [12.5, 6.0, 7.5, DISC_BLUE],
};
/** Vishay S series: thickness by the voltage letter, lead spacing by its digit. */
const S_THICK: Record<string, number> = { N: 4.0, P: 4.5, R: 5.5, U: 8.0 };
const S_PITCH: Record<string, number> = { "5": 5, "7": 7.5, "1": 10, "2": 12.5 };

/** "20POS", "10 Pin", "4 WAY", "4-Pin": how many contacts a line says it has. */
function positions(t: string): number | null {
  const m = t.match(/(?:^|[^0-9.])(\d{1,3})[-\s]?(?:POS(?:ITION)?S?|PINS?|WAYS?|CKTS?|CIRCUITS?|CONTACTS?)\b/);
  return m ? Number(m[1]) : null;
}
const num = (s: string | undefined) => (s ? Number(s) : NaN);

// ---- Not a part: a pad, a solder bridge, a wire ----

/** Words that name a place on the board with nothing placed on it but solder or a wire. */
const BARE_PAD = /\bTEST\s?POINTS?\b|\bTEST\s?PADS?\b|SOLDER(?:ING)?\s?PADS?\b|\bSMD\s?SHORT(?:ING)?\s?JUMPERS?\b|\bSOLDER\s?(?:BRIDGE|JUMPER)S?\b/;
/** A wire link soldered across two holes in place of a part. */
const WIRE_LINK = /CUT\s?LEAD\s?JUMPER|WIRE\s?(?:LINK|JUMPER)|JUMPER\s?WIRE|ZERO\s?OHM\s?LINK|\bLINK\s?WIRE\b/;

// ---- Opto-couplers in a DIP ----

/** Four-pin single-channel families; eight-pin logic and gate-drive families; six-pin transistor families. */
function optoPins(l: BodyLine): number {
  const said = positions(l.description) ?? Number(l.description.match(/\bDIP[-\s]?(\d{1,2})\b/)?.[1] ?? NaN);
  if (said >= 4 && said <= 16 && said % 2 === 0) return said;
  if (/^(?:K10[01]0|SFH6(?:1[0-9]|28)|PC8[0-9]7|LTV-?8[0-9]7|EL8[0-9]7|TLP(?:181|185|291|293|785)|FOD8[0-9]7|CNY17)/.test(l.mpn)) return 4;
  if (/^(?:6N13\d|HCPL|ACPL|TLP(?:25\d|35\d|55\d|70\d))/.test(l.mpn)) return 8;
  return /^(?:MOC\d|4N\d\d|H11|CNY17)/.test(l.mpn) ? 6 : 4;
}

// ---- Sizes the line writes ----

/** "14.7MM X 4.3MM (L X D)": an axial body, length and diameter as written. */
const LENGTH_BY_DIAMETER = /(\d{1,2}(?:\.\d+)?)\s?MM\s?[X×]\s?(\d{1,2}(?:\.\d+)?)\s?MM\s?\(?\s?L\s?[X×]\s?D\b/;
/** "(OD)7 x (H)10mm": a part standing on its end (a drum choke); "(OD)4 x (L)6": one lying on its leads. */
const OUTER_DIAMETER = /\(?\bOD\)?\s?(\d{1,2}(?:\.\d+)?)\s?(?:MM)?\s?[X×]\s?\(?\b([HL])\)?\s?(\d{1,2}(?:\.\d+)?)/;
/** "PITCH: 3MM", "PITCH 5.0 MM": the lead spacing the line writes. */
const PITCH_WRITTEN = /PITCH\s?:?\s?(\d{1,2}(?:\.\d+)?)\s?MM/;
/** "FERRITE BEAD 6 X 4mm (OR) 5 X 4mm": a bead on a wire, the first size the line gives. */
const BEAD_SIZE = /\bBEADS?\b.*?(\d{1,2}(?:\.\d+)?)\s?[X×]\s?(\d{1,2}(?:\.\d+)?)\s?MM/;

/** Is the line a diode's? Then the axial body is black with a band. */
const DIODE = /DIODE|RECT(?:IFIER)?|ZENER|\bTVS\b/;

export const THROUGH_HOLE_BODIES: BodyRecogniser[] = [
  // ---- Not a part ----
  {
    id: "bare-pad",
    description: BARE_PAD,
    body: (l) => {
      // A pad or a solder bridge: solder on the copper, nothing standing on the board. Drawn as a thin layer of tin.
      // A line with a part number is a part (a Keystone test-point loop is one): left to its own rule.
      if (l.mpn) return null;
      const two = /JUMPER|BRIDGE/.test(l.description);
      return body("generic", null, two ? 1.6 : 1.0, two ? 0.7 : 1.0, 0.08, TIN, two ? 2 : 1, two ? 1.0 : 0);
    },
    source: "A test point, a solder pad for a wire or an SMD solder jumper has no part on it: the pad is tinned (and a jumper bridged) at reflow",
  },
  {
    id: "wire-link",
    description: WIRE_LINK,
    body: () => body("can", "axial", 4, 0.6, 0.6, TIN, 2, 10.16),
    source: "A cut-lead jumper is a tinned copper wire, 0.6 mm, bent into the two holes it links (its length is the holes' spacing)",
  },

  // ---- Opto-couplers ----
  {
    id: "optocoupler-dip",
    mpn: /^(?:K10[01]0|SFH6(?:1[0-9]|28)|PC8[0-9]7|LTV-?8[0-9]7|EL8[0-9]7|FOD8[0-9]7|CNY17|4N[23]\d|6N13\d|MOC30\d\d|H11[ABDL])/,
    description: /OPTO-?\s?COUPLERS?|PHOTO-?\s?COUPLERS?|OPTO-?\s?ISOLATORS?/,
    body: (l) => {
      // The same numbers come with gull-wing leads for the surface: the words say so, and another rule reads them.
      if (/\bSMD\b|\bSMT\b|SURFACE|GULL|\bSOP\b|\bSO-?[48]\b|\(TP\d?[,)]|-?TP\d?$/.test(l.text)) return null;
      const pins = optoPins(l);
      return body("gullwing", "dip", (pins / 2 - 1) * 2.54 + 2.1, 6.5, 3.5, /817|K10[01]0/.test(l.mpn) ? OPTO_WHITE : BLACK, pins, 2.54);
    },
    source: "DIP opto-couplers (Sharp PC817, Lite-On LTV-817, Vishay SFH618A, Cosmo K1010: 4.58 × 6.5 × 3.5 mm, rows 7.62 mm apart, 2.54 mm pitch; six- and eight-pin DIPs on the same rows)",
  },

  // ---- Friction-lock wire-to-board headers named by their words ----
  {
    id: "friction-lock-header",
    description: /FRICTION\s?LOCK|\bRMC\b|RELIMATE|\bKK[-\s]?(?:254|396)\b/,
    body: (l) => {
      // The cable's half (a crimp housing) is no board part.
      if (/FEMALE|HOUSING|CRIMP|\bSOCKET\b|RECEPTACLE|\bCABLE\b|\bWIRE\b/.test(l.description)) return null;
      const n = positions(l.description) ?? positions(l.mpn);
      if (!n || n < 1 || n > 30) return null;
      const big = /\.156|3\.96|\bKK[-\s]?396\b|\bVH\b/.test(l.text) || /^P9044/.test(l.mpn);
      // Molex KK 396 by its own words; the 3.96 mm "Relimate" headers (Protectron P9044) are made to JST VH; the
      // 2.5 mm ones (Protectron P9052, "RMC") to JST XH — drawn on the 2.54 grid of the boards they go on.
      if (/\bKK[-\s]?396\b/.test(l.text)) return body("connector", "kk-header", n * 3.96 - 0.15, 10.01, 14.73, NYLON, n, 3.96);
      if (big) return body("connector", "kk-header", (n - 1) * 3.96 + 3.9, 8.25, 10.9, NYLON, n, 3.96);
      if (/\bKK[-\s]?254\b/.test(l.text)) return body("connector", "kk-header", n * 2.54, 5.8, 10.67, NYLON, n, 2.54);
      return body("connector", "kk-header", (n - 1) * 2.54 + 4.9, 5.75, 7.0, NYLON, n, 2.54);
    },
    source:
      "Protectron P9044-29-19-x (JST VH type, 3.96 mm: 8.25 deep, pins 10.9 high; https://protectron.in/wp-content/uploads/P9044-29-1X-X_merged.pdf.pdf) and P9052S29-19-x (JST XH type: 5.75 deep, 7.0 high; https://protectron.in/wp-content/uploads/P9052S29-19-X_merged.pdf.pdf); Molex KK 396 26-60-40xx (n × 3.96 − 0.15, 10.01 deep, pin tips 14.73) and KK 254 22-27-20xx (n × 2.54, 5.8 deep, 10.67)",
  },

  // ---- Sizes the line writes ----
  {
    id: "written-length-by-diameter",
    description: LENGTH_BY_DIAMETER,
    body: (l, m) => {
      const [len, dia] = [num(m[1]), num(m[2])];
      if (!(len >= 1 && len <= 80 && dia >= 0.5 && dia <= 30 && len >= dia)) return null;
      const diode = DIODE.test(l.description) || /^D\d/.test(l.refDes);
      return { ...body("can", "axial", len, dia, dia, diode ? BLACK : FILM_TAN, 2, round(len + 5)), ...(diode ? { band: "#c9cdd1" } : {}) };
    },
    source: "the line's own size: length × diameter as written",
  },
  {
    id: "written-outer-diameter",
    description: OUTER_DIAMETER,
    mpn: OUTER_DIAMETER,
    body: (l, m) => {
      const [od, axis, other] = [num(m[1]), m[2], num(m[3])];
      if (!(od >= 1 && od <= 40 && other >= 1 && other <= 60)) return null;
      // Lying on its leads (L), or standing on its end (H) as a drum choke does.
      if (axis === "L") return body("can", "axial", other, od, od, FERRITE, 2, round(other + 5));
      const pitch = num(l.text.match(PITCH_WRITTEN)?.[1]);
      return body("can", "electrolytic", od, od, other, WIND, 2, pitch >= 1 && pitch <= 15 ? pitch : round(od * 0.5));
    },
    source: "the line's own size: outer diameter × height (a drum choke standing on its end) or × length (a part lying on its leads), and the pitch it writes",
  },
  {
    id: "written-bead",
    description: BEAD_SIZE,
    body: (l, m) => {
      const [a, b] = [num(m[1]), num(m[2])];
      if (!(a >= 1 && a <= 30 && b >= 1 && b <= 30) || /\bSMD\b|\bSMT\b|\bCHIP\b/.test(l.text)) return null;
      // A bead slipped on a wire lies along it: the longer size is its length.
      return body("can", "axial", Math.max(a, b), Math.min(a, b), Math.min(a, b), FERRITE, 2, round(Math.max(a, b) + 5));
    },
    source: "the line's own size: a ferrite bead on a wire, the longer of its two sizes along the wire",
  },

  // ---- Trimmers (Bourns, Vishay) ----
  {
    id: "trimmer-bourns",
    mpn: /^(3296|3386|3362|3266|3299|3006|3009)([A-Z])-/,
    description: /\b(3296|3386|3362|3266|3299)\b.*(?:POT|TRIM)|(?:POT|TRIM).*\b(3296|3386|3362|3266|3299)\b/,
    body: (l, m) => {
      const series = m[1] ?? m[3] ?? m[2];
      // A description names no style: a "vertical" pot is the standing top-adjust one, the common W.
      const style = /^\d{4}[A-Z]-/.test(l.mpn) && l.mpn.startsWith(series) ? l.mpn[4] : /HORIZONTAL|SIDE/.test(l.description) ? "X" : "W";
      const t = TRIMMERS[series]?.(style);
      return t ? body("generic", null, t[0], t[1], t[2], TRIM_BLUE, 3, 2.54) : null;
    },
    source:
      "Bourns 3296 (https://www.bourns.com/docs/Product-Datasheets/3296.pdf: 9.53 × 4.83, 10.03 seated; P lies flat 4.83 high), 3386, 3362, 3266, 3299, 3006P, 3009P (same path); styles W / Y top adjust standing, X / Z side adjust standing, P lying flat",
  },
  {
    id: "trimmer-vishay",
    mpn: /^(?:T93|64)([A-Z]{1,2})/,
    body: (l) => {
      const flat = /^T93Z|^64P/.test(l.mpn);
      if (!/^T93(?:XA|XB|YA|YB|Z)|^64[WXYZP]/.test(l.mpn)) return null;
      return flat ? body("generic", null, 9.7, 9.8, 5.2, TRIM_BLUE, 3, 2.54) : body("generic", null, 9.7, 5, 9.8, TRIM_BLUE, 3, 2.54);
    },
    source: "Vishay T93 (https://docs.rs-online.com/e35d/A700000015831059.pdf) and 64 (https://www.vishay.com/docs/57028/64.pdf): 9.7 × 5 × 9.8 standing (XA / XB / YA / YB = 64X / Z / W / Y), Z / 64P lying 5.2 high",
  },

  // ---- Resistor networks and high-voltage resistors ----
  {
    id: "sip-network-bourns-4600",
    mpn: /^46(0[4-9]|1[0-4])([XMH])-/,
    description: /(\d{1,2})\s?PIN\s?SIP\b.*(?:RES|NETWORK)|\bRES(?:ISTOR)?\s?(?:PACK|NETWORK|ARRAY)\b.*\bSIP\b|\bSIP\b.*\bRES(?:ISTOR)?\s?(?:PACK|NETWORK|ARRAY)\b/,
    body: (l) => {
      const fromMpn = l.mpn.match(/^46(0[4-9]|1[0-4])([XMH])-/);
      const n = fromMpn ? Number(fromMpn[1]) : (positions(l.description) ?? Number(l.description.match(/(\d{1,2})\s?PIN/)?.[1] ?? NaN));
      if (!(n >= 3 && n <= 16) || (!fromMpn && !/SIP/.test(l.description))) return null;
      const h = fromMpn?.[2] === "M" ? 6.35 : fromMpn?.[2] === "H" ? 8.89 : 5.08;
      return body("generic", null, 2.54 * n - 0.05, 2.49, h, BLACK, n, 2.54);
    },
    source: "Bourns 4600X / M / H SIP networks (https://www.bourns.com/data/global/pdfs/4600X.pdf): length 2.54 × pins − 0.05, 2.49 thick, seated 5.08 (X), 6.35 (M), 8.89 (H)",
  },
  {
    id: "slim-mox-ohmite",
    mpn: /^SM10([2348])\d/,
    description: /\bOHMITE\s?10([2348])\b/,
    body: (_l, m) => {
      const [len, pitch] = SLIM_MOX[m[1]];
      return body("generic", null, len, 2.54, 8.64, MOX_BLUE, 2, pitch);
    },
    source: "Ohmite Slim-Mox SM102 / 103 / 104 / 108 (https://docs.rs-online.com/930e/A700000015232123.pdf): a flat plate standing on two leads, 8.64 high, 14.73 / 21.08 / 27.43 / 52.83 long, leads 10.16 / 15.24 / 22.86 / 48.26 apart, 2.54 thick",
  },
  {
    id: "axial-resistor-by-series",
    mpn: /^(?:MCMF(0W8|0W4|0W2|01W|02W|03W|006)|ROX(05S?|1S|2S|3S)|CW0(01|02|05|10)|LOB-?(3)|FW(10|20|30|50|70)A)/,
    body: (l, m) => {
      const size = m[1] ? MCMF[m[1]] : m[2] ? ROX[m[2]] : m[3] ? CW[m[3]] : m[4] ? [14.22, 5.33] : FW[m[5]];
      if (!size) return null;
      // Wirewound and cement parts are coated off-white; film parts are tan.
      const coated = /^(?:CW|LOB|FW)/.test(l.mpn);
      return body("can", "axial", size[0], size[1], size[1], coated ? "#d9d2c3" : FILM_TAN, 2, round(size[0] + 5));
    },
    source:
      "Multicomp MCMF (https://www.farnell.com/datasheets/2197867.pdf: 03W 17.5 × 6.5), TE ROX (https://www.farnell.com/datasheets/3432302.pdf), Vishay CW (https://www.vishay.com/docs/30215/cw.pdf: CW010 45.24 × 9.52), TT LOB-3 14.22 × 5.33 (https://www.farnell.com/datasheets/2277342.pdf), Bourns FW (https://static.chipdip.ru/lib/519/DOC011519369.pdf)",
  },

  // ---- High-voltage disc capacitors ----
  {
    id: "hv-disc-capacitor",
    mpn: /^(?:56[1245]R|440L|S\d{3}[KMZ]\d\d[A-Z]\d[A-Z]|CK45-|DE[ABCH12])/,
    description: /\bCER(?:AMIC|C)?\.?\s?DISC\b|\bDISC\s?CAP|\bHV[-\s]?CAP\b/,
    body: (l) => {
      const known = HV_DISCS[l.mpn];
      if (known) return body("generic", "disc", known[0], known[1], known[0] + 4, known[3], 2, known[2]);
      // Vishay's S series writes the diameter in hundredths of an inch and its thickness by the voltage letter.
      const s = l.mpn.match(/^S\d{3}[KMZ](\d\d)[A-Z]\d[A-Z]([NPRU])\d\d[A-Z](\d)/);
      if (s) return body("generic", "disc", round(Number(s[1]) * 0.254), S_THICK[s[2]], round(Number(s[1]) * 0.254) + 4, DISC_YELLOW, 2, S_PITCH[s[3]] ?? 7.5);
      // Words only: a high-voltage disc of the family's usual size, its thickness by its voltage.
      if (!/DISC/.test(l.text)) return null;
      const kv = Number(l.description.match(/(\d(?:\.\d)?)\s?KV/)?.[1] ?? 1);
      return body("generic", "disc", kv >= 5 ? 12 : kv >= 2 ? 10 : 8, kv >= 5 ? 7 : kv >= 2 ? 5 : 4, (kv >= 5 ? 12 : kv >= 2 ? 10 : 8) + 4, DISC_ORANGE, 2, kv >= 2 ? 9.5 : 7.5);
    },
    source:
      "Vishay Cera-Mite 564R (https://www.vishay.com/docs/23118/564r565r.pdf: 564R60GAT47 Ø10.2 × 7.4, GAT22 Ø10.2 × 6.7, LS 9.5), Vishay S series (https://www.vishay.com/docs/28515/sseries.pdf: size code = Ø in hundredths of an inch, thickness by voltage letter), TDK CK45 (https://www.farnell.com/datasheets/2942819.pdf: CK45-E3FD472 Ø12.5 × 6.0, F 7.5); words alone: the family's usual Ø8 / 10 / 12 by kV (estimate); seated ≤ Ø + 4.8 over the lead kinks",
  },

  // ---- Relays, surge arresters, terminals ----
  {
    id: "relay-panasonic-jw-and-hv-reed",
    mpn: /^(?:JW[12]|HM\d{2}-1[AB]|DBT\d)/,
    body: (l) => {
      if (/^JW1/.test(l.mpn)) return body("generic", "relay", 28.6, 12.8, 20.4, BLACK, 5, 7.6);
      if (/^JW2/.test(l.mpn)) return body("generic", "relay", 28.6, 12.8, 20.4, BLACK, 8, 7.5);
      if (/^HM\d/.test(l.mpn)) return body("generic", "relay", 68, 19, 19.8, RELAY_WHITE, 4, 25.4);
      return body("generic", "relay", 60, 15.8, 18.5, RELAY_WHITE, 4, 25.4);
    },
    source:
      "Panasonic JW (https://hallaweb.jlab.org/tech/Detectors/public_html/manuals/data_sheets-manuals/O-R/P/panasonic/jw_relays.pdf: 28.6 × 12.8 × 20, five pins on rows 7.6 apart), Standex-Meder HM high-voltage reed relay (https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/6443/datasheet_reed_relay_hm.pdf: 68 × 19 × 19.8 lying, contacts 50.8 apart, coil pins at 25.4), Cynergy3 DBT (https://www.farnell.com/datasheets/89767.pdf: 60.0 × 15.8 × 18.5)",
  },
  {
    id: "gdt-tdk-epcos-leaded",
    mpn: /^B88069X(\d{4})/,
    description: /SURGE\s?ARRESTER|GAS\s?DISCHARGE|\bGDT\b/,
    body: (l) => {
      // The ordering code names the type; EC90X (X0720) is the 8 mm one. Words alone: the same common size.
      if (/^B88069X/.test(l.mpn) && !/^B88069X0720/.test(l.mpn)) return null;
      return { ...body("can", "axial", 6.05, 8, 8, GDT_WHITE, 2, 11), band: "#b8bcc4" };
    },
    source: "TDK / EPCOS EC90X, B88069X0720S102 (https://www.tdk-electronics.tdk.com/inf/100/ds/EC90X-X0720S102.pdf): ceramic cylinder Ø8 × 6.05 with metal caps, axial leads Ø0.8 bent to the board's holes",
  },
  {
    id: "quick-fit-tab-keystone",
    mpn: /^(1285|1287|1289|4901)(?:-|$)/,
    description: /QUICK\s?-?FIT|FASTON|\bTAB\s?TERMINAL|SPADE\s?TERMINAL/,
    body: (l) => {
      const n = l.mpn.match(/^(1285|1287|1289|4901)/)?.[1];
      if (n === "1285") return body("connector", null, 4.75, 0.51, 8.89, TIN, 2, 5.08);
      if (n === "1289") return body("connector", null, 6.35, 0.81, 13.72, TIN, 2, 5.08);
      if (n === "4901") return body("connector", null, 6.35, 0.81, 13.64, TIN, 2, 4.75);
      if (n === "1287" || /\.250|6\.3/.test(l.text)) return body("connector", null, 6.35, 0.81, 9.42, TIN, 2, 5.08);
      return /\.187|4\.7/.test(l.text) ? body("connector", null, 4.75, 0.51, 8.89, TIN, 2, 5.08) : null;
    },
    source: "Keystone quick-fit PCB tabs (catalogue pp. 29–31, https://static.chipdip.ru/lib/056/DOC026056710.pdf): 1287 .250 in blade 6.35 × 0.81, 9.42 to the shoulder; 1289 13.72; 4901 13.64; 1285 .187 in 4.75 × 0.51 (height unconfirmed); two legs 5.08 apart",
  },

  // ---- SIP DC/DC converters ----
  {
    id: "sip-dcdc",
    mpn: /^(?:K78L?\d{2}[A-Z]?-(500|1000|2000)R3|R-78[A-Z]?\d|MAU[1-4]\d\d)/,
    description: /\b(\d)\s?PIN\s?SIP\b.*(?:MINMAX|DC[-\s]?DC)|\bMAU\s?\d{3}\b/,
    body: (l) => {
      if (/^K78L\d/.test(l.mpn)) return body("module", null, 11.5, 7.5, 17.5, BLACK, 3, 2.54);
      if (/^K78\d.*-500R3/.test(l.mpn)) return body("module", null, 11.6, 7.55, 10.16, BLACK, 3, 2.54);
      if (/^K78\d.*-(1000|2000)R3/.test(l.mpn)) return body("module", null, 11.5, 9.0, 17.5, BLACK, 3, 2.54);
      if (/^R-78/.test(l.mpn)) return body("module", null, 11.5, 7.55, 10.2, BLACK, 3, 2.54);
      const mau = (l.mpn + " " + l.description).match(/MAU\s?([1-4])\d\d/)?.[1];
      // Single-output parts have four pins, dual-output five; the line says which.
      const pins = positions(l.description) ?? 4;
      if (mau === "4") return body("module", null, 22.0, 7.5, 12.5, BLACK, pins, 2.54);
      if (mau) return body("module", null, 19.5, 6.1, 10.2, BLACK, pins, 2.54);
      return null;
    },
    source:
      "Mornsun K78xx-500R3 11.6 × 7.55 × 10.16, K78xx-1000R3 11.5 × 9.0 × 17.5, K78Lxx-1000R3 11.5 × 7.5 × 17.5 (https://www.mornsun-power.com/public/uploads/pdf/K78Lxx-1000R3.pdf); Recom R-78 11.5 × 7.55 × 10.2 (https://recom-power.com/pdf/Innoline/R-78-1.0.pdf); Minmax MAU100 / 200 19.5 × 6.1 × 10.2, MAU400 22.0 × 7.5 × 12.5 (https://www.minmaxpower.com/storage/media/Product-MINMAX/MAU400/Document/MAU400_Datasheet.pdf)",
  },

  // ---- High-voltage axial diodes, crystals by maker code, a PLCC socket ----
  {
    id: "hv-diode-2cl",
    mpn: /^2CL(69|7[0-7])/,
    body: (_l, m) => {
      const n = Number(m[1]);
      return { ...body("can", "axial", n <= 71 ? 8 : n <= 74 ? 10 : 12, 3, 3, BLACK, 2, n <= 71 ? 13 : n <= 74 ? 15 : 17), band: "#c9cdd1" };
    },
    source: "2CL high-voltage diodes (https://static.chipdip.ru/lib/284/DOC014284897.pdf): 2CL69–71 8 × Ø3, 2CL72–74 10 × Ø3, 2CL75–77 12 × Ø3",
  },
  {
    id: "crystal-andhra-holder-code",
    mpn: /^(49S[25]|49U2|3X82|2X62)/,
    description: /CRYSTAL.*\bLOW\s?H(?:E?IGH|IGH)?T\b|CRYSTAL.*\bLOW\s?PROFILE\b/,
    body: (l) => {
      const code = l.mpn.match(/^(49S[25]|49U2|3X82|2X62)/)?.[1];
      if (/SMD|SMT|SURFACE/.test(l.text)) return null;
      if (code === "49U2") return body("crystal", "hc49", 11.35, 4.65, 13.46, "#c9ccd2", 2, 4.88);
      if (code === "3X82") return body("crystal", null, 8.3, 3.2, 3.2, "#c9ccd2", 2, 0.8);
      if (code === "2X62") return body("crystal", null, 6.2, 2.1, 2.1, "#c9ccd2", 2, 0.8);
      return body("crystal", "hc49", 11.35, 4.65, code === "49S5" ? 2.5 : 3.5, "#c9ccd2", 2, 4.88);
    },
    source: "Andhra Electronics holder codes (https://andhraelec.com/wp-content/uploads/2026/04/49S-02-1.pdf): 49S2 HC-49/S 3.5 high, 49S5 2.5 high, 49U2 HC-49/U 13.46 high, 3X82 / 2X62 tuning-fork cylinders 3 × 8.3 / 2 × 6.2; a crystal called “low height” is the HC-49/S",
  },
  {
    id: "plcc-socket",
    description: /PLCC.*SOCKET|SOCKET.*PLCC/,
    body: (l) => {
      const n = Number(l.text.match(/PLCC[-\s]?(\d{2})|(\d{2})\s?PIN/)?.slice(1).find(Boolean) ?? NaN);
      return n === 68 ? body("generic", null, 30.8, 30.8, 8.28, BLACK, 68, 2.54) : null;
    },
    source: "Through-hole PLCC-68 sockets (Assmann A-CCS 068-Z-T, http://www.assmann-wsw.com/uploads/datasheets/ASS_0981_CO.pdf; Mill-Max 940-44-068): 30.8 square, 8.28 high",
  },
];
