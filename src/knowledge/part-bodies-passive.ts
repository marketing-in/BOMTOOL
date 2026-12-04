/**
 * Bodies of passive parts by their part numbers (Phase 74): radial aluminium electrolytics whose maker writes the can
 * size into the part number, box film capacitors, disc safety capacitors, common-mode chokes and radial and SMD
 * inductors. Every figure is from the maker's datasheet cited in the recogniser's `source`. Can sizes are the nominal
 * D × L the makers list (the body is up to 0.5 mm wider and 1.5 – 2 mm longer, sleeve and vent included).
 * Merged into PART_BODIES (src/knowledge/part-bodies.ts).
 */
import type { BodySpec, BodyShape } from "@/lib/board/bodies";
import type { BodyRecogniser } from "./part-bodies";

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

/** The lead spacing of a radial can by diameter (Samwha, Chemi-Con, Lelon, Jamicon, Elna: F ±0.5). */
const CAN_PITCH: [number, number][] = [[4, 1.5], [5, 2.0], [6.3, 2.5], [8, 3.5], [10, 5.0], [12.5, 5.0], [13, 5.0], [14.5, 7.5], [16, 7.5], [18, 7.5], [20, 10.0], [22, 10.0], [25, 12.5]];
const canPitch = (d: number) => (CAN_PITCH.find(([dd]) => d <= dd + 0.01) ?? CAN_PITCH[CAN_PITCH.length - 1])[1];
const can = (d: number, l: number) => body("can", "electrolytic", d, d, l, "#26272a", 2, canPitch(d));

/** Two-digit diameters as the makers write them: "6L" or "06" is 6.3, "12" or "13" is 12.5. */
const diameterOf = (code: string): number | null => {
  const map: Record<string, number> = { "04": 4, "05": 5, "06": 6.3, "6L": 6.3, "08": 8, "10": 10, "12": 12.5, "13": 12.5, "16": 16, "18": 18, "20": 20, "22": 22, "25": 25 };
  return map[code] ?? null;
};

/** Samwha: three-character length, "011" 11 mm, "11M" 11.5, "11K" 11.7. */
const samwhaLength = (code: string): number | null => {
  if (/^\d{3}$/.test(code)) return Number(code);
  const m = code.match(/^(\d\d)([MK])$/);
  return m ? Number(m[1]) + (m[2] === "M" ? 0.5 : 0.7) : null;
};

/** Chemi-Con diameter letters (KMG case codes and the code guide). */
const CHEMICON_D: Record<string, number> = { E: 5, F: 6.3, H: 8, J: 10, K: 12.5, U: 14.5, L: 16, M: 18 };
const CHEMICON_L: Record<string, number> = { B5: 11.5, C5: 12.5, N3: 31.5, P1: 35.5 };

/** Lelon's DDLL: diameter by the first two digits, the length by the last two as the catalogue lists them. */
function lelon(code: string): [number, number] | null {
  if (code === "1312") return [12.5, 12];
  const d = diameterOf(code.slice(0, 2));
  if (!d) return null;
  const ll = Number(code.slice(2));
  const lengths: Record<number, number> = { 5: 5, 7: 7, 11: d === 8 ? 11.5 : 11, 12: 12.5, 13: 13.5, 15: 15, 16: 16, 20: 20, 21: 21.5, 25: 25, 30: 30, 31: 31.5, 32: 31.5, 35: 35.5, 36: 35.5, 40: 40 };
  return lengths[ll] ? [d, lengths[ll]] : null;
}

/** Capxon diameter letters; the length is three digits in tenths of a millimetre. */
const CAPXON_D: Record<string, number> = { B: 4, C: 5, E: 6.3, F: 8, G: 10, Z: 12.5, I: 13, J: 16, K: 18, L: 20, M: 22, N: 25 };

