import { describe, expect, it } from "vitest";
import { MOCK_FX, OFFLINE_FX_SOURCE, fxSaid } from "@/lib/currency";

describe("where the exchange rates come from, in words (Phase 85, D-34)", () => {
  it("never calls the offline table 'mock', and says it is not live", () => {
    expect(MOCK_FX.source).toBe(OFFLINE_FX_SOURCE);
    expect(MOCK_FX.source).not.toMatch(/mock/i);
    expect(fxSaid(MOCK_FX)).toBe(`offline rates of ${MOCK_FX.asOf}, not live`);
    expect(fxSaid(MOCK_FX)).not.toMatch(/mock/i);
  });

  it("names a live source with its date", () => {
    expect(fxSaid({ source: "exchangerate.host", asOf: "2026-12-08" })).toBe("exchangerate.host, 2026-12-08");
  });
});
