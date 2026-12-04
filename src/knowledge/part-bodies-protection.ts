/**
 * Bodies of protection and rectifier parts by their part numbers (Phase 74): varistors (MOV), radial resettable fuses
 * (PPTC), inrush NTC thermistors, gas discharge tubes, TVS diodes by series and bridge rectifiers. Every figure is the
 * maximum from the maker's own dimension drawing, cited in each recogniser's `source`; where a maker publishes a
 * figure per part only (a varistor's thickness grows with its voltage), the table holds the published parts and
 * values between them are interpolated, which the source says. Merged into PART_BODIES (src/knowledge/part-bodies.ts).
 *
 * Body frame: length along the row of leads, width across, height above the board. A disc stands on edge: its
 * diameter is the length, its thickness the width, its seated height the height.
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
/** A disc standing on its two leads. */
const disc = (d: number, thick: number, seated: number, pitch: number, color: string) => body("generic", "disc", d, thick, Math.max(seated, d), color, 2, pitch);

const MOV_BLUE = "#2f4f8f";
const PPTC_YELLOW = "#d9a521";
const NTC_GREEN = "#3c6b3a";
const BLACK = "#1f1f22";
const BAND_SILVER = "#c9ccd2";

/** Linear between published points [x, y], held flat beyond the ends. */
function along(points: [number, number][], x: number): number {
  const p = [...points].sort((a, b) => a[0] - b[0]);
  if (x <= p[0][0]) return p[0][1];
  for (let i = 1; i < p.length; i++) if (x <= p[i][0]) return p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * (x - p[i - 1][0])) / (p[i][0] - p[i - 1][0]);
  return p[p.length - 1][1];
}

/** A varistor voltage code ("471" = 47 × 10¹ V, "112" = 1100 V). */
const voltageCode = (code: string) => Number(code.slice(0, 2)) * 10 ** Number(code[2]);

// ───────────────────────────── Varistors (MOV) ─────────────────────────────

/** TDK SIOV StandarD by disc size: disc Ø, seated height (and from K320 / K385 up), pitch. */
const SIOV: Record<string, [number, number, number, number]> = {
  "05": [7.0, 8.5, 9.0, 5.0],
  "07": [9.0, 11.0, 11.5, 5.0],
  "10": [12.0, 14.5, 15.0, 7.5],
  "14": [15.5, 18.5, 19.0, 7.5],
  "20": [21.5, 25.5, 26.0, 10.0],
};
/** TDK S14 StandarD thickness by rated Vrms, as published (used for every disc size: the S05 … S20 K275 differ by under 1 mm). */
const SIOV_THICK: [number, number][] = [[130, 4.2], [175, 4.6], [230, 4.7], [275, 5.0], [320, 5.4], [385, 5.9], [420, 6.1], [460, 6.4], [510, 6.8], [550, 7.2], [625, 7.5], [680, 8.0], [1000, 11.0]];

/** Bourns MOV-xxD (and the generic ##D###K naming): disc Ø, seated height (straight leads; from 561 up for 14D), pitch; thickness by voltage code. */
const BOURNS_MOV: Record<string, { d: number; h: number; hHigh: number; pitch: number; thick: [number, number][] }> = {
  "07": { d: 9.0, h: 11.0, hHigh: 11.0, pitch: 5.0, thick: [[240, 3.6], [470, 5.0], [560, 5.4]] },
  "10": { d: 12.5, h: 15.5, hHigh: 15.5, pitch: 7.5, thick: [[200, 3.8], [470, 5.4], [820, 7.2]] },
  "14": { d: 16.5, h: 20.0, hHigh: 22.0, pitch: 7.5, thick: [[200, 3.8], [470, 5.4], [560, 6.0], [820, 7.3], [1100, 8.7]] },
  "20": { d: 23.0, h: 26.0, hHigh: 26.0, pitch: 10.0, thick: [[200, 4.2], [470, 5.9], [820, 7.8], [1100, 9.2]] },
};
/** The generic naming's 05D size (Thinking TVR05: Ø7.0 on 5 mm, 5.2 thick at 471); its seated height is not published. */
const MOV_05D = { d: 7.0, h: 9.0, hHigh: 9.0, pitch: 5.0, thick: [[470, 5.2]] as [number, number][] };

