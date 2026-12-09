import { readFileSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { dielectricCovers, fitClaim, isOrderingTail, judge, listOffer, readOffered, readRequested, rowUse, substitutes, technologyCheck, valueLabel, type PartFacts } from "@/lib/bom/substitute";
import { chipCodeOf, parseDescription } from "@/lib/bom/describe";
import { Catalog, matchLine, AUTO_SELECT, type CatalogPart } from "@/lib/bom/match";
import type { ScrubbedLine } from "@/lib/bom/scrub";
import { CHIP_CODES, REQUIRED_TO_FIT, SUBSTITUTION_VERSION, TECHNOLOGY_CLASSES, technologyClass } from "@/knowledge/substitution";

/**
 * Fix workbook RC-3 / D-01: a list of parts for a BoM line is filtered on the part the line asks for — value and
 * tolerance, ratings, technology and lands — before anything is ranked. Every line and part here is made up: no
 * customer's wording, part number or figures.
 */

type Made = PartFacts & { mpn: string };

const part = (mpn: string, categorySlug: string, description: string, pkg: { name: string; mount: "SMD" | "THT"; pitch?: number } | null, num: Record<string, number> = {}, text: Record<string, string> = {}): Made => ({
  mpn,
  categorySlug,
  description,
  packageName: pkg?.name ?? null,
  packageMount: pkg?.mount ?? null,
  packagePitchMm: pkg?.pitch ?? null,
  mountType: pkg?.mount ?? "SMD",
  num,
  text,
});

const RADIAL_10 = { name: "Radial 10x16", mount: "THT" as const, pitch: 5 };
const RADIAL_12 = { name: "Radial 12.5x20", mount: "THT" as const, pitch: 5 };
const RADIAL_8 = { name: "Radial 8x11.5", mount: "THT" as const, pitch: 3.5 };

/** A made-up catalogue: the cheapest parts of the capacitor category are chip MLCCs, as in any real one. */
const CATALOGUE: Made[] = [
  part("ZC-0603-22P", "mlcc", "22 pF 50 V C0G ±5% 0603 MLCC", { name: "0603", mount: "SMD" }, { capacitance: 22e-12, voltage: 50, tolerance: 5 }, { dielectric: "C0G" }),
  part("ZC-0402-100N", "mlcc", "100 nF 16 V X7R ±10% 0402 MLCC", { name: "0402", mount: "SMD" }, { capacitance: 100e-9, voltage: 16, tolerance: 10 }, { dielectric: "X7R" }),
  part("ZC-0805-10U", "mlcc", "10 µF 25 V X5R ±10% 0805 MLCC", { name: "0805", mount: "SMD" }, { capacitance: 10e-6, voltage: 25, tolerance: 10 }, { dielectric: "X5R" }),
  part("ZE-1000-25-R", "aluminium-cap", "1000 µF 25 V ±20% radial electrolytic, 105 °C", RADIAL_10, { capacitance: 1000e-6, voltage: 25, tolerance: 20 }),
  part("ZE-1000-35-R", "aluminium-cap", "1000 µF 35 V ±20% radial electrolytic, 105 °C", RADIAL_12, { capacitance: 1000e-6, voltage: 35, tolerance: 20 }),
  part("ZE-1000-16-R", "aluminium-cap", "1000 µF 16 V ±20% radial electrolytic", RADIAL_10, { capacitance: 1000e-6, voltage: 16, tolerance: 20 }),
  part("ZE-820-25-R", "aluminium-cap", "820 µF 25 V ±20% radial electrolytic", RADIAL_10, { capacitance: 820e-6, voltage: 25, tolerance: 20 }),
  part("ZE-1200-25-R", "aluminium-cap", "1200 µF 25 V ±20% radial electrolytic", RADIAL_10, { capacitance: 1200e-6, voltage: 25, tolerance: 20 }),
  part("ZE-470-25-R", "aluminium-cap", "470 µF 25 V ±20% radial electrolytic", RADIAL_8, { capacitance: 470e-6, voltage: 25, tolerance: 20 }),
  part("ZE-1500-25-R", "aluminium-cap", "1500 µF 25 V ±20% radial electrolytic", RADIAL_12, { capacitance: 1500e-6, voltage: 25, tolerance: 20 }),
  part("ZE-1500-35-R", "aluminium-cap", "1500 µF 35 V ±20% radial electrolytic", RADIAL_12, { capacitance: 1500e-6, voltage: 35, tolerance: 20 }),
  part("ZE-1000-25-V", "aluminium-cap", "1000 µF 25 V ±20% SMD aluminium electrolytic", { name: "SMD Can 10x10.2", mount: "SMD" }, { capacitance: 1000e-6, voltage: 25, tolerance: 20 }),
  part("ZP-1000-25-R", "polymer-cap", "1000 µF 25 V ±20% radial aluminium polymer", RADIAL_10, { capacitance: 1000e-6, voltage: 25, tolerance: 20 }),
  // A part taken in from a distributor: no parameters, no package — only its description.
  part("ZD-1000-25", "aluminium-cap", "1000 µF ±20% 25V Aluminum Electrolytic Capacitor Radial, Can", null),
];

const board5 = { coppers: ["1×2 through-hole, 5.08 mm", "1×2 through-hole, 5.08 mm"], mounts: ["THT", "THT"] };
const E1000 = readRequested({ description: "ELCO RADIAL 1000UF 25V", board: board5 });
const E1500 = readRequested({ description: "ELCO RADIAL 1500UF 25V", board: board5 });
/** The same electrolytic with no package and no board under it. */
const E1000_BARE = "ELCO 1000UF 25V";
const list = (r: ReturnType<typeof readRequested>) => substitutes(r, CATALOGUE, (p) => p);
const mpns = (xs: { part: Made }[]) => xs.map((x) => x.part.mpn).sort();

describe("what a BoM line asks for", () => {
  it("reads value, voltage, technology and lands off an electrolytic's line and the board under it", () => {
    expect(E1000).toMatchObject({ kind: "capacitor", voltage: 25, technology: "aluminium", landsFrom: "board", unread: [], judgeable: true });
    expect(E1000.value).toBeCloseTo(1000e-6, 9);
    expect(E1000.lands).toMatchObject({ mount: "THT", pitchMm: 5.08, chip: null });
    expect(E1000.label).toBe("1000 µF 25 V aluminium electrolytic, through-hole 5.08 mm");
    expect(fitClaim(E1000)).toEqual({ mayFit: true, missing: null });
  });

  it("reads a chip capacitor's lands from the line itself, and takes a chip size for a ceramic", () => {
    const r = readRequested({ description: "MLCC 0.22UF 50V X7R 0603" });
    expect(r).toMatchObject({ kind: "capacitor", voltage: 50, technology: "ceramic", dielectric: "X7R", landsFrom: "bom", unread: [] });
    expect(r.lands.chip).toBe("0603");
    expect(readRequested({ description: "CAP 10UF 25V 0805" }).technology).toBe("ceramic");
  });

  it("says what is missing instead of guessing it", () => {
    expect(readRequested({ description: E1000_BARE }).unread).toEqual(["lands"]);
    // A ceramic must name its dielectric too (review 61).
    expect(readRequested({ description: "CAP 100NF 0603" }).unread).toEqual(["voltage", "dielectric"]);
    expect(readRequested({ description: "CAPACITOR 47UF 16V", board: board5 }).unread).toEqual(["technology"]);
    expect(readRequested({ description: "CAPACITOR, SEE DRAWING" })).toMatchObject({ judgeable: false, kind: null });
    expect(fitClaim(readRequested({ description: "CAPACITOR, SEE DRAWING" })).mayFit).toBe(false);
  });

  it("does not take the board's lands when BoM and board disagree", () => {
    const r = readRequested({ description: "MLCC 0.22UF 50V X7R 0603", board: { coppers: ["0805"], mounts: ["SMD"] } });
    expect(r.landsConflict).toBe("the BoM says 0603, the board's lands are 0805");
    expect(r.unread).toEqual(["lands"]);
    expect(fitClaim(r).mayFit).toBe(false);
  });

  it("a tantalum's case letter and its EIA size are the same lands", () => {
    expect(readRequested({ description: "TANTALUM 47UF 10V CASE B" }).lands).toMatchObject({ mount: "SMD", body: "3528" });
    expect(readOffered(part("ZT-47-10", "tantalum-cap", "47 µF 10 V ±10% tantalum capacitor, case B", { name: "Case B (3528)", mount: "SMD" }, { capacitance: 47e-6, voltage: 10, tolerance: 10 })).lands.body).toBe("3528");
  });
});

describe("D-01: an electrolytic is offered electrolytics of its value, rating and lands", () => {
  it("1000 µF 25 V and 1500 µF 25 V get different lists", () => {
    const a = list(E1000);
    const b = list(E1500);
    expect(mpns(a.fits)).toEqual(["ZE-1000-25-R", "ZE-1000-35-R"]);
    expect(mpns(b.fits)).toEqual(["ZE-1500-25-R", "ZE-1500-35-R"]);
    expect(mpns([...a.fits, ...a.deviations]).filter((m) => mpns([...b.fits, ...b.deviations]).includes(m))).toEqual([]);
  });

  it("nothing shown is below the value asked, a chip MLCC or rated under 25 V (the workbook's acceptance test)", () => {
    for (const r of [E1000, E1500]) {
      const { fits, deviations } = list(r);
      const shown = [...fits, ...deviations].map((x) => ({ mpn: x.part.mpn, o: readOffered(x.part) }));
      expect(shown.length).toBeGreaterThan(0);
      for (const { mpn, o } of shown) {
        expect(o.value!, mpn).toBeGreaterThanOrEqual(r.value! * (1 - 1e-9));
        expect(o.technology, mpn).not.toBe("ceramic");
        expect(o.lands.chip, mpn).toBeNull();
        expect(o.voltage!, mpn).toBeGreaterThanOrEqual(25);
      }
    }
  });

  it("says why each other part is not offered — another value, even inside the tolerance band, is another part", () => {
    const why = new Map(list(E1000).excluded.map((x) => [x.part.mpn, x.verdict.why[0]]));
    expect(why.get("ZC-0603-22P")).toBe("22 pF, not 1000 µF");
    expect(why.get("ZC-0402-100N")).toBe("100 nF, not 1000 µF");
    expect(why.get("ZE-1000-16-R")).toBe("rated 16 V, under 25 V");
    expect(why.get("ZE-470-25-R")).toBe("470 µF, not 1000 µF");
    expect(why.get("ZE-820-25-R")).toBe("820 µF, not 1000 µF");
    expect(why.get("ZE-1200-25-R")).toBe("1200 µF, not 1000 µF");
    expect(why.get("ZE-1500-25-R")).toBe("1500 µF, not 1000 µF");
    expect(why.get("ZE-1000-25-V")).toBe("surface-mount, the lands are through-hole");
  });

  it("a ceramic of the right value and voltage is still not an electrolytic", () => {
    const mlcc = part("ZC-1210-1000U", "mlcc", "1000 µF 25 V X5R 1210 MLCC", { name: "1210", mount: "SMD" }, { capacitance: 1000e-6, voltage: 25, tolerance: 20 }, { dielectric: "X5R" });
    expect(judge(readRequested({ description: E1000_BARE }), readOffered(mlcc))).toMatchObject({ verdict: "excluded", why: ["ceramic, not aluminium electrolytic"] });
  });

  it("what engineering would have to approve is a deviation, never a fit", () => {
    const dev = new Map(list(E1000).deviations.map((x) => [x.part.mpn, x.verdict.why]));
    expect([...dev.keys()].sort()).toEqual(["ZD-1000-25", "ZP-1000-25-R"]);
    expect(dev.get("ZP-1000-25-R")![0]).toMatch(/^polymer for aluminium electrolytic: /);
    // Read from its description alone: right value, voltage and technology, but its lead spacing is not on file.
    expect(dev.get("ZD-1000-25")).toEqual(["lead spacing not on file (lands: 5.08 mm)"]);
  });

  it("a fit lists the checks that ran", () => {
    const fit = list(E1000).fits.find((x) => x.part.mpn === "ZE-1000-35-R")!;
    expect(fit.verdict.checked).toEqual(["1000 µF", "35 V ≥ 25 V", "aluminium electrolytic", "5 mm lead spacing"]);
  });
});

describe("the calibration kit's line 16 (tests/fixtures/ts-cal-01)", () => {
  // Read by what the line means, not by its words: the kit's line 16 is a radial aluminium electrolytic of at least
  // 1000 µF at 25 V. The columns are found by their headings.
  const wb = XLSX.read(readFileSync(path.resolve(__dirname, "../fixtures/ts-cal-01/TS-CAL-01 BOM.xlsx")));
  const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 });
  const head = rows.findIndex((r) => r.some((c) => /^\s*desc/i.test(String(c ?? ""))));
  const col = (re: RegExp) => rows[head].findIndex((c) => re.test(String(c ?? "")));
  const [noCol, descCol] = [col(/^\s*s[il]\.?\s*no/i), col(/^\s*desc/i)];
  const row16 = rows.slice(head + 1).find((r) => Number(r[noCol]) === 16)!;
  const description = String(row16[descCol]);
  const asked = readRequested({ description });
  const expected = (r: ReturnType<typeof readRequested>) =>
    CATALOGUE.filter((p) => p.categorySlug === "aluminium-cap" && Math.abs((p.num!.capacitance ?? 0) - r.value!) < 1e-9 && (p.num!.voltage ?? 0) >= r.voltage! && p.packageMount === "THT" && Math.abs((p.packagePitchMm ?? 0) - 5.08) <= 0.3)
      .map((p) => p.mpn)
      .sort();

  it("is read as an aluminium electrolytic of at least 1000 µF at 25 V", () => {
    expect(asked).toMatchObject({ kind: "capacitor", technology: "aluminium", judgeable: true, otherKind: null });
    expect(asked.value!).toBeGreaterThanOrEqual(1000e-6 * (1 - 1e-9));
    expect(asked.voltage!).toBeGreaterThanOrEqual(25);
  });

  it("with the board's through-hole lands under C20 and C21, is offered only electrolytics of its value, its rating or more, on those lands", () => {
    const r = readRequested({ description, board: board5 });
    const { fits, deviations } = list(r);
    expect(mpns(fits)).toEqual(expected(r));
    expect(fits.length).toBeGreaterThan(0);
    for (const x of [...fits, ...deviations]) {
      const o = readOffered(x.part);
      expect(["0402", "0603", "0805"], x.part.mpn).not.toContain(o.lands.chip);
      expect(o.value!, x.part.mpn).toBeGreaterThanOrEqual(r.value! * (1 - 1e-9));
      expect(o.voltage!, x.part.mpn).toBeGreaterThanOrEqual(25);
    }
  });

  it("with the placement file's through-hole flag alone, nothing is said to fit — and no chip part is listed", () => {
    const r = readRequested({ description, board: { coppers: [null, null], mounts: ["THT", "THT"] } });
    expect(fitClaim(r)).toEqual({ mayFit: false, missing: "package not given" });
    expect(list(r).fits).toEqual([]);
    for (const x of list(r).deviations) expect(readOffered(x.part).lands.chip, x.part.mpn).toBeNull();
  });
});

