/**
 * Bodies of electromechanical parts by their part numbers (Phase 74): tactile, DIP and slide switches, PCB relays,
 * buzzers, coin-cell holders, DC / USB / RJ45 jacks and wire-to-board headers. Every figure is from the maker's own
 * drawing, cited in the recogniser's `source` (max where the drawing gives a tolerance). Merged into PART_BODIES
 * (src/knowledge/part-bodies.ts).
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

const BLACK = "#1f1f22";
const SILVER = "#b8bcc4";
const RELAY_BLUE = "#2456a6";

/** A through-hole tactile switch: its square body, height, and the long side of its pin rectangle. */
const tactTht = (side: number, height: number, along: number, pins = 4) => body("generic", "tact", side, side, height, BLACK, pins, along);
/** A surface tactile switch: four gull-wing leads, two a side. */
const tactSmd = (length: number, width: number, height: number, pitch: number) => body("gullwing", null, length, width, height, BLACK, 4, pitch);

/** Omron B3F 6 × 6 heights by the third digit, 12 × 12 by the same digit. */
const B3F_6: Record<string, number> = { "0": 4.5, "2": 5.2, "5": 7.5, "6": 7.2, "7": 9.7 };
const B3F_12: Record<string, number> = { "0": 4.5, "5": 7.5 };
/** C&K PTS645 / PTS125 and E-Switch heights by code. */
const PTS_HEIGHT: Record<string, number> = { "43": 4.3, "50": 5.0, "70": 7.0, "73": 7.3, "85": 8.5, "95": 9.5, "11": 11.0, "12": 12.0, "13": 13.0 };
const FSM_HEIGHT: Record<string, number> = { "2": 4.3, "3": 4.3, "4": 5.0, "5": 5.0, "6": 7.0, "7": 7.0, "8": 9.5, "9": 9.5, "10": 7.3, "11": 7.3, "12": 8.0, "13": 8.0, "14": 13.0, "15": 13.0, "16": 17.0, "17": 17.0, "18": 8.5, "19": 8.5 };
const TL1105_HEIGHT: Record<string, number> = { "": 4.3, A: 5.0, B: 9.5, C: 8.0, D: 13.0, E: 7.3, F: 7.0 };
const TL3301_HEIGHT: Record<string, number> = { N: 4.3, A: 5.0, E: 7.3, F: 7.0, C: 8.0, P: 8.5, B: 9.5, D: 13.0 };

