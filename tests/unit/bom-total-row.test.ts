import { describe, expect, it } from "vitest";
import { isTotalRow, scrubRows } from "@/lib/bom/scrub";
import { buildAliasIndex } from "@/lib/normalise";
import type { ColumnMapping } from "@/lib/bom/fields";

// Made-up rows shaped like a house BoM: serial · store code · description · designators · quantity · part number.
const mapping = [null, null, "description", "refDes", "qty", "mpn"] as ColumnMapping;
const header = ["Sl.No", "Store Part Number", "Description", "Circuit ID", "Qty", "MFG Part number"];

describe("the total under the quantity column (Phase 85, D-31)", () => {
  it("is not a BoM line", () => {
    expect(isTotalRow(["", "", "", "", "647.5", ""], mapping)).toBe(true);
    expect(isTotalRow(["", "", "", "", " 1,204 ", ""], mapping)).toBe(true);
    const lines = scrubRows(
      [header, ["1", "HS-1", "RES 10K 0805", "R1,R2", "2", "RC0805FR-0710KL"], ["2", "HS-2", "CABLE TIE 100 MM", "", "4", "CT-100"], ["", "", "", "", "6", ""]],
      0,
      mapping,
      buildAliasIndex([]),
    );
    expect(lines).toHaveLength(2);
  });

  it("keeps every real line, with or without designators", () => {
    // A quantity beside anything else is a line: hardware with no designator, a line with only a serial number.
    expect(isTotalRow(["3", "HS-3", "M3 NUT", "", "1", ""], mapping)).toBe(false);
    expect(isTotalRow(["4", "", "", "", "1", ""], mapping)).toBe(false);
    // A lone cell that is not the quantity column, or not a number, is not a total.
    expect(isTotalRow(["", "", "", "R5", "", ""], mapping)).toBe(false);
    expect(isTotalRow(["", "", "", "", "as required", ""], mapping)).toBe(false);
  });
});
