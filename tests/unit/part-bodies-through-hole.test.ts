import { describe, expect, it } from "vitest";
import { bodyForLine, headerOnCopper, leadsOnCopper, packageSpelling } from "@/lib/board/bodies";
import { diodeCaseOf } from "@/knowledge/part-bodies";

/** Phase 78: an older through-hole board's BoM, its words as people type them. All made-up lines. */
const body = (mpn: string, description: string, refDes = "X1") => bodyForLine({ mpn, description, refDes });
const size = (b: ReturnType<typeof body>) => (b ? [b.kind, b.shape ?? null, b.length, b.width, b.height, b.pins] : null);

describe("package words as people type them", () => {
  it("joins a package family and its number written apart, and reads a zero typed for the letter O", () => {
    expect(packageSpelling("BC 999 SOT 23")).toBe("BC 999 SOT-23");
    expect(packageSpelling("REF 2.5V DIODE TO 92")).toBe("REF 2.5V DIODE TO-92");
    expect(packageSpelling("QUAD COMP S014 150")).toBe("QUAD COMP SO14 150");
    // Not a package: "5 TO 12V", "DO 7 THINGS".
    expect(packageSpelling("INPUT 5 TO 12V")).toBe("INPUT 5 TO 12V");
    expect(size(body("XYZ847", "XYZ 847 SOT 23", "Q2"))).toEqual(["gullwing", null, 2.9, 1.3, 1, 3]);
    expect(size(body("ABC336", "ABC336 2.5V REFERENCE DIODE TO 92", "D7"))).toEqual(["power", "to92", 4.6, 3.6, 6.6, 3]);
  });

  it("reads the pin count joined to the package word before one a space away", () => {
    // "00" is the gate's name, "232" the chip's, "150 mil" the body's width: none is the pin count.
    expect(size(body("ABC00XYZ", "IC 74 HC 00 SOP14, 150mil,SMD", "U5"))).toEqual(["gullwing", null, 8.65, 3.9, 1.5, 14]);
    expect(size(body("ABC232XYZ", "ABC 232 SOIC 150 mil SOIC 16 PIN", "U6"))?.[5]).toBe(16);
    expect(size(body("ABC339XYZ", "ABC 339 S014 150 QUAD OP AMP", "U7"))?.[5]).toBe(14);
    expect(size(body("ABC2804", "IC DARLINGTON ARRAY, 18-Pin PDIP", "U8"))).toEqual(["gullwing", "dip", 22.86, 6.4, 3.6, 18]);
    // A count apart from the package word: "160 PIN … LQFP".
    expect(size(body("", "IC 160 PIN ABC123 LQFP SM", "U9"))).toEqual(["quad", null, 24, 24, 1.4, 160]);
    // A count after the word that is no pin count leaves the one before it.
    expect(size(body("", "8 SOIC 2 CHANNEL ISOLATOR", "U10"))?.[5]).toBe(8);
  });

  it("reads a chip size after a word and a dot, and Walsin's own numbers", () => {
    expect(size(body("", "330NF ML CAP.0805 25V X7R 10%", "C3"))).toEqual(["chip", null, 2, 1.25, 0.85, 2]);
    expect(size(body("0805B104K500CT", "", "C4"))?.slice(0, 3)).toEqual(["chip", null, 2]);
    expect(size(body("WR12X1002FTL", "", "R4"))?.slice(0, 3)).toEqual(["chip", null, 3.2]);
    // A decimal is no size: "1.0805" is not an 0805.
    expect(body("", "RES 1.0805 OHM", "R5")?.length).not.toBe(2);
  });

  it("knows a diode's case from its part number when its words do not say", () => {
    expect(diodeCaseOf("BAS32L,115")).toBe("SOD-80");
    expect(diodeCaseOf("RGL1M")).toBe("MELF");
    expect(diodeCaseOf("BAV99")).toBe("SOT-23");
    expect(diodeCaseOf("BAT54AW")).toBeNull();
    expect(size(body("BAS32L", "High-speed diode", "D17"))).toEqual(["molded", null, 3.5, 1.5, 1.5, 2]);
    expect(size(body("RGL1M", "1M DIODE FAST SWITCHING SURFACE MOUNT RECTIFIER", "D6"))).toEqual(["molded", null, 5, 2.5, 2.5, 2]);
    // The line's own package words win over the number.
    expect(size(body("BAV99", "DUAL DIODE SOT-323", "D9"))?.[2]).toBe(2);
    // NXP's name for MiniMELF, and a TVS series named for its case.
    expect(size(body("", "DIODE SWITCHING 75V 0.2A LLDS", "D2"))?.[2]).toBe(3.5);
    expect(size(body("", "TVS DIODE, Package: SMCJ,", "D3"))?.[2]).toBe(6.9);
    // Rectifier families by case (Phase 80): S1 SMA, S2 SMB, S3 SMC — a letter after the figure, no figure after it.
    expect([diodeCaseOf("S2G"), diodeCaseOf("ES2D-13"), diodeCaseOf("RS3M"), diodeCaseOf("S3B")]).toEqual(["SMB", "SMB", "SMC", "SMC"]);
    expect([diodeCaseOf("RS232XYZ"), diodeCaseOf("S3C2440"), diodeCaseOf("S2")]).toEqual([null, null, null]);
    expect(size(body("S2G", "1.5A SURFACE MOUNT RECTIFIER", "D4"))).toEqual(["molded", null, 4.3, 3.6, 2.3, 2]);
  });

  it("reads a PLCC by its pins and an IXYS power part by the letter for its case", () => {
    expect(size(body("", "IC UART PLCC68 68 PIN", "U12"))).toEqual(["quad", null, 24.21, 24.21, 4.4, 68]);
    expect(size(body("IXGH40N60", "IGBT", "Q4"))).toEqual(["power", "to220", 15.9, 5, 24.5, 3]);
  });
});

