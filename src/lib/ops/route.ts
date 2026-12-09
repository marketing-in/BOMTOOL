import { lineFits, type JobMarks, type JobNeeds, type LineCapability, type MarkKey } from "./planning";
import { lineMayTake, type BoardWork, type LineTake } from "./machines";
import { ASSEMBLY } from "@/data/assembly";
import { chipRank, chipSizeOf, isChipDesignator } from "./chip-size";
import { IPC_CLASSES, MANUAL_OPS, MIXED_ALLOY_WATCH, SOLDER_PROCESSES, WASH_WORDS, criteriaFor, type ManualOpKey } from "@/knowledge/process-class";

/** One placed designator, as the route needs to see it. */
export type RoutePart = {
  refDes: string;
  side: "TOP" | "BOTTOM";
  /** Part.mountType: SMD, THT, PRESS_FIT, CHASSIS, CABLE, OTHER. */
  mount: string | null;
  /** Package name ("0402", "QFN-24") and family ("CHIP", "QFN", "BGA"). */
  pkg: string | null;
  /**
   * The chip size ("0603") of a chip whose package has no name: one sized from its BoM line's words or from its land
   * (src/lib/ops/chip-size.ts). Without it the smallest chip is the smallest *named* one (fix workbook D-32).
   */
  chip?: string | null;
  family: string | null;
  pitchMm: number | null;
  category: string | null;
  msl: string | null;
  dnp: boolean;
  /** A component the board places that no BoM line lists: it is still placed, and the step says so. */
  noLine?: boolean;
};

export type RouteLine = { code: string; name: string; type: string; capability: LineCapability; capacityCph?: number | null; machines: { type: string; vendor: string; model: string }[] };

export type RouteInput = {
  parts: RoutePart[];
  board: { layers: number; finish: string; widthMm: number; heightMm: number };
  stage: "PROTOTYPE" | "NPI" | "PRODUCTION";
  buildQty: number;
  /** Conformal coating called up in the board spec ("acrylic", …), if any. */
  coating?: string | null;
  enclosure?: { mpn: string; kitGaps: number } | null;
  lines?: RouteLine[];
  /**
   * What the BoM says about how it is built (Phase 85, fix workbook RC-12; src/lib/bom/job-spec.ts): leaded solder,
   * IPC class 3, and the manual operations the customer's process calls for. Left out, the route is the lead-free
   * class 2 one it always was.
   */
  job?: JobMarks & { manualOps?: { key: ManualOpKey; count: number; note?: string | null }[] };
};

export type RouteStage = "fab" | "prep" | "smt" | "tht" | "post" | "hand" | "test" | "box" | "ship";

/** The masking decision for a step: what is masked and why, or why no mask is needed (non-masking). */
export type Masking = { needed: boolean; what: string };

export type RouteStep = {
  key: string;
  stage: RouteStage;
  title: string;
  /** For SMT passes: the side being built. */
  side: "TOP" | "BOTTOM" | null;
  /** Why this product needs this step, in this product's terms. */
  why: string;
  /** Designators this step handles — what lights up in 3D. */
  refs: string[];
  /** What is checked or controlled here. */
  checks: string[];
  /** A product-specific risk at this step. */
  watch: string | null;
  /** Machine entry in the component & equipment dictionary. */
  machine: string | null;
  /** Knowledge article that explains the step. */
  article: string | null;
  /** Where it runs in our factory. */
  where: { line: string; lineName: string; equipment: string | null } | null;
  /** Soldering and coating steps: is a mask needed, and for what. */
  masking?: Masking;
  /** Manual operations: the points, parts or joints on one board the step is timed and priced by. */
  units?: number;
};

export const STAGE_LABEL: Record<RouteStage, string> = {
  fab: "Bare board",
  prep: "Preparation",
  smt: "SMT assembly",
  tht: "Through-hole",
  post: "Cleaning & coating",
  hand: "Hand work & inspection",
  test: "Test & programming",
  box: "Box-build",
  ship: "Pack & ship",
};

/** Package families whose name states a chip's size ("LED-0603"); a "DFN2010" is no 2010 chip. */
const CHIP_FAMILIES = new Set(["CHIP", "LED"]);
/**
 * A part's chip size: its package when that is a chip size or a chip package that names one (src/lib/ops/chip-size.ts),
 * else the size its body was read as — and that only on a chip designator (R, C, L, FB, LED): a diode or a fuse on a
 * land the size of a chip's is no chip (fix workbook D-32, review finding 69).
 */
const chipOf = (p: Pick<RoutePart, "pkg" | "family" | "chip" | "refDes">) =>
  (p.pkg && (chipRank(p.pkg) >= 0 || CHIP_FAMILIES.has(p.family ?? "")) ? chipSizeOf({ pkg: p.pkg }) : null) ?? (p.chip && chipRank(p.chip) >= 0 && isChipDesignator(p.refDes) ? p.chip : null);