describe("a line whose attributes cannot be read gets no fits claim", () => {
  it("no value: nothing is judged a fit and the list may not say fits", () => {
    const r = readRequested({ description: "CAPACITOR, SEE DRAWING" });
    expect(fitClaim(r)).toEqual({ mayFit: false, missing: "the value could not be read from this line" });
    const { fits, deviations, excluded } = list(r);
    expect(fits).toEqual([]);
    expect(excluded).toEqual([]);
    expect(deviations.length).toBe(CATALOGUE.length);
  });

  it("no package and no board: the right electrolytic is still only a deviation", () => {
    const r = readRequested({ description: E1000_BARE });
    expect(fitClaim(r)).toEqual({ mayFit: false, missing: "package not given" });
    const { fits, deviations } = list(r);
    expect(fits).toEqual([]);
    expect(mpns(deviations)).toContain("ZE-1000-25-R");
    expect(deviations.find((x) => x.part.mpn === "ZE-1000-25-R")!.verdict.why).toEqual(["lands not checked: the BoM gives no package"]);
    // What is wrong whatever the lands are is still left out.
    expect(mpns(deviations)).not.toContain("ZC-0603-22P");
    expect(mpns(deviations)).not.toContain("ZE-1000-16-R");
  });

  it("no voltage on a capacitor's line: same value and lands, but not a fit", () => {
    const r = readRequested({ description: "CAP 100NF 0402 X7R" });
    const v = judge(r, readOffered(CATALOGUE.find((p) => p.mpn === "ZC-0402-100N")!));
    expect(v).toMatchObject({ verdict: "deviation", why: ["the BoM gives no voltage"] });
  });
});

