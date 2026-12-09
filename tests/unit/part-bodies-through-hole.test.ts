import { describe, expect, it } from "vitest";
import { bodyForLine, headerOnCopper, leadsOnCopper, packageSpelling } from "@/lib/board/bodies";
import { diodeCaseOf } from "@/knowledge/part-bodies";

/** Phase 78: an older through-hole board's BoM, its words as people type them. All made-up lines. */
const body = (mpn: string, description: string, refDes = "X1") => bodyForLine({ mpn, description, refDes });
const size = (b: ReturnType<typeof body>) => (b ? [b.kind, b.shape ?? null, b.length, b.width, b.height, b.pins] : null);

describe("package words as people type them", () => {
  it("joins a package family and its number written apart, and reads a zero typed for the letter O", () => {
    expect(packageSpelling("BC 999 SOT 23")).toBe("BC 999 SOT-23");
    expect(packageSpelling("SHUNT REF 1.2V TO 92")).toBe("SHUNT REF 1.2V TO-92");
    expect(packageSpelling("DUAL GATE S014 300")).toBe("DUAL GATE SO14 300");
    // Not a package: "5 TO 12V", "DO 7 THINGS".
    expect(packageSpelling("INPUT 5 TO 12V")).toBe("INPUT 5 TO 12V");
    expect(size(body("XYZ917", "XYZ 917 SOT 23", "Q11"))).toEqual(["gullwing", null, 2.9, 1.3, 1, 3]);
    expect(size(body("ABC431", "ABC431 1.2V SHUNT REFERENCE TO 92", "D23"))).toEqual(["power", "to92", 4.6, 3.6, 6.6, 3]);
  });

  it("reads the pin count joined to the package word before one a space away", () => {
    // "86" is the gate's name, "485" the chip's, "150mil" and "300 mil" the body's width: none is the pin count.
    expect(size(body("ABC86XYZ", "QUAD XOR 74 HC 86 SOP14, 150mil, T&R", "U15"))).toEqual(["gullwing", null, 8.65, 3.9, 1.5, 14]);
    expect(size(body("ABC485XYZ", "ABC 485 SOIC 300 mil SOIC 16 PIN", "U16"))?.[5]).toBe(16);
    expect(size(body("XYZ2901", "XYZ 2901 S014 300 QUAD COMPARATOR", "U19"))?.[5]).toBe(14);
    expect(size(body("XYZ2981", "8 CH SOURCE DRIVER, 18-Pin PDIP", "U26"))).toEqual(["gullwing", "dip", 22.86, 6.4, 3.6, 18]);
    // A count apart from the package word: "144 PIN … LQFP".
    expect(size(body("", "MCU 144 PIN XYZ123 LQFP SMD", "U9"))).toEqual(["quad", null, 20, 20, 1.4, 144]);
    // A count after the word that is no pin count leaves the one before it.
    expect(size(body("", "8 SOIC 2 CHANNEL ISOLATOR", "U10"))?.[5]).toBe(8);
  });

  it("reads a chip size after a word and a dot, and Walsin's own numbers", () => {
    expect(size(body("", "68NF CER CAP.0805 50V NP0 5%", "C33"))).toEqual(["chip", null, 2, 1.25, 0.85, 2]);
    expect(size(body("0805X225K250CT", "", "C34"))?.slice(0, 3)).toEqual(["chip", null, 2]);
    expect(size(body("WR12X4701FTL", "", "R31"))?.slice(0, 3)).toEqual(["chip", null, 3.2]);
    // A decimal is no size: "1.0805" is not an 0805.
    expect(body("", "RES 1.0805 OHM", "R5")?.length).not.toBe(2);
  });

  it("knows a diode's case from its part number when its words do not say", () => {
    expect(diodeCaseOf("BAS32L,115")).toBe("SOD-80");
    expect(diodeCaseOf("RGL1M")).toBe("MELF");
    expect(diodeCaseOf("BAV99")).toBe("SOT-23");
    expect(diodeCaseOf("BAT54AW")).toBeNull();
    expect(size(body("BAS32L", "Fast signal diode", "D44"))).toEqual(["molded", null, 3.5, 1.5, 1.5, 2]);
    expect(size(body("RGL1M", "GLASS RECTIFIER 1A 1000V SURFACE MOUNT", "D52"))).toEqual(["molded", null, 5, 2.5, 2.5, 2]);
    // The line's own package words win over the number.
    expect(size(body("BAV99", "SERIES DIODE PAIR SOT-323", "D61"))?.[2]).toBe(2);
    // NXP's name for MiniMELF, and a TVS series named for its case.
    expect(size(body("", "DIODE SWITCHING 75V 0.2A LLDS", "D2"))?.[2]).toBe(3.5);
    expect(size(body("", "TVS 33V UNIDIR SMCJ SERIES", "D3"))?.[2]).toBe(6.9);
    // Rectifier families by case (Phase 80): S1 SMA, S2 SMB, S3 SMC — a letter after the figure, no figure after it.
    expect([diodeCaseOf("S2G"), diodeCaseOf("ES2D-13"), diodeCaseOf("RS3M"), diodeCaseOf("S3B")]).toEqual(["SMB", "SMB", "SMC", "SMC"]);
    expect([diodeCaseOf("RS232XYZ"), diodeCaseOf("S3C2440"), diodeCaseOf("S2")]).toEqual([null, null, null]);
    expect(size(body("S2G", "GPP RECTIFIER 2A 400V SURFACE MOUNT", "D38"))).toEqual(["molded", null, 4.3, 3.6, 2.3, 2]);
  });

  it("reads a PLCC by its pins and an IXYS power part by the letter for its case", () => {
    expect(size(body("", "OCTAL UART, PLCC68 J-LEAD", "U40"))).toEqual(["quad", null, 24.21, 24.21, 4.4, 68]);
    expect(size(body("IXGH40N60", "IGBT", "Q4"))).toEqual(["power", "to220", 15.9, 5, 24.5, 3]);
  });
});

