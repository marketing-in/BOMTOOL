/**
 * Process and quality class of a job (Phase 85, fix workbook RC-12): what leaded (Non-RoHS) and lead-free (RoHS)
 * soldering each ask of a line, what IPC class 3 asks beyond class 2, and the manual operations a customer's process
 * sheet can call up. Structured, so the process route (src/lib/ops/route.ts), the line check
 * (src/lib/ops/machines.ts) and the estimate (src/lib/costing/process.ts) say the same thing.
 *
 * The words are here; the plant's own figures — oven profile, pot temperature, seconds a hand operation takes — are in
 * src/data/assembly.ts, and what leaded work or class 3 adds to the price in src/data/costing.ts.
 *
 * Versioned: raise PROCESS_CLASS_VERSION when a rule or a figure changes. The acceptance figures are the ones commonly
 * published for IPC-A-610 and IPC-6012; the revision the customer calls up, and the customer's own drawing, win.
 */

export const PROCESS_CLASS_VERSION = 2;

// ── Soldering process

export type SolderProcessKey = "ROHS" | "NON_ROHS";

export type SolderProcessInfo = {
  key: SolderProcessKey;
  /** As the BoM's field shows it. */
  label: string;
  short: string;
  /** Paste alloy for reflow, and the alloy in the wave or selective pot. */
  pasteAlloy: string;
  barAlloy: string;
  /** What the choice means, in a line. */
  summary: string;
  /** Rules the line keeps for this process. */
  rules: string[];
};

export const SOLDER_PROCESSES: Record<SolderProcessKey, SolderProcessInfo> = {
  ROHS: {
    key: "ROHS",
    label: "RoHS (lead-free)",
    short: "Lead-free",
    pasteAlloy: "SAC305",
    barAlloy: "SAC305 or SN100C",
    summary: "Lead-free solder throughout. The usual process on our lines.",
    rules: [],
  },
  NON_ROHS: {
    key: "NON_ROHS",
    label: "Non-RoHS (leaded)",
    short: "Leaded",
    pasteAlloy: "Sn63Pb37",
    barAlloy: "Sn63Pb37",
    summary: "Tin-lead solder: its own paste, its own oven profile (it melts at 183 °C, not 217 °C) and a leaded solder pot.",
    rules: [
      "Leaded paste, its stencil and its squeegees are kept apart from lead-free ones and marked.",
      "A line that runs lead-free is cleared before leaded work and cleaned after it: printer, squeegees, tools, benches.",
      "Wave or selective soldering only from a leaded pot; a lead-free pot is never topped up with leaded bar.",
      "Hand soldering with leaded wire and tips kept for leaded work.",
      "Scrap, dross and wipes go to the leaded waste stream; the boards and their paperwork are marked Non-RoHS.",
    ],
  },
};

/**
 * Lead-free balls on an array part in a leaded process (a "mixed" joint): the tin-lead profile does not melt SAC
 * balls fully, and a half-melted ball is a weak joint. The usual ways out, for the process engineer to choose.
 */
export const MIXED_ALLOY_WATCH =
  "array parts usually come with lead-free balls: at a tin-lead peak they do not melt through. Ask for leaded-ball parts, or run a profile hot enough to melt the balls (about 225–235 °C at the joint) that the other parts can take.";

// ── IPC class

export type IpcClassKey = 2 | 3;

export type IpcClassInfo = {
  cls: IpcClassKey;
  label: string;
  short: string;
  summary: string;
  /** What is inspected and how, for an assembly of this class. Plant practice: the standard sets the criteria, not the method. */
  inspection: string[];
  /** Records kept. */
  records: string[];
};

