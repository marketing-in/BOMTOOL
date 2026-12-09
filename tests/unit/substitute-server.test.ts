import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The substitution rule on the server (review of the RC-3 fix): whatever the page shows, no part that is not a drop-in
 * for the line reaches the BoM by one call — the BoM grid's "Use this" (`selectMatch`), the Components step's check
 * (`choiceCheck`, run by `choosePart`), the list it draws up (`partChoices`) and a distributor's result
 * (`marketVerdicts`). A deviation needs a second, explicit call and leaves the line marked for review.
 *
 * No database here: a stand-in holds made-up lines and parts and answers the few queries these functions make (its
 * `where` reader knows only the shapes they send). What it checks is the functions' own rules and what they write;
 * that Postgres answers the same queries the same way is not tested here.
 */

type Param = { valueNum: number | null; valueText: string | null; parameter: { key: string } };
type Part = {
  id: string;
  mpn: string;
  mpnNormalised: string;
  description: string | null;
  lifecycle: string;
  mountType: string | null;
  manufacturer: { name: string };
  category: { slug: string };
  package: { name: string; mountType: string | null; pitchMm: number | null } | null;
  parameters: Param[];
  inventoryLots: { qty: number; reservedQty: number }[];
  offers: never[];
};
type Match = { partId: string; method: string; confidence: number; reason: string | null; selected: boolean };
type Line = {
  id: string;
  lineNo: number;
  revisionId: string;
  refDes: string | null;
  rawMpn: string | null;
  rawPackage: string | null;
  rawValue: string | null;
  rawDescription: string | null;
  rawRow: string[];
  placements: { copper: string | null; footprint: string | null; mount: string | null }[];
  matches: Match[];
  partId: string | null;
  needsReview: boolean;
};

const h = vi.hoisted(() => ({ parts: [] as unknown[], lines: [] as unknown[], writes: [] as unknown[], audits: [] as unknown[], db: null as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn(async () => ({ id: "u1", name: "Asha", email: "asha@example.test", role: "ENGINEER" })) }));
vi.mock("@/server/bom-pipeline", () => ({ ingestRevision: vi.fn(), scoreRevision: vi.fn(async () => null) }));
vi.mock("@/server/auto-match", () => ({ matchWithReadColumns: vi.fn() }));
vi.mock("@/server/bom-delete", () => ({ removeBoardFiles: vi.fn() }));
vi.mock("@/server/jobs", () => ({ lookUpAfterMatch: vi.fn() }));
vi.mock("@/server/board", () => ({
  fromDrawings: vi.fn(),
  hasRealDesignators: vi.fn(),
  linkPlacements: vi.fn(),
  placeFromBoard: vi.fn(),
  renderGerbers: vi.fn(),
  saveGerbers: vi.fn(),
  savePlacements: vi.fn(),
  savePlacementsFromFile: vi.fn(),
  savePlacementsFromFound: vi.fn(),
  wasGuessed: vi.fn(),
}));
vi.mock("@/lib/db", () => {
  const parts = () => h.parts as Part[];
  const lines = () => h.lines as Line[];
  const lineOf = (id: string) => lines().find((l) => l.id === id);
  type Where = Record<string, unknown>;
  // The `where` shapes the functions under test send, and no others: anything else fails the test loudly.
  const hit = (p: Part, q: { parameter: { key: string }; valueNum?: { gte: number; lte: number } }) =>
    p.parameters.some((x) => x.parameter.key === q.parameter.key && (!q.valueNum || (x.valueNum !== null && x.valueNum >= q.valueNum.gte && x.valueNum <= q.valueNum.lte)));
  const matches = (p: Part, where: Where | undefined): boolean =>
    Object.entries(where ?? {}).every(([k, v]) => {
      const w = v as Record<string, unknown>;
      if (k === "AND") return (v as Where[]).every((x) => matches(p, x));
      if (k === "OR") return (v as Where[]).some((x) => matches(p, x));
      if (k === "id") return typeof v === "string" ? p.id === v : (w.in as string[]).includes(p.id);
      if (k === "category") return ((w.slug as { in: string[] }).in ?? []).includes(p.category.slug);
      if (k === "parameters") return (!w.some || hit(p, w.some as never)) && (!w.none || !hit(p, w.none as never));
      if (k === "description" || k === "mpn") return String(p[k] ?? "").toLowerCase().includes(String(w.contains).toLowerCase());
      throw new Error(`stand-in: where.${k} not known`);
    });
  type Args = { where?: Where; take?: number; select?: { parameters?: { where?: { parameter: { key: string } } } } };
  const shaped = (p: Part, args: Args) => {
    const key = args.select?.parameters?.where?.parameter.key;
    return key ? { ...p, parameters: p.parameters.filter((x) => x.parameter.key === key) } : p;
  };
  const db = {
    bomLine: {
      findUnique: async (args: { where: { id: string }; select?: { matches?: { where?: { partId: string } } } }) => {
        const l = lineOf(args.where.id);
        if (!l) return null;
        const only = args.select?.matches?.where?.partId;
        return { ...l, matches: l.matches.filter((m) => !only || m.partId === only).map((m) => ({ ...m, part: parts().find((p) => p.id === m.partId) })) };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Line> }) => {
        h.writes.push({ table: "bomLine", id: where.id, data });
        Object.assign(lineOf(where.id)!, data);
      },
    },
    bomLineMatch: {
      updateMany: async ({ where, data }: { where: { bomLineId: string; partId?: string }; data: Partial<Match> }) => {
        h.writes.push({ table: "bomLineMatch", where, data });
        for (const m of lineOf(where.bomLineId)!.matches) if (!where.partId || m.partId === where.partId) Object.assign(m, data);
      },
    },
    part: {
      findUnique: async ({ where }: { where: { id: string } }) => parts().find((p) => p.id === where.id) ?? null,
      findMany: async (args: Args) =>
        parts()
          .filter((p) => matches(p, args.where))
          .sort((a, b) => a.id.localeCompare(b.id))
          .slice(0, args.take ?? Infinity)
          .map((p) => shaped(p, args)),
      count: async (args: Args) => parts().filter((p) => matches(p, args.where)).length,
    },
    auditLog: { create: async ({ data }: { data: unknown }) => void h.audits.push(data) },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  h.db = db;
  return { db };
});

