import { describe, expect, it } from "vitest";
import { lineDesignators, lineSide } from "@/lib/board/line-focus";

// A made-up board: two resistors on line A (top), a connector on line B (bottom), a capacitor on line C on both sides.
const parts = [
  { refDes: "R1", lineId: "A", side: "TOP" as const },
  { refDes: "J1", lineId: "B", side: "BOTTOM" as const },
  { refDes: "R2", lineId: "A", side: "TOP" as const },
  { refDes: "C1", lineId: "C", side: "BOTTOM" as const },
  { refDes: "C2", lineId: "C", side: "TOP" as const },
  { refDes: "FID1", lineId: null, side: "TOP" as const },
];

describe("one BoM line picked out on the board (Components step, Phase 88)", () => {
  it("names the line's placed designators, in the order a person counts them", () => {
    expect(lineDesignators(parts, "A")).toEqual(["R1", "R2"]);
    // Board order is not counting order: R2 before R10, R13 before R14, so the header reads as one run.
    const spread = ["R14", "R10", "R13", "R2", "R12"].map((refDes) => ({ refDes, lineId: "D", side: "TOP" as const }));
    expect(lineDesignators(spread, "D")).toEqual(["R2", "R10", "R12", "R13", "R14"]);
    expect(lineDesignators(parts, "C")).toEqual(["C1", "C2"]);
    // A line with nothing placed, and no line at all: nothing to pick out. Marks with no line are never picked.
    expect(lineDesignators(parts, "Z")).toEqual([]);
    expect(lineDesignators(parts, null)).toEqual([]);
  });

  it("turns the board to the bottom only when every part of the line is there", () => {
    expect(lineSide(parts, "B")).toBe("BOTTOM");
    expect(lineSide(parts, "A")).toBe("TOP");
    expect(lineSide(parts, "C")).toBe("TOP");
    expect(lineSide(parts, "Z")).toBeNull();
    expect(lineSide(parts, undefined)).toBeNull();
  });
});