export const IPC_CLASSES: Record<IpcClassKey, IpcClassInfo> = {
  2: {
    cls: 2,
    label: "IPC Class 2",
    short: "Class 2",
    summary: "Dedicated-service products: long life wanted, an interruption is not critical. Our default.",
    inspection: ["AOI on every board", "X-ray where joints are hidden", "Final inspection on a sample of the lot"],
    records: ["Test result for each serial number"],
  },
  3: {
    cls: 3,
    label: "IPC Class 3",
    short: "Class 3",
    summary: "High-performance products that must work when called on — life support, flight, safety. Tighter joints, a bare board built to class 3, and every board inspected.",
    inspection: [
      "AOI on every board, both sides, set to class 3 limits",
      "X-ray on every board that has joints under a body",
      "Every through-hole and hand-soldered joint looked at under magnification",
      "Final inspection of every board, not a sample",
    ],
    records: ["Inspection and test result for each serial number", "Rework recorded for each serial number", "Solder, paste and part lots traceable to the serial number"],
  },
};

/** One acceptance criterion as each class sets it (IPC-A-610 for the assembly, IPC-6012 for the bare board). */
export type ClassCriterion = { key: string; standard: "IPC-A-610" | "IPC-6012"; applies: "smt" | "tht" | "board"; what: string; class2: string; class3: string };

export const CLASS_CRITERIA: ClassCriterion[] = [
  { key: "chip-end-width", standard: "IPC-A-610", applies: "smt", what: "Chip part, end joint width", class2: "at least 50 % of the termination", class3: "at least 75 % of the termination" },
  { key: "chip-side-overhang", standard: "IPC-A-610", applies: "smt", what: "Chip part, side overhang", class2: "up to 50 % of the termination", class3: "up to 25 % of the termination" },
  { key: "gull-side-overhang", standard: "IPC-A-610", applies: "smt", what: "Gull-wing lead, side overhang", class2: "up to 50 % of the lead width", class3: "up to 25 % of the lead width" },
  { key: "gull-heel", standard: "IPC-A-610", applies: "smt", what: "Gull-wing lead, heel fillet", class2: "solder thickness plus half the lead thickness", class3: "solder thickness plus the full lead thickness" },
  { key: "tht-fill", standard: "IPC-A-610", applies: "tht", what: "Through-hole, vertical fill", class2: "75 % (50 % allowed on a hole tied to a heavy plane)", class3: "75 %, no allowance" },
  { key: "tht-wet-component", standard: "IPC-A-610", applies: "tht", what: "Through-hole, wetting round the lead on the component side", class2: "180°", class3: "270°" },
  { key: "tht-wet-solder", standard: "IPC-A-610", applies: "tht", what: "Through-hole, wetting round the lead on the solder side", class2: "270°", class3: "330°" },
  { key: "board-plating", standard: "IPC-6012", applies: "board", what: "Copper in the plated holes, average", class2: "20 µm", class3: "25 µm" },
  { key: "board-ring", standard: "IPC-6012", applies: "board", what: "Annular ring", class2: "a hole may break out of its pad by up to 90°", class3: "no break-out; at least 0.05 mm of ring" },
];

/** The criteria of one kind, as a short phrase for a route step's checks: "Through-hole, vertical fill: 75 %, no allowance". */
export function criteriaFor(cls: IpcClassKey, applies: ClassCriterion["applies"]): string[] {
  return CLASS_CRITERIA.filter((c) => c.applies === applies).map((c) => `${c.what}: ${cls === 3 ? c.class3 : c.class2}`);
}

// ── Manual operations

export type ManualOpKey = "clean-smt" | "clean-tht" | "heatsink" | "mech-assembly" | "cable-solder" | "stake" | "coat";

/**
 * Where a manual operation goes in the route (version 2). The order, and why:
 *
 *   machine soldering → hand soldering → wash → class 3 inspection → depanelling → fitting and glue → test → coating
 *
 * The slots and their reasons are in MANUAL_SLOTS. They are general practice for an assembly line, not something
 * measured on our floor: where the plant does it another way, change the slot here and the route follows.
 */
export type ManualSlot = "wash-after-smt" | "hand-solder" | "wash-after-solder" | "bench" | "coat";