const HIDDEN_JOINTS = new Set(["QFN", "SON", "BGA", "LGA", "CSP"]);
const MOISTURE_SENSITIVE = new Set(["MSL_3", "MSL_4", "MSL_5", "MSL_5A", "MSL_6"]);
const PROGRAMMABLE = new Set(["mcu", "mpu-soc", "fpga-cpld", "rf-wireless"]);
/**
 * Parts conformal coating must not reach: anything that mates, moves, switches, senses the air or radiates. They are
 * masked before coating (or kept out by a selective coater's program) and the mask comes off after.
 */
const KEEP_OUT = /^(connector|terminal|relay|switch|potentiometer|trimmer|battery|fuse|buzzer|sensor|rf-wireless|antenna)/;
export const isKeepOut = (p: Pick<RoutePart, "category" | "mount">) => p.mount === "CABLE" || p.mount === "CHASSIS" || KEEP_OUT.test(p.category ?? "");
/** Heavy or tall on the first-reflowed side: they hang upside down through the second reflow. */
const HEAVY_FAMILIES = new Set(["TO", "MODULE", "RADIAL", "VCHIP"]);

/** "U1, U2, U3 +4 more" — enough to recognise, short enough to read. */
export function refList(refs: string[], max = 6) {
  return refs.length <= max ? refs.join(", ") : `${refs.slice(0, max).join(", ")} +${refs.length - max} more`;
}

const sortRefs = (refs: string[]) => [...refs].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

/** Parts placed with no BoM line: there is nothing to load or insert for them until the BoM lists them. */
function noLineNote(parts: RoutePart[]): string | null {
  const refs = sortRefs(parts.filter((p) => p.noLine).map((p) => p.refDes));
  if (!refs.length) return null;
  return `${refList(refs, 6)} ${refs.length === 1 ? "is" : "are"} on the board with no BoM line: counted here, but nothing to load until the BoM lists ${refs.length === 1 ? "it" : "them"}.`;
}

/** Where a kind of machine is in the factory: on the preferred line, else wherever we have one. */
function locate(lines: RouteLine[] | undefined, preferred: RouteLine | undefined, machineType: string | null): RouteStep["where"] {
  if (!lines?.length) return null;
  const has = (l: RouteLine) => !machineType || l.machines.some((m) => m.type === machineType);
  const line = preferred && has(preferred) ? preferred : lines.find(has) ?? preferred;
  if (!line) return null;
  const m = machineType ? line.machines.filter((x) => x.type === machineType) : [];
  return { line: line.code, lineName: line.name, equipment: m.length ? m.map((x) => `${x.vendor} ${x.model}`).join(" + ") : null };
}

/**
 * The manufacturing route for one product: every step from bare board to packed box,
 * chosen from its parts (sides, packages, moisture sensitivity, through-hole, what needs programming)
 * and placed on our lines and machines.
 */