describe("what is no part at all", () => {
  it("draws a test point, a wire's solder pad and a solder jumper as tin on the copper", () => {
    expect(size(body("", "TEST POINTS", "TP1"))).toEqual(["generic", null, 1, 1, 0.08, 1]);
    expect(size(body("", "WIRE SOLDER PAD, THROUGH HOLE", "J33"))).toEqual(["generic", null, 1, 1, 0.08, 1]);
    expect(size(body("", "SOLDER BRIDGE ON SMD PADS", "JP21"))?.[4]).toBe(0.08);
    // A test-point part (a loop with its own number) is a part.
    expect(body("5011", "TEST POINT PC MULTI PURPOSE", "TP9")?.height ?? 1).not.toBe(0.08);
  });

  it("draws a cut-lead jumper as a wire across its two holes", () => {
    const link = body("", "TINNED WIRE LINK (CUT LEAD)", "D140")!;
    expect(size(link)).toEqual(["can", "axial", 4, 0.6, 0.6, 2]);
    expect(leadsOnCopper(link, { label: "1×2 through-hole, 12.7 mm" }).pitch).toBe(12.7);
  });
});

describe("through-hole parts by their words", () => {
  it("reads a four-pin opto-coupler in a DIP, and leaves the surface one to its own rule", () => {
    expect(size(body("K10101C", "OPTOISOLATOR 4 PIN TRANSISTOR OUT", "U35"))).toEqual(["gullwing", "dip", 4.64, 6.5, 3.5, 4]);
    expect(size(body("", "OPTOCOUPLER 6 PIN DIP", "U36"))?.[5]).toBe(6);
    expect(body("K10101C", "OPTOISOLATOR 4 PIN TRANSISTOR OUT SMD", "U35")?.shape).not.toBe("dip");
  });

  it("reads a friction-lock header by its words and its pitch, never the cable's half", () => {
    // A 3.96 mm "Relimate" header is made to JST VH, a 2.54 mm one to JST XH: their own sizes, not Molex KK's.
    expect(size(body("ABC-4", '4-Way FRICTION LOCK HEADER STRAIGHT 0.156"', "J41"))).toEqual(["connector", "kk-header", 15.78, 8.25, 10.9, 4]);
    expect(size(body("ABC-3", "RMC HEADER 3 WAY MALE, STRAIGHT", "J44"))).toEqual(["connector", "kk-header", 9.98, 5.75, 7, 3]);
    expect(size(body("", "4 PIN KK 396 HEADER FRICTION LOCK", "J4"))).toEqual(["connector", "kk-header", 15.69, 10.01, 14.73, 4]);
    expect(body("", "3 PIN RMC FEMALE HOUSING", "J44")?.shape).not.toBe("kk-header");
  });

  it("reads a leaded resistor by its film or its rating, and a chip by its size", () => {
    expect(size(body("", "27E 2W THROUGH HOLE MOR RESISTOR", "R77"))?.slice(0, 2)).toEqual(["can", "axial"]);
    expect(size(body("", "47K 5W POWER RESISTOR", "R92"))).toEqual(["can", "axial", 24.5, 8.5, 8.5, 2]);
    // A part number of a known series is the body bought, whatever rating the words give.
    expect(size(body("MCMF03WJJ0473A", "47K 5W POWER RESISTOR", "R92"))).toEqual(["can", "axial", 17.5, 6.5, 6.5, 2]);
    expect(size(body("", "2K2 1/8W 1% 1206 RESISTOR", "R58"))?.[0]).toBe("chip");
    // A network, a trimmer and a radial resistor are not axial.
    expect(body("", "4K7 8PIN SIP THROUGH HOLE (RES NETWORK)", "RN5")?.shape).not.toBe("axial");
    expect(body("", "10 MOHM 1/2W THROUGH HOLE RESISTOR RADIAL HIGH VOLTAGE", "R171")?.shape).not.toBe("axial");
  });
});