export const MANUAL_SLOTS: Record<ManualSlot, { where: string; why: string }> = {
  "wash-after-smt": {
    where: "After the last reflow and its inspection, before through-hole work",
    why: "Asked for when reflow flux must not be carried into the next soldering step. It is a step of its own only when something is soldered after it; on a board where reflow is the last soldering, the one wash after soldering does the job.",
  },
  "hand-solder": {
    where: "After wave or selective soldering, before the wash",
    why: "Hand soldering leaves flux like any other soldering, so it is finished before the board is washed: a joint soldered after the last wash keeps its flux, and on a coated board that flux ends up under the coat. It is also done before the class 3 inspection, which looks at every hand-soldered joint.",
  },
  "wash-after-solder": {
    where: "After the last soldering, machine or hand",
    why: "One wash, after everything that lays flux. It serves the customer's process and any coating that follows.",
  },
  bench: {
    where: "After the wash and depanelling, before test",
    why: "Thermal compound, insulators and adhesive do not go through a wash, and adhesive needs a clean board. Heavy and tall parts go on the single board: in a panel their weight bends it when it is handled and separated, which cracks joints and ceramic parts, and they can foul the depanelling tool. Before test, so the board is tested as it ships. Before coating, because fastening or gluing afterwards breaks the coat and the adhesive would sit on the coat, not on the board.",
  },
  coat: {
    where: "After test, with masking before and after",
    why: "Probes cannot reach test points through a coat, and nothing is soldered, fastened or glued after it.",
  },
};

export type ManualOpInfo = {
  key: ManualOpKey;
  label: string;
  /** Under an icon. */
  short: string;
  /** What is counted on one board; null for an operation done once a board. */
  unit: { one: string; many: string } | null;
  /** Where it goes in the route: the slot the route places it by, and the same in words. */
  slot: ManualSlot;
  where: string;
  why: string;
  checks: string[];
  watch: string | null;
  /** Knowledge article that explains it. */
  article: string | null;
};

/** As the BoM's panel lists them. Where each goes in the route is its `slot`. */
export const MANUAL_OPS: ManualOpInfo[] = [
  {
    key: "clean-smt",
    label: "Cleaning after SMT",
    short: "Wash",
    unit: null,
    slot: "wash-after-smt",
    where: MANUAL_SLOTS["wash-after-smt"].where,
    why: "Flux residue from reflow is washed off before the through-hole parts go in.",
    checks: ["No residue under low-standing parts", "Ionic contamination (ROSE) on the first boards"],
    watch: "Parts that must not be washed (open relays, buzzers, some sensors and switches) are fitted after the wash or sealed first.",
    article: "post-assembly-processes",
  },
  {
    key: "clean-tht",
    label: "Cleaning after through-hole",
    short: "Wash",
    unit: null,
    slot: "wash-after-solder",
    where: "After wave, selective or hand soldering of the through-hole parts",
    why: "Flux residue from through-hole soldering is washed off.",
    checks: ["Ionic contamination (ROSE)", "Board dry before the next step"],
    watch: "Parts that must not be washed (open relays, buzzers, some sensors and switches) are fitted after the wash or sealed first.",
    article: "post-assembly-processes",
  },
  {
    key: "heatsink",
    label: "Heatsink assembly",
    short: "Heatsink",
    unit: { one: "heatsink", many: "heatsinks" },
    slot: "bench",
    where: MANUAL_SLOTS.bench.where,
    why: "Heatsinks are fitted to their parts with the pad or compound, the insulator and the fastener the drawing calls for.",
    checks: ["Thermal pad or compound in place, insulator not torn", "Screw torque or clip seated", "No stress on the part's leads"],
    watch: null,
    article: "box-build-process",
  },
  {
    key: "mech-assembly",
    label: "Transformer and mechanical assembly",
    short: "Mechanical",
    unit: { one: "part", many: "parts" },
    slot: "bench",
    where: MANUAL_SLOTS.bench.where,
    why: "Transformers, brackets, shields and other heavy parts are fastened to the board by hand.",
    checks: ["Seated flat, fasteners to torque", "Creepage and clearance kept round high-voltage parts"],
    watch: null,
    article: "box-build-process",
  },
  {
    key: "cable-solder",
    label: "Cable and wire soldering",
    short: "Cables",
    unit: { one: "joint", many: "joints" },
    slot: "hand-solder",
    where: `${MANUAL_SLOTS["hand-solder"].where}, by hand at a bench`,
    why: "Cables and flying leads are soldered to the board by hand, each wire to its own pad.",
    checks: ["Wire to the right pad, colour as drawn", "Insulation not burnt or pulled back", "Strain relief in place", "Wires tied clear of the panel's break line"],
    watch: null,
    article: "tht-processes",
  },
  {
    key: "stake",
    label: "Glue and staking points",
    short: "Glue",
    unit: { one: "point", many: "points" },
    slot: "bench",
    where: "After the parts it holds are soldered and fitted, before test and coating",
    why: "Heavy and tall parts are held with a bead of adhesive so vibration does not work their joints.",
    checks: ["Bead where the drawing shows it", "No adhesive on joints, contacts or test points", "Cured before the board is handled"],
    watch: null,
    article: "post-assembly-processes",
  },
  {
    key: "coat",
    label: "Conformal coating",
    short: "Coating",
    unit: null,
    slot: "coat",
    where: MANUAL_SLOTS.coat.where,
    why: "The board is coated against moisture and contamination.",
    checks: ["Coverage and thickness under UV light"],
    watch: null,
    article: "post-assembly-processes",
  },
];