/** KEMET ESK / ESH / ESY case codes. */
const KEMET_ES: Record<string, [number, number]> = {
  C3: [5, 11], E3: [6.3, 11], G3: [8, 11], G4: [8, 15], G6: [8, 20], H9: [10, 12.5], H8: [10, 16], H4: [10, 20], H5: [10, 25],
  L2: [13, 16], L3: [13, 20], L4: [13, 25], M5: [16, 20], M7: [16, 25], M2: [16, 32], M3: [16, 36], N4: [18, 20], N5: [18, 25], N2: [18, 36], N3: [18, 40], Q3: [22, 35],
};

/** Elna RE3 / RJ4: diameter letter, then a length digit (3 is 11 for Ø5 – 6.3, 11.5 for Ø8, 12.5 for Ø10). */
const ELNA_D: Record<string, number> = { E: 5, F: 6.3, G: 8, H: 10, I: 12.5, J: 16, K: 18 };
const elnaLength = (d: number, digit: string): number | null => {
  const l: Record<string, number> = { "4": 16, "5": 20, "6": 25, "7": 31.5 };
  if (digit === "3") return d <= 6.3 ? 11 : d === 8 ? 11.5 : 12.5;
  return l[digit] ?? null;
};

// ───────────────────────────── Film and disc capacitors ─────────────────────────────

const FILM_RED = "#a3262c";
/** WIMA pitch digit → lead spacing. */
const WIMA_PITCH: Record<string, number> = { "1": 5, "2": 7.5, "3": 10, "4": 15, "5": 22.5, "6": 27.5, "7": 37.5 };
/** WIMA box codes (pitch digit + letter) → width × height × length. */
const WIMA_BOX: Record<string, [number, number, number]> = {
  "1A": [2.5, 6.5, 7.2], "1B": [3, 7.5, 7.2], "1C": [3.5, 8.5, 7.2], "1E": [4.5, 9.5, 7.2], "1F": [5, 10, 7.2], "1H": [5.5, 11.5, 7.2], "1K": [7.2, 13, 7.2],
  "2A": [2.5, 7, 10], "2B": [3, 8.5, 10], "2C": [4, 9, 10], "2D": [4.5, 9.5, 10.3], "2E": [5, 10.5, 10.3], "2F": [5.7, 12.5, 10.3],
  "3C": [4, 9, 13], "3F": [5, 11, 13], "3G": [6, 12, 13],
  "4B": [5, 11, 18], "4C": [6, 12.5, 18], "4D": [7, 14, 18], "4F": [8, 15, 18], "4J": [9, 16, 18],
  "5B": [6, 15, 26.5], "5D": [7, 16.5, 26.5], "5F": [8.5, 18.5, 26.5], "5G": [10.5, 19, 26.5], "5I": [11, 21, 26.5],
  "6A": [9, 19, 31.5], "6B": [11, 21, 31.5], "6D": [13, 24, 31.5], "6F": [15, 26, 31.5], "6G": [17, 29, 31.5],
};
/** Vishay VY1 / VY2 size code → disc Ø; the last character → lead spacing. */
const VY_DISC: Record<string, number> = { "29": 7.5, "35": 9, "41": 10.5, "47": 12, "59": 15, "63": 16 };
const VY_PITCH: Record<string, number> = { "5": 5, "7": 7.5, "0": 10, X: 12.5 };

// ───────────────────────────── Chokes and inductors ─────────────────────────────