export function buildRoute(input: RouteInput): RouteStep[] {
  const placed = input.parts.filter((p) => !p.dnp);
  const smd = placed.filter((p) => p.mount === "SMD" || p.mount === null);
  const tht = placed.filter((p) => p.mount === "THT");
  const pressFit = placed.filter((p) => p.mount === "PRESS_FIT");
  const refs = (ps: RoutePart[]) => sortRefs(ps.map((p) => p.refDes));
  const steps: RouteStep[] = [];
  const add = (s: Omit<RouteStep, "side" | "watch" | "where"> & Partial<Pick<RouteStep, "side" | "watch" | "where">>) =>
    steps.push({ side: null, watch: null, where: null, ...s });
  // The job's process and class: nothing set is lead-free, class 2.
  const leaded = !!input.job?.leaded;
  const class3 = !!input.job?.class3;
  const marks: JobMarks = { leaded, class3 };
  const alloy = SOLDER_PROCESSES[leaded ? "NON_ROHS" : "ROHS"];
  const manualOp = (key: ManualOpKey) => input.job?.manualOps?.find((o) => o.key === key) ?? null;
  const range = (r: readonly number[]) => `${r[0]}–${r[1]}`;

  // Which lines: an SMT line that can build it (the high-mix line for NPI and small runs), then THT and box-build.
  const chips = smd.map(chipOf).filter((n): n is string => !!n);
  const pitches = smd.map((p) => p.pitchMm).filter((x): x is number => typeof x === "number" && x > 0);
  const needs: JobNeeds = {
    smallestChip: [...chips].sort((a, b) => chipRank(a) - chipRank(b))[0] ?? null,
    finestPitchMm: pitches.length ? Math.min(...pitches) : null,
    hasBga: smd.some((p) => ["BGA", "LGA", "CSP"].includes(p.family ?? "")),
    boardMm: [input.board.widthMm, input.board.heightMm],
    doubleSided: smd.some((p) => p.side === "BOTTOM"),
    hasTht: tht.length > 0,
    smdLines: smd.length,
  };
  // A leaded or class 3 job goes on a line marked for it (lineMayTake, the one rule). Where no line is marked yet, the
  // route still names a line whose machines fit — the price and the times need one — and says on the step that nobody
  // has confirmed it. A line marked "no" for the job is never named: not for soldering, not as the nearest washer.
  const work: BoardWork = { smt: smd.length, tht: tht.length };
  const take = (l: RouteLine) => lineMayTake(l.type, l.capability, marks, work);
  const offered = input.lines?.filter((l) => take(l).answer !== "refused");
  const isSmt = (l: RouteLine) => l.type === "SMT" || l.type === "MIXED";
  const isTht = (l: RouteLine) => l.type === "THT" || l.type === "MIXED";
  const machineFit = (offered ?? []).filter((l) => isSmt(l) && lineFits(l.type, l.capability, needs).ok);
  const marked = machineFit.filter((l) => take(l).answer === "yes");
  const smtLines = marked.length ? marked : machineFit;
  const smallRun = input.stage !== "PRODUCTION" || input.buildQty < 300;
  const fastest = [...smtLines].sort((a, b) => (b.capacityCph ?? 0) - (a.capacityCph ?? 0))[0];
  const smtLine = smallRun ? smtLines[0] : fastest;
  const thtLines = (offered ?? []).filter(isTht);
  const thtLine = thtLines.find((l) => take(l).answer === "yes") ?? thtLines[0];
  const boxLine = offered?.find((l) => l.type === "BOX_BUILD");
  // Through-hole lines on file and every one refused: a bench step is then not put on whichever line comes first.
  const thtRefused = !thtLine && (input.lines ?? []).some(isTht);
  add({
    key: "fab",
    stage: "fab",
    title: "PCB fabrication",
    why: `${input.board.layers}-layer ${input.board.finish} board, ${+input.board.widthMm.toFixed(1)} × ${+input.board.heightMm.toFixed(1)} mm, made by the fab partner${class3 ? " to IPC-6012 Class 3" : ""} and checked on arrival.`,
    refs: [],
    checks: ["Electrical test certificate (opens/shorts)", "Incoming visual and solderability", "Bow and twist within IPC-6012", ...(class3 ? [...criteriaFor(3, "board"), "Class 3 certificate and microsection report from the fab"] : [])],
    machine: null,
    article: "pcb-fab-process",
  });

  const wet = placed.filter((p) => MOISTURE_SENSITIVE.has(p.msl ?? ""));
  add({
    key: "kitting",
    stage: "prep",
    title: wet.length ? "Kitting and moisture control" : "Kitting",
    why: wet.length
      ? `${wet.length} moisture-sensitive part${wet.length === 1 ? "" : "s"} (${refList(refs(wet))}): floor life is tracked from bag opening and expired parts are baked.`
      : "Reels and trays are picked against the BoM, counted and verified by barcode.",
    refs: refs(wet),
    checks: ["Barcode verification of every reel", "Count against the work order", ...(wet.length ? ["Humidity indicator card, MSL clock"] : [])],
    machine: wet.length ? "dry-cabinet-baking" : "smart-storage-counter",
    article: wet.length ? "msl-handling" : null,
  });

  // Leaded work on a plant that runs lead-free: the line is cleared and set for it before the first board, and
  // cleaned after the last. Its own step, so the watch-out and the cost are seen.
  if (leaded && (smd.length || tht.length)) {
    const solderLine = smd.length ? smtLine : thtLine;
    add({
      key: "leaded-changeover",
      stage: "prep",
      title: "Line set for leaded solder",
      why: `This job is Non-RoHS. ${alloy.summary}`,
      refs: [],
      checks: alloy.rules,
      // What the lines' marks say of this job is added when the route is whole (lineNote, below).
      watch: "Leaded work must not share a lead-free line's paste, stencil, wave pot or tools without a changeover.",
      machine: null,
      article: "solder-paste-stencil",
      where: solderLine ? locate(offered, solderLine, null) : null,
    });
  }

  // SMT: the lighter side first, so heavy parts aren't hanging upside down through a second reflow.
  const sides = (["TOP", "BOTTOM"] as const).map((s) => ({ side: s, parts: smd.filter((p) => p.side === s) })).filter((s) => s.parts.length);
  sides.sort((a, b) => a.parts.length - b.parts.length || (a.side === "BOTTOM" ? -1 : 1));
  sides.forEach(({ side, parts }, i) => {
    const s = side.toLowerCase();
    const second = i === 1;
    const all = refs(parts);
    const label = sides.length > 1 ? ` — ${s} side` : "";
    const heavyFirst = !second && sides.length > 1 ? parts.filter((p) => HEAVY_FAMILIES.has(p.family ?? "")) : [];
    // Lead-free balls in a tin-lead process do not melt through at a tin-lead peak.
    const balls = leaded ? parts.filter((p) => ["BGA", "CSP"].includes(p.family ?? "")) : [];
    const profile = ASSEMBLY.smt.profileLeaded;
    add({
      key: `print-${s}`,
      stage: "smt",
      side,
      title: `Solder paste printing${label}`,
      why: `Paste is printed through a laser-cut stencil onto the ${s} pads for ${parts.length} part${parts.length === 1 ? "" : "s"}.${leaded ? ` Leaded paste (${alloy.pasteAlloy}), on a stencil and squeegees kept for leaded work.` : ""}`,
      refs: all,
      checks: ["Stencil alignment and aperture design", "Squeegee pressure and print speed", ...(leaded ? [`Paste jar is ${alloy.pasteAlloy}, checked at the printer`] : [])],
      machine: "stencil-printer",
      article: "solder-paste-stencil",
      where: locate(offered, smtLine, "STENCIL_PRINTER"),
    });
    add({
      key: `spi-${s}`,
      stage: "smt",
      side,
      title: `3D solder paste inspection${label}`,
      why: "Every paste deposit is measured before any part is placed — most solder defects start at the printer.",
      refs: all,
      checks: ["Paste volume, height and offset per pad"],
      machine: "spi-machine",
      article: "inspection-spi-aoi-xray",
      where: locate(offered, smtLine, "SPI"),
    });
    const fine = parts.filter((p) => p.pitchMm !== null && p.pitchMm <= 0.5);
    const small = parts.filter((p) => chipOf(p) === "0201" || chipOf(p) === "01005");
    add({
      key: `place-${s}`,
      stage: "smt",
      side,
      title: `Pick and place${label}`,
      why: `${parts.length} placements${fine.length ? `, fine pitch on ${refList(refs(fine), 4)}` : ""}${needs.smallestChip ? `, chips down to ${needs.smallestChip}` : ""}.`,
      refs: all,
      checks: ["Feeder setup verified by barcode", "Vision centring of every part", "First-article check"],
      watch: [small.length ? `${small.length} 0201-size part${small.length === 1 ? "" : "s"}: nozzle and feeder condition matter.` : null, noLineNote(parts)].filter(Boolean).join(" ") || null,
      machine: "pick-and-place-machine",
      article: "pick-and-place",
      where: locate(offered, smtLine, "PICK_AND_PLACE"),
    });
    add({
      key: `reflow-${s}`,
      stage: "smt",
      side,
      title: `Reflow soldering${label}`,
      why: second
        ? `Second reflow: the ${sides[0].side.toLowerCase()}-side joints remelt while hanging upside down.`
        : "Convection reflow with a profile set for the heaviest and the most heat-sensitive part.",
      refs: all,
      checks: [leaded ? `Profile: preheat, soak ${range(profile.soakC)} °C, peak ${range(profile.peakC)} °C (${alloy.pasteAlloy}, melts at ${profile.liquidusC} °C), time above liquidus` : "Profile: preheat, soak, peak ~245 °C (SAC305), time above liquidus"],
      watch:
        [heavyFirst.length ? `${refList(refs(heavyFirst), 4)} will ride upside down through the second reflow — glue or a carrier.` : null, balls.length ? `${refList(refs(balls), 4)}: ${MIXED_ALLOY_WATCH}` : null].filter(Boolean).join(" ") || null,
      machine: "reflow-oven",
      article: "reflow-profile",
      where: locate(offered, smtLine, "REFLOW_OVEN"),
    });
    add({
      key: `aoi-${s}`,
      stage: "smt",
      side,
      title: `Automated optical inspection${label}`,
      why: `Presence, polarity, offset, bridges and fillets on every visible joint${class3 ? ", on every board, judged to IPC-A-610 Class 3" : ""}.`,
      refs: all,
      checks: ["Missing or wrong part", "Polarity", "Bridges and insufficient solder", "Tombstones", ...(class3 ? ["Limits set to IPC-A-610 Class 3"] : [])],
      machine: "aoi-machine",
      article: "inspection-spi-aoi-xray",
      where: locate(offered, smtLine, "AOI"),
    });
    const hidden = parts.filter((p) => HIDDEN_JOINTS.has(p.family ?? ""));
    if (hidden.length)
      add({
        key: `xray-${s}`,
        stage: "smt",
        side,
        title: `X-ray inspection${label}`,
        why: `${refList(refs(hidden), 4)} solder underneath the body, where AOI can't see.`,
        refs: refs(hidden),
        checks: ["Bridges and opens under the body", "Voiding on thermal pads", ...(class3 ? ["Every board, not a sample (Class 3)"] : [])],
        machine: "x-ray-inspection",
        article: "inspection-spi-aoi-xray",
        where: locate(offered, smtLine, "XRAY"),
      });
  });

  // Cleaning after SMT, when the customer's process asks for it: once, after the last side — and a step of its own
  // only when something is soldered after it (through-hole parts, hand-soldered cables). Where reflow is the last
  // soldering, the one wash after soldering does the job (below), so the board is not washed twice in a row.
  const washSmt = manualOp("clean-smt");
  const cables = manualOp("cable-solder");
  const solderedAfterSmt = tht.length > 0 || !!cables;
  const washSmtAlone = !!washSmt && sides.length > 0 && solderedAfterSmt;
  const washSmtFolded = !!washSmt && sides.length > 0 && !solderedAfterSmt;
  if (washSmt && washSmtAlone) {
    const info = MANUAL_OPS.find((o) => o.key === "clean-smt")!;
    add({
      key: "clean-smt",
      stage: "smt",
      side: sides[sides.length - 1].side,
      title: info.label,
      // "Before the through-hole parts go in" only on a board that has some.
      why: `${tht.length ? info.why : WASH_WORDS.beforeHandSolder}${washSmt.note ? ` ${washSmt.note}` : ""}`,
      refs: [],
      checks: info.checks,
      watch: info.watch,
      machine: "pcb-cleaning-machine",
      article: info.article,
      where: locate(offered, thtLine, "WASHER"),
    });
  }

  if (tht.length) {
    // Bottom-side SMD would wash off in a wave; selective solders around it.
    const selective = smd.some((p) => p.side === "BOTTOM");
    add({
      key: "insert",
      stage: "tht",
      title: "Through-hole insertion",
      why: `${tht.length} through-hole part${tht.length === 1 ? "" : "s"} (${refList(refs(tht))}) inserted at lit benches following the assembly drawing.`,
      refs: refs(tht),
      checks: ["Orientation and polarity", "Seated flat"],
      watch: noLineNote(tht),
      // Volume work goes on the inserter; short runs are inserted by hand at the benches.
      machine: input.buildQty >= 1000 ? "auto-insertion-machine" : null,
      article: "tht-processes",
      where: thtRefused ? null : locate(offered, thtLine, null),
    });
    // A wave floods every open hole: press-fit holes must stay free of solder, so they are masked first.
    const waveMask = !selective && pressFit.length > 0;
    if (waveMask)
      add({
        key: "mask-wave",
        stage: "tht",
        title: "Masking before the wave",
        why: `The press-fit holes of ${refList(refs(pressFit))} must stay free of solder: they are plugged with temporary solder mask (or the wave pallet covers them) before the board goes over the wave.`,
        refs: refs(pressFit),
        checks: ["Every press-fit hole covered", "No mask on the joints to be soldered"],
        machine: null,
        article: "tht-processes",
        where: locate(offered, thtLine, "MASKING_STATION"),
        masking: { needed: true, what: `press-fit holes of ${refList(refs(pressFit))}` },
      });
    add({
      key: selective ? "selective" : "wave",
      stage: "tht",
      title: selective ? "Selective soldering" : "Wave soldering",
      why: `${selective ? "The bottom side already carries SMD parts, so a programmed mini-wave solders only the through-hole leads." : "One pass over a solder wave solders every through-hole lead."}${leaded ? ` From the leaded pot (${alloy.barAlloy}, about ${selective ? `${range(ASSEMBLY.solder.selectiveC.NON_ROHS)} °C at the nozzle` : `${range(ASSEMBLY.solder.potC.NON_ROHS)} °C`}).` : ""}`,
      refs: refs(tht),
      checks: [...(class3 ? criteriaFor(3, "tht") : ["Hole fill (IPC-A-610)"]), "Bridges and skips", ...(leaded ? ["The pot is the leaded one"] : [])],
      machine: selective ? "selective-soldering-machine" : "wave-soldering-machine",
      article: "tht-processes",
      where: locate(offered, thtLine, selective ? "SELECTIVE_SOLDER" : "WAVE_SOLDER"),
      masking: selective
        ? { needed: false, what: "no masking: the selective nozzle solders only the programmed joints" }
        : waveMask
          ? { needed: true, what: "press-fit holes masked (step before)" }
          : { needed: false, what: "no masking: every open hole on the board is meant to be soldered" },
    });
    if (waveMask)
      add({
        key: "demask-wave",
        stage: "tht",
        title: "De-masking after the wave",
        why: "The temporary mask comes off before press-fit, leaving the holes clean and the right size for the pins.",
        refs: refs(pressFit),
        checks: ["No mask residue in the holes", "Hole size within the press-fit spec"],
        machine: null,
        article: "tht-processes",
        where: locate(offered, thtLine, "MASKING_STATION"),
      });
  }
  if (pressFit.length)
    add({
      key: "press-fit",
      stage: "tht",
      title: "Press-fit",
      why: `${refList(refs(pressFit))} have compliant pins pressed in without solder.`,
      refs: refs(pressFit),
      checks: ["Force–distance curve per pin"],
      machine: "press-fit-machine",
      article: "tht-processes",
      where: locate(offered, thtLine, "PRESS_FIT"),
    });

  // Manual operations go by their slot (src/knowledge/process-class.ts, MANUAL_SLOTS, with the reason for each).
  const handStep = (info: (typeof MANUAL_OPS)[number], watch: string | null = null) => {
    const op = manualOp(info.key);
    if (!op || !info.unit) return;
    add({
      key: info.key,
      stage: "hand",
      title: info.label,
      why: `${op.count} ${op.count === 1 ? info.unit.one : info.unit.many} a board. ${info.why}${op.note ? ` ${op.note}` : ""}`,
      refs: [],
      checks: info.checks,
      watch: watch ?? info.watch,
      machine: null,
      article: info.article,
      where: locate(offered, info.key === "cable-solder" || info.key === "stake" ? (thtLine ?? boxLine) : (boxLine ?? thtLine), info.key === "heatsink" || info.key === "mech-assembly" ? "SCREWDRIVER_STATION" : null),
      units: op.count,
    });
  };

  // Coating the customer's process asks for, where the board spec does not name one.
  const coatOp = manualOp("coat");
  const coating = input.coating ?? (coatOp ? "type to be confirmed" : null);
  // One wash after the last soldering serves the customer's process and the coating that follows.
  const washTht = manualOp("clean-tht");
  const wash = !!coating || !!washTht || washSmtFolded;

  // Hand soldering is the last soldering: before the wash, so no joint keeps its flux, least of all under a coat.
  for (const info of MANUAL_OPS.filter((o) => o.slot === "hand-solder")) handStep(info, wash ? WASH_WORDS.cableThroughWash : null);

  if (wash) {
    const tInfo = MANUAL_OPS.find((o) => o.key === "clean-tht")!;
    const sInfo = MANUAL_OPS.find((o) => o.key === "clean-smt")!;
    // Named after through-hole soldering only on a board that has some.
    const afterTht = !!washTht && tht.length > 0;
    const asked = washTht ?? (washSmtFolded ? washSmt : null);
    const notes = [washTht?.note, washSmtFolded ? washSmt?.note : null].filter(Boolean).join(" ");
    add({
      key: "clean",
      stage: "post",
      title: afterTht ? tInfo.label : WASH_WORDS.title,
      why: asked
        ? `${afterTht ? tInfo.why : washTht ? WASH_WORDS.afterSoldering : WASH_WORDS.afterReflow}${coating ? ` ${WASH_WORDS.forCoating}` : ""}${notes ? ` ${notes}` : ""}`
        : "Flux residue comes off before coating, or the coating won't stick.",
      refs: [],
      checks: washTht ? tInfo.checks : washSmtFolded ? sInfo.checks : ["Ionic contamination (ROSE)"],
      watch: washTht ? tInfo.watch : washSmtFolded ? sInfo.watch : null,
      machine: "pcb-cleaning-machine",
      article: "post-assembly-processes",
      where: locate(offered, thtLine, "WASHER"),
    });
  }

  // Class 3: every board looked at against the class 3 limits once soldering is finished and the board is clean,
  // before anything is fitted over the joints and before it is tested.
  if (class3 && (smd.length || tht.length)) {
    const cls = IPC_CLASSES[3];
    add({
      key: "class3-inspect",
      stage: "hand",
      title: "Class 3 workmanship inspection",
      why: "Every board is inspected to IPC-A-610 Class 3 before test, and the result kept against its serial number.",
      refs: [],
      checks: [...(smd.length ? criteriaFor(3, "smt") : []), ...(tht.length ? criteriaFor(3, "tht") : []), ...cls.records],
      watch: null,
      machine: null,
      article: "inspection-spi-aoi-xray",
      where: locate(offered, thtLine ?? boxLine, "INSPECTION_STATION"),
    });
  }

  add({
    key: "depanel",
    stage: "test",
    title: "Depaneling",
    why: "Boards are built in panels and separated after soldering, without stressing the parts near the edge.",
    refs: [],
    checks: ["No cracked MLCCs near the break line"],
    machine: "depaneling-machine",
    article: "post-assembly-processes",
    where: locate(offered, boxLine, "DEPANELER"),
  });
  // Fitting and glue the customer's process calls for, on the single board after the wash and before test: heatsinks,
  // transformers and brackets, then the adhesive that holds what was fitted.
  for (const info of MANUAL_OPS.filter((o) => o.slot === "bench")) handStep(info);

  // Electrical test comes before any coating: probes cannot reach test points through the coat.
  const ict = input.stage === "PRODUCTION" && input.buildQty >= 1000;
  add({
    key: ict ? "ict" : "flying-probe",
    stage: "test",
    title: ict ? "In-circuit test" : "Flying probe test",
    why: `${ict ? `A bed-of-nails fixture pays for itself over ${input.buildQty.toLocaleString("en-IN")} boards.` : "No fixture to build — right for NPI and short runs."}${coating ? " Done before coating, while the test points are bare." : ""}`,
    refs: [],
    checks: ["Opens and shorts", "Passive values", "Diode and transistor orientation"],
    machine: ict ? "ict-tester" : "flying-probe-tester",
    article: "test-strategy",
    where: locate(offered, thtLine, ict ? "ICT" : "FLYING_PROBE"),
  });
  const programmable = placed.filter((p) => PROGRAMMABLE.has(p.category ?? ""));
  if (programmable.length)
    add({
      key: "program",
      stage: "test",
      title: "Firmware programming",
      why: `${refList(refs(programmable), 4)} get${programmable.length === 1 ? "s" : ""} the released firmware and a serial number.`,
      refs: refs(programmable),
      checks: ["Firmware version and checksum logged per serial"],
      machine: "functional-tester",
      article: "test-strategy",
      where: locate(offered, boxLine, (offered ?? []).some((l) => l.machines.some((m) => m.type === "PROGRAMMER")) ? "PROGRAMMER" : "FCT"),
    });
  add({
    key: "fct",
    stage: "test",
    title: "Functional test",
    why: "The board is powered and exercised against the customer's test spec; results are stored per serial.",
    refs: [],
    checks: ["Power rails and current draw", "Interfaces and I/O", "Pass/fail per serial"],
    machine: "functional-tester",
    article: "test-strategy",
    where: locate(offered, boxLine, "FCT"),
  });

  if (coating) {
    const keep = placed.filter(isKeepOut);
    if (keep.length)
      add({
        key: "mask-coat",
        stage: "post",
        title: "Masking before coating",
        why: `${keep.length} part${keep.length === 1 ? "" : "s"} must stay free of coating — ${refList(refs(keep))}: mating faces, moving contacts and sensing openings are covered with peelable mask, tape or boots.`,
        refs: refs(keep),
        checks: ["Every keep-out covered per the masking drawing", "Mask edges sealed so coating cannot creep under"],
        machine: null,
        article: "post-assembly-processes",
        where: locate(offered, thtLine, "MASKING_STATION"),
        masking: { needed: true, what: refList(refs(keep)) },
      });
    add({
      key: "coat",
      stage: "post",
      title: `Conformal coating (${coating})`,
      why: keep.length ? "Protects against moisture and contamination; the masked parts stay clear." : "Protects against moisture and contamination. Nothing on this board has to be kept clear, so it is coated without masking.",
      refs: [],
      checks: ["Coverage and thickness under UV light", "Keep-out areas clean"],
      machine: "conformal-coating-machine",
      article: "post-assembly-processes",
      where: locate(offered, thtLine, "CONFORMAL_COATER"),
      masking: keep.length ? { needed: true, what: `${keep.length} keep-out part${keep.length === 1 ? "" : "s"} masked (step before)` } : { needed: false, what: "no masking: no connectors, switches, relays or sensors to keep clear" },
    });
    if (keep.length)
      add({
        key: "demask-coat",
        stage: "post",
        title: "De-masking and coating inspection",
        why: "The masks come off once the coating has cured; the keep-outs are checked clean and the coating edge intact.",
        refs: refs(keep),
        checks: ["No coating on contacts or openings", "No torn coating at the mask edge", "Touch-up logged"],
        machine: null,
        article: "post-assembly-processes",
        where: locate(offered, thtLine, "MASKING_STATION"),
      });
  }

  if (input.enclosure) {
    add({
      key: "assemble",
      stage: "box",
      title: "Mechanical assembly",
      why: `The PCBA goes into the ${input.enclosure.mpn} with torque-controlled screws.`,
      refs: [],
      checks: ["Screw torque logged", "No trapped wires or stressed connectors"],
      watch: input.enclosure.kitGaps ? `${input.enclosure.kitGaps} box-build kit item${input.enclosure.kitGaps === 1 ? "" : "s"} not on the BoM yet.` : null,
      machine: null,
      article: "box-build-process",
      where: locate(offered, boxLine, "SCREWDRIVER_STATION"),
    });
    add({
      key: "system-test",
      stage: "box",
      title: "Final system test",
      why: "The closed product is tested once more as the customer will use it.",
      refs: [],
      checks: ["Functional test in the box", ...(input.stage === "PRODUCTION" ? ["Burn-in sample per lot"] : [])],
      machine: input.stage === "PRODUCTION" ? "burn-in-chamber" : "functional-tester",
      article: "final-test-packaging",
      where: locate(offered, boxLine, input.stage === "PRODUCTION" && (offered ?? []).some((l) => l.machines.some((m) => m.type === "BURN_IN")) ? "BURN_IN" : "FCT"),
    });
  }
  add({
    key: "inspect",
    stage: "ship",
    title: "Final inspection",
    why: `Outgoing quality check of the finished ${input.enclosure ? "product" : "boards"} against IPC-A-610${class3 ? " Class 3" : ""} and the customer's drawing, ${class3 ? "on every board" : "on a sample per lot"}, before anything is packed.`,
    refs: [],
    checks: [class3 ? "Workmanship to IPC-A-610 Class 3" : "Workmanship to IPC-A-610 class", "Labels, serials and test records complete", "Lot accepted or held"],
    machine: null,
    article: "final-test-packaging",
    where: locate(offered, boxLine, "INSPECTION_STATION"),
  });
  add({
    key: "pack",
    stage: "ship",
    title: input.enclosure ? "Labelling and packing" : "ESD packing",
    why: input.enclosure ? "Product label with serial, then drop-tested packaging." : "Boards ship in ESD-safe bags or trays with humidity control where needed.",
    refs: [],
    checks: ["Label content and serial", "Packing per customer spec"],
    machine: "laser-marking-machine",
    article: input.enclosure ? "final-test-packaging" : "esd-control",
    where: locate(offered, boxLine, "PACKING"),
  });
  add({
    key: "dispatch",
    stage: "ship",
    title: "Dispatch",
    why: "Packing list, certificate of conformance, test summary and invoice go with the shipment; the carrier and tracking are recorded.",
    refs: [],
    checks: ["Quantity against the order", "CoC and test summary attached", "E-way bill and invoice"],
    machine: null,
    article: "final-test-packaging",
    where: locate(offered, boxLine, "DISPATCH"),
  });

  // What the lines' marks say of this job, on the step that asks for the mark: the lines named that nobody has
  // confirmed, and any job of the board left with no line because every line that could do it is marked "no".
  if (leaded || class3) {
    const open = routeLineAnswers(steps, offered ?? [], marks);
    const thtUsed = steps.some((x) => x.stage === "tht" || x.key === "coat" || x.key === "ict");
    const allRefused = (ls: RouteLine[]) => (ls.length && ls.every((l) => take(l).answer === "refused") ? ls : []);
    const none = [
      { job: "the surface-mount side", lines: smd.length ? allRefused((input.lines ?? []).filter((l) => isSmt(l) && lineFits(l.type, l.capability, needs).ok)) : [] },
      { job: tht.length || pressFit.length ? "through-hole work" : "coating and test", lines: thtUsed ? allRefused((input.lines ?? []).filter(isTht)) : [] },
    ];
    const asks = (t: LineTake, key: MarkKey, state: "no" | "unknown") => t.verdicts.find((v) => v.key === key && v.state === state);
    const note = (key: MarkKey): string | null => {
      const codes = open.filter((a) => asks(a.take, key, "unknown")).map((a) => a.code);
      const are = (n: number) => (n === 1 ? "is" : "are");
      const out = codes.length ? [`${codes.join(" and ")} ${are(codes.length)} shown because the machines fit, but ${are(codes.length)} not marked for this: mark the line on Factory → Lines & machines.`] : [];
      for (const n of none) {
        const no = n.lines.map((l) => ({ code: l.code, v: asks(take(l), key, "no") })).filter((x) => x.v);
        if (no.length) out.push(`No line is planned for ${n.job}: ${no.map((x) => x.code).join(" and ")} ${are(no.length)} marked "no" for ${no[0].v!.need}.`);
      }
      return out.length ? out.join(" ") : null;
    };
    const say = (stepKey: string, key: MarkKey) => {
      const st = steps.find((x) => x.key === stepKey);
      const n = note(key);
      if (st && n) st.watch = st.watch ? `${st.watch} ${n}` : n;
    };
    say("leaded-changeover", "leaded");
    say("class3-inspect", "ipcClass3");
  }
  return steps;
}