export const manualOp = (key: string): ManualOpInfo | null => MANUAL_OPS.find((o) => o.key === key) ?? null;

/**
 * Words for a wash the board's own parts decide (version 2): a wash is named after through-hole soldering only on a
 * board that has through-hole soldering, and "before the through-hole parts go in" only where some do.
 */
export const WASH_WORDS = {
  /** The one wash after soldering, on a board with no through-hole soldering to name it after. */
  title: "Cleaning",
  afterSoldering: "Flux residue is washed off after soldering.",
  /** Cleaning after SMT asked for, where reflow is the last soldering on the board. */
  afterReflow: "Flux residue from reflow is washed off.",
  /** Cleaning after SMT where cables are hand-soldered next and no through-hole part is inserted. */
  beforeHandSolder: "Flux residue from reflow is washed off before the hand soldering.",
  forCoating: "The coating needs a clean board too.",
  /** Hand soldering with a wash after it: the cable goes through the wash with the board. */
  cableThroughWash: "The cable goes through the wash with the board. One that must not (a fitted connector, insulation that draws water in) is soldered after the wash instead, and its joints cleaned by hand.",
  /** How an asked operation shows in the route when it has no step of its own. */
  noSmtSide: "No SMT side on this board: not in the route.",
  oneWashServes: "Reflow is the last soldering on this board: the one wash after soldering serves.",
  noThroughHole: "No through-hole soldering on this board: washed once, after soldering.",
} as const;

export const isManualOpKey = (key: unknown): key is ManualOpKey => typeof key === "string" && MANUAL_OPS.some((o) => o.key === key);

// ── Blocked lots

export type BlockKind = "DATE_CODE" | "LOT_CODE" | "TOP_MARKING";

/** What a blocked batch of a part can be told by. A date or lot code is on the reel label and in stores; a top marking only on the part. */
export const BLOCK_KINDS: Record<BlockKind, { label: string; short: string; onLabel: boolean }> = {
  DATE_CODE: { label: "Date code", short: "date code", onLabel: true },
  LOT_CODE: { label: "Lot code", short: "lot code", onLabel: true },
  TOP_MARKING: { label: "Top marking", short: "top marking", onLabel: false },
};
