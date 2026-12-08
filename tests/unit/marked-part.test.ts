import { describe, expect, it } from "vitest";
import { hardwareOf, markedPartOf, markedPartWords } from "@/knowledge/mechanical";
import { bodyForLine } from "@/lib/board/bodies";

describe("another part marked by hand: a name and a block", () => {
  it("writes words that read back as the same part", () => {
    const words = markedPartWords("  Heatsink  ", 20, 20.5, 10);
    expect(words).toBe("Heatsink 20 × 20.5 × 10 mm");
    expect(markedPartOf(words)).toMatchObject({ name: "Heatsink", length: 20, width: 20.5, height: 10 });
  });

  it("draws it as that block, with no pins invented", () => {
    const body = bodyForLine({ pkg: markedPartWords("Bracket", 30, 12, 8) })!;
    expect(body).toMatchObject({ length: 30, width: 12, height: 8, noPins: true, marked: true });
  });

  it("takes any name the planner types", () => {
    const body = bodyForLine({ pkg: markedPartWords("Fan guard 40 mm", 40, 40, 6) })!;
    expect(body).toMatchObject({ length: 40, width: 40, height: 6, marked: true });
  });

  it("leaves threaded hardware to the hardware rule", () => {
    expect(hardwareOf("Standoff M3 × 10 mm hex nylon")?.kind).toBe("standoff");
    expect(bodyForLine({ pkg: "Standoff M3 × 10 mm hex nylon" })?.hardware).toBeTruthy();
    expect(markedPartOf("Standoff M3 × 10 mm hex nylon")).toBeNull();
  });

  it("does not take a CAD footprint name or a silly size for a marked part", () => {
    expect(markedPartOf("C_0805_2012Metric")).toBeNull();
    expect(markedPartOf("IND 10X10X4MM")).toBeNull();
    expect(markedPartOf("Plate 900 × 20 × 2 mm")).toBeNull();
    expect(markedPartOf("Plate 0 × 20 × 2 mm")).toBeNull();
  });
});