const { choiceCheck, marketVerdicts, partChoices, POOL_MAX } = await import("@/server/found-parts");
const { selectMatch } = await import("@/app/(app)/boms/actions");

const norm = (mpn: string) => mpn.toUpperCase().replace(/[\s\-./_,]/g, "");
const made = (id: string, mpn: string, slug: string, description: string | null, pkg: Part["package"], num: Record<string, number> = {}, text: Record<string, string> = {}): Part => ({
  id,
  mpn,
  mpnNormalised: norm(mpn),
  description,
  lifecycle: "ACTIVE",
  mountType: pkg?.mountType ?? "SMD",
  manufacturer: { name: "Made-up" },
  category: { slug },
  package: pkg,
  parameters: [...Object.entries(num).map(([key, valueNum]) => ({ valueNum, valueText: null, parameter: { key } })), ...Object.entries(text).map(([key, valueText]) => ({ valueNum: null, valueText, parameter: { key } }))],
  inventoryLots: [],
  offers: [],
});
const RADIAL = { name: "Radial 10x16", mountType: "THT", pitchMm: 5 };
const CHIP = (name: string) => ({ name, mountType: "SMD", pitchMm: null });
const tht = [{ copper: "1×2 through-hole, 5.08 mm", footprint: null, mount: "THT" }, { copper: "1×2 through-hole, 5.08 mm", footprint: null, mount: "THT" }];
const line = (id: string, over: Partial<Line>): Line => ({ id, lineNo: 1, revisionId: "rev-1", refDes: "C1, C2", rawMpn: null, rawPackage: null, rawValue: null, rawDescription: null, rawRow: [], placements: [], matches: [], partId: null, needsReview: true, ...over });