function movByCode(size: string, code: string): BodySpec | null {
  const t = size === "05" ? MOV_05D : BOURNS_MOV[size];
  if (!t) return null;
  const v = voltageCode(code);
  return disc(t.d, along(t.thick, v), v >= 560 ? t.hHigh : t.h, t.pitch, MOV_BLUE);
}

/** Littelfuse radial varistors by disc size: Ø, seated height (and above 320 V), pitch. */
const LITTELFUSE_DISC: Record<number, [number, number, number, number]> = {
  7: [9, 12, 13, 5.0],
  10: [12.5, 16, 17, 7.5],
  14: [17, 20, 20.5, 7.5],
  20: [23, 26.5, 28, 10.0],
};
/** LA and UltraMOV thickness by rated Vrms. */
const littelfuseThick = (vrms: number) => (vrms <= 320 ? 5.6 : vrms <= 510 ? 7.3 : 8.3);
function littelfuseMov(size: number, vrms: number, la = false): BodySpec | null {
  const t = LITTELFUSE_DISC[size];
  if (!t) return null;
  // The LA series keeps its 6.5 – 8.5 mm leads on the 20 mm disc; UltraMOV 20 mm goes to 9 – 11.
  return disc(t[0], littelfuseThick(vrms), vrms > 320 ? t[2] : t[1], la && size === 20 ? 7.5 : t[3], MOV_BLUE);
}
/** The disc of a Littelfuse LA / C-III part: the number after LA is an energy class, read with the voltage. */
function laDisc(vrms: number, cls: number): number | null {
  const high: Record<number, number> = { 2: 7, 4: 7, 10: 10, 20: 14, 40: 20 };
  const low: Record<number, number> = { 5: 10, 10: 14, 20: 20 };
  return (vrms >= 230 ? high : vrms <= 175 ? low : {})[cls] ?? null;
}

/** Panasonic ERZ-V by size: Ø, seated height, pitch, thickness (at 471; from 561 up Ø and height grow ≈ 0.75 mm). */
const ERZV: Record<string, [number, number, number, number]> = {
  "05": [7.0, 10.0, 5.0, 5.8],
  "07": [8.5, 11.5, 5.0, 5.8],
  "10": [11.5, 14.5, 7.5, 6.2],
  "14": [15.5, 18.5, 7.5, 6.2],
  "20": [21.5, 24.5, 10.0, 6.6],
};

// ───────────────────────────── Radial PPTC ─────────────────────────────

