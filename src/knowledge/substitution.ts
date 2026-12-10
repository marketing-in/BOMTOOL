/**
 * What may stand in for the part a BoM line asks for (Phase 85, fix workbook RC-3). Versioned seed data: the
 * technology classes of a passive, how a BoM's wording and our catalogue's categories name them, which class may
 * replace which, how far a value may sit from the one asked, and what has to be read off the line before any list
 * may say "fits". The rules are applied by src/lib/bom/substitute.ts; nothing here is specific to one board.
 *
 * Three answers for a catalogue part against the part asked for:
 *   fits      — every check below ran and passed: it may be taken with one click;
 *   deviation — nothing failed outright, but a check could not run or the rule says engineering decides;
 *   excluded  — it is another part (wrong technology, another value, rated lower, other lands).
 *
 * Version 2 (9 Dec 2026, review of the RC-3 fix): words that name another kind of part (a thermistor, bead, array,
 * LED or transistor is never read as a plain resistor or capacitor); non-polar electrolytics; AC ratings and mains
 * safety classes; dielectrics compared by temperature range and stability instead of one rank; one table of chip
 * sizes, inch and metric, with the high-voltage sizes; IPC-7351 land names; a moulded case letter read only on a
 * tantalum or polymer line; "TANT POLY" / "ALUM POLY" as polymer; a ceramic line must name its dielectric; another
 * nominal value is another part (the workbook's acceptance test lists none below the value asked); packing and
 * lead-free endings of a part number, so that a series name is not taken for a part.
 *
 * Version 3 (10 Dec 2026, accuracy report defect 5): onsemi's tape-and-reel "R2" among the packing endings, so the two
 * part-number columns of a line that differ only by it ("…DR2G" / "…DG") are one part, not a conflict.
 */

export const SUBSTITUTION_VERSION = 3;

export type SubstituteKind = "capacitor" | "resistor" | "inductor";

export type TechnologyClass = {
  key: string;
  /** As the page names it: "aluminium electrolytic". */
  label: string;
  kind: SubstituteKind;
  /** Catalogue category slugs holding parts of this class. */
  categories: string[];
  /** How a BoM line or a distributor's description says it (case-insensitive, tested on the whole text); empty when only the lands say so. */
  words: string;
  /** Tolerance taken when the line gives none, % — the usual one for the class. */
  defaultTolerancePct: number;
  /**
   * Classes that may replace this one only with engineering approval, and why it is theirs to decide. Every class
   * not named here (and not this one) is excluded.
   */
  withApproval: { key: string; why: string }[];
  /** Polarised by construction: a part of this class is polarised unless its text says non-polar (NON_POLAR_WORDS). */
  polarised?: boolean;
  /** Comes in moulded EIA cases, so a case letter ("CASE B", "SIZE D") names its lands. A can's letter does not. */
  mouldedCase?: boolean;
  /** What a line of this class must also give before a part may be said to fit it. */
  mustGive?: "dielectric"[];
};

/**
 * Capacitor, resistor and inductor technologies, the most specific wording first ("aluminium polymer" is a polymer,
 * a "current sense resistor" is not a plain chip resistor). A ceramic never stands in for an electrolytic: it loses
 * most of its capacitance under DC bias, comes in other values and sits on other lands.
 */
