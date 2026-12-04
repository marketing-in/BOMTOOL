import { describe, expect, it } from "vitest";
import { bodyFromFacts, factsFromParams, factsText, millimetres, parseFacts } from "@/lib/board/distributor-body";

// Parameters as a distributor's search answer gives them (made-up parts, the distributors' own field names and formats).

describe("a part's body from the figures a distributor publishes", () => {
  it("reads millimetres out of inch-first text", () => {
    expect(millimetres('0.394" Dia (10.00mm)')).toEqual([10]);
    expect(millimetres('0.236" L x 0.236" W (6.00mm x 6.00mm)')).toEqual([6, 6]);
    expect(millimetres('0.689" (17.50mm)')).toEqual([17.5]);
    expect(millimetres('0.197"')).toEqual([5]);
    expect(millimetres("12.5")).toEqual([12.5]);
    expect(millimetres("-")).toEqual([]);
  });

  it("a radial can: diameter, seated height, lead spacing, through-hole", () => {
    const facts = factsFromParams({
      "Package / Case": "Radial, Can",
      "Size / Dimension": '0.394" Dia (10.00mm)',
      "Height - Seated (Max)": '0.709" (18.00mm)',
      "Lead Spacing": '0.197" (5.00mm)',
      "Mounting Type": "Through Hole",
      Capacitance: "100 µF",
    });
    expect(facts).toMatchObject({ dia: 10, height: 18, pitch: 5, mount: "THT" });
    expect(bodyFromFacts(facts)).toMatchObject({ kind: "can", shape: "electrolytic", length: 10, width: 10, height: 18, pitch: 5 });
  });

  it("a disc varistor stands on edge: its diameter upright, on its lead spacing", () => {
    const facts = factsFromParams({ "Package / Case": "Disc 14mm", "Size / Dimension": '0.630" Dia (16.00mm)', "Lead Spacing": '0.295" (7.50mm)', "Mounting Type": "Through Hole" });
    const body = bodyFromFacts(facts)!;
    expect(body.length).toBe(16);
    expect(body.pitch).toBe(7.5);
    expect(body.height).toBeGreaterThan(16);
  });

  it("a rectangular SMD part takes its length, width and height", () => {
    const facts = factsFromParams({ "Package / Case": "Nonstandard", "Size / Dimension": '0.492" L x 0.492" W (12.50mm x 12.50mm)', "Height - Seated (Max)": '0.236" (6.00mm)', "Mounting Type": "Surface Mount" });
    expect(bodyFromFacts(facts, "inductor")).toMatchObject({ length: 12.5, width: 12.5, height: 6 });
  });

  it("Nexar's field names and plain millimetres", () => {
    expect(factsFromParams({ "Case/Package": "Radial", Diameter: "8 mm", Height: "11.5 mm", "Lead Pitch": "3.5 mm", Mount: "Through Hole" })).toMatchObject({ dia: 8, height: 11.5, pitch: 3.5, mount: "THT" });
  });

  it("keeps the facts as one line and reads them back", () => {
    const facts = factsFromParams({ "Package / Case": "Radial; Can", "Size / Dimension": '0.315" Dia (8.00mm)', "Lead Spacing": '0.138" (3.50mm)', "Mounting Type": "Through Hole" })!;
    const line = factsText(facts);
    expect(line).toBe("pkg=Radial, Can; dia=8; pitch=3.5; mount=THT");
    expect(parseFacts(line)).toMatchObject({ pkg: "Radial, Can", dia: 8, pitch: 3.5, mount: "THT" });
  });

  it("says nothing when the distributor said nothing about the body", () => {
    expect(factsFromParams({ Capacitance: "10 µF", Tolerance: "±10%" })).toBeNull();
    expect(bodyFromFacts(parseFacts(""))).toBeNull();
    expect(bodyFromFacts(factsFromParams({ "Package / Case": "SOT-223" }))).toBeNull();
  });
});
