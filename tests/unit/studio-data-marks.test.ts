import { describe, expect, it } from "vitest";
import { forStudio } from "@/lib/board/studio-data";
import { notFittedCounts } from "@/lib/board/placement-class";
import type { ViewerData, ViewerPart } from "@/components/viewer/types";

// A made-up board: one do-not-populate resistor, two fiducials, one test point and one fitted capacitor.
const part = (refDes: string, over: Partial<ViewerPart> = {}) => ({ refDes, x: 0, y: 0, rotation: 0, side: "TOP", body: { kind: "chip", length: 1, width: 0.5, height: 0.4 }, pkg: null, value: null, mpn: null, dnp: false, ...over }) as unknown as ViewerPart;
const data = { parts: [part("R9", { dnp: true }), part("FID1", { dnp: true, mark: "fiducial" }), part("FID2", { dnp: true, mark: "fiducial" }), part("TP1", { dnp: true, mark: "test-point" }), part("C1")], board: { layers: [] } } as unknown as ViewerData;

describe("the board picture on step 3 keeps what each mark is (Phase 85)", () => {
  it("counts do-not-populate parts and marks apart after the data is slimmed for the 3D board", () => {
    const slim = forStudio(data);
    expect(notFittedCounts(slim.parts)).toEqual({ dnp: 1, marks: { fiducial: 2, "test-point": 1, pad: 0, total: 3 } });
  });
});
