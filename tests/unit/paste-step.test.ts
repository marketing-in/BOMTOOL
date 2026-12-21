import { describe, expect, it } from "vitest";
import { estimatePaste } from "@/lib/feasibility/paste";
import { mg, n0 } from "@/components/feasibility/format";
import { pasteForStep } from "@/components/feasibility/paste-step";

// A made-up board: both sides printed, the top measured off its paste layer, the bottom off its mask openings.
const est = estimatePaste([], {
  paste: { top: { apertures: 1200, areaMm2: 400, source: "paste-layer" }, bottom: { apertures: 80, areaMm2: 30, source: "mask-openings" } },
  holes: null,
} as never);

describe("the paste on the steps of the process route", () => {
  it("gives a printing step its own side's paste, as the paste section shows it", () => {
    const top = est.sides.find((s) => s.side === "TOP")!;
    const p = pasteForStep("print-top", est)!;
    expect(p.short).toBe(mg(top.grams));
    expect(Object.fromEntries(p.facts)).toMatchObject({ "Paste a board": mg(top.grams), Alloy: est.alloy, Stencil: `${top.stencilUm} µm`, Apertures: n0(1200) });
    expect(p.note).toBe("measured from the Gerber paste layer");
    expect(Object.fromEntries(pasteForStep("print-bottom", est)!.facts).Apertures).toBe("80");
  });
  it("gives the inspection the deposits it measures", () => {
    expect(pasteForStep("spi-top", est)!.short).toBe(`${n0(1200)} deposits`);
  });
  it("says nothing on other steps, on a side with no paste, or with no estimate", () => {
    expect(pasteForStep("place-top", est)).toBeNull();
    expect(pasteForStep("print-top", { ...est, sides: [] })).toBeNull();
    expect(pasteForStep("print-top", null)).toBeNull();
  });
  it("says when the figure is of the placed parts only, and not when it was measured", () => {
    const worked = { ...est, sides: est.sides.map((s) => ({ ...s, source: "packages" as const })) };
    expect(pasteForStep("print-top", worked, true)!.note).toContain("placed parts only");
    expect(pasteForStep("print-top", est, true)!.note).not.toContain("placed parts only");
  });
});