const WIND = "#3a3d40";
/** Würth WE-CMB by the order code's size digit: L × W × H, pin grid along × across. */
const WE_CMB: Record<string, [number, number, number, number, number]> = {
  "1": [15.5, 8.0, 18.0, 10.0, 4.5],
  "2": [17.5, 13.0, 22.0, 7.7, 5.0],
  "3": [23.0, 13.8, 25.5, 10.7, 7.5],
  "4": [27.5, 18.5, 33.0, 12.0, 10.0],
  "5": [30.0, 21.0, 35.0, 25.0, 15.0],
  "6": [44.0, 23.5, 43.0, 18.5, 10.0],
};
/** TDK ACM heights by size (signal and power lines); ACT45B 4.5 × 3.2 × 2.8. */
const ACM_HEIGHT: Record<string, number> = { "2012": 1.3, "2520": 1.2, "3225": 2.3, "4532": 2.3, "7060": 3.5, "9070": 4.5 };
/** Bourns RLB by series: Ø, height, pitch. */
const RLB: Record<string, [number, number, number]> = { "0608": [5.0, 7.5, 2.0], "0712": [6.7, 11.0, 3.0], "0812": [6.7, 11.0, 3.0], "0912": [8.7, 11.0, 5.0], "0914": [8.7, 13.0, 5.0], "1014": [8.7, 13.0, 5.0], "1314": [11.7, 13.0, 7.0] };
/** Bourns SRF: L × W × H, four terminals. */
const SRF: Record<string, [number, number, number, number]> = { "0703": [7.6, 7.6, 3.6, 4], "0905": [9.2, 6.0, 5.3, 2.54], "1260": [12.5, 12.5, 6.2, 9.7] };
/** Würth WE-TI radial by order-code prefix: Ø, height, pitch (max where the datasheet gives a maximum). */
const WE_TI: [RegExp, [number, number, number]][] = [
  [/^7447462/, [6, 8.5, 2.5]],
  [/^7447790/, [6.5, 6.5, 4.0]],
  [/^744741/, [9.0, 6.0, 5.0]],
  [/^744732/, [9.5, 8, 5]],
  [/^7447720/, [8.3, 10.0, 5]],
  [/^7447452/, [9.5, 13.5, 5]],
  [/^7447480/, [10.5, 14.5, 5.0]],
];