/** A radial PPTC table row: hold-current code → width A, seated height B (and thickness E where it varies). */
type PptcRow = [number, number, number?];
const RXEF: Record<string, PptcRow> = {
  "005": [8.0, 8.3], "010": [7.4, 11.6], "017": [7.4, 12.7], "020": [7.4, 11.7], "025": [7.4, 12.7], "030": [7.4, 12.7], "040": [7.6, 13.5], "050": [7.9, 13.7], "065": [9.4, 14.5], "075": [10.2, 15.2], "090": [11.2, 15.8],
  "110": [12.8, 17.5], "135": [14.5, 19.1], "160": [16.3, 20.8], "185": [17.5, 22.4], "250": [20.8, 25.4], "300": [23.9, 28.6], "375": [27.2, 31.8],
};
const RUEF: Record<string, PptcRow> = {
  "090": [7.4, 12.2], "110": [7.4, 14.2], "135": [8.9, 13.5], "160": [8.9, 15.2], "185": [10.2, 15.7], "250": [11.4, 18.3], "300": [11.4, 16.5], "400": [14.0, 19.3], "500": [14.0, 24.1], "600": [16.5, 24.1], "700": [19.1, 25.9], "800": [21.6, 28.4], "900": [24.1, 29.0],
};
const RGEF: Record<string, PptcRow> = {
  "250": [8.9, 12.8], "300": [7.1, 11.0], "400": [8.9, 12.8], "500": [10.4, 14.3], "600": [10.7, 17.1], "700": [11.2, 19.7], "800": [12.7, 20.9], "900": [14.0, 21.7], "1000": [16.5, 25.2], "1100": [17.5, 26.0], "1200": [17.5, 28.0, 3.5], "1400": [23.5, 27.9, 3.5],
};
const RKEF: Record<string, PptcRow> = {
  "050": [7.1, 11.43, 3.56], "065": [7.11, 12.2, 3.56], "075": [7.87, 12.2, 3.56], "090": [7.87, 13.97, 3.56], "110": [7.6, 15.0, 4.1], "135": [10.2, 17.0, 3.81], "160": [12.2, 18.3, 3.81], "185": [13.0, 18.8, 3.81], "250": [14.0, 20.6], "300": [16.5, 21.2], "375": [16.5, 25.2], "400": [21.0, 24.9], "500": [24.1, 29.0],
};
const RHEF: Record<string, PptcRow> = {
  "050": [7.4, 12.7], "070": [6.9, 10.8], "100": [9.7, 13.6], "200": [9.4, 14.4, 3.1], "300": [8.8, 13.8], "400": [10.0, 15.0], "450": [10.4, 15.6], "550": [11.2, 18.9], "600": [11.2, 21.0], "650": [12.7, 22.2], "700": [14.0, 21.9], "750": [14.0, 23.5], "800": [16.5, 22.5], "900": [16.5, 25.7], "1000": [17.5, 26.5], "1100": [21.0, 26.1], "1300": [23.5, 28.7, 3.6], "1400": [23.5, 28.7, 3.6], "1500": [23.5, 28.7, 3.6],
};
const MF_R: Record<string, PptcRow> = {
  "005": [8.0, 8.3, 3.1], "010": [7.4, 12.7, 3.1], "017": [7.4, 12.7, 3.1], "020": [7.4, 12.7, 3.1], "025": [7.4, 12.7, 3.1], "030": [7.4, 13.4, 3.1], "040": [7.4, 13.7, 3.1], "050": [7.9, 13.7, 3.1], "065": [9.7, 15.2, 3.1], "075": [10.4, 16.0, 3.1], "090": [11.7, 16.7, 3.1],
  "110": [8.9, 14.0], "135": [8.9, 18.9], "160": [10.2, 16.8], "185": [12.0, 18.4], "250": [12.0, 18.3], "300": [12.0, 18.3], "400": [14.4, 24.8], "500": [17.4, 24.9], "600": [19.3, 31.9], "700": [22.1, 29.8], "800": [24.2, 32.9], "900": [24.2, 32.9], "1000": [24.2, 32.9], "1100": [24.2, 32.9],
};
const MF_RX: Record<string, PptcRow> = { "110": [13.0, 18.0], "135": [14.5, 19.6], "160": [16.3, 21.3], "185": [17.8, 22.9], "250": [21.3, 26.4], "300": [24.9, 30.0], "375": [28.4, 33.5] };
const MF_RHT: Record<string, PptcRow> = {
  "050": [7.4, 12.7], "070": [6.86, 10.8], "100": [9.7, 13.6], "200": [9.4, 14.0], "300": [8.8, 13.8], "400": [10.0, 15.0], "450": [10.4, 15.6], "500": [11.2, 18.9], "550": [11.2, 18.9], "600": [11.2, 21.0], "650": [12.7, 22.2], "700": [14.0, 21.9], "750": [14.0, 21.9], "800": [16.5, 22.5], "900": [16.5, 25.7], "1000": [17.5, 26.7], "1100": [21.0, 26.1], "1300": [23.5, 28.7, 3.6],
};

/**
 * A radial PPTC: a disc or a flat rectangle standing on its leads. `wide` is the hold-current code from which the leads
 * are 10.2 mm apart instead of 5.1 (the nominal of the 4.3 – 5.8 and 9.4 – 10.9 mm windows the makers give).
 */
function pptc(table: Record<string, PptcRow>, code: string, thick: number, wide: number, isDisc: (n: number) => boolean): BodySpec | null {
  const row = table[code];
  if (!row) return null;
  const n = Number(code);
  const pitch = n >= wide ? 10.2 : 5.1;
  const [a, b, e] = row;
  if (isDisc(n)) return disc(a, e ?? thick, b, pitch, PPTC_YELLOW);
  return body("generic", null, a, e ?? thick, b, PPTC_YELLOW, 2, pitch);
}