export const TECHNOLOGY_CLASSES: TechnologyClass[] = [
  {
    key: "supercap",
    label: "supercapacitor",
    kind: "capacitor",
    categories: ["supercap"],
    words: "SUPER\\s*CAP|\\bEDLC\\b|DOUBLE\\s*LAYER|\\bGOLD\\s*CAP",
    defaultTolerancePct: 20,
    withApproval: [],
    polarised: true,
  },
  {
    key: "polymer",
    label: "polymer",
    kind: "capacitor",
    categories: ["polymer-cap"],
    // A distributor writes "CAP TANT POLY" and "CAP ALUM POLY"; "organic" is the OS-CON family's word.
    words: "\\bPOLYMER\\b|\\bHYBRID\\b|\\bOS-?CON\\b|\\b(?:TANT(?:ALUM)?|ALUM(?:INI?UM)?)\\.?\\s+POLY\\b|\\bORGANIC\\b",
    defaultTolerancePct: 20,
    withApproval: [
      { key: "aluminium", why: "a wet electrolytic has higher ESR and a shorter life at temperature" },
      { key: "tantalum", why: "a manganese-dioxide tantalum has higher ESR and needs voltage derating" },
    ],
    polarised: true,
    mouldedCase: true,
  },
  {
    key: "tantalum",
    label: "tantalum",
    kind: "capacitor",
    categories: ["tantalum-cap"],
    words: "\\bTANT(?:ALUM)?\\b",
    defaultTolerancePct: 10,
    withApproval: [{ key: "polymer", why: "a polymer tantalum has lower ESR and another surge behaviour" }],
    polarised: true,
    mouldedCase: true,
  },
  {
    key: "film",
    label: "film",
    kind: "capacitor",
    categories: ["film-cap"],
    words: "\\bFILM\\b|POLYESTER|POLYPROP|\\bMK[TP]\\d*\\b|\\bMPP\\b|\\bBOX\\s*CAP",
    defaultTolerancePct: 10,
    withApproval: [],
  },
  {
    key: "aluminium",
    label: "aluminium electrolytic",
    kind: "capacitor",
    categories: ["aluminium-cap"],
    words: "\\bELECT(?:ROLYTIC)?\\b|\\bALU(?:M(?:INI?UM)?)?\\b|\\bE-?CAP\\b|\\bELKO\\b|\\bELCO\\b|\\bLYTIC\\b",
    defaultTolerancePct: 20,
    withApproval: [{ key: "polymer", why: "a polymer capacitor has far lower ESR, which can upset a regulator's loop" }],
    polarised: true,
  },
  {
    key: "ceramic",
    label: "ceramic",
    kind: "capacitor",
    categories: ["mlcc"],
    words: "\\bMLCC\\b|\\bML\\s*CAP|\\bCER(?:AMIC)?\\b|MULTI\\s*LAYER|\\b(?:X7R|X5R|X7S|X6S|X8R|C0G|COG|NP0|NPO|Y5V|Z5U)\\b",
    defaultTolerancePct: 10,
    withApproval: [],
    // A ceramic's dielectric decides how much capacitance it keeps over temperature and voltage: Y5V loses most of it.
    mustGive: ["dielectric"],
  },
  {
    key: "resistor-sense",
    label: "current-sense resistor",
    kind: "resistor",
    categories: ["resistor-current-sense"],
    words: "CURRENT\\s*SENS|\\bSHUNT\\b",
    defaultTolerancePct: 1,
    withApproval: [],
  },
  {
    key: "resistor-chip",
    label: "chip resistor",
    kind: "resistor",
    categories: ["resistor-chip"],
    // "Resistor" alone does not say chip: an axial 3 W part is a resistor too. Chip lands say it (CLASS_FROM_CHIP_SIZE).
    words: "",
    defaultTolerancePct: 5,
    withApproval: [{ key: "resistor-sense", why: "a current-sense resistor is another construction and rating" }],
  },
  {
    key: "inductor",
    label: "inductor",
    kind: "inductor",
    categories: ["inductor"],
    words: "\\bIND(?:UCTOR)?\\b|\\bCHOKE\\b|\\bCOIL\\b",
    defaultTolerancePct: 20,
    withApproval: [],
  },
];

/**
 * A capacitor line that names no technology: the lands say which it is. A chip size is a ceramic; nothing else is
 * guessed (a radial can may be an electrolytic or a film capacitor).
 */
export const CLASS_FROM_CHIP_SIZE: Partial<Record<SubstituteKind, string>> = { capacitor: "ceramic", resistor: "resistor-chip" };

/**
 * EIA ceramic dielectrics: the working temperature range, °C, and the largest change of capacitance over it, %. A
 * dielectric stands in for another only when it covers that range and changes no more: X7R for X5R, C0G for X7R;
 * never X7R for X8R (125 °C for 150 °C) nor X6S for X7S. Class 1 C0G (±30 ppm/°C) moves about half a percent.
 */
export const DIELECTRICS: Record<string, { lowC: number; highC: number; changePct: number }> = {
  C0G: { lowC: -55, highC: 125, changePct: 0.5 },
  X8R: { lowC: -55, highC: 150, changePct: 15 },
  X7R: { lowC: -55, highC: 125, changePct: 15 },
  X7S: { lowC: -55, highC: 125, changePct: 22 },
  X6S: { lowC: -55, highC: 105, changePct: 22 },
  X5R: { lowC: -55, highC: 85, changePct: 15 },
  Y5V: { lowC: -30, highC: 85, changePct: 82 },
  Z5U: { lowC: 10, highC: 85, changePct: 56 },
};

/** What a line must give before a list for it may say "fits", by kind; anything else it states is checked too. */
export const REQUIRED_TO_FIT: Record<SubstituteKind, ("value" | "voltage" | "technology" | "lands")[]> = {
  capacitor: ["value", "voltage", "technology", "lands"],
  resistor: ["value", "lands"],
  inductor: ["value", "lands"],
};