const PARTS = (): Part[] => [
  made("c22p", "ZC0603-22P", "mlcc", "22 pF 50 V C0G 0603 MLCC", CHIP("0603"), { capacitance: 22e-12, voltage: 50, tolerance: 5 }, { dielectric: "C0G" }),
  made("c100n", "ZC0402-100N", "mlcc", "100 nF 16 V X7R 0402 MLCC", CHIP("0402"), { capacitance: 100e-9, voltage: 16, tolerance: 10 }, { dielectric: "X7R" }),
  made("e1000-25", "ZE-1000-25-R", "aluminium-cap", "1000 µF 25 V ±20% radial electrolytic", RADIAL, { capacitance: 1000e-6, voltage: 25, tolerance: 20 }),
  made("e1000-35", "ZE-1000-35-R", "aluminium-cap", "1000 µF 35 V ±20% radial electrolytic", RADIAL, { capacitance: 1000e-6, voltage: 35, tolerance: 20 }),
  made("e1000-16", "ZE-1000-16-R", "aluminium-cap", "1000 µF 16 V ±20% radial electrolytic", RADIAL, { capacitance: 1000e-6, voltage: 16, tolerance: 20 }),
  made("e820", "ZE-820-25-R", "aluminium-cap", "820 µF 25 V ±20% radial electrolytic", RADIAL, { capacitance: 820e-6, voltage: 25, tolerance: 20 }),
  made("e1500-25", "ZE-1500-25-R", "aluminium-cap", "1500 µF 25 V ±20% radial electrolytic", RADIAL, { capacitance: 1500e-6, voltage: 25, tolerance: 20 }),
  made("p1000", "ZP-1000-25-R", "polymer-cap", "1000 µF 25 V ±20% radial aluminium polymer", RADIAL, { capacitance: 1000e-6, voltage: 25, tolerance: 20 }),
  // Taken in from a distributor and filed by guess: no parameters of ours, only its words.
  made("imp1000", "ZD1000U25", "uncategorised", "CAP ALUM 1000UF 20% 25V RADIAL", null),
  // In the right category, but its words give no value: it cannot be compared.
  made("snap", "ZS-SNAP", "aluminium-cap", "Snap-in electrolytic, see the maker's sheet", null),
  made("q-named", "ZQ7731STRLPBF", "mosfet", "N-channel MOSFET 40 V D2PAK", CHIP("D2PAK"), {}),
  made("q-other", "ZQ8842S", "mosfet", "P-channel MOSFET 40 V D2PAK", CHIP("D2PAK"), {}),
  made("r680", "ZR0603D-07680RL", "resistor-chip", "680 Ω 0.5% 0603", CHIP("0603"), { resistance: 680, tolerance: 0.5, power: 0.1 }),
  made("r6k8", "ZR0603D-076K8L", "resistor-chip", "6.8 kΩ 0.5% 0603", CHIP("0603"), { resistance: 6.8e3, tolerance: 0.5, power: 0.1 }),
];

beforeEach(() => {
  h.parts = PARTS();
  h.lines = [
    // An electrolytic with no part number, the matcher's guesses on it, and the board's lands under it.
    line("l-elco", { lineNo: 16, rawDescription: "ELCO RADIAL 1000UF 25V", placements: tht, matches: [
      { partId: "p1000", method: "PARAMETRIC", confidence: 59, reason: "Parametric: ZP-1000-25-R", selected: false },
      { partId: "e1000-25", method: "PARAMETRIC", confidence: 59, reason: "Parametric: ZE-1000-25-R", selected: false },
      { partId: "e820", method: "MANUAL", confidence: 100, reason: "Deviation from 1000 µF … — taken in Components", selected: false },
    ] }),
    line("l-elco-1500", { lineNo: 17, rawDescription: "ELCO RADIAL 1500UF 25V", placements: tht }),
    line("l-elco-bare", { lineNo: 18, rawDescription: "ELCO 1000UF 25V" }),
    // A line that names its part number and is not a passive.
    line("l-fet", { lineNo: 8, refDes: "Q1", rawMpn: "ZQ7731S", rawDescription: "N-CH MOSFET 40V D2PAK" }),
    // A line that cannot be read and names no part number; a footprint off the Gerbers that asks for nothing.
    line("l-unread", { lineNo: 30, refDes: "C9", rawDescription: "CAPACITOR, SEE DRAWING" }),
    line("l-blank", { lineNo: 31, refDes: "C10", rawPackage: "0603", rawDescription: "Value and part number are not in the Gerbers" }),
    // A series cut before its value.
    line("l-series", { lineNo: 1, refDes: "R1", rawMpn: "ZR0603D-07", rawDescription: "RESISTOR 6.8K 0.5% 1/10W 0603" }),
  ];
  h.writes = [];
  h.audits = [];
});

const theLine = (id: string) => (h.lines as Line[]).find((l) => l.id === id)!;