describe("what the list may be called and how a row may be taken", () => {
  it("an unreadable line: no fits claim and no one-click Use, whatever its package", () => {
    const unread = readRequested({ description: "CAPACITOR, SEE DRAWING" });
    expect(listOffer(unread, false, false)).toEqual({ mode: "unchecked", claim: "category", use: "none" });
    // A named IC in a known package: the package was filtered on, the function was not — still no claim.
    const ic = readRequested({ description: "DUAL OP-AMP SOIC-8", package: "SOIC-8" });
    expect(listOffer(ic, false, true)).toEqual({ mode: "unchecked", claim: "category", use: "none" });
  });

  it("a line that asks for nothing (a footprint off the Gerbers) fits by its package only", () => {
    const blank = readRequested({ description: "Value and part number are not in the Gerbers", package: "0603" });
    expect(listOffer(blank, true, true)).toEqual({ mode: "blank", claim: "fits", use: "direct" });
    expect(listOffer(blank, true, false)).toEqual({ mode: "blank", claim: "category", use: "none" });
  });

  it("a readable line says fits only when nothing it needs is missing", () => {
    expect(listOffer(E1000, false, false)).toMatchObject({ mode: "judged", claim: "fits" });
    expect(listOffer(readRequested({ description: E1000_BARE }), false, false)).toMatchObject({ mode: "judged", claim: "category" });
  });

  it("one click for a fit only; a deviation is never one click", () => {
    expect(rowUse("catalogue", "fits")).toBe("direct");
    expect(rowUse("catalogue", "deviation")).toBe("none");
    expect(rowUse("catalogue", "excluded")).toBe("none");
    expect(rowUse("search", "fits")).toBe("direct");
    expect(rowUse("search", "deviation")).toBe("confirm");
    expect(rowUse("search", "excluded")).toBe("confirm");
    // Not compared at all (a blank line, or the line's own part number): the buyer's own choice.
    expect(rowUse("search", null)).toBe("direct");
  });
});