export const SUBSTITUTION_RULES = {
  /** Two values are the same nominal value when they differ by less than this share (rounding in a description). */
  sameValueShare: 0.001,
  /**
   * Another nominal value is another part, even inside the asked part's tolerance band (820 µF for 1000 µF ±20 %):
   * the workbook's acceptance test lists nothing below the value asked. To take one, engineering searches for it and
   * confirms it as a deviation.
   */
  otherValueIs: "excluded" as const,
  /** A part rated below the voltage, power or current asked for is never offered. */
  ratedBelowIs: "excluded" as const,
  /** A wider tolerance than the one asked for is engineering's call. */
  widerToleranceIs: "deviation" as const,
  /** Through-hole lead spacing: lands and leads agree within this, mm (5.0 and 5.08 are the same grid). */
  leadPitchSlackMm: 0.3,
};

/** Moulded tantalum and polymer cases: the letter a BoM writes and the EIA size the lands are drawn for. */
export const MOLDED_CASES: Record<string, string> = { A: "3216", B: "3528", C: "6032", D: "7343" };

/**
 * Two-terminal chip sizes, the EIA inch code and its metric code (the same body in tenths of a millimetre: 0603 inch is
 * 1608 metric), with the high-voltage sizes. A bare code is read as inch; a metric one only where it says so ("1608
 * metric", "2012M") or in an IPC-7351 land name. 0504 inch is written 1310 metric so it is not taken for 1210 inch.
 */
export const CHIP_CODES: { inch: string; metric: string }[] = [
  { inch: "01005", metric: "0402" },
  { inch: "0201", metric: "0603" },
  { inch: "0402", metric: "1005" },
  { inch: "0504", metric: "1310" },
  { inch: "0603", metric: "1608" },
  { inch: "0805", metric: "2012" },
  { inch: "1206", metric: "3216" },
  { inch: "1210", metric: "3225" },
  { inch: "1808", metric: "4520" },
  { inch: "1812", metric: "4532" },
  { inch: "1825", metric: "4564" },
  { inch: "2010", metric: "5025" },
  { inch: "2220", metric: "5750" },
  { inch: "2225", metric: "5763" },
  { inch: "2512", metric: "6332" },
];

/**
 * IPC-7351 land names carry the metric size of the body: RESC1608X55N is an 0603 chip resistor, CAPC0603X33N an 0201
 * capacitor, CAPMP3528X210N a moulded case B. Chip lands, and moulded-body lands.
 */
export const IPC_CHIP_LANDS = "RESC|CAPC|INDC|LEDC|DIOC|FUSC|BEADC";
export const IPC_MOULDED_LANDS = "CAPMP|CAPM|CAPT|RESM|INDM|DIOM|FUSM";

/**
 * Words that name another kind of part, read before a line or a part is taken for a plain resistor, capacitor or
 * inductor: a thermistor's 10 kΩ, a bead's 600 Ω, an LED's series resistance or a MOSFET's 10 mΩ are no resistor's
 * value. A line that says one of these is not compared, and a part that says one is not offered for a plain passive.
 */
/** `label` is said with its article: "an LED", "a thermistor". */
export const OTHER_KINDS: { key: string; label: string; words: string }[] = [
  { key: "fuse", label: "a fuse", words: "\\bFUS(?:E|IBLE)S?\\b|POLY\\s*FUSE|POLY\\s*SWITCH" },
  { key: "thermistor", label: "a thermistor", words: "THERMISTOR|\\bNTC\\b|\\bPTC\\b" },
  { key: "varistor", label: "a varistor", words: "VARISTOR|\\bMOV\\b|\\bVDR\\b" },
  { key: "bead", label: "a ferrite bead", words: "FERRITE|\\bBEADS?\\b" },
  { key: "array", label: "an array or network", words: "\\bARRAY\\b|\\bNETWORK\\b|\\bNTWRK\\b|\\bRES(?:ISTOR)?\\s*PACK\\b|\\bSIP\\b|\\b\\d\\s*[X×]\\s*(?:0201|0402|0603|0805|1206)\\b" },
  { key: "pot", label: "a potentiometer or trimmer", words: "POTENTIOMETER|\\bPOT\\b|TRIM\\s*POT|\\bTRIMMER\\b|\\bPRESET\\b|RHEOSTAT" },
  { key: "led", label: "an LED", words: "\\bLEDS?\\b" },
  { key: "diode", label: "a diode", words: "\\bDIODES?\\b|\\bZENER\\b|\\bTVS\\b|\\bRECTIFIER\\b" },
  { key: "transistor", label: "a transistor", words: "MOSFET|\\bFET\\b|TRANSISTOR|\\bIGBT\\b|\\b[NP]-?CH(?:ANNEL)?\\b" },
  { key: "relay", label: "a relay", words: "\\bRELAYS?\\b" },
  { key: "transformer", label: "a transformer", words: "TRANSFORMER|\\bXFR?MR\\b" },
  { key: "common-mode", label: "a common-mode choke", words: "COMMON[\\s-]*MODE|\\bCMC\\b" },
  { key: "sounder", label: "a buzzer or speaker", words: "BUZZER|SPEAKER|TRANSDUCER" },
  { key: "filter", label: "an EMI filter", words: "FEED[\\s-]*THR(?:U|OUGH)|EMI\\s*FILTER" },
  { key: "sensor", label: "a sensor", words: "\\bSENSORS?\\b" },
  { key: "regulator", label: "a regulator", words: "REGULATOR" },
];

