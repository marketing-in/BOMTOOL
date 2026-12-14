import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { previewPack } from "@/lib/bom/workbook";
import { autoMap } from "@/lib/bom/columns";
import { countLines, leftOutSays, notALine, scrubRows } from "@/lib/bom/scrub";

/**
 * One count of a BoM's lines everywhere (Phase 87, P2·11): the upload said the sheet's rows (a sign-off, a total or a
 * board note under the table counted as lines), the steps said the lines saved. Made-up BoMs in the shape of the real.
 */

function book(rows: (string | number)[][]): Uint8Array {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "BoM");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

const header = ["Item", "Designator", "Qty", "Description", "Part Number", "Manufacturer"];
const body = [
  [1, "C1,C2", 2, "CAP CER 100NF 50V X7R 0603", "GRM188R71H104KA93D", "Murata"],
  [2, "R1", 1, "RES 10K 1% 0603", "RC0603FR-0710KL", "Yageo"],
  [3, "U1", 1, "IC OPAMP DUAL SOIC-8", "LM358DR", "Texas Instruments"],
];

describe("BoM line count", () => {
  it("leaves out a sign-off row, a total under the quantity and the bare board's note, and says why", () => {
    const rows = [header, ...body.map((r) => r.map(String)), ["", "", "", "", "", ""], ["Prepared By : A", "Approved By : B", "", "", "", ""], ["", "", "4", "", "", ""], ["", "", "2", "PCB LAYERS", "", ""]];
    const { mapping } = autoMap(rows[0], rows.slice(1));
    const count = countLines(rows, 0, mapping);
    expect(count.lines).toBe(3);
    expect(count.leftOut).toEqual({ "sign-off": 1, total: 1, board: 1 });
    expect(leftOutSays(count.leftOut)).toBe("a sign-off row, a total row and a board note row left out");
    // The lines saved are the lines counted: one rule.
    expect(scrubRows(rows, 0, mapping, new Map()).length).toBe(count.lines);
    expect(notALine(rows[1], mapping)).toBeNull();
  });

  it("the upload's summary counts the BoM sheet in lines, as the steps do", () => {
    const sheet = [["Board: Demo controller rev 2"], header, ...body, ["Prepared By : A", "Approved By : B"]];
    const preview = previewPack(book(sheet), "demo.xlsx");
    const bom = preview.summary.sheets.find((s) => s.kind === "bom" && s.used)!;
    expect(bom.count).toBe(3);
    expect(bom.says).toMatch(/^3 lines — the BoM · a sign-off row left out/);
    expect(preview.summary.lines).toBe(3);
  });
});
