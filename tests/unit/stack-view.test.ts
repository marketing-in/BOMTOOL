import { describe, expect, it } from "vitest";
import { stackGap, stackScale } from "@/lib/board/stack-view";

describe("the layer view's spacing", () => {
  it("draws boards up to 100 mm as before", () => {
    expect(stackScale(100, 80)).toBe(1);
    expect(stackScale(30, 20)).toBe(1);
    expect(stackGap(0, 100, 80)).toBeCloseTo(1.5);
    expect(stackGap(0.4, 100, 80)).toBeCloseTo(6.7);
    expect(stackGap(1, 60, 100)).toBeCloseTo(14.5);
  });

  it("pulls a large board's sheets apart in step with its long side, whichever way it lies", () => {
    expect(stackScale(275, 165)).toBeCloseTo(2.75);
    expect(stackScale(165, 275)).toBeCloseTo(2.75);
    expect(stackGap(0.4, 275, 165)).toBeCloseTo(6.7 * 2.75);
    // The same share of the board's length on a small and a large board.
    expect(stackGap(0.4, 300, 180) / 300).toBeCloseTo(stackGap(0.4, 100, 60) / 100);
  });

  it("keeps the slider inside its ends and survives a board with no size", () => {
    expect(stackGap(-1, 100, 100)).toBeCloseTo(1.5);
    expect(stackGap(5, 100, 100)).toBeCloseTo(14.5);
    expect(stackScale(Number.NaN, 0)).toBe(1);
    expect(stackGap(0.4, 0, 0)).toBeCloseTo(6.7);
  });
});
