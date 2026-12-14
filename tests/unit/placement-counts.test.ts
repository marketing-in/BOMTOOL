import { describe, expect, it } from "vitest";
import { PLACEMENT_TERMS, bomPlaced, marksByKind, placedLevel, placedText, placementBreakdown, termCount, type PlacementTerm } from "@/lib/board/placement-counts";

/**
 * Phase 87, P2·10: one board showed four "placements" — every row of its list, the surface-mount parts, the parts on
 * each side, and the footprint check's sum — and names it prints that nothing places. Each now has one term. Every
 * board, line and designator here is made up.
 */

describe("each placement count has one term, defined once", () => {
  it("names and defines every term, each label its own", () => {
    const terms = Object.keys(PLACEMENT_TERMS) as PlacementTerm[];
    expect(terms).toEqual(expect.arrayContaining(["placements", "smt", "withLine", "printedOnly", "bomPlaced"]));
    for (const t of terms) {
      const x = PLACEMENT_TERMS[t];
      expect(x.label.length).toBeGreaterThan(0);
      expect(x.means.length).toBeGreaterThan(20);
      expect(x.many).not.toBe(x.one);
    }
    expect(new Set(terms.map((t) => PLACEMENT_TERMS[t].label)).size).toBe(terms.length);
    // Only the total is called plain "placements": the surface-mount parts never are.
    expect(terms.filter((t) => PLACEMENT_TERMS[t].many === "placements")).toEqual(["placements"]);
  });

  it("says a count in its term", () => {
    expect(termCount("placements", 713)).toBe("713 placements");
    expect(termCount("smt", 535)).toBe("535 SMT placements");
    expect(termCount("smt", 1)).toBe("1 SMT placement");
    expect(termCount("printedOnly", 42)).toBe("42 printed names without a placement");
    expect(termCount("printedOnly", 1)).toBe("1 printed name without a placement");
    expect(termCount("parts", 1500)).toBe("1,500 parts placed");
  });
});

describe("the placements of a board, each in one bucket", () => {
  const P = (side: "TOP" | "BOTTOM", o: { dnp?: boolean; mark?: "fiducial" | "test-point" | "pad" } = {}) => ({ side, dnp: o.dnp ?? !!o.mark, ...(o.mark ? { mark: o.mark } : {}) });
  const board = [
    ...Array.from({ length: 5 }, () => P("TOP")),
    ...Array.from({ length: 3 }, () => P("BOTTOM")),
    P("BOTTOM", { dnp: true }),
    ...Array.from({ length: 4 }, () => P("TOP", { mark: "test-point" })),
    P("BOTTOM", { mark: "pad" }),
    P("TOP", { mark: "fiducial" }),
  ];

  it("adds parts on each side, do-not-populate and marks up to the placements", () => {
    const b = placementBreakdown(board);
    expect(b).toMatchObject({ total: 15, top: 5, bottom: 3, dnp: 1 });
    expect(b.marks).toEqual({ fiducial: 1, "test-point": 4, pad: 1, total: 6 });
    expect(b.top + b.bottom + b.dnp + b.marks.total).toBe(b.total);
  });

  it("says the marks by kind, each with its own count — never one count under every kind's name", () => {
    // The footprint check's sum once read "47 test points, bare pads and holes" where the 3D view said
    // "46 test points · 1 bare pad": the same placements, one count under two names.
    expect(marksByKind({ "test-point": 46, pad: 1 })).toBe("46 test points · 1 bare pad or hole");
    expect(marksByKind({ fiducial: 3, "test-point": 0, pad: 2 }, " + ")).toBe("3 fiducials + 2 bare pads and holes");
    expect(marksByKind({})).toBe("");
  });
});

describe("BoM designators placed: what the joints, pins and paste rest on", () => {
  const lines = [
    { refDes: "R1-R4, R7", dnp: false },
    { refDes: "C1 C2", dnp: false },
    { refDes: "R5, R6", dnp: true },
    // On a do-not-populate line and on a fitted one: fitted.
    { refDes: "C2", dnp: true },
    { refDes: "U1 - see drawing", dnp: false },
    { refDes: null, dnp: false },
  ];

  it("counts the fitted lines' designators a placement gives, in any case", () => {
    const c = bomPlaced(lines, ["r1", "R2", "R3", "C1", "U1", "R5", "TP9"]);
    // R1–R4, R7, C1, C2, U1: eight fitted designators; R4, R7 and C2 have no placement.
    expect(c).toMatchObject({ designators: 8, placed: 5, notPlaced: 3 });
    expect(c.share).toBeCloseTo(5 / 8, 9);
    expect(placedText(c)).toBe("5 of 8 BoM designators placed");
  });

  it("is whole with every designator placed, and with a BoM that lists none", () => {
    expect(bomPlaced([{ refDes: "R1, R2", dnp: false }], ["R1", "R2", "FID1"])).toMatchObject({ designators: 2, placed: 2, notPlaced: 0, share: 1 });
    expect(bomPlaced([{ refDes: null, dnp: false }], ["R1"])).toMatchObject({ designators: 0, placed: 0, notPlaced: 0, share: 1 });
  });

  it("colours the footing: all placed green, nearly all amber, many missing red", () => {
    expect(placedLevel({ share: 1 })).toBe("green");
    expect(placedLevel({ share: 0.9 })).toBe("amber");
    expect(placedLevel({ share: 0.85 })).toBe("amber");
    expect(placedLevel({ share: 0.77 })).toBe("red");
    expect(placedLevel({ share: 0 })).toBe("red");
  });
});
