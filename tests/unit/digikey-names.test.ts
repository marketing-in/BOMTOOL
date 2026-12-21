import { describe, expect, it } from "vitest";
import { noPriceReason } from "@/lib/no-price";
import { pickPart } from "@/server/sourcing";
import { parseDigikeySearch, type DkProduct } from "@/server/sourcing/adapters/digikey";

// Made-up numbers in the shape DigiKey answers.
const product = (mpn: string, maker: string, price: number | null, names: string[] = []): DkProduct => ({
  ManufacturerProductNumber: mpn,
  Manufacturer: { Name: maker },
  OtherNames: names,
  ProductVariations: [{ DigiKeyProductNumber: `${mpn}-ND`, PackageType: { Name: "Bulk" }, QuantityAvailableforPackageType: price ? 100 : 0, StandardPricing: price ? [{ BreakQuantity: 1, UnitPrice: price }] : [] }],
});
const read = (...p: DkProduct[]) => parseDigikeySearch({ Products: p }, "INR");

describe("a part DigiKey lists under another number", () => {
  it("is found by the other names DigiKey gives it", () => {
    const parts = read(product("0123450400", "Acme", 40, ["12345-0400", "123450400"]), product("KIT-123450400", "Boards Inc", 900));
    for (const asked of ["123450400", "12345-0400", "0123450400"]) expect(pickPart(parts, asked, "Acme Connectors")?.mpn).toBe("0123450400");
  });
  it("is never another maker's part, nor one of several", () => {
    expect(pickPart(read(product("0123450400", "Acme", 40, ["123450400"])), "123450400", "Zenith")).toBeNull();
    expect(pickPart(read(product("AB12-X", "Acme", 40, ["AB12"]), product("AB12-Y", "Acme", 50, ["AB12"])), "AB12", "Acme")).toBeNull();
    expect(pickPart(read(product("AB12-X", "Acme", 40)), "AB12", "Acme")).toBeNull();
  });
  it("with no maker in the BoM, needs a number no two makers would share", () => {
    expect(pickPart(read(product("AB12CD-X", "Acme", 40, ["AB12CD(LF)"])), "AB12CD(LF)")?.mpn).toBe("AB12CD-X");
    expect(pickPart(read(product("KEY-1267", "Acme", 40, ["1267"])), "1267")).toBeNull();
  });
  it("gives way to the number itself, and of two listings the one with a price is taken", () => {
    expect(pickPart(read(product("AB13", "Acme", 9, ["AB12"]), product("AB12", "Acme", null)), "AB12", "Acme")?.mpn).toBe("AB12");
    expect(pickPart(read(product("AB12", "Acme", null), product("AB12", "Acme", 40)), "AB12", "Acme")?.offers[0].priceBreaks).toEqual([{ qty: 1, price: 40 }]);
  });
});

describe("why a part has no price", () => {
  it("says nothing when an offer has one", () => {
    expect(noPriceReason({ lifecycle: "OBSOLETE", offers: [{ priceBreaks: [] }, { priceBreaks: [{ qty: 1, price: 2 }] }] })).toBeNull();
  });
  it("tells a discontinued part from one not listed and one listed without a price", () => {
    expect(noPriceReason({ lifecycle: "OBSOLETE", offers: [] })).toContain("Discontinued");
    expect(noPriceReason({ lifecycle: "ACTIVE", offers: [] })).toContain("No distributor");
    expect(noPriceReason({ lifecycle: "ACTIVE", offers: [{ priceBreaks: [] }] })).toContain("lists no price");
  });
});