describe("what is no part at all", () => {
  it("draws a test point, a wire's solder pad and a solder jumper as tin on the copper", () => {
    expect(size(body("", "TEST POINTS", "TP1"))).toEqual(["generic", null, 1, 1, 0.08, 1]);
    expect(size(body("", "THROUGH HOLE SOLDERING PAD", "J6"))).toEqual(["generic", null, 1, 1, 0.08, 1]);
    expect(size(body("", "SMD SHORT JUMPERS", "JP2"))?.[4]).toBe(0.08);
    // A test-point part (a loop with its own number) is a part.
    expect(body("5011", "TEST POINT PC MULTI PURPOSE", "TP9")?.height ?? 1).not.toBe(0.08);
  });

  it("draws a cut-lead jumper as a wire across its two holes", () => {
    const link = body("", "CUT LEAD JUMPER SHORT", "D101")!;
    expect(size(link)).toEqual(["can", "axial", 4, 0.6, 0.6, 2]);
    expect(leadsOnCopper(link, { label: "1×2 through-hole, 12.7 mm" }).pitch).toBe(12.7);
  });
});

describe("through-hole parts by their words", () => {
  it("reads a four-pin opto-coupler in a DIP, and leaves the surface one to its own rule", () => {
    expect(size(body("K10101C", "4 PIN OPTO COUPLER", "U2"))).toEqual(["gullwing", "dip", 4.64, 6.5, 3.5, 4]);
    expect(size(body("", "OPTOCOUPLER 6 PIN DIP", "U8"))?.[5]).toBe(6);
    expect(body("K10101C", "4 PIN OPTO COUPLER SMD", "U2")?.shape).not.toBe("dip");
  });

  it("reads a friction-lock header by its words and its pitch, never the cable's half", () => {
    // A 3.96 mm "Relimate" header is made to JST VH, a 2.54 mm one to JST XH: their own sizes, not Molex KK's.
    expect(size(body("ABC-4", '4-Pin FRICTION LOCK Male ST 0.156" conn', "J1"))).toEqual(["connector", "kk-header", 15.78, 8.25, 10.9, 4]);
    expect(size(body("ABC-3", "3 PIN MALE RMC STRAIGHT CONNECTORS", "J25"))).toEqual(["connector", "kk-header", 9.98, 5.75, 7, 3]);
    expect(size(body("", "4 PIN KK 396 HEADER FRICTION LOCK", "J4"))).toEqual(["connector", "kk-header", 15.69, 10.01, 14.73, 4]);
    expect(body("", "3 PIN RMC FEMALE HOUSING", "J25")?.shape).not.toBe("kk-header");
  });

  it("reads a leaded resistor by its film or its rating, and a chip by its size", () => {
    expect(size(body("", "8.2E 1W TH 1% MFR RESISTOR", "R148"))?.slice(0, 2)).toEqual(["can", "axial"]);
    expect(size(body("", "100K 5W RESISTOR", "R251"))).toEqual(["can", "axial", 24.5, 8.5, 8.5, 2]);
    // A part number of a known series is the body bought, whatever rating the words give.
    expect(size(body("MCMF03WJJ0104A", "100K 5W RESISTOR", "R251"))).toEqual(["can", "axial", 17.5, 6.5, 6.5, 2]);
    expect(size(body("", "1K 1/4W 1% 0805 RESISTOR", "R46"))?.[0]).toBe("chip");
    // A network, a trimmer and a radial resistor are not axial.
    expect(body("", "20K 9PIN SIP THROUGH HOLE (RES PACK)", "RP2")?.shape).not.toBe("axial");
    expect(body("", "20 MOHM 1W THROUGH HOLE RESISTOR RADIAL HIGH VOLTAGE", "R160")?.shape).not.toBe("axial");
  });
});

