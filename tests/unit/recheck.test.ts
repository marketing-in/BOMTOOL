import { describe, expect, it } from "vitest";
import { boardNoteLines, checksStamp, staleChecks, type KeptLine, type ReadLine, type SavedLine } from "@/lib/bom/recheck";
import { autoMap } from "@/lib/bom/columns";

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

  it("finds a line by what it says when a row before it is no longer a line", () => {
    // Saved as lines 1, 2 (a note row) and 3; today the note is skipped and the third row reads as line 2.
    const kept = [saved(1), saved(3, { rawMpn: "HOUSE-C", issues: ["UNKNOWN_MANUFACTURER"] })];
    expect(staleChecks(kept, [read(1), read(2, { rawMpn: "HOUSE-C" })])).toEqual([{ id: "l3", lineNo: 3, issues: [] }]);
    // Two lines of the file saying the same thing: not guessed at.
    expect(staleChecks([saved(3, { rawMpn: "HOUSE-C", issues: ["A"] })], [read(1, { rawMpn: "HOUSE-C" }), read(2, { rawMpn: "HOUSE-C" })])).toEqual([]);
  });
});

describe("a saved line that is only a note about the bare board", () => {
  const header = ["Item", "Designator", "Quantity", "PartNumber", "Manufacturer", "Description"];
  const mapping = autoMap(header).mapping;
  const kept = (id: string, rawRow: unknown, over: Partial<KeptLine> = {}): KeptLine => ({ id, rawRow, refDes: null, qtyPerBoard: 0, partId: null, placements: 0, ...over });
  const note = ["", "", "", "PCB LAYERS", "4", ""];

  it("is named while it is still bare", () => {
    expect(boardNoteLines([kept("a", note), kept("b", ["1", "R1", "1", "HOUSE-1", "Maker A", "RES 10K OHM 1% 0805"], { refDes: "R1", qtyPerBoard: 1 })], mapping)).toEqual(["a"]);
  });

  it("is left alone once anybody has done anything with it, or when its row is not kept", () => {
    expect(boardNoteLines([kept("a", note, { partId: "p1" }), kept("b", note, { qtyPerBoard: 1 }), kept("c", note, { refDes: "PCB1" }), kept("d", note, { placements: 1 }), kept("e", null), kept("f", "PCB LAYERS")], mapping)).toEqual([]);
    // A part with no quantity yet is a line with a fault, not a note.
    expect(boardNoteLines([kept("g", ["7", "", "", "HOUSE-9", "Maker A", "IC MCU 32BIT 64LQFP"])], mapping)).toEqual([]);
  });
});