describe("sizes the line writes", () => {
  it("draws a part by the length and diameter its line gives", () => {
    expect(size(body("XYZ06-20", "XYZ06-20 HIGH VOLTAGE RECTIFIER THROUGH HOLE 12.5MM X 3.6MM(L X D)", "D47"))).toEqual(["can", "axial", 12.5, 3.6, 3.6, 2]);
    expect(body("XYZ06-20", "HIGH VOLTAGE RECTIFIER 12.5MM X 3.6MM(L X D)", "D47")?.band).toBeDefined();
  });

  it("draws a drum choke standing on its end, and a part lying on its leads, as the line's own size says", () => {
    const drum = body("Body: (OD)9 x (H)12mm. Pitch: 5mm.", "CHOKE 22UH", "L19")!;
    expect(size(drum)).toEqual(["can", "electrolytic", 9, 9, 12, 2]);
    expect(drum.pitch).toBe(5);
    expect(size(body("(OD)5 x (L)9 x (ID)1.2m, grey", "3.3mH INDUCTOR AXIAL", "L29"))).toEqual(["can", "axial", 9, 5, 5, 2]);
    expect(size(body("", "FERRITE BEAD 5 X 3mm (OR) 4 X 3mm", "L31"))).toEqual(["can", "axial", 5, 3, 3, 2]);
  });
});

describe("a pin strip sold long and cut to the board", () => {
  it("has as many posts as its land has holes", () => {
    const stick = body("", "1 X 36 BERG STRIP (2MM)", "TP51")!;
    expect(size(stick)).toEqual(["connector", "header", 72, 2, 8.5, 36]);
    expect(headerOnCopper(stick, { label: "1×2 through-hole, 2 mm" })).toMatchObject({ pins: 2, length: 4, width: 2 });
    // One post on one hole, a test pin (Phase 79): not the whole strip running off the board's edge.
    expect(headerOnCopper(stick, { label: "1 through-hole pad" })).toMatchObject({ pins: 1, length: 2, width: 2 });
    // At another pitch the holes are not its own: left as it is.
    expect(headerOnCopper(stick, { label: "1×2 through-hole, 2.54 mm" })).toBe(stick);
  });
});
