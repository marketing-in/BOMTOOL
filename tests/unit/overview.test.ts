import { describe, expect, it } from "vitest";
import { overviewOpen, warningStep } from "@/lib/bom/overview";

describe("what is still open, for the overview (step 8, Phase 88)", () => {
  const settled = { firm: true, level: "green" as const, why: null };

  it("sends each build warning to the step that settles it", () => {
    expect(warningStep("No PCB fabricator on file — add one, or type in a fab's quote.")).toBe("board");
    expect(warningStep("BOX-1 has no price yet — refresh its offers or choose another box.")).toBe("estimate");
    expect(warningStep("3 lines have no price yet — match them or search the distributors.")).toBe("parts");
    expect(warningStep("2 blocked lots on this BoM — see the Components step before kitting.")).toBe("parts");
  });

  it("gathers the steps that are not done, the warnings and why the price is not a quote — red first, then in step order", () => {
    const open = overviewOpen({
      steps: [
        { key: "bom", state: { state: "done", note: "16 lines, all matched" } },
        { key: "gerbers", state: { state: "todo", note: "No Gerbers yet" } },
        { key: "footprint", state: { state: "attention", note: "Footprint: 2 of 30 do not match" } },
        { key: "lines", state: null },
        { key: "board", state: { state: "todo", note: "Cheapest fab that fits, until one is chosen" } },
      ],
      red: ["footprint"],
      warnings: ["3 lines have no price yet — match them or search the distributors."],
      estimate: { firm: false, level: "amber", why: "3 lines unpriced · no fab quote yet" },
    });
    expect(open.map((o) => `${o.level} ${o.step}`)).toEqual(["red footprint", "amber gerbers", "amber board", "amber parts", "amber estimate"]);
    expect(open[0].text).toBe("Footprint: 2 of 30 do not match");
    expect(open.at(-1)?.text).toBe("Not a quote yet: 3 lines unpriced · no fab quote yet");
  });

  it("is empty when every step is settled and the price is firm", () => {
    expect(overviewOpen({ steps: [{ key: "bom", state: { state: "done", note: "ok" } }, { key: "lines", state: null }], warnings: [], estimate: settled })).toEqual([]);
  });

  it("makes the price's point red when its confidence is red", () => {
    expect(overviewOpen({ steps: [], warnings: [], estimate: { firm: false, level: "red", why: "no bare board price" } })).toEqual([{ level: "red", text: "Not a quote yet: no bare board price", step: "estimate" }]);
  });
});