// ───────────────────────────── NTC inrush thermistors ─────────────────────────────

/** TDK/EPCOS by series: disc Ø, thickness, seated height, pitch. */
const EPCOS_ICL: Record<string, [number, number, number, number]> = { "236": [11.5, 5.0, 16.0, 5.0], "237": [15.0, 7.0, 22.0, 7.5], "364": [21.0, 7.0, 28.0, 7.5] };
/** The generic MF72 "5D-11" naming: the number after D is the chip size → body Ø, thickness, pitch (straight leads). */
const MF72: Record<string, [number, number, number]> = { "5": [7, 5, 5], "7": [9, 5, 5], "9": [11, 5.5, 7.5], "11": [13, 5.5, 7.5], "13": [15.5, 6, 7.5], "15": [17.5, 6, 10], "20": [22.5, 7, 10], "25": [27.5, 8, 10] };
/** Thinking SCK by size: body Ø, pitch, thickness. */
const SCK: Record<string, [number, number, number]> = { "05": [6.5, 4, 5], "08": [9.5, 5, 5], "10": [11.5, 5, 5], "13": [14.5, 7.5, 6], "15": [16.5, 7.5, 6], "20": [21.5, 7.5, 6], "25": [29, 7.5, 7], "30": [36, 7.5, 8] };
/** A disc NTC whose seated height the maker does not publish: the disc and about 3 mm of leads under it. */
const ntcDisc = (d: number, thick: number, pitch: number, seated?: number) => disc(d, thick, seated ?? d + 3, pitch, NTC_GREEN);

// ───────────────────────────── TVS diodes ─────────────────────────────

/** Moulded surface packages: body length, width, height, pad pitch (pad width + gap from the makers' land patterns). */
const TVS_SMD: Record<string, [number, number, number, number]> = {
  SMA: [4.5, 2.79, 2.29, 3.56],
  SMB: [4.57, 3.94, 2.44, 4.34],
  SMC: [7.11, 6.22, 2.62, 7.89],
  "SOD-123F": [2.9, 2.0, 1.1, 2.9],
};
/** Axial packages: body length, Ø, and the usual lead spacing of a land drawn for them. */
const TVS_AXIAL: Record<string, [number, number, number]> = { "DO-41": [5.2, 2.7, 10.16], "DO-15": [6.55, 3.5, 12.7], "DO-201": [9.5, 5.3, 15.24], P600: [9.1, 9.1, 20.32] };
const tvsSmd = (pkg: keyof typeof TVS_SMD) => {
  const [l, w, h, p] = TVS_SMD[pkg];
  return body("molded", null, l, w, h, BLACK, 2, p);
};
const tvsAxial = (pkg: keyof typeof TVS_AXIAL) => {
  const [l, d, p] = TVS_AXIAL[pkg];
  return { ...body("can", "axial", l, d, d, BLACK, 2, p), band: BAND_SILVER };
};

// ───────────────────────────── Bridge rectifiers ─────────────────────────────

/** Four leads, two a side, gull-wing on the surface or a DIP-4 through the board: length, width, height, pitch. */
const bridge4 = (l: number, w: number, h: number, pitch: number, tht: boolean) => body("gullwing", tht ? "dip" : null, l, w, h, BLACK, 4, pitch);
/** In-line (SIP-4) bridges: length along the leads, thickness, height, pitch. */
const SIP_BRIDGE: Record<string, [number, number, number, number]> = {
  KBP: [14.75, 3.65, 10.6, 3.81],
  KBL: [19.5, 6.5, 16.3, 5.08],
  GBU: [22.3, 3.56, 18.8, 5.08],
  KBU: [23.7, 7.1, 19.3, 5.08],
  GBJ: [30.3, 4.8, 20.3, 7.5],
  KBJ: [25.2, 4.8, 15.3, 7.5],
};

const ON = (l: BodyLine, re: RegExp) => re.test(l.description) || re.test(l.pkg);

