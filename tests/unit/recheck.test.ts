import { describe, expect, it } from "vitest";
import { checksStamp, staleChecks, type ReadLine, type SavedLine } from "@/lib/bom/recheck";

const saved = (lineNo: number, over: Partial<SavedLine> = {}): SavedLine => ({ id: `l${lineNo}`, lineNo, rawMpn: `HOUSE-${lineNo}`, rawManufacturer: "Maker A", rawDescription: "RES 10K OHM 1% 0805", rawPackage: "0805", refDes: "R1, R2", qtyPerBoard: 2, dnp: false, issues: [], ...over });
const read = (lineNo: number, over: Partial<ReadLine> = {}): ReadLine => ({ lineNo, rawMpn: `HOUSE-${lineNo}`, rawManufacturer: "Maker A", description: "RES 10K OHM 1% 0805", package: "0805", refDes: "R1, R2", qty: 2, dnp: false, issues: [], ...over });

describe("a saved BoM's checks against today's reading of the same file", () => {
  it("replaces the checks of a line the tool now reads differently", () => {
    // The maker was unknown the day the BoM was saved; today it is known.
    const out = staleChecks([saved(1, { issues: ["UNKNOWN_MANUFACTURER"] }), saved(2, { issues: ["MISSING_MPN"] })], [read(1), read(2, { issues: ["MISSING_MPN"] })]);
    expect(out).toEqual([{ id: "l1", lineNo: 1, issues: [] }]);
    // A check the tool has learned since is added the same way.
    expect(staleChecks([saved(3)], [read(3, { issues: ["PACKAGE_CONFLICT: SOT-223 on a TO-263 name"] })])).toEqual([{ id: "l3", lineNo: 3, issues: ["PACKAGE_CONFLICT: SOT-223 on a TO-263 name"] }]);
  });

  it("leaves alone a line somebody changed in the app, and lines the file never had", () => {
    // Designators were split off this line in the app: its checks are no longer the file's to say.
    expect(staleChecks([saved(1, { refDes: "R1", qtyPerBoard: 1, issues: ["QTY_REFDES_MISMATCH"] })], [read(1)])).toEqual([]);
    // A line the app added (no such line number in the file) is not touched; a line of the file no longer saved is not added.
    expect(staleChecks([saved(9, { issues: ["MISSING_MPN"] })], [read(1)])).toEqual([]);
    expect(staleChecks([], [read(1, { issues: ["MISSING_MPN"] })])).toEqual([]);
  });

  it("says nothing when the checks are the same, so a second run changes nothing", () => {
    const lines = [saved(1, { issues: ["MISSING_MPN"] }), saved(2)];
    const today = [read(1, { issues: ["MISSING_MPN"] }), read(2)];
    expect(staleChecks(lines, today)).toEqual([]);
    // Spaces round a cell are not a change.
    expect(staleChecks([saved(3, { rawMpn: " HOUSE-3 ", issues: ["A"] })], [read(3, { issues: ["A"] })])).toEqual([]);
    // After the first run's replacements are saved, the next run finds none.
    const first = staleChecks([saved(4, { issues: ["UNKNOWN_MANUFACTURER"] })], [read(4)]);
    expect(staleChecks([saved(4, { issues: first[0].issues })], [read(4)])).toEqual([]);
  });

  it("stamps a BoM with what its checks were made with", () => {
    expect(checksStamp(100)).toBe(checksStamp(100));
    // One more maker or spelling known: every saved BoM is read again.
    expect(checksStamp(101)).not.toBe(checksStamp(100));
  });
});