const cp = (id: string, categorySlug: string, packageName: string | null, num: Record<string, number>, extra: Partial<CatalogPart> = {}): CatalogPart => ({ id, mpn: id, mpnNormalised: id.replace(/[\s\-./_,]/g, "").toUpperCase(), manufacturer: "Made-up", categorySlug, packageName, lifecycle: "ACTIVE", num, text: {}, ...extra });
const scrubbed = (description: string, over: Partial<ScrubbedLine> = {}): ScrubbedLine => ({ lineNo: 1, rawRow: [], rawMpn: null, mpn: null, rawManufacturer: null, manufacturer: null, qty: 2, refDes: "C1,C2", description, value: null, package: null, dnp: false, customerPn: null, issues: [], ...over });

describe("the matcher follows the same technology rule", () => {
  const catalog = new Catalog([
    cp("ZC1210100U", "mlcc", "1210", { capacitance: 100e-6, voltage: 25, tolerance: 20 }),
    cp("ZE100U35R", "aluminium-cap", "Radial 6.3x11", { capacitance: 100e-6, voltage: 35, tolerance: 20 }),
    cp("ZP100U35V", "polymer-cap", "SMD Can 6.3x7.7", { capacitance: 100e-6, voltage: 35, tolerance: 20 }),
  ]);

  it("an electrolytic's line is never matched by a ceramic of the same value, and a polymer is a suggestion only", () => {
    const m = matchLine(scrubbed("ELCO 100UF 16V"), catalog);
    expect(m.candidates.map((c) => c.partId)).toEqual(["ZE100U35R", "ZP100U35V"]);
    const polymer = m.candidates.find((c) => c.partId === "ZP100U35V")!;
    expect(polymer.confidence).toBeLessThan(AUTO_SELECT);
    expect(polymer.reason).toContain("polymer for aluminium electrolytic: engineering to approve");
  });

  it("chooses an equivalent for a line with no part number only when its lands were checked too (review 46)", () => {
    // No package and no lands on the line: the right electrolytic is proposed, not written into the BoM.
    const bare = matchLine(scrubbed("ELCO 100UF 16V"), catalog);
    expect(bare.candidates[0].partId).toBe("ZE100U35R");
    expect(bare.selected).toBeNull();
    expect(bare.candidates[0].reason).toContain("not a confirmed drop-in: lands not checked: the BoM gives no package");
    // The can's body on the line: every check of the Components step passes, and it is chosen.
    const sized = matchLine(scrubbed("ELCO RADIAL 100UF 16V 6.3X11"), catalog);
    expect(sized.selected?.partId).toBe("ZE100U35R");
    expect(sized.candidates.map((c) => c.partId)).not.toContain("ZP100U35V");
  });

  it("a line that names no technology is matched as before, but nothing is chosen for it", () => {
    const m = matchLine(scrubbed("CAP 100UF 25V"), catalog);
    expect(m.candidates.map((c) => c.partId).sort()).toEqual(["ZC1210100U", "ZE100U35R", "ZP100U35V"]);
    expect(m.selected).toBeNull();
  });

  it("says same, approval, no or unknown", () => {
    expect(technologyCheck("aluminium", "aluminium").state).toBe("same");
    expect(technologyCheck("aluminium", "polymer").state).toBe("approval");
    expect(technologyCheck("aluminium", "ceramic")).toEqual({ state: "no", text: "ceramic, not aluminium electrolytic" });
    expect(technologyCheck(null, "ceramic").state).toBe("unknown");
  });
});

describe("values the description reader used to miss", () => {
  it("E for the ohm sign, on a resistor's line", () => {
    expect(parseDescription("RES 330E 5% 1/4W 1206")).toMatchObject({ kind: "resistor", resistance: 330, package: "1206", tolerance: 5 });
    expect(parseDescription("RES 6.8E 1% 1/10W 0603").resistance).toBeCloseTo(6.8, 9);
    expect(parseDescription("RES 4E7 5% 1206").resistance).toBeCloseTo(4.7, 9);
    // Not on a line that is not a resistor's, and not inside a part number.
    expect(parseDescription("CONNECTOR 10E").kind).toBeNull();
    expect(parseDescription("RES ZRJ-3EKF1002V 10K 0603").resistance).toBe(10000);
  });

  it("a value that starts at its decimal point, and no value out of a part number", () => {
    const d = parseDescription("MX-2-R050-J ,RES METAL FILM .050 OHM 2W 5% AXIAL");
    expect(d.kind).toBe("resistor");
    expect(d.resistance).toBeCloseTo(0.05, 9);
    expect(d.power).toBe(2);
    expect(parseDescription("MX-2-Q8 RES METAL AXIAL").kind).toBeNull();
  });

  it("a chip size after a full stop, a voltage in kV, a tantalum's size letter", () => {
    expect(parseDescription("MLCC.0603 150NF 16V X7R 10%")).toMatchObject({ kind: "capacitor", package: "0603", voltage: 16 });
    expect(parseDescription("RES 0.0603 OHM").package).toBeUndefined();
    expect(parseDescription("HV CERAMIC DISC 330PF 5KV")).toMatchObject({ kind: "capacitor", voltage: 5000 });
    expect(readRequested({ description: "TANTALUM 2.2UF 35V SIZE B" })).toMatchObject({ technology: "tantalum", voltage: 35, unread: [] });
    // A 50 V chip is never offered for a 5 kV disc.
    const disc = readRequested({ description: "HV CERAMIC DISC 330PF 5KV" });
    expect(judge(disc, readOffered(part("ZC-0805-330P", "mlcc", "330 pF 50 V X7R 0805 MLCC", { name: "0805", mount: "SMD" }, { capacitance: 330e-12, voltage: 50 }))).why).toEqual(["rated 50 V, under 5000 V"]);
  });

  it("a leaded resistor is not called a chip resistor", () => {
    expect(readRequested({ description: "METAL OXIDE RES 6.2K 3W" })).toMatchObject({ kind: "resistor", technology: null, label: "6.2 kΩ resistor" });
    expect(readRequested({ description: "RESISTOR 6.8K 0.5% 1/10W 0603" }).label).toBe("6.8 kΩ chip resistor, 0603");
  });
});