/** PCB relays: length × width × height max, pin count, the pitch of the pins along the coil side. */
const RELAYS: [RegExp, (m: RegExpMatchArray) => [number, number, number, number, number]][] = [
  [/^G5LE-1(A)?/, (m) => [22.5, 16.5, 19.0, m[1] ? 4 : 5, 12]],
  [/^SRD-\d\dVDC-[SF][LD]-([ABC])/, (m) => [19.2, 15.5, 15.8, m[1] === "A" ? 4 : 5, 12]],
  [/^G5Q-1(A)?/, (m) => [20.3, 10.3, 15.8, m[1] ? 4 : 5, 7.62]],
  [/^ALQ[136]/, () => [20.4, 10.4, 16.4, 5, 7.62]],
  [/^G6KU?-2/, () => [10.2, 6.7, 5.6, 8, 2.54]],
  [/^G2RK?-([12])/, (m) => [29.0, 13.0, 25.5, m[1] === "2" ? 8 : 5, 7.5]],
  [/^HF115F\//, () => [29.3, 13.0, 16.0, 5, 7.56]],
  [/^HF46F\//, () => [20.9, 7.4, 15.6, 4, 4.7]],
  [/^HF32F\//, () => [18.8, 10.6, 15.9, 5, 7.6]],
  [/^PCH-1\d\d/, () => [20.3, 10.3, 15.5, 5, 7.6]],
  [/^PCJ-1\d\d/, () => [20.9, 7.5, 15.5, 4, 4.7]],
  [/^RT[1-3B-D][13][45]\d{3}/, () => [29.0, 12.7, 15.7, 5, 7.5]],
  [/^TQ2(?:SA|SL|SS)?/, () => [14.3, 9.3, 5.4, 10, 2.54]],
];

/** Buzzers by part number: Ø (or side), height, pitch; `smd` for the surface ones. */
const BUZZERS: [RegExp, [number, number, number, boolean?]][] = [
  [/^PKM13/, [12.6, 6.9, 5.0]],
  [/^PKM17/, [17.0, 8.2, 10.0]],
  [/^PKM22/, [22.0, 8.2, 10.0]],
  [/^PS12/, [12.2, 6.5, 5.0]],
  [/^PS17/, [17.0, 8.0, 10.0]],
  [/^CEM-1203/, [12.0, 9.0, 6.5]],
  [/^KPEG-?242/, [13.7, 8.1, 7.62]],
  [/^CMT-1203-SMT/, [12.0, 3.3, 12.0, true]],
  [/^CPT-1203-78-SMT/, [12.0, 3.2, 10.95, true]],
  [/^CMT-8540S-SMT/, [8.5, 4.2, 7.0, true]],
];

/** Coin-cell holders: length × width × height, pin pitch, surface? */
const HOLDERS: [RegExp, [number, number, number, number, boolean]][] = [
  [/^(?:KEYSTONE[\s-]?)?3000(?![0-9])/, [13.2, 12.1, 3.2, 18.9, true]],
  [/^(?:KEYSTONE[\s-]?)?3001(?![0-9])/, [13.2, 12.1, 3.0, 13.2, false]],
  [/^(?:KEYSTONE[\s-]?)?3002(?![0-9])/, [21.1, 19.9, 4.0, 30.7, true]],
  [/^(?:KEYSTONE[\s-]?)?3003(?![0-9])/, [21.1, 19.9, 4.0, 21.1, false]],
  [/^(?:KEYSTONE[\s-]?)?1066(?![0-9])/, [27.7, 23.0, 9.85, 18.5, false]],
  [/^BAT-HLD-001/, [22.9, 15.3, 4.2, 22.9, true]],
  [/^BC2032-F1/, [33.17, 21.59, 5.26, 30.17, true]],
  [/^BC2032-E2/, [28.96, 21.34, 5.08, 27.2, false]],
];

/** Jacks: length × width × height, pins, pitch; drawn as connectors. */
const JACKS: [RegExp, [number, number, number, number, number]][] = [
  [/^PJ-[01]02A/, [14.4, 9.0, 11.0, 3, 6.0]],
  [/^632723300011/, [8.74, 11.2, 2.96, 16, 0.5]],
  [/^10118194-0001/, [5.0, 6.9, 3.0, 5, 0.65]],
  [/^HR911105A/, [21.3, 16.04, 13.5, 14, 1.27]],
  [/^7499010211A?/, [21.25, 16.0, 13.5, 14, 1.27]],
];

export const ELECTROMECH_BODIES: BodyRecogniser[] = [
  // ---- Tactile switches ----
  {
    id: "tact-omron-b3f",
    mpn: /^B3F-([13456])([01])(\d)(\d)/,
    body: (_l, m) => {
      const pins = m[2] === "1" ? 5 : 4;
      if (m[1] === "1") return tactTht(6, B3F_6[m[3]] ?? 4.5, 6.5, pins);
      if (m[1] === "4" || m[1] === "5") return tactTht(12, B3F_12[m[3]] ?? 4.5, 12.5, pins);
      if (m[1] === "3") return body("generic", null, 7.3, 6.25, 7.4, BLACK, 4, 4.5);
      return body("generic", null, 6.3, 6.3, B3F_6[m[3]] ?? 4.5, BLACK, 2, 5.0);
    },
    source:
      "Omron B3F (https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf): B3F-1xxx 6 × 6 on four pins 6.5 × 4.5, height by the third digit (0 4.3, 2 5.0, 5 7.3, 6 7.0, 7 9.5, each +0.2); B3F-4/5xxx 12 × 12 on 12.5 × 5.0; B3F-3xxx side-operated 7.3 × 6.25 × 7.4; B3F-6xxx radial on two pins 5 mm apart; a 1 in the second digit adds a ground pin",
  },
  {
    id: "tact-omron-smd",
    mpn: /^B3FS-10([015])\d|^B3SN-3[01]12|^B3S-1[01]0\d|^B3U-([13])\d00/,
    body: (l, m) => {
      if (/^B3FS/.test(l.mpn)) return tactSmd(6.0, 6.3, m[1] === "0" ? 3.1 : m[1] === "1" ? 4.3 : 7.3, 4.5);
      if (/^B3SN/.test(l.mpn)) return tactSmd(6.0, 6.0, 3.4, 4.0);
      if (/^B3S-/.test(l.mpn)) return tactSmd(6.0, 6.6, 4.6, 4.5);
      return body("molded", null, 3.0, 2.5, 1.75, BLACK, 2, 3.4);
    },
    source: "Omron B3FS (en-b3fs.pdf) 6.0 × 6.3, height 3.1 / 4.3 / 7.3, pads 8.0 × 4.5; B3SN 6 × 6 × 3.4 on 6.75 × 4.0; B3S 6 × 6.6 × 4.3 ±0.3 on 7.95 × 4.5; B3U 3.0 × 2.5 × 1.75 on two pads 3.4 apart",
  },
  {
    id: "tact-ck-pts",
    mpn: /^PTS645([STV])J?[NLMHKP](\d\d)(SMTR|JSMTR)?|^PTS125[A-Z]*?(43|73|85|12)(SMT)?|^PTS526|^KMR2/,
    body: (l, m) => {
      if (/^PTS645/.test(l.mpn)) {
        const h = PTS_HEIGHT[m[2]] ?? 4.3;
        return m[3] ? tactSmd(6, 6, h, 4.5) : tactTht(6, h, 6.5, m[1] === "T" ? 5 : 4);
      }
      if (/^PTS125/.test(l.mpn)) return m[5] ? tactSmd(12, 12, PTS_HEIGHT[m[4]] ?? 4.3, 5.0) : tactTht(12, PTS_HEIGHT[m[4]] ?? 4.3, 12.5);
      if (/^PTS526/.test(l.mpn)) return tactSmd(5.2, 5.2, Number(l.mpn.match(/PTS526\D*(08|15|17|20)/)?.[1] ?? 15) / 10, 3.7);
      return tactSmd(4.2, 2.8, 2.1, 1.8);
    },
    source: "C&K PTS645 (https://www.farnell.com/datasheets/3762905.pdf) 6 × 6 on 6.5 × 4.5, heights 4.3 … 13 by code, SMT on 7.95 × 4.5; PTS125 (https://www.farnell.com/datasheets/3743015.pdf) 12 × 12 on 12.5 × 5.0; PTS526 5.2 square, 0.8 – 2.0 high; KMR2 (https://www.farnell.com/datasheets/3685589.pdf) 4.2 × 2.8 × 1.9",
  },
  {
    id: "tact-te-fsm",
    mpn: /^FSM(\d{1,2})JH|^FSMSM/,
    body: (l, m) => {
      if (/^FSMSM/.test(l.mpn)) return body("molded", null, 6.0, 3.5, 4.57, BLACK, 2, 9.19);
      const n = Number(m[1]);
      return tactTht(6, FSM_HEIGHT[m[1]] ?? 4.3, 6.5, n % 2 ? 5 : 4);
    },
    source: "TE FSM…JH (customer drawing 1825910 rev D): 5.99 square on four Ø0.99 pins 6.50 × 4.50, height by number (FSM2JH 4.30, FSM4JH 5.00 … FSM16JH 17.0), odd numbers a fifth (ground) pin; FSMSM 6.00 × 3.50 × 4.57 on pads 9.19 apart",
  },
  {
    id: "tact-e-switch",
    mpn: /^TL1105([A-F]?)|^TL3301([NAEFCPBD])/,
    body: (l, m) => (/^TL1105/.test(l.mpn) ? tactTht(6, TL1105_HEIGHT[m[1] ?? ""] ?? 4.3, 6.5) : tactSmd(6, 6, TL3301_HEIGHT[m[2]] ?? 4.3, 4.5)),
    source: "E-Switch TL1105 (https://www.e-switch.com/wp-content/uploads/2022/06/TL1105.pdf) 6.00 square on 6.50 × 4.50, height by letter; TL3301 (TL3301.pdf) the same body, gull-wing on 9.1 × 4.5",
  },

  // ---- DIP and slide switches ----
  {
    id: "dip-switch",
    mpn: /^20([68])-(\d{1,2})(LP|E)?S?T?N?$|^219-(\d{1,2})(LP|M|E)?|^76(?:SB|RSB|PSB|PRB)(\d\d)|^78R?B(\d\d)/,
    body: (_l, m) => {
      if (m[2]) {
        const n = Number(m[2]);
        return body("gullwing", "dip", 2.54 * n + 2.18, 9.78, m[3] === "LP" ? 7.62 : m[3] === "E" ? 11.05 : 8.51, "#2b5fa8", 2 * n, 2.54);
      }
      if (m[4]) {
        const n = Number(m[4]);
        return body("gullwing", null, 2.54 * n + 1.47, 6.7, 4.05 + (m[5] === "E" ? 0.6 : m[5] === "M" ? 0.25 : 0), "#2b5fa8", 2 * n, 2.54);
      }
      const n = Number(m[6] ?? m[7]);
      return body("gullwing", "dip", 2.54 * n + 2.03, 9.65, 7.49, "#2b5fa8", 2 * n, 2.54);
    },
    source: "CTS 206 / 208 (https://www.leocom.kr/datasheets/267157_40295.pdf): 2.54 n + 2.18 long, 9.78 wide, 8.51 high (LP 7.62, E 11.05), rows 7.62; CTS 219 SMT (https://www.ctscorp.com/wp-content/uploads/219.pdf): 2.54 n + 1.47 × 6.70 × 4.05; Grayhill 76 / 78 (https://grayhill.com/wp-content/uploads/media/76-datasheet.pdf, 78-datasheet.pdf): 2.54 n + 2.03 × 9.65 × 7.49",
  },
  {
    id: "slide-switch-eg1218",
    mpn: /^EG1218/,
    body: () => body("generic", null, 11.6, 4.0, 7.4, BLACK, 3, 2.5),
    source: "E-Switch EG1218 (EG catalogue p.187, nominal): body 11.6 × 4.0 × 5.4 with a 2.0 actuator, three pins 2.5 apart",
  },

  // ---- Relays ----
  {
    id: "relay-by-part-number",
    mpn: /^(?:G5LE|SRD|G5Q|ALQ|G6KU?|G2RK?|HF115F|HF46F|HF32F|PCH|PCJ|RT[1-3B-D]|TQ2)/,
    body: (l) => {
      for (const [re, size] of RELAYS) {
        const m = l.mpn.match(re);
        if (!m) continue;
        const [len, w, h, pins, pitch] = size(m);
        // A signal relay (G6K, TQ2) is a small DIP; a power relay a box on its coil and contact pins.
        return pins >= 8 && pitch === 2.54 ? body("gullwing", "dip", len, w, h, BLACK, pins, pitch) : body("generic", "relay", len, w, h, RELAY_BLUE, pins, pitch);
      }
      return null;
    },
    source:
      "Omron G5LE / G5Q / G6K / G2R (https://omronfs.omron.com/en_US/ecb/products/pdf/en-g5le.pdf and siblings), Songle SRD (srd-t73), Hongfa HF115F / HF46F / HF32F, TE PCH / PCJ / RT1, Panasonic TQ2 / ALQ: length × width × height max and pins (e.g. G5LE 22.5 × 16.5 × 19.0, SRD 19.2 × 15.5 × 15.8, G6K 10.2 × 6.7 × 5.6)",
  },

  // ---- Buzzers ----
  {
    id: "buzzer-by-part-number",
    mpn: /^(?:PKM1[37]|PKM22|PS1[27]|CEM-1203|KPEG-?242|CMT-1203-SMT|CPT-1203-78-SMT|CMT-8540S-SMT)/,
    body: (l) => {
      const hit = BUZZERS.find(([re]) => re.test(l.mpn))?.[1];
      if (!hit) return null;
      const [d, h, pitch, smd] = hit;
      return smd ? body("generic", null, d, d, h, BLACK, 2, pitch) : body("generic", "buzzer", d, d, h, BLACK, 2, pitch);
    },
    source: "Murata PKM13 / 17 / 22 (P37E), TDK PS12 / PS17, Same Sky CEM-1203 (Ø12.0 × 8.5 ±0.5 on 6.5), CMT-1203-SMT, CPT-1203-78-SMT, CMT-8540S-SMT, Kingstate KPEG242 (Ø13.7 × 7.6 ±0.5 on 7.62): Ø, height and pitch as drawn",
  },

  // ---- Coin-cell holders ----
  {
    id: "coin-cell-holder",
    mpn: /^(?:KEYSTONE[\s-]?)?(?:300[0-3]|1066)(?![0-9])|^BAT-HLD-001|^BC2032-[FE][12]/,
    description: /COIN\s?CELL|BATTERY\s?(?:HOLDER|RETAINER|CLIP)|CR2032/,
    body: (l) => {
      // On a description, only a Keystone or MPD part named in it: a holder of another maker is not this size.
      const hit = HOLDERS.find(([re]) => re.test(l.mpn))?.[1] ?? (/KEYSTONE/.test(l.description) ? HOLDERS.find(([re]) => re.test(l.description.replace(/.*KEYSTONE\s*/, "")))?.[1] : undefined);
      if (!hit) return null;
      const [len, w, h, pitch, smd] = hit;
      return body(smd ? "molded" : "generic", null, len, w, h, BLACK, 2, pitch);
    },
    source: "Keystone 3000 / 3001 (12 mm cells) and 3002 / 3003 (20 mm, CR2032) retainers (https://www.farnell.com/cad/1703961.pdf), 1066 (https://www.farnell.com/datasheets/1703880.pdf), TE/Linx BAT-HLD-001 (rev E 2022), MPD BC2032-F1 / E2 (memoryprotectiondevices.com): length × width × height and the two contacts' spacing",
  },

  // ---- Jacks ----
  {
    id: "jack-by-part-number",
    mpn: /^PJ-[01]02A|^632723300011|^10118194-0001|^HR911105A|^7499010211A?/,
    body: (l) => {
      const hit = JACKS.find(([re]) => re.test(l.mpn))?.[1];
      if (!hit) return null;
      const [len, w, h, pins, pitch] = hit;
      return body("connector", null, len, w, h, /^PJ-/.test(l.mpn) ? BLACK : SILVER, pins, pitch);
    },
    source: "Same Sky PJ-002A / PJ-102A 14.40 × 9.00 × 11.00; Würth 632723300011 USB-C 8.74 × 11.2 × 2.96; Amphenol 10118194-0001LF micro-B 5.0 × 6.90 × 3.00; HanRun HR911105A 21.30 × 16.04 × 13.50; Würth 7499010211A 21.25 × 16.0 × 13.5 (the makers' drawings)",
  },

  // ---- Sealed automotive headers ----
  {
    id: "aptiv-sicma-24-way-90",
    mpn: /^HCCPHPE24[A-Z]{2}A90F/,
    // Lying on the board: 46.2 along the pin rows, 40.2 from its rear out past the board edge, 27.3 above the board.
    // Its pins are the board's own (three rows of mixed tab sizes): the pitch here is not used.
    body: () => body("connector", "housing", 46.2, 40.2, 27.3, "#1c1c1f", 24, 2.54),
    source:
      "Aptiv (Delphi) SICMA 24-way 90° sealed PCB header, drawing 33501039: 46.20 × 27.30 × 40.20 mm (Aptiv SICMA full interconnect sealed series datasheet; Mouser and TTI list the same for HCCPHPE24BKA90F). A right-angle header: 40.2 is its depth along the board, 27.3 its height",
  },

  // ---- Wire-to-board headers ----
  {
    id: "molex-micro-fit-3",
    mpn: /^(43650|43045)-?(\d\d)(\d\d)/,
    body: (_l, m) => {
      const n = Number(m[2]);
      if (m[1] === "43650") return body("connector", "kk-header", 3 * n + 3.65, 5.57, 9.9, "#1c1c1f", n, 3.0);
      const c = Math.max(1, Math.round(n / 2));
      return body("connector", "box-header", 3 * c + 3.65, 8.77, 9.91, "#1c1c1f", n, 3.0);
    },
    source: "Molex Micro-Fit 3.0 (SD-43650-007, 43045 drawings): single row 3 n + 3.65 long, 9.90 high; dual row 3 c + 3.65 long, 7.37 + 1.40 wide, 9.91 high; 3.00 × 3.00 grid",
  },
  {
    id: "phoenix-pluggable-header",
    mpn: /^MSTBA?\s?2,5\/(\d{1,2})-G-5,08|^MC\s?1,5\/(\d{1,2})-G-3,81/,
    description: /MSTBA?\s?2,5\/(\d{1,2})-G-5,08|\bMC\s?1,5\/(\d{1,2})-G-3,81/,
    body: (_l, m) => {
      if (m[1]) {
        const n = Number(m[1]);
        return body("connector", "terminal", 5.08 * n + 2.0, 12, 8.6, "#2f8a43", n, 5.08);
      }
      const n = Number(m[2]);
      return body("connector", "terminal", 3.81 * (n - 1) + 5.2, 9.2, 7.25, "#2f8a43", n, 3.81);
    },
    source: "Phoenix Contact MSTBA 2,5/n-G-5,08 (https://www.farnell.com/datasheets/3541625.pdf): 5.08 n + 2.0 long, 12 deep, 8.6 high; MC 1,5/n-G-3,81 (https://www.farnell.com/datasheets/2138266.pdf): 3.81 (n − 1) + 5.2 long, 9.2 deep, 7.25 high",
  },
  {
    id: "jst-side-entry",
    mpn: /^S(\d{1,2})B-(XH|PH|EH)-/,
    body: (_l, m) => {
      const n = Number(m[1]);
      const [pitch, extra, depth, h] = m[2] === "PH" ? [2.0, 3.9, 7.6, 4.8] : m[2] === "XH" ? [2.5, 4.9, 9.2, 6.1] : [2.5, 5.0, 6.7, 4.2];
      return body("connector", "kk-header", (n - 1) * pitch + extra, depth, h, "#e9e4d4", n, pitch);
    },
    source: "JST XH / PH / EH side entry (https://www.jst-mfg.com/product/pdf/eng/eXH.pdf, ePH.pdf, eEH.pdf): length (n − 1) × pitch + 4.9 / 3.9 / 5.0, depth 9.2 / 7.6 / 6.7, height 6.1 / 4.8 / 4.2",
  },
];
