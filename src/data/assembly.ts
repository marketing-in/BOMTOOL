/**
 * Plant figures for the feasibility study (src/lib/feasibility): solder paste and solder use, time per operation
 * and the working shift. INDICATIVE starting points — set them from the plant's own measurements.
 */
export const ASSEMBLY = {
  paste: {
    /** Wet paste, SAC305 type 4 at 88.5 % metal by weight, g/cm³. */
    densityGPerCm3: 4.2,
    /** Stencil aperture area ÷ pad area when only the pads are known. */
    apertureReduction: 0.9,
    /** Share of the aperture volume that lands on the pad. */
    transfer: 0.85,
    /** Under-stencil wipes and misprints, % of printed paste. */
    wipeLossPct: 8,
    /**
     * Bead rolling on the stencil, grams per printed side, per shift that side is on the printer. No board carries it:
     * what is left when the stencil comes off (end of the lot, or of the shift — paste sits at most 8 h on a
     * stencil, `smt.pasteStencilLifeH`) is scrapped, not put back in the jar.
     *
     * Why 150 g: paste prints when it rolls, and makers ask for a roll about 12–15 mm across along the whole
     * blade. 12.5 mm across on a 300 mm blade (our 250 mm panel with overhang) is π/4 × 1.25² × 30 ≈ 37 cm³,
     * × 4.2 g/cm³ ≈ 155 g. It does not shrink with the lot: 100 small boards need the same roll as 10,000, which is
     * why a small lot issues far more paste than its boards carry — shown as its own figure, "stencil allowance"
     * (fix workbook D-30). Indicative: set it from what the plant scrapes off at the end of a shift.
     */
    beadGPerSidePerShift: 150,
    jarG: 500,
  },
  /**
   * Parts that take more than their pins suggest. Agreed with the plant (meeting of 11 Nov 2026): MOSFETs, relays,
   * connectors and inductors count double in the pin count; inductors and connectors take double the paste.
   */
  pins: { doubleFactor: 2, doubleClasses: ["mosfet", "relay", "connector", "inductor"] },
  heavyPaste: { factor: 2, classes: ["connector", "inductor"] },
  /**
   * Do-not-populate parts are not bought or placed, but the plant counts their pins and the paste their pads take
   * (decided 12 Nov 2026): the stencil prints those pads and the pin count is the board's, not the build's.
   */
  dnp: { inPinCount: true, inPaste: true },
  /** Production panel the boards are stepped onto: usable size, a rail on each long edge, routing gap between boards, mm. */
  panel: { maxWidthMm: 250, maxLengthMm: 330, railMm: 5, gapMm: 2 },
  consumables: {
    /** Spray flux ahead of the wave, ml per dm² of board. */
    waveFluxMlPerDm2: 1.2,
    /** One under-stencil wipe every so many prints. */
    printsPerWipe: 5,
    /** Conformal coat, wet, with overspray, ml per cm² of board side. */
    coatMlPerCm2: 0.012,
    /** Masking a connector or switch before coating, and taking the mask off. */
    maskSecPerPart: 15,
  },
  /** The SMT line, station by station (src/lib/feasibility/smt-line.ts). Seconds are per panel unless said. */
  smt: {
    /**
     * Rated placements an hour the quote prices a placement step at when no line on file states a speed — the figure
     * the quote has always used, about a mid-range single-gantry placer's rated speed. Only a fallback: the step's
     * note says when it is used (src/lib/costing/process.ts).
     */
    fallbackCph: 30_000,
    loadSec: 8,
    /** Print stroke, separation and board change. */
    printSec: 22,
    /** SPI: board change plus scan time per deposit. */
    spiBaseSec: 8,
    spiSecPerDeposit: 0.008,
    /** Stencil aperture area ratio (opening area ÷ wall area) below which paste release is unreliable (IPC-7525). */
    minAreaRatio: 0.66,
    /** SPI volume window, % of nominal: everyday work and fine features. */
    spiVolumePct: { standard: [50, 150], fine: [60, 140] },
    /** Paste may sit on the stencil this long before it is scrapped, hours. */
    pasteStencilLifeH: 8,
    /** Reflow oven: heated length, conveyor speed and the gap kept between panels. */
    oven: { heatedLengthM: 3.6, conveyorMPerMin: 0.9, panelGapMm: 50 },
    /** Lead-free SAC305 profile the oven is set to reach, measured on the board. */
    profile: { rampCPerSec: [1, 3], soakC: [150, 200], soakSec: [60, 120], liquidusC: 217, talSec: [45, 90], peakC: [235, 250], coolCPerSec: [2, 4] },
    /**
     * The same for a leaded (Non-RoHS) job, Sn63Pb37: it melts at 183 °C, so the soak is cooler and the peak 205–225 °C
     * (src/knowledge/pcba.ts, solder paste article). Indicative: the released profile for the job wins.
     */
    profileLeaded: { rampCPerSec: [1, 3], soakC: [100, 150], soakSec: [60, 120], liquidusC: 183, talSec: [45, 90], peakC: [205, 225], coolCPerSec: [2, 4] },
    aoiBaseSec: 10,
    aoiSecPerJoint: 0.02,
    /** X-ray is off the line: per board, plus time per hidden joint. */
    xrayBaseSecPerBoard: 30,
    xraySecPerJoint: 0.1,
    /** Largest voiding accepted under a BGA ball, % of ball area (IPC-7095). */
    maxVoidPct: 25,
  },
  /** Stencil foil thickness by the finest feature on the side, µm. */
  stencilUm: { fine: 100, standard: 120, coarse: 150 },
  solder: {
    /** Wave or selective: grams of alloy in one through-hole joint (1.6 mm board). */
    gPerThtJoint: 0.015,
    /** Dross and pot top-up, % of the solder that ends up in joints. */
    drossPct: 30,
    barInrPerKg: 4200,
    /** Wave pot temperature, °C: lead-free (SAC305 / SN100C) and leaded (Sn63Pb37). Indicative. Not the selective machine's: see below. */
    potC: { ROHS: [255, 265], NON_ROHS: [240, 255] },
    /**
     * Selective (mini-wave) solder temperature at the nozzle, °C. Its own figure, not the wave pot's: a nozzle holds a
     * few grams of moving solder against a board that takes its heat away, and touches each joint for a second or
     * two, so it is set hotter than a wave that floods the whole board.
     *
     * Why these figures. Lead-free: 280–320 °C is the range commonly published for SAC alloys on a selective nozzle
     * (some makers quote from 260 °C). Leaded: 260–280 °C is an estimate with no source of its own — about the same
     * step above its wave pot (20–25 °C) as the lead-free figure is above its own; hotter only adds dross and
     * dissolves more copper. INDICATIVE: the setting depends on nozzle size, preheat and board mass; the figure in the
     * machine's released programme wins. Nobody has read it off our machine.
     */
    selectiveC: { ROHS: [280, 320], NON_ROHS: [260, 280] },
  },
  shift: {
    hours: 8,
    /** Breaks, hand-overs, minor stops. */
    productive: 0.85,
  },
  time: {
    thtInsertSecPerPart: 8,
    insertionBenches: 6,
    waveBoardsPerHour: 120,
    selectiveSecPerJoint: 3,
    pressFitSecPerPart: 20,
    cleanSecPerBoard: 20,
    coatSecPerBoard: 60,
    depanelSecPerBoard: 15,
    /** Flying probe moves, per net; never under a minute a board. */
    flyingProbeSecPerNet: 1.2,
    flyingProbeMinSec: 60,
    ictSecPerBoard: 30,
    programSecPerBoard: 45,
    fctSecPerBoard: 90,
    testStations: 2,
    boxOperators: 4,
    systemTestSecPerUnit: 120,
    packSecPerUnit: 45,
    packOperators: 2,
    /** Benches working at once on manual operations and class 3 inspection (`manual` below). Indicative. */
    handBenches: 2,
  },
  /**
   * Manual operations a BoM can carry (Phase 85, fix workbook D-29; what each is: src/knowledge/process-class.ts).
   * Seconds of one operator on one board = `baseSec` (pick the board up, find the place, put it down) + `secPerUnit`
   * for each point, part or joint; `materialInrPerUnit` is what the operation itself uses up (adhesive, thermal
   * compound, solder wire) — the heatsink, the transformer and the cable are BoM lines and priced there.
   *
   * Why these figures: a staking bead is a few seconds with a hand dispenser; a heatsink is a pad or compound, an
   * insulator and a screw or clip to torque, about a minute; a transformer or bracket is two or more fasteners, about a
   * minute and a half; a hand-soldered wire joint is about 20 s with the wire already cut and stripped. INDICATIVE —
   * nobody has timed them on our floor: set them from a time study. Cleaning uses `time.cleanSecPerBoard`.
   */
  manual: {
    stake: { baseSec: 10, secPerUnit: 6, materialInrPerUnit: 0.5 },
    heatsink: { baseSec: 15, secPerUnit: 60, materialInrPerUnit: 2 },
    "mech-assembly": { baseSec: 15, secPerUnit: 90, materialInrPerUnit: 0 },
    "cable-solder": { baseSec: 15, secPerUnit: 20, materialInrPerUnit: 0.3 },
  },
  /** Solder joints per electrical net, to guess probe points without a netlist. */
  jointsPerNet: 3,
} as const;

export type AssemblyConfig = typeof ASSEMBLY;