/**
 * The lines a route builds on that the one rule does not answer "yes" for (lineMayTake, src/lib/ops/machines.ts), in
 * the order the board meets them: "not-confirmed" — named because the machines fit, nobody has marked it — or
 * "refused". What the board has soldered is read from the route's own steps, so a through-hole line that only washes,
 * coats or tests is not asked for the leaded mark. For the estimate ("priced on a line not yet marked"), and for the
 * route's own note on the changeover and class 3 steps.
 */
export function routeLineAnswers(
  steps: Pick<RouteStep, "key" | "stage" | "refs" | "where">[],
  lines: Pick<RouteLine, "code" | "type" | "capability">[],
  job: JobMarks,
): { code: string; take: LineTake }[] {
  if (!job.leaded && !job.class3) return [];
  const count = (pick: (k: string) => boolean) => steps.filter((s) => pick(s.key)).reduce((n, s) => n + s.refs.length, 0);
  const work: BoardWork = { smt: count((k) => k.startsWith("place-")), tht: count((k) => k === "insert") };
  // Lines with work the line check counts: SMT and through-hole steps, coating and in-circuit test. A wash is none.
  const used = [...new Set(steps.filter((s) => s.where && (((s.stage === "smt" || s.stage === "tht") && s.key !== "clean-smt") || s.key === "coat" || s.key === "ict")).map((s) => s.where!.line))];
  return used.flatMap((code) => {
    const l = lines.find((x) => x.code === code);
    const t = l ? lineMayTake(l.type, l.capability, job, work) : null;
    return t && t.answer !== "yes" ? [{ code, take: t }] : [];
  });
}

/**
 * How each manual operation a BoM asks for shows in its route: the step that does it, or none, with the reason when
 * it is not a step of its own — so the BoM's panel never says "in the route" of an operation the route left out.
 */
export function manualOpsInRoute(steps: Pick<RouteStep, "key">[], asked: { key: ManualOpKey }[]): { key: ManualOpKey; step: string | null; note: string | null }[] {
  const has = (key: string) => steps.some((s) => s.key === key);
  const smtSide = steps.some((s) => s.key.startsWith("place-"));
  const tht = has("insert");
  return asked.map(({ key }) => {
    if (key === "clean-smt") return has("clean-smt") ? { key, step: "clean-smt", note: null } : smtSide && has("clean") ? { key, step: "clean", note: WASH_WORDS.oneWashServes } : { key, step: null, note: WASH_WORDS.noSmtSide };
    if (key === "clean-tht") return { key, step: has("clean") ? "clean" : null, note: tht ? null : WASH_WORDS.noThroughHole };
    return { key, step: has(key) ? key : null, note: null };
  });
}