export const PROTECTION_BODIES: BodyRecogniser[] = [
  // ---- Varistors ----
  {
    id: "mov-tdk-siov",
    mpn: /^S(05|07|10|14|20)K(\d{2,4})(E2)?\b/,
    body: (_l, m) => {
      const t = SIOV[m[1]];
      const v = Number(m[2]);
      const thick = along(SIOV_THICK, v) * (m[3] ? 1.17 : 1);
      const high = m[1] === "20" ? v >= 385 : v >= 320;
      return disc(t[0], thick, v >= 1000 && m[1] === "14" ? 20.5 : v >= 1000 && m[1] === "20" ? 28.5 : high ? t[2] : t[1], t[3], MOV_BLUE);
    },
    source:
      "TDK SIOV leaded StandarD (https://www.farnell.com/datasheets/2647495.pdf) and AdvanceD (https://atta.szlcsc.com/upload/public/pdf/source/20170707/1499421549620.pdf): S05 Ø7.0 … S20 Ø21.5, pitch 5 / 5 / 7.5 / 7.5 / 10; thickness from the S14 per-part table by Vrms (other sizes within 1 mm), interpolated between published parts; AdvanceD (E2) ×1.17 from its S14 parts",
  },
  {
    id: "mov-bourns-generic",
    // Bourns MOV-14D471K, and the same ##D###K naming of other makers (CNR-, FNR-, JVR-, Thinking TVR, plain 14D471K).
    mpn: /^(?:MOV-?|CNR-?|FNR-?|JVR-?|TVR)?(05|07|10|14|20)[DKN]-?(\d{3})K?\b/,
    body: (l, m) => (/^(?:MOV|CNR|FNR|JVR|TVR)/.test(l.mpn) || /\d{2}D\d{3}K/.test(l.mpn) || ON(l, /VARISTOR|\bMOV\b/) ? movByCode(m[1], m[2]) : null),
    source:
      "Bourns MOV-07D / 10D / 14D / 20D (https://www.bourns.com/data/global/pdfs/MOV14D.pdf and siblings): Ø9.0 / 12.5 / 16.5 / 23.0, seated 11.0 / 15.5 / 20.0 (22.0 from 561K) / 26.0, pitch 5 / 7.5 / 7.5 / 10, thickness per part interpolated by voltage code; 05D from Thinking TVR05 (https://assets.sourcengine.com/datasheets/55790b70-3ebf-45c5-ae20-d32f92f0ceac.pdf), its seated height not published (Ø + 2 mm)",
  },
  {
    id: "mov-generic-by-words",
    description: /VARISTOR|\bMOV\b/,
    pkg: /VARISTOR|\bMOV\b/,
    body: (l) => {
      const m = l.text.match(/(?:^|[^0-9])(05|07|10|14|20)D-?(\d{3})/);
      return m ? movByCode(m[1], m[2]) : null;
    },
    source: "A line that says varistor and gives the ##D### size and voltage code: as mov-bourns-generic",
  },
  {
    id: "mov-littelfuse-ultramov",
    mpn: /^V(07|10|14|20)[EP](\d{3,4})/,
    body: (_l, m) => littelfuseMov(Number(m[1]), Number(m[2])),
    source: "Littelfuse UltraMOV (https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/7125/PdfFile_271094.pdf): Ø9 / 12.5 / 17 / 23, seated 12 / 16 / 20 / 26.5 (13 / 17 / 20.5 / 28 above 320 V), pitch 5 / 7.5 / 7.5 / 10, 5.6 thick up to 320 V, 7.3 to 510 V, 8.3 to 680 V",
  },
  {
    id: "mov-littelfuse-la",
    mpn: /^V(\d{2,4})LA(\d{1,2})[AB]?C?P?\b/,
    body: (_l, m) => {
      const size = laDisc(Number(m[1]), Number(m[2]));
      return size ? littelfuseMov(size, Number(m[1]), true) : null;
    },
    source:
      "Littelfuse LA (https://xdevs.com/doc/Keithley/2182A/doc/Littelfuse_Varistor_LA_Datasheet.pdf.pdf) and C-III (https://cdn.eicom.ru/media/PDF/1680551.pdf): the number after LA is an energy class read with the voltage — from 230 V LA2 / LA4 7 mm, LA10 10, LA20 14 (V275LA20AP), LA40 20; to 175 V LA5 10, LA10 14, LA20 20; other classes left to other rules",
  },
  {
    id: "mov-panasonic-erzv",
    mpn: /^ERZ-?V(05|07|10|14|20)D(\d{3})/,
    body: (_l, m) => {
      const [d, h, pitch, thick] = ERZV[m[1]];
      const up = voltageCode(m[2]) >= 560 ? 0.75 : 0;
      return disc(d + up, thick, h + up, pitch, MOV_BLUE);
    },
    source: "Panasonic ERZ-V (https://industrial.panasonic.com/cdbs/www-data/pdf/AWA0000/AWA0000C1.pdf): Ø7.0 / 8.5 / 11.5 / 15.5 / 21.5, seated 10.0 … 24.5, pitch 5 / 5 / 7.5 / 7.5 / 10, thickness at 471; from 561 up Ø and height ≈ 0.75 mm more",
  },

  // ---- Radial resettable fuses (PPTC) ----
  {
    id: "pptc-littelfuse-radial",
    mpn: /^R([XUGKH])EF(\d{3,4})(?![0-9])/,
    body: (_l, m) => {
      const code = m[2];
      switch (m[1]) {
        case "X":
          return pptc(RXEF, code, 3.0, 250, () => true);
        case "U":
          return pptc(RUEF, code, 3.0, 500, () => false);
        case "G":
          return pptc(RGEF, code, 3.0, 1200, () => false);
        case "K":
          return pptc(RKEF, code, 3.0, 375, () => false);
        default:
          return pptc(RHEF, code, 3.0, 1000, (n) => n === 50 || n === 100 || n === 200);
      }
    },
    source:
      "Littelfuse RXEF (https://store.comet.bg/download-file.php?id=28452, rev 09/2022: RXEF110 12.8 wide × 17.5 seated × 3.0, leads 4.3 – 5.8 apart), RUEF (https://atta.szlcsc.com/upload/public/pdf/source/20230529/DA264F2BEEFC9E6B92C0F3F7D2F1D9D2.pdf), RGEF / RKEF / RHEF (catalogue 2016, https://static.rapidonline.com/pdf/64686_v1.pdf): width × seated height per part, thickness 3.0 unless listed, pitch 5.1 (4.3 – 5.8) or 10.2 (9.4 – 10.9)",
  },
  {
    id: "pptc-bourns-radial",
    mpn: /^MF-R(X|HT)?(\d{3,4})(?![0-9])/,
    body: (_l, m) => {
      if (m[1] === "X") return pptc(MF_RX, m[2], 3.1, 250, () => true);
      if (m[1] === "HT") return pptc(MF_RHT, m[2], 3.0, 1000, (n) => n === 50 || n === 100 || n === 200);
      return pptc(MF_R, m[2], 3.0, 500, (n) => n <= 185);
    },
    source:
      "Bourns MF-R (https://www.bourns.com/docs/product-datasheets/mfr.pdf: MF-R110 8.9 × 14.0 × 3.0, not the RXEF110's size), MF-RX (https://www.datasheets.com/bourns/mf-rx110-0/datasheet.pdf, rev V 2020: MF-RX110 13.0 × 18.0 × 3.1), MF-RHT (https://www.bourns.com/docs/product-datasheets/mfrht.pdf): pitch 5.1 or 10.2 ±0.7",
  },

  // ---- Inrush NTC thermistors ----
  {
    id: "ntc-epcos-icl",
    mpn: /^B57(236|237|364)S0?\d{3}/,
    body: (_l, m) => {
      const [d, t, h, p] = EPCOS_ICL[m[1]];
      return ntcDisc(d, t, p, h);
    },
    source: "TDK/EPCOS inrush current limiters S236 / S237 / S364 (https://www.tdk-electronics.tdk.com/inf/50/db/icl_16/S236.pdf and siblings): Ø11.5 / 15.0 / 21.0, 5.0 / 7.0 / 7.0 thick, seated 16 / 22 / 28, pitch 5.0 / 7.5 / 7.5",
  },
  {
    id: "ntc-mf72",
    mpn: /^(?:MF72-?)?(\d+(?:\.\d+)?R?\d*)D-?(5|7|9|11|13|15|20|25)\b/,
    description: /\bNTC\b|THERMISTOR|INRUSH/,
    body: (l, m) => {
      if (!/^MF72/.test(l.mpn) && !ON(l, /\bNTC\b|THERMISTOR|INRUSH/)) return null;
      // On a description, the size is in its words ("NTC 5D-11").
      const hit = m[2] ? m : l.text.match(/(?:^|[^0-9])(\d+(?:\.\d+)?R?\d*)D-?(5|7|9|11|13|15|20|25)(?![0-9])/);
      const row = hit ? MF72[hit[2]] : null;
      return row ? ntcDisc(row[0], row[1], row[2]) : null;
    },
    source: "Generic MF72 power NTC (https://static.chipdip.ru/lib/253/DOC011253086.pdf): the number after D is the chip size — D5 → Ø7 … D25 → Ø27.5, thickness 5 – 8, straight-lead pitch 5 / 7.5 / 10; seated height not published (Ø + 3 mm)",
  },
  {
    id: "ntc-thinking-sck",
    mpn: /^SCK-?(05|08|10|13|15|20|25|30)/,
    body: (_l, m) => {
      const [d, p, t] = SCK[m[1]];
      return ntcDisc(d, t, p);
    },
    source: "Thinking SCK (https://static.rapidonline.com/pdf/26-7612.pdf): Ø6.5 / 9.5 / 11.5 / 14.5 / 16.5 / 21.5 / 29 / 36, pitch 4 / 5 / 5 / 7.5 …, thickness 5 – 8; seated height not published (Ø + 3 mm)",
  },
  {
    id: "ntc-ametherm-sl",
    mpn: /^SL(10|22|32)\s?[0-9A-Z]/,
    body: (_l, m) => (m[1] === "10" ? ntcDisc(10, 6.0, 5.1) : m[1] === "22" ? ntcDisc(22, 7, 7.8) : ntcDisc(31, 7, 7.8)),
    source: "Ametherm / Vishay SL10, SL22, SL32 (https://www.vishay.com/docs/24503/sl10.pdf, 24507/sl22.pdf, 24508/sl32.pdf): Ø10 / 22 / 31, up to 6 – 7 thick, pitch 5.1 (SL10) or 7.8",
  },

  // ---- Gas discharge tubes ----
  {
    id: "gdt-bourns-2027",
    mpn: /^2027-\d{2}-[ABC]/,
    body: () => ({ ...body("can", "axial", 6.0, 8.4, 8.4, "#9aa0a6", 2, 12.7) }),
    source: "Bourns 2027 (https://www.bourns.com/docs/product-datasheets/2027.pdf): Ø8.0 ±0.4 × 6.0 long, wire leads; the radial-formed B10 / C10 on 12.7 mm",
  },
  {
    id: "gdt-bourns-2035-smd",
    mpn: /^2035-\d{2}-SM/,
    body: () => body("molded", null, 4.4, 5.0, 5.0, "#9aa0a6", 2, 4.0),
    source: "Bourns 2035-xx-SM (https://www.bourns.com/docs/product-datasheets/2035-xx-sm.pdf): Ø5.0 × 4.4, pads 1.3 × 5.6 about 4 mm apart",
  },
  {
    id: "gdt-littelfuse-cg",
    mpn: /^CG2?\d{2,4}(L|LS|MS)\b/,
    body: (_l, m) => (m[1] === "MS" ? body("molded", null, 6.05, 8.3, 8.3, "#9aa0a6", 2, 5.89) : body("can", "axial", 6.07, 8.1, 8.1, "#9aa0a6", 2, m[1] === "LS" ? 9.85 : 12.7)),
    source: "Littelfuse CG / CG2 (https://static.datasheets.com/doc/3095191-littelfuse-cg2230ms-ds.pdf): Ø8.10 × 6.07; LS leads 9.85 apart; MS octagon 8.30 × 6.05 on pads 5.89 apart",
  },

  // ---- TVS diodes by series: the series names the package ----
  {
    id: "tvs-by-series",
    mpn: /^(?:3\.0)?SM([ABCDL])J\d|^P[46]SM([ABC])\d|^1\.5SM([C])\d|^SMF\d|^(P4KE|P6KE|1\.5KE|5KP|15KPA?)\d/,
    body: (_l, m) => {
      if (m[4]) return tvsAxial(m[4] === "P4KE" ? "DO-41" : m[4] === "P6KE" ? "DO-15" : m[4] === "1.5KE" ? "DO-201" : "P600");
      const letter = m[1] ?? m[2] ?? m[3];
      if (!letter) return tvsSmd("SOD-123F");
      return tvsSmd(letter === "A" ? "SMA" : letter === "B" ? "SMB" : "SMC");
    },
    source:
      "Vishay SMAJ / SMBJ / SMCJ (https://www.vishay.com/docs/88390/smaj50a.pdf, 88392/smbj.pdf, 88394/smcj.pdf): SMA 4.50 × 2.79 × 2.29, SMB 4.57 × 3.94 × 2.44, SMC (also SMDJ, SMLJ, 3.0SMCJ) 7.11 × 6.22 × 2.62; Littelfuse SMF SOD-123F 2.9 × 2.0 × 1.1; axial P4KE DO-41 Ø2.7 × 5.2, P6KE DO-15 Ø3.5 × 6.55, 1.5KE DO-201 Ø5.3 × 9.5, 5KP / 15KP P600 Ø9.1 × 9.1 (Vishay p4ke, p6ke, 15ke, 5kp8_5a)",
  },

  // ---- Bridge rectifiers ----
  {
    id: "bridge-smd-and-dip",
    mpn: /^MB(\d{1,2})([SF])\b|^ABS(\d{1,2})\b|^DF(\d{2})([SM])\b|^DB(10[1-7])(S|G)?\b/,
    body: (_l, m) => {
      if (m[1]) return m[2] === "S" ? bridge4(4.95, 4.1, 2.7, 2.5, false) : bridge4(4.95, 4.1, 1.6, 2.5, false);
      if (m[3]) return bridge4(5.2, 4.5, 1.5, 4.0, false);
      if (m[4]) return m[5] === "S" ? bridge4(8.51, 6.5, 2.6, 5.1, false) : bridge4(8.51, 6.5, 3.4, 5.1, true);
      return m[7] === "S" ? bridge4(8.51, 6.5, 3.3, 5.15, false) : bridge4(8.51, 6.5, 3.3, 5.15, true);
    },
    source:
      "Diodes Inc. MB10S / MB10F (https://www.diodes.com/datasheet/download/MB10S.pdf, MB10F.pdf) 4.95 × 4.10 × 2.70 / 1.60 on 2.5 mm; ABS10 5.20 × 4.50 × 1.50 on 4 mm; DF10S / DF10M 8.51 × 6.50 × 2.60 / 3.40 on 5.1 mm; DB107 (ds21211) and DBS 8.51 × 6.5 × 3.30 on 5.15 mm",
  },
  {
    id: "bridge-in-line",
    mpn: /^(KBP|KBL|GBU|KBU|GBJ|KBJ)(\d{2,4})|^GBPC(\d{2})/,
    body: (_l, m) => {
      if (m[3]) return body("generic", null, 28.8, 28.8, 7.87, BLACK, 4, 18.1);
      const [l, t, h, p] = SIP_BRIDGE[m[1]];
      return body("generic", null, l, t, h, BLACK, 4, p);
    },
    source:
      "In-line bridges, body length × thickness × height and pitch: KBP 14.75 × 3.65 × 10.60 on 3.81, KBL 19.5 × 6.5 × 16.3, GBU 22.3 × 3.56 × 18.8, KBU 23.7 × 7.1 × 19.3 on 5.08, GBJ 30.3 × 4.8 × 20.3, KBJ 25.2 × 4.8 × 15.3 on 7.5 (Diodes Inc. KBP10G, GBU410, GBJ1010, KBJ1010G; Vishay kbl10, kbu4); GBPC 28.8 square × 7.87, wire leads on an 18.1 mm square (Vishay gbpc12)",
  },
];
