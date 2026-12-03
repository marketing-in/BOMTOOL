import { describe, expect, it } from "vitest";
import { lineMpnOptions } from "@/lib/bom/mpn-options";
import type { ColumnMapping } from "@/lib/bom/fields";

/** Made-up BoM rows: designators, MPN, description, alternates. */
const mapping = ["refDes", "mpn", "description", "alternates"] as unknown as ColumnMapping;
const line = (mpn: string, description: string, alternates = "") => ({ rawMpn: mpn, rawDescription: description, rawRow: ["R1", mpn, description, alternates] });

describe("the part numbers a BoM line offers for its places", () => {
  it("reads second sources in the MPN cell, then the alternates column, then the description, each once", () => {
    const opts = lineMpnOptions(line("RC0603FR-0710KL / ERJ-3EKF1002V", "RES 10K 1% 0603 MPN: CRCW060310K0FKEA", "ERJ-3EKF1002V; RMCF0603FT10K0 (Stackpole)"), mapping);
    expect(opts.map((o) => [o.mpn, o.from, o.maker])).toEqual([
      ["RC0603FR-0710KL", "cell", null],
      ["ERJ-3EKF1002V", "cell", null],
      ["RMCF0603FT10K0", "alternates", "Stackpole"],
      ["CRCW060310K0FKEA", "description", null],
    ]);
  });

  it("does not split a part number that has a slash of its own, and offers nothing to choose for one", () => {
    expect(lineMpnOptions(line("LM2596S-5.0/NOPB", "IC REG BUCK 5V"), mapping).map((o) => o.mpn)).toEqual(["LM2596S-5.0/NOPB"]);
    expect(lineMpnOptions(line("", ""), mapping)).toEqual([]);
  });

  it("reads no alternates column when the BoM has none", () => {
    const noAlt = ["refDes", "mpn", "description"] as unknown as ColumnMapping;
    expect(lineMpnOptions(line("BAT54S", "DIODE", "BAT54SW"), noAlt).map((o) => o.mpn)).toEqual(["BAT54S"]);
  });
});