/** A catalogue category that says nothing of the part: an import filed by guess. Its parts are read from their words. */
export const UNSORTED_CATEGORIES = ["uncategorised"];

/** Words in an unsorted part's description that make it worth reading as a part of the kind (the pool's net). */
export const POOL_WORDS: Record<SubstituteKind, string[]> = { capacitor: ["CAP", "FARAD"], resistor: ["RES", "OHM", "Ω"], inductor: ["IND", "CHOKE", "COIL"] };

/** Words that say a capacitor of a polarised technology is the non-polar (bipolar) kind. */
export const NON_POLAR_WORDS = "NON[\\s-]*POLAR|BI[\\s-]*POLAR|\\bN\\.?P\\.?(?![\\w.])|\\bBP\\b";

/**
 * Mains safety classes: X across the line, Y line to earth. A lower number is the higher class (X1 for X2 is fine,
 * X2 for X1 is not); a Y part for an X place is engineering's call, an X part for a Y place never.
 */
export const SAFETY_CLASS_WORDS = "(?<![A-Z0-9])([XY])([1-4])(?:\\s*[/,]?\\s*([XY])([1-4]))?(?![0-9A-Z])";

/**
 * Endings a maker or seller adds to a part number for packing or a lead-free finish, which leave the part the same:
 * reel and tape ("TR", "R", "T", "RL"; onsemi's "R2", as in a reel's "…DR2G" against the tube's "…DG"), lead-free ("PBF",
 * "NOPB", "G", "E3", "G4", "F", "LF"), reel sizes ("7", "13").
 * A cell that is a part number without one of these (or two or three of them run together, "TRLPBF") names that part;
 * a cell that stops before a value or package code ("RC0805FR-07" for "RC0805FR-0710KL") names a series, not a part.
 */
export const ORDERING_SUFFIXES = ["TR", "TRL", "TRR", "T", "R", "R2", "RL", "REEL", "TP", "TU", "PBF", "NOPB", "LF", "G4", "E3", "G", "F", "T1", "7", "13"];

/** How a BoM line says how the part is mounted, when it gives no package. */
export const MOUNT_WORDS: { mount: "THT" | "SMD"; words: string }[] = [
  { mount: "THT", words: "\\bRADIAL\\b|\\bAXIAL\\b|\\bTHT\\b|\\bPTH\\b|THROUGH[\\s-]?HOLE|\\bLEADED\\b" },
  { mount: "SMD", words: "\\bSMD\\b|\\bSMT\\b|SURFACE[\\s-]?MOUNT|\\bCHIP\\b" },
];

/** Catalogue categories by the kind of line they can sit on — the pool a substitute is looked for in. */
export const KIND_CATEGORY_POOL: Record<SubstituteKind, string[]> = {
  capacitor: TECHNOLOGY_CLASSES.filter((t) => t.kind === "capacitor").flatMap((t) => t.categories),
  resistor: TECHNOLOGY_CLASSES.filter((t) => t.kind === "resistor").flatMap((t) => t.categories),
  inductor: TECHNOLOGY_CLASSES.filter((t) => t.kind === "inductor").flatMap((t) => t.categories),
};

export const technologyClass = (key: string | null | undefined) => TECHNOLOGY_CLASSES.find((t) => t.key === key) ?? null;
export const classOfCategory = (slug: string | null | undefined) => TECHNOLOGY_CLASSES.find((t) => !!slug && t.categories.includes(slug)) ?? null;