describe("sizes the line writes", () => {
  it("draws a part by the length and diameter its line gives", () => {
    expect(size(body("ABC08-10", "ABC08-10 HV Diode THROUGH HOLE 14.7MM X 4.3MM(L X D)", "D15"))).toEqual(["can", "axial", 14.7, 4.3, 4.3, 2]);
    expect(body("ABC08-10", "HV Diode 14.7MM X 4.3MM(L X D)", "D15")?.band).toBeDefined();
  });

  it("draws a drum choke standing on its end, and a part lying on its leads, as the line's own size says", () => {
    const drum = body("Size: (OD)7 x (H)10mm. Pitch: 3mm.", "CHOKE 10UH", "L1")!;
    expect(size(drum)).toEqual(["can", "electrolytic", 7, 7, 10, 2]);
    expect(drum.pitch).toBe(3);
    expect(size(body("(OD)4 x (L)6 x (ID)1.4m, black", "5.6mH INDUCTOR AXIAL", "L13"))).toEqual(["can", "axial", 6, 4, 4, 2]);
    expect(size(body("", "FERRITE BEAD 6 X 4mm (OR) 5 X 4mm", "L2"))).toEqual(["can", "axial", 6, 4, 4, 2]);
  });
});

describe("a pin strip sold long and cut to the board", () => {
  it("has as many posts as its land has holes", () => {
    const stick = body("", "1 X 40 BERG STICK (2MM)", "TP23")!;
    expect(size(stick)).toEqual(["connector", "header", 80, 2, 8.5, 40]);
    expect(headerOnCopper(stick, { label: "1×2 through-hole, 2 mm" })).toMatchObject({ pins: 2, length: 4, width: 2 });
    // One post on one hole, a test pin (Phase 79): not the whole strip running off the board's edge.
    expect(headerOnCopper(stick, { label: "1 through-hole pad" })).toMatchObject({ pins: 1, length: 2, width: 2 });
    // At another pitch the holes are not its own: left as it is.
    expect(headerOnCopper(stick, { label: "1×2 through-hole, 2.54 mm" })).toBe(stick);
  });
});