describe("the same rules for chip parts", () => {
  const mlcc = (mpn: string, v: number, volts: number, size: string, diel: string, tol = 10) => part(mpn, "mlcc", "", { name: size, mount: "SMD" }, { capacitance: v, voltage: volts, tolerance: tol }, { dielectric: diel });
  const nF220 = 220e-9;
  const r = readRequested({ description: "MLCC 0.22UF 50V X7R 0603 10%" });

  it("value, voltage, dielectric and chip size all have to hold", () => {
    expect(judge(r, readOffered(mlcc("A", nF220, 50, "0603", "X7R"))).verdict).toBe("fits");
    expect(judge(r, readOffered(mlcc("B", nF220, 100, "0603", "C0G", 5))).verdict).toBe("fits");
    expect(judge(r, readOffered(mlcc("C", nF220, 50, "0805", "X7R"))).why).toEqual(["0805 does not sit on 0603 lands"]);
    expect(judge(r, readOffered(mlcc("D", nF220, 25, "0603", "X7R"))).why).toEqual(["rated 25 V, under 50 V"]);
    expect(judge(r, readOffered(mlcc("E", nF220, 50, "0603", "Y5V"))).why).toEqual(["Y5V, not X7R"]);
    expect(judge(r, readOffered(mlcc("F", nF220, 50, "0603", "X7R", 20)))).toMatchObject({ verdict: "deviation", why: ["±20 % for ±10 %"] });
    expect(judge(r, readOffered(mlcc("G", 1e-6, 50, "0603", "X7R"))).verdict).toBe("excluded");
  });

  it("a resistor fits on value and chip size, and is never under the power asked", () => {
    const want = readRequested({ description: "RESISTOR 6.8K 0.5% 1/10W 0603" });
    expect(want).toMatchObject({ kind: "resistor", unread: [], tolerancePct: 0.5 });
    const res = (ohms: number, size: string, tol: number, w: number) => readOffered(part("R", "resistor-chip", "", { name: size, mount: "SMD" }, { resistance: ohms, tolerance: tol, power: w }));
    expect(judge(want, res(6.8e3, "0603", 0.5, 0.1)).verdict).toBe("fits");
    expect(judge(want, res(6.8e3, "0603", 1, 0.1))).toMatchObject({ verdict: "deviation", why: ["±1 % for ±0.5 %"] });
    expect(judge(want, res(6.8e3, "0603", 0.5, 0.0625)).why).toEqual(["rated 0.0625 W, under 0.1 W"]);
    expect(judge(want, res(6.8e3, "0805", 0.5, 0.1)).verdict).toBe("excluded");
    expect(judge(want, res(680, "0603", 0.5, 0.1)).why).toEqual(["680 Ω, not 6.8 kΩ"]);
    expect(judge(want, readOffered(part("C", "mlcc", "", { name: "0603", mount: "SMD" }, { capacitance: 1e-7 }))).why).toEqual(["a capacitor, not a resistor"]);
    // A zero-ohm link is replaced by a zero-ohm link only.
    const link = readRequested({ description: "RES 0R 0603" });
    expect(link).toMatchObject({ kind: "resistor", value: 0, label: "0 Ω chip resistor, 0603" });
    expect(judge(link, readOffered(part("L", "resistor-chip", "", { name: "0603", mount: "SMD" }, { resistance: 0 }))).verdict).toBe("fits");
    expect(judge(link, readOffered(part("M", "resistor-chip", "", { name: "0603", mount: "SMD" }, { resistance: 10 }))).why).toEqual(["10 Ω, not 0 Ω"]);
  });
});

