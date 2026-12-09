import { describe, expect, it } from "vitest";
import { callKey, matchFootprints, waiveRefs } from "@/lib/board/footprint-match";
import { findMismatches } from "@/lib/bom/mismatch";

/**
 * A made-up board: two resistors in the BoM and on the board, one diode land on the board the BoM does not list.
 * (A test point or a fiducial would not do: it needs no BoM line, so it is no mismatch to waive — Phase 85.)
 */
const lines = [{ id: "l1", lineNo: 1, refDes: "R1, R2", pkg: "0603", mpn: "RES-10K-0603", dnp: false }];
const placements = [
  { refDes: "R1", footprint: "R_0603", x: 1, y: 1, side: "TOP" },
  { refDes: "R2", footprint: "R_0603", x: 3, y: 1, side: "TOP" },
  { refDes: "D7", footprint: "D_SOD-123", x: 9, y: 9, side: "TOP" },
];

describe("not a problem", () => {
  it("keys a call the way the Validation page keys its flag", () => {
    expect(callKey({ ref: "D7", status: "not-in-bom" })).toBe("placement:D7");
    expect(callKey({ ref: "R9", status: "not-on-board" })).toBe("placement:R9");
    expect(callKey({ ref: "U3", status: "mismatch" })).toBe("footprint:U3");
    expect(callKey({ ref: "U3", status: "check" })).toBe("footprint:U3");
    expect(callKey({ ref: "R1", status: "match" })).toBeNull();
  });

  it("takes a waived pad out of the counts and the level, and keeps it listed", () => {
    const m = matchFootprints(lines, placements);
    expect(m.level).toBe("red");
    expect(m.counts["not-in-bom"]).toBe(1);
    const w = waiveRefs(m, new Map([["placement:D7", "left empty on purpose"]]));
    expect(w.level).toBe("green");
    expect(w.counts["not-in-bom"]).toBe(0);
    expect(w.waived).toBe(1);
    expect(w.total).toBe(3);
    expect(w.refs.find((r) => r.ref === "D7")).toMatchObject({ status: "not-in-bom", waived: "left empty on purpose" });
    expect(w.summary).toContain("1 marked not a problem");
  });

  it("changes nothing without calls, or with calls on other designators", () => {
    const m = matchFootprints(lines, placements);
    expect(waiveRefs(m, new Map())).toBe(m);
    expect(waiveRefs(m, new Map([["placement:D99", null]])).level).toBe("red");
  });

  it("lists waived mismatches apart, the BoM's own issues included", () => {
    const m = waiveRefs(matchFootprints(lines, placements), new Map([["placement:D7", "not fitted"]]));
    const mm = findMismatches(m, [{ lineNo: 1, refDes: "R1, R2", qtyPerBoard: 3, mpn: "RES-10K-0603", dnp: false, issues: ["QTY_REFDES_MISMATCH"] }], new Map([["part:1-QTY_REFDES_MISMATCH", "two on the panel's coupon"]]));
    expect(mm.total).toBe(0);
    expect(mm.level).toBe("green");
    expect(mm.waived.map((w) => [w.ref ?? w.lineNo, w.group, w.waived])).toEqual([
      ["D7", "On the board, not in the BoM", "not fitted"],
      [1, "Quantity does not match designators", "two on the panel's coupon"],
    ]);
  });

  it("gives every board mismatch its call key and whether it has a place to show", () => {
    const mm = findMismatches(matchFootprints(lines, placements), []);
    const item = mm.groups.find((g) => g.key === "not-in-bom")!.items[0];
    expect(item).toMatchObject({ ref: "D7", key: "placement:D7", at: true });
  });
});