export const PASSIVE_BODIES: BodyRecogniser[] = [
  // ---- Radial electrolytics: the can written in the part number ----
  {
    id: "radial-can-samwha",
    mpn: /^(?:SD|RD|RS|SE|SH)(\d[A-Z])([0-9R]{3})([KMVQT])(\d\d|6L)(\d{3}|\d\d[MK])([A-Z]{2})(\d*)$/,
    body: (_l, m) => {
      const d = diameterOf(m[4]);
      const l = samwhaLength(m[5]);
      return d && l ? can(d, l) : null;
    },
    source: "Samwha part-number key (http://www.samwha.co.kr/electric/view/SAMWHA_ELECTRIC_CATALOG.pdf p.9, SD series https://media.it-tronics.de/Datasheets/Capacitors/E-Caps/Samwha/SD.pdf): DD then LLL — SD2A476M0811MPG180 is Ø8 × 11.5",
  },
  {
    id: "radial-can-chemicon",
    mpn: /^E[A-Z0-9-]{3}[0-9R]{3}E[A-Z0-9]{2}[0-9R]{3}M([A-Z])([0-9A-Z]{2})[SHLMD]$/,
    body: (_l, m) => {
      const d = CHEMICON_D[m[1]];
      const l = /^\d\d$/.test(m[2]) ? Number(m[2]) : CHEMICON_L[m[2]];
      return d && l ? can(d, l) : null;
    },
    source: "Nippon Chemi-Con part-number guide (https://www.chemi-con.co.jp/products/relatedfiles/capacitor/catalog/al-pns_all-e.pdf, al-appendix-e.pdf, KMGLL-e.PDF): diameter letter (J 10, K 12.5, L 16 …) then the length — EKZE101ELL101MJ20S is Ø10 × 20",
  },
  {
    id: "radial-can-lelon",
    mpn: /^(?:RE|RG|RX)[A-Z-][0-9R]{3}[JKMV]\d[A-Z][A-Z]{2}[-F](\d{4})/,
    body: (_l, m) => {
      const size = lelon(m[1]);
      return size ? can(size[0], size[1]) : null;
    },
    source: "Lelon REA / RGA / RXW (https://atta.szlcsc.com/upload/public/pdf/source/20240105/BA2E78B960F64A477835C2AACD315C8A.pdf, https://static.chipdip.ru/lib/415/DOC012415771.pdf): DDLL as the catalogue lists it (0811 = 8 × 11.5, 1012 = 10 × 12.5, 1632 = 16 × 31.5)",
  },
  {
    id: "radial-can-capxon",
    mpn: /^(?:KF|GF)[0-9R]{3}[A-Z][0-9R]{3}([A-Z])(\d{3})/,
    body: (_l, m) => {
      const d = CAPXON_D[m[1]];
      return d ? can(d, Number(m[2]) / 10) : null;
    },
    source: "Capxon KF / GF (https://static.chipdip.ru/lib/174/DOC013174456.pdf, DOC042974194.pdf): diameter letter (F 8, G 10, Z 12.5 …), length in tenths of a millimetre",
  },
  {
    id: "radial-can-kemet-es",
    mpn: /^ES[KHY]\d{3}M[0-9R]{3}A([A-Z]\d)[A-Z]{2}$/,
    body: (_l, m) => {
      const size = KEMET_ES[m[1]];
      return size ? can(size[0], size[1]) : null;
    },
    source: "KEMET ESK / ESH / ESY (https://yageogroup.com/content/datasheet/asset/file/KEM_A4004_ESK, KEM_A4005_ESH, KEM_A4007_ESY): case code C3 5 × 11 … Q3 22 × 35",
  },
  {
    id: "radial-can-elna",
    mpn: /^(?:RE3|RJ4)-?\d+V[0-9R]{3}M([E-K])(\d)/,
    body: (_l, m) => {
      const d = ELNA_D[m[1]];
      const l = d ? elnaLength(d, m[2]) : null;
      return d && l ? can(d, l) : null;
    },
    source: "Elna RE3 / RJ4 (https://pccomponents.com/datasheets/ELNA-RE3.PDF): diameter letter E 5 … K 18, then a length digit",
  },

  // ---- Film and disc capacitors ----
  {
    id: "film-wima",
    mpn: /^(?:MKS2|MKS4|MKP4|MKP1)[A-Z](\d{2})(\d{3})([1-7])([A-Z])(00|D4)[MKJ]S/,
    body: (_l, m) => {
      const box = WIMA_BOX[`${m[3]}${m[4]}`];
      if (!box) return null;
      const [w, h, l] = box;
      return body("generic", null, l, w, h, FILM_RED, m[5] === "D4" ? 4 : 2, WIMA_PITCH[m[3]]);
    },
    source: "WIMA MKS 2 / MKS 4 / MKP 4 / MKP 10 (https://www.wima.de/wp-content/uploads/media/e_WIMA_MKS_2.pdf and siblings): the pitch digit (1 = 5 … 7 = 37.5 mm) and box letter give W × H × L",
  },
  {
    id: "disc-cap-vishay-vy",
    mpn: /^VY([12])(\d{3})[KM](\d{2})(?:Y5U|Y5V|Y5S|U2J)[QS]6[3TU]([LV])([570X])$/,
    body: (_l, m) => {
      const d = VY_DISC[m[3]];
      return d ? body("generic", "disc", d, 5.0, d + 4, "#c98b2b", 2, VY_PITCH[m[5]]) : null;
    },
    source: "Vishay VY1 / VY2 safety discs (https://www.vishay.com/docs/28537/vy1series.pdf): size code 29 … 63 → Ø7.5 … 16 max, 5.0 thick, seated 4.0 max, the last character the lead spacing (5 / 7.5 / 10 / 12.5)",
  },

  // ---- Common-mode chokes and inductors ----
  {
    id: "choke-wurth-we-cmb",
    mpn: /^74482([1-6])\d{3,4}/,
    body: (_l, m) => {
      const [l, w, h, along, across] = WE_CMB[m[1]];
      // Four pins, two a winding, `along` apart along the body and `across` across it.
      return { ...body("generic", null, l, Math.max(w, across), h, WIND, 4, along) };
    },
    source: "Würth WE-CMB (https://www.we-online.com/en/components/products/WE-CMB; datasheets 744821110, 744822110, 744823210, 744824220, 744825410, 7448262510): XS 15.5 × 8.0 × 18.0 on 10.0 × 4.5 … XXL 44 × 23.5 × 43",
  },
  {
    id: "choke-tdk-acm",
    mpn: /^ACM(\d{4})|^ACT45B/,
    body: (l, m) => {
      if (!m[1]) return body("generic", null, 4.5, 3.2, 2.8, WIND, 4, 2.5);
      const h = ACM_HEIGHT[m[1]];
      if (!h) return null;
      const six = /-3P/.test(l.mpn);
      // The 4532 size comes as a three-line signal choke (3P, 2.3 high) and a two-line power choke (3.0 high).
      return body("generic", null, Number(m[1].slice(0, 2)) / 10, Number(m[1].slice(2)) / 10, m[1] === "4532" && !six ? 3.0 : h, WIND, six ? 6 : 4, Number(m[1].slice(0, 2)) / 20);
    },
    source: "TDK ACM (https://www.farnell.com/datasheets/320974.pdf, https://static.chipdip.ru/lib/673/DOC040673542.pdf): size in the number (ACM4532 = 4.5 × 3.2), height by size; 2P four terminals, 3P six; ACT45B 4.5 × 3.2 × 2.8 (https://www.tdk-electronics.tdk.com/inf/30/ds/act45b.pdf)",
  },
  {
    id: "choke-wurth-we-sl2",
    mpn: /^74422[0-9]\d*/,
    body: () => body("generic", null, 9.2, 6.0, 5.0, WIND, 4, 2.54),
    source: "Würth WE-SL2 (https://www.we-online.com/components/products/datasheet/744227.pdf): 9.2 × 6.0 × 5.0, four terminals 2.54 apart",
  },
  {
    id: "inductor-bourns-rlb",
    mpn: /^RLB(\d{4})/,
    body: (_l, m) => {
      const r = RLB[m[1]];
      return r ? body("can", "electrolytic", r[0], r[0], r[1], WIND, 2, r[2]) : null;
    },
    source: "Bourns RLB (https://www.bourns.com/docs/Product-Datasheets/RLB.pdf): RLB0608 Ø5.0 … RLB1314 Ø11.7, heights to the max, pitch 2.0 / 3.0 / 5.0 / 7.0",
  },
  {
    id: "inductor-bourns-srf",
    mpn: /^SRF(0703|0905|1260)/,
    body: (_l, m) => {
      const [l, w, h, p] = SRF[m[1]];
      return body("generic", "power-inductor", l, w, h, WIND, 4, p);
    },
    source: "Bourns SRF0703 / SRF0905 / SRF1260 (https://www.bourns.com/docs/Product-Datasheets/SRF0703.pdf and siblings): 7.6 × 7.6 × 3.4, 9.2 × 6.0 × 5.0, 12.5 × 12.5 × 6.0; four terminals",
  },
  {
    id: "inductor-wurth-we-ti",
    mpn: /^744(?:7462|7790|741|732|7720|7452|7480)\d+/,
    body: (l) => {
      const r = WE_TI.find(([re]) => re.test(l.mpn))?.[1];
      return r ? body("can", "electrolytic", r[0], r[0], r[1], WIND, 2, r[2]) : null;
    },
    source: "Würth WE-TI radial (datasheets 7447462221, 7447790221, 744741221, 744732221, 7447720101, 7447452221, 7447480151 at https://www.we-online.com/components/products/datasheet/<code>.pdf): Ø × height and pitch by order-code prefix",
  },
];