describe("review of the RC-3 fix: what is not a drop-in is never called one", () => {
  const chipRes = (ohms: number, size: string, num: Record<string, number> = {}, description = "") => readOffered(part("ZR", "resistor-chip", description, { name: size, mount: "SMD" }, { resistance: ohms, ...num }));

  it("41: a thermistor, bead, array, LED or MOSFET line is not read as a plain resistor, and is never offered one", () => {
    const lines: [string, string | null, number][] = [
      ["NTC THERMISTOR 10K 0603 1%", null, 10e3],
      ["FERRITE BEAD 600 OHM 0603", null, 600],
      ["RES ARRAY 4X0603 10K 5%", null, 10e3],
      ["LED 0603 RED 2.2K", null, 2.2e3],
      ["MOSFET N-CH 60V 30A 0.01 OHM", "2512", 0.01],
    ];
    for (const [description, pkg, ohms] of lines) {
      const r = readRequested({ description, package: pkg });
      expect(r.judgeable, description).toBe(false);
      expect(r.otherKind, description).not.toBeNull();
      expect(fitClaim(r).mayFit, description).toBe(false);
      // A plain chip resistor of the very value and size it names is not a fit.
      const v = judge(r, chipRes(ohms, r.lands.chip ?? "0603", { tolerance: 1, power: 1, voltage: 100 }));
      expect(v.verdict, description).not.toBe("fits");
    }
    expect(fitClaim(readRequested({ description: "NTC THERMISTOR 10K 0603 1%" })).missing).toBe("the line is a thermistor, not a plain resistor");
    // A capacitor array against a single MLCC.
    const caps = readRequested({ description: "CAP ARRAY 100NF 4X0603 50V X7R" });
    expect(caps.judgeable).toBe(false);
    // On the offered side: an array filed as a chip resistor, a part filed under thermistors.
    const want = readRequested({ description: "RESISTOR 10K 5% 1/8W 1206" });
    expect(judge(want, readOffered({ categorySlug: "resistor-chip", description: "RES ARRAY 4 RES 10K OHM 1206" }))).toMatchObject({ verdict: "excluded", why: ["an array or network, not a resistor"] });
    expect(judge(want, readOffered({ categorySlug: "ptc-ntc", description: "10K 1206 5%", packageName: "1206", num: { resistance: 10e3 } })).verdict).toBe("excluded");
    // The matcher writes no plain resistor into a thermistor's line.
    const m = matchLine(scrubbed("NTC THERMISTOR 10K 0603 1%"), new Catalog([cp("ZR060310K", "resistor-chip", "0603", { resistance: 10e3, tolerance: 1 })]));
    expect(m.selected).toBeNull();
    expect(m.candidates).toEqual([]);
  });

  it("42: a rating or tolerance the line states that the part has no figure for is a deviation, not a fit", () => {
    expect(judge(readRequested({ description: "RES 10M 1206 1% 3KV" }), chipRes(10e6, "1206", { tolerance: 1 }))).toMatchObject({ verdict: "deviation", why: ["voltage rating not on file"] });
    expect(judge(readRequested({ description: "RES 10K 1W 1% 2512" }), chipRes(10e3, "2512", { tolerance: 1 }))).toMatchObject({ verdict: "deviation", why: ["power rating not on file"] });
    expect(judge(readRequested({ description: "RES 10K 0.1% 25PPM 0805" }), chipRes(10e3, "0805"))).toMatchObject({ verdict: "deviation", why: ["tolerance not on file"] });
    const mlcc = part("ZC", "mlcc", "", { name: "0603", mount: "SMD" }, { capacitance: 1e-7, voltage: 50 }, { dielectric: "X7R" });
    expect(judge(readRequested({ description: "CAP CER 100NF 50V X7R 0603 5%" }), readOffered(mlcc))).toMatchObject({ verdict: "deviation", why: ["tolerance not on file"] });
    // With the figures on file, all of them pass.
    expect(judge(readRequested({ description: "RES 10M 1206 1% 3KV" }), chipRes(10e6, "1206", { tolerance: 1, voltage: 3000 })).verdict).toBe("fits");
  });

  it("47: a non-polar electrolytic line is never offered a polarised one", () => {
    const board = { coppers: ["1×2 through-hole, 2.5 mm"], mounts: ["THT"] };
    const polar = part("ZE-10-50", "aluminium-cap", "10 µF 50 V ±20% radial electrolytic", { name: "Radial 5x11", mount: "THT", pitch: 2.5 }, { capacitance: 10e-6, voltage: 50, tolerance: 20 });
    const bipolar = part("ZE-10-50-NP", "aluminium-cap", "10 µF 50 V ±20% radial bi-polar electrolytic", { name: "Radial 5x11", mount: "THT", pitch: 2.5 }, { capacitance: 10e-6, voltage: 50, tolerance: 20 });
    for (const description of ["ELCO 10UF 50V NON POLAR", "ELCO 10UF 50V BP", "ELCO 10UF 50V N.P."]) {
      const r = readRequested({ description, board });
      expect(judge(r, readOffered(polar)), description).toMatchObject({ verdict: "excluded", why: ["polarised, the line asks for non-polar"] });
      expect(judge(r, readOffered(bipolar)).verdict, description).toBe("fits");
    }
    // A bipolar part for an ordinary line is engineering's call.
    expect(judge(readRequested({ description: "ELCO 10UF 50V", board }), readOffered(bipolar)).why).toEqual(["non-polar for polarised: another series — check its size"]);
  });

  it("48: an AC rating is never met by a DC one, and a mains safety class is checked", () => {
    const r = readRequested({ description: "CAP FILM X2 0.1UF 275VAC PITCH 15MM" });
    expect(r).toMatchObject({ voltage: null, voltageAc: 275, safety: ["X2"], technology: "film" });
    const lands = { name: "Radial P15", mount: "THT" as const, pitch: 15 };
    const dcFilm = part("ZF-100N-400", "film-cap", "100 nF 400 V ±10% polyester film capacitor", lands, { capacitance: 1e-7, voltage: 400, tolerance: 10 });
    expect(judge(r, readOffered(dcFilm))).toMatchObject({ verdict: "deviation", why: ["rated 400 V DC; an AC rating is not on file", "safety class X2 not on file"] });
    const x2 = part("ZF-100N-X2", "film-cap", "100 nF 310 VAC ±10% X2 film capacitor", lands, { capacitance: 1e-7, voltage: 310, tolerance: 10 });
    // The catalogue's 310 V is the part's AC figure, its words say so.
    expect(readOffered(x2)).toMatchObject({ voltage: null, voltageAc: 310 });
    expect(judge(r, readOffered(x2))).toMatchObject({ verdict: "fits", checked: ["100 nF", "310 V AC", "class X2", "film", "15 mm lead spacing"] });
    const x1 = part("ZF-100N-X1", "film-cap", "100 nF 310 VAC ±10% X1 film capacitor", lands, { capacitance: 1e-7, voltage: 310, tolerance: 10 });
    expect(judge(r, readOffered(x1)).verdict).toBe("fits");
    const y2 = readRequested({ description: "CAP FILM Y2 0.1UF 275VAC PITCH 15MM" });
    expect(judge(y2, readOffered(x2))).toMatchObject({ verdict: "excluded", why: ["class X2, not Y2"] });
    const low = part("ZF-100N-250", "film-cap", "100 nF 250 VAC ±10% X2 film capacitor", lands, { capacitance: 1e-7, tolerance: 10 });
    expect(judge(r, readOffered(low)).why).toEqual(["rated 250 V AC, under 275 V AC"]);
  });

  it("51: an asymmetric tolerance is read on both sides and compared side by side", () => {
    expect(parseDescription("CAP CER 10UF 16V Y5V +80 %, -20 % 0805")).toMatchObject({ tolerance: 80, tolerancePlus: 80, toleranceMinus: 20 });
    expect(parseDescription("CAP 10UF 16V +80/-20%")).toMatchObject({ tolerancePlus: 80, toleranceMinus: 20 });
    expect(parseDescription("ELCO 100UF 16V -10/+50%")).toMatchObject({ tolerancePlus: 50, toleranceMinus: 10 });
    const wide = readRequested({ description: "CAP CER 10UF 16V Y5V +80 %, -20 % 0805" });
    const y5v = (tol: Record<string, number>, description = "") => readOffered(part("ZY", "mlcc", description, { name: "0805", mount: "SMD" }, { capacitance: 10e-6, voltage: 16, ...tol }, { dielectric: "Y5V" }));
    expect(judge(wide, y5v({ tolerance: 20 })).verdict).toBe("fits");
    expect(judge(wide, y5v({ capacitance: 2.2e-6 })).why).toEqual(["2.2 µF, not 10 µF"]);
    const tight = readRequested({ description: "CAP CER 10UF 16V Y5V 20% 0805" });
    expect(judge(tight, y5v({}, "10 µF 16 V Y5V +80/-20% 0805")).why).toEqual(["+80/−20 % for ±20 %"]);
  });

  it("52: X8R and X7R are not the same dielectric, nor X7S and X6S", () => {
    const mlcc = (diel: string) => readOffered(part("ZC", "mlcc", "", { name: "0603", mount: "SMD" }, { capacitance: 1e-7, voltage: 50, tolerance: 10 }, { dielectric: diel }));
    expect(judge(readRequested({ description: "CAP CER 100NF 50V X8R 0603" }), mlcc("X7R")).why).toEqual(["X7R, not X8R"]);
    expect(judge(readRequested({ description: "CAP CER 100NF 50V X7S 0603" }), mlcc("X6S")).why).toEqual(["X6S, not X7S"]);
    expect(judge(readRequested({ description: "CAP CER 100NF 50V X5R 0603" }), mlcc("X7R")).verdict).toBe("fits");
    expect(judge(readRequested({ description: "CAP CER 100NF 50V X7R 0603" }), mlcc("C0G")).verdict).toBe("fits");
    expect([dielectricCovers("X8R", "X8R"), dielectricCovers("X8R", "C0G"), dielectricCovers("X5R", "X6S"), dielectricCovers("X7R", "ZZZ")]).toEqual([true, false, false, null]);
  });

  it("53: a tantalum asked for by its inch size sits on its moulded case's lands, and the other way round", () => {
    const caseA = part("ZT-22-10", "tantalum-cap", "22 µF 10 V ±10% tantalum", { name: "Case A (3216)", mount: "SMD" }, { capacitance: 22e-6, voltage: 10, tolerance: 10 });
    expect(judge(readRequested({ description: "CAP TANT 22UF 10V 1206" }), readOffered(caseA))).toMatchObject({ verdict: "fits", checked: ["22 µF", "10 V", "tantalum", "1206"] });
    const inch = part("ZT-22-10-I", "tantalum-cap", "22 µF 10 V ±10% tantalum", { name: "1206", mount: "SMD" }, { capacitance: 22e-6, voltage: 10, tolerance: 10 });
    expect(judge(readRequested({ description: "CAP TANT 22UF 10V CASE A" }), readOffered(inch)).verdict).toBe("fits");
    // Case B is not an 1206.
    expect(judge(readRequested({ description: "CAP TANT 22UF 10V CASE B" }), readOffered(inch)).why).toEqual(["1206 does not sit on case 3528 lands"]);
  });

  it("54: a size letter on an aluminium can is not a moulded case", () => {
    const can = readRequested({ description: "ALUM ELECT CAP SMD 100UF 35V SIZE D" });
    expect(can.lands).toMatchObject({ body: null, mount: "SMD" });
    expect(fitClaim(can).mayFit).toBe(false);
    expect(readRequested({ description: "TANTALUM 100UF 35V SIZE D" }).lands.body).toBe("7343");
    // A moulded polymer case D does not pass for the can's lands.
    const polymerD = part("ZP-D", "polymer-cap", "100 µF 35 V polymer tantalum", { name: "Case D (7343)", mount: "SMD" }, { capacitance: 100e-6, voltage: 35, tolerance: 20 });
    expect(judge(can, readOffered(polymerD)).verdict).not.toBe("fits");
  });

  it("55: the high-voltage chip sizes are read like the common ones", () => {
    for (const { inch } of CHIP_CODES) expect(chipCodeOf(`CAP ${inch} X7R`), inch).toBe(inch);
    const r = readRequested({ description: "CAP CER 1NF 3KV X7R 1808" });
    expect(r).toMatchObject({ unread: [], landsFrom: "bom" });
    expect(r.lands.chip).toBe("1808");
    const hv = part("ZC-1808", "mlcc", "", { name: "1808", mount: "SMD" }, { capacitance: 1e-9, voltage: 3000, tolerance: 10 }, { dielectric: "X7R" });
    expect(judge(r, readOffered(hv)).verdict).toBe("fits");
    expect(parseDescription("CAP 2.2NF 2KV 2220 X7R").package).toBe("2220");
  });

  it("56: an IPC-7351 land name is read as the metric size it is", () => {
    expect(chipCodeOf("CAPC0603X33N")).toBe("0201");
    expect(chipCodeOf("RESC1608X55N")).toBe("0603");
    expect(chipCodeOf("R_0603_1608Metric")).toBe("0603");
    expect(chipCodeOf("2012 metric")).toBe("0805");
    expect(parseDescription("RES 10K 1% RESC0603X30N").package).toBe("0201");
    const r = readRequested({ description: "CAP CER 100NF 16V X7R", board: { coppers: [null], footprints: ["CAPC0603X33N"], mounts: ["SMD"] } });
    expect(r.lands.chip).toBe("0201");
    const inch0603 = part("ZC", "mlcc", "", { name: "0603", mount: "SMD" }, { capacitance: 1e-7, voltage: 16, tolerance: 10 }, { dielectric: "X7R" });
    expect(judge(r, readOffered(inch0603)).why).toEqual(["0603 does not sit on 0201 lands"]);
  });

  it("57: a distributor's chip resistor gets its class from its chip size, as a line does", () => {
    const want = readRequested({ description: "RES 10K 1% 0603" });
    for (const description of ["RES SMD 10K OHM 1% 1/10W 0603", "RES 10K OHM 1% 1/10W 0603"]) expect(judge(want, readOffered({ description })), description).toMatchObject({ verdict: "fits" });
  });

  it("58: a distributor's polymer tantalum or aluminium is a polymer", () => {
    expect(readOffered({ description: "CAP TANT POLY 100UF 6.3V 1206" }).technology).toBe("polymer");
    expect(readOffered({ description: "CAP ALUM POLY 100UF 20% 25V T/H" }).technology).toBe("polymer");
    expect(readOffered({ description: "CAP FILM 0.1UF 10% 63VDC RADIAL" }).technology).toBe("film");
    expect(judge(readRequested({ description: "CAP TANT 100UF 6.3V 1206" }), readOffered({ description: "CAP TANT POLY 100UF 6.3V 1206" })).verdict).toBe("deviation");
  });

  it("61: a ceramic line that names no dielectric has nothing said to fit it", () => {
    const r = readRequested({ description: "CAP CER 100NF 50V 0603" });
    expect(fitClaim(r)).toEqual({ mayFit: false, missing: "dielectric not given" });
    const y5v = part("ZY", "mlcc", "", { name: "0603", mount: "SMD" }, { capacitance: 1e-7, voltage: 50, tolerance: 80 }, { dielectric: "Y5V" });
    expect(judge(r, readOffered(y5v))).toMatchObject({ verdict: "deviation", why: ["±80 %, wider than the usual ±10 %", "the BoM gives no dielectric"] });
  });

  it("45: a part number cut before its value names a series, not a part; a packing ending leaves the part the same", () => {
    expect(["", "TR", "R", "PBF", "TRLPBF", "T1G", "7F", "NOPB"].map(isOrderingTail)).toEqual([true, true, true, true, true, true, true, true]);
    expect(["10KL", "1KL", "104", "L", "CT", "PWR"].map(isOrderingTail)).toEqual([false, false, false, false, false, false]);
    const catalog = new Catalog([
      cp("ZR0603D-076K8L", "resistor-chip", "0603", { resistance: 6.8e3, tolerance: 0.5, power: 0.1 }),
      cp("ZR0603D-07680RL", "resistor-chip", "0603", { resistance: 680, tolerance: 0.5, power: 0.1 }),
      cp("ZQ7731STRLPBF", "mosfet", "D2PAK", {}),
    ]);
    // The 680 Ω member is not proposed for a 6.8 kΩ line; the 6.8 kΩ one is a suggestion, never chosen.
    const series = matchLine(scrubbed("RESISTOR 6.8K 0.5% 1/10W 0603", { mpn: "ZR0603D-07", rawMpn: "ZR0603D-07" }), catalog);
    expect(series.candidates.map((c) => c.partId)).not.toContain("ZR0603D-07680RL");
    expect(series.candidates.find((c) => c.partId === "ZR0603D-076K8L")!.confidence).toBeLessThan(AUTO_SELECT);
    expect(series.selected).toBeNull();
    // The base number of a part sold with a reel and lead-free ending is the part.
    const packed = matchLine(scrubbed("N-CH MOSFET 40V D2PAK", { mpn: "ZQ7731S", rawMpn: "ZQ7731S" }), catalog);
    expect(packed.selected).toMatchObject({ partId: "ZQ7731STRLPBF", method: "FUZZY" });
  });
});

