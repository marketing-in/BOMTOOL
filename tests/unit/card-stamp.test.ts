import { describe, expect, it } from "vitest";
import { stampDiff, stampOf, type StampParts } from "@/lib/bom/card-stamp";

const base: StampParts = { code: "build-1", revision: "r", lines: "l1", placements: "p1", calls: "", quotes: "", board: "b1" };

describe("the stamp a card's kept progress is held under (Phase 85, D-35)", () => {
  it("is the same for the same inputs and differs when any one input does", () => {
    expect(stampOf(base)).toBe(stampOf({ ...base }));
    for (const k of Object.keys(base) as (keyof StampParts)[]) {
      const changed = stampOf({ ...base, [k]: `${base[k]}x` });
      expect(changed, k).not.toBe(stampOf(base));
      expect(stampDiff(stampOf(base), changed)).toEqual([k]);
    }
  });

  it("never lets two different inputs swap places and read the same", () => {
    // A BoM with lines and no placements is not one with placements and no lines.
    expect(stampOf({ ...base, lines: "x", placements: "" })).not.toBe(stampOf({ ...base, lines: "", placements: "x" }));
    expect(stampOf({ ...base, calls: "x", quotes: "" })).not.toBe(stampOf({ ...base, calls: "", quotes: "x" }));
  });

  it("changes with the version of the app, so a new rule is never answered with an old answer", () => {
    expect(stampDiff(stampOf(base), stampOf({ ...base, code: "build-2" }))).toEqual(["code"]);
  });
});
