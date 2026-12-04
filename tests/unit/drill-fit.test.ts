import { describe, expect, it } from "vitest";
import { fitDrillToCopper, readDrillAs, readingWords, shareOnPads } from "@/lib/board/drill-fit";
import { normaliseBoardSet } from "@/lib/board/normalise";

// A made-up board: pads flashed on the copper at these places (mm), and a drill file for them written the way an old
// CAM export writes it — no header, inches in 3.3 digits with trailing zeros left out, from another origin.
const pads: { x: number; y: number }[] = [];
for (let i = 0; i < 12; i++) pads.push({ x: 120 + i * 2.54, y: 80 }, { x: 120 + i * 2.54, y: 87.62 });
for (let i = 0; i < 9; i++) pads.push({ x: 130 + i * 11.3, y: 110 + ((i * 7) % 5) * 3.1 });
pads.push({ x: 101.6, y: 76.2 }, { x: 228.6, y: 76.2 }, { x: 101.6, y: 152.4 }, { x: 228.6, y: 152.4 });

/** Inches from a drill origin 50.8 mm right of and 25.4 mm above the artwork's, as 3.3 digits, trailing zeros dropped. */
const coord = (mm: number) => {
  const neg = mm < 0;
  const digits = Math.round(Math.abs(mm / 25.4) * 1000).toString().padStart(6, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + (digits || "0");
};
const drill = ["%", "T1C.032F197S55", ...pads.slice(0, 33).map((p) => `X${coord(p.x - 50.8)}Y${coord(p.y - 25.4)}`), "T2C.125", ...pads.slice(33).map((p) => `X${coord(p.x - 50.8)}Y${coord(p.y - 25.4)}`), "M30", ""].join("\n");

describe("a drill file read the way its holes fit the copper", () => {
  it("the usual default puts no hole on a pad", () => {
    const usual = readDrillAs(drill, { unit: "in", int: 2, dec: 4, zeros: "leading" })!;
    expect(usual).toHaveLength(pads.length);
    expect(shareOnPads(usual, pads)).toBe(0);
  });

  it("finds the format and the origin under which every hole stands on a pad", () => {
    const fit = fitDrillToCopper(drill, pads)!;
    expect(fit.reading).toEqual({ unit: "in", int: 3, dec: 3, zeros: "leading" });
    expect(fit.share).toBe(1);
    expect(fit.dx).toBeCloseTo(50.8, 1);
    expect(fit.dy).toBeCloseTo(25.4, 1);
    expect(shareOnPads(fit.holes, pads)).toBe(1);
    expect(fit.holes[0].d).toBeCloseTo(0.813, 3);
    expect(readingWords(fit.reading)).toBe("inches, 3.3 digits, trailing zeros left out");
  });

  it("digits beyond the format are more of the fraction", () => {
    const [h] = readDrillAs("T1C.02\nX0059925Y00202\n", { unit: "in", int: 3, dec: 3, zeros: "leading" })!;
    expect(h.x).toBeCloseTo(5.9925 * 25.4, 3);
    expect(h.y).toBeCloseTo(2.02 * 25.4, 3);
  });

  it("says nothing when no reading fits, and leaves routed files alone", () => {
    expect(fitDrillToCopper(drill, pads.map((p) => ({ x: p.x * 1.37 + 3, y: p.y * 0.61 })))).toBeNull();
    expect(fitDrillToCopper(`T1C.032\nX001Y001G85X002Y001\n${drill}`, pads)).toBeNull();
  });

  it("the uploaded set comes out with the holes under the pads, and a note that says how", () => {
    const flash = (v: number) => Math.round(v * 1000);
    const copper = ["%FSLAX33Y33*%", "%MOMM*%", "%ADD10C,1.6*%", "D10*", ...pads.map((p) => `X${flash(p.x)}Y${flash(p.y)}D03*`), "M02*", ""].join("\n");
    const set = normaliseBoardSet([
      { name: "art001.pho", text: copper },
      { name: "art002.pho", text: copper },
      { name: "drl001.drl", text: drill },
    ]);
    expect(set.notes.join(" ")).toMatch(/drl001\.drl: the drill file says nothing of its number format; read as inches, 3\.3 digits/);
    const fixed = set.gerbers.find((f) => f.name === "drl001.drl")!.text;
    expect(fixed).toContain("METRIC");
    expect(fixed).toContain("X120.0000Y80.0000");
  });
});