describe("the knowledge behind it", () => {
  it("is versioned, and no class lets a ceramic stand in for an electrolytic", () => {
    expect(SUBSTITUTION_VERSION).toBeGreaterThanOrEqual(2);
    for (const key of ["aluminium", "polymer", "tantalum", "supercap"]) expect(technologyClass(key)!.withApproval.map((a) => a.key)).not.toContain("ceramic");
    for (const t of TECHNOLOGY_CLASSES) for (const a of t.withApproval) expect(technologyClass(a.key)?.kind).toBe(t.kind);
    expect(REQUIRED_TO_FIT.capacitor).toEqual(["value", "voltage", "technology", "lands"]);
    // No inch code is another one's metric code, so a bare code reads one way only — but for 0402 and 0603, which a
    // bare code always reads as inch.
    const inch = new Set(CHIP_CODES.map((c) => c.inch));
    expect(CHIP_CODES.filter((c) => inch.has(c.metric)).map((c) => c.metric).sort()).toEqual(["0402", "0603"]);
  });

  it("writes values the way a buyer does", () => {
    expect([valueLabel("capacitor", 1000e-6), valueLabel("capacitor", 22e-12), valueLabel("capacitor", 100e-9), valueLabel("resistor", 4700), valueLabel("resistor", 0.01), valueLabel("inductor", 10e-6)]).toEqual(["1000 µF", "22 pF", "100 nF", "4.7 kΩ", "10 mΩ", "10 µH"]);
  });
});