describe("40: the BoM grid's Use this runs the same check as the Components step", () => {
  it("refuses an equivalent that is not a drop-in with one call, and writes nothing", async () => {
    const res = await selectMatch("l-elco", "p1000");
    expect(res).toMatchObject({ needsDeviation: true });
    expect(res?.error).toMatch(/^Not the part line 16 asks for \(polymer for aluminium electrolytic: /);
    expect(h.writes).toEqual([]);
    expect(theLine("l-elco")).toMatchObject({ partId: null, needsReview: true });
  });

  it("takes it on the second, explicit call as a deviation: marked for review, the reason kept", async () => {
    const res = await selectMatch("l-elco", "p1000", true);
    expect(res?.message).toBe("Taken as a deviation — marked for engineering review");
    expect(theLine("l-elco")).toMatchObject({ partId: "p1000", needsReview: true });
    const m = theLine("l-elco").matches.find((x) => x.partId === "p1000")!;
    expect(m).toMatchObject({ selected: true });
    expect(m.reason).toMatch(/^Deviation from 1000 µF 25 V aluminium electrolytic, through-hole 5.08 mm: polymer for aluminium electrolytic: .* needs engineering approval$/);
    expect(h.audits).toEqual([expect.objectContaining({ action: "bom.selectMatch", data: expect.objectContaining({ partId: "p1000", deviation: expect.any(Array) }) })]);
  });

  it("takes a drop-in with one call, and a deviation stays one after picking another and back", async () => {
    expect(await selectMatch("l-elco", "e1000-25")).toBeUndefined();
    expect(theLine("l-elco")).toMatchObject({ partId: "e1000-25", needsReview: false });
    await selectMatch("l-elco", "p1000", true);
    await selectMatch("l-elco", "e1000-25");
    expect(await selectMatch("l-elco", "p1000")).toMatchObject({ needsDeviation: true });
    expect(theLine("l-elco").partId).toBe("e1000-25");
  });
});

describe("43–45: what the line's own part is", () => {
  it("43: on a line that names a part number and is not a passive, any other part is a deviation", async () => {
    expect(await choiceCheck("l-fet", "q-other")).toEqual({ direct: false, asked: null, why: ["not the part number on the line — not compared"] });
    expect(await choiceCheck("l-fet", "c22p")).toMatchObject({ direct: false });
    // The part number on the line, with the seller's reel and lead-free ending: its own part.
    expect(await choiceCheck("l-fet", "q-named")).toMatchObject({ direct: true });
    // A line that cannot be read: nothing is one click; a line that asks for nothing: the buyer's own choice.
    expect(await choiceCheck("l-unread", "c22p")).toEqual({ direct: false, asked: null, why: ["the line could not be read — not compared"] });
    expect(await choiceCheck("l-blank", "c22p")).toMatchObject({ direct: true });
    // A part that is not on file is never direct.
    expect(await choiceCheck("l-fet", "no-such-part")).toMatchObject({ direct: false });
  });

  it("44: a part taken before as a deviation is judged again, not taken as the line's own", async () => {
    expect(await choiceCheck("l-elco", "e820")).toEqual({ direct: false, asked: "1000 µF 25 V aluminium electrolytic, through-hole 5.08 mm", why: ["820 µF, not 1000 µF"] });
    expect(await selectMatch("l-elco", "e820")).toMatchObject({ needsDeviation: true });
  });

  it("45: a series name in the part-number cell names no part: each member is compared with the line's value", async () => {
    expect(await choiceCheck("l-series", "r680")).toMatchObject({ direct: false, why: ["680 Ω, not 6.8 kΩ"] });
    expect(await choiceCheck("l-series", "r6k8")).toMatchObject({ direct: true });
  });

  it("a distributor's result is held to the same rule (the Components step's market rows)", async () => {
    const fet = await marketVerdicts("l-fet", [
      { key: "k1", mpn: "ZQ7731STRLPBF", description: "MOSFET N-CH 40V D2PAK" },
      { key: "k2", mpn: "ZQ8842S", description: "MOSFET P-CH 40V D2PAK" },
    ]);
    expect(fet.get("k1")?.verdict).toBe("fits");
    expect(fet.get("k2")).toEqual({ verdict: "deviation", note: "not the part number on the line — not compared" });
    const elco = await marketVerdicts("l-elco", [{ key: "k3", mpn: "ZX-1", description: "CAP CER 1000UF 25V X5R 1210" }]);
    expect(elco.get("k3")).toMatchObject({ verdict: "excluded", note: "ceramic, not aluminium electrolytic" });
    // A line that asks for nothing: no verdict, the buyer's choice.
    expect((await marketVerdicts("l-blank", [{ key: "k4", mpn: "ZC0603-22P", description: "22 pF 0603" }])).size).toBe(0);
  });
});

describe("the list the Components step draws up for a line (partChoices)", () => {
  it("two electrolytics of other values get different lists, none below the value asked, on a chip or rated under 25 V", async () => {
    const a = (await partChoices("l-elco", 100, "INR"))!;
    const b = (await partChoices("l-elco-1500", 100, "INR"))!;
    // A fit the matcher had already proposed is shown among its candidates, with the same one-click Use.
    expect([...a.matches, ...a.fits].map((c) => c.mpn).sort()).toEqual(["ZE-1000-25-R", "ZE-1000-35-R"]);
    expect([...b.matches, ...b.fits].map((c) => c.mpn)).toEqual(["ZE-1500-25-R"]);
    const shown = (x: typeof a) => [...x.fits, ...x.deviations, ...x.matches].map((c) => c.partId);
    expect(shown(a).filter((id) => shown(b).includes(id))).toEqual([]);
    const byId = new Map((h.parts as Part[]).map((p) => [p.id, p]));
    for (const [x, value] of [[a, 1000e-6], [b, 1500e-6]] as const)
      for (const id of shown(x)) {
        const p = byId.get(id)!;
        const v = p.parameters.find((q) => q.parameter.key === "capacitance")?.valueNum;
        if (v !== undefined && v !== null) expect(v, p.mpn).toBeGreaterThanOrEqual(value * (1 - 1e-9));
        expect(["0402", "0603", "0805"], p.mpn).not.toContain(p.package?.name);
        const volts = p.parameters.find((q) => q.parameter.key === "voltage")?.valueNum;
        if (volts !== undefined && volts !== null) expect(volts, p.mpn).toBeGreaterThanOrEqual(25);
      }
  });

  it("59: an electrolytic filed by guess as uncategorised is read from its words and compared, not left out", async () => {
    const a = (await partChoices("l-elco", 100, "INR"))!;
    const imported = a.deviations.find((c) => c.partId === "imp1000");
    expect(imported?.note).toBe("lead spacing not on file (lands: 5.08 mm)");
    // The count says what was compared: the catalogue's capacitors, the import that reads as one, less the part whose
    // words give no value.
    expect(a.pool).toMatchObject({ word: "capacitors", unread: 1, cut: 0 });
    expect(a.pool!.total).toBe((h.parts as Part[]).filter((p) => ["mlcc", "aluminium-cap", "polymer-cap"].includes(p.category.slug)).length + 1);
    expect(a.pool!.checked).toBe(a.pool!.total - 1);
  });

  it("59: past the most compared, the parts left out are counted, never called checked", async () => {
    for (let i = 0; i < POOL_MAX + 3; i++) h.parts.push(made(`z${String(i).padStart(4, "0")}`, `ZE-BULK-${i}`, "aluminium-cap", "1000 µF 25 V ±20% radial electrolytic", null));
    const a = (await partChoices("l-elco", 100, "INR"))!;
    // Read from their words and of the value asked: the 503 bulk parts and the uncategorised import — 4 past the most.
    expect(a.pool).toMatchObject({ cut: 4 });
    expect(a.pool!.checked).toBe(a.pool!.total - a.pool!.unread - 4);
  });

  it("60: a line without its lands has nothing called a fit, and says what is missing", async () => {
    const c = (await partChoices("l-elco-bare", 100, "INR"))!;
    expect(c.missing).toBe("package not given");
    expect(c.fits).toEqual([]);
    expect(c.deviations.map((x) => x.mpn)).toContain("ZE-1000-25-R");
  });

  it("44: the matcher's guesses and a part taken before are judged, and only a fit sits among the candidates", async () => {
    const a = (await partChoices("l-elco", 100, "INR"))!;
    expect(a.matches.map((c) => c.partId)).toEqual(["e1000-25"]);
    expect(a.deviations.map((c) => c.partId)).toContain("p1000");
    // The 820 µF part taken by hand before is another value: not listed at all.
    expect([...a.fits, ...a.deviations, ...a.matches].map((c) => c.partId)).not.toContain("e820");
  });

  it("43: on a line that names a part number and is not a passive, a search finds other parts only as deviations", async () => {
    const c = (await partChoices("l-fet", 1, "INR", "ZQ"))!;
    expect(c.mode).toBe("unchecked");
    const found = new Map(c.found.map((x) => [x.partId, x.verdict]));
    expect(found.get("q-named")).toBe("fits");
    expect(found.get("q-other")).toBe("deviation");
  });
});
