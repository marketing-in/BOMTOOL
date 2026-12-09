import { describe, expect, it } from "vitest";
import { fileAgrees, judgeRef, lineMount, pinsCheck, signature, signatureLabel, type MatchLineIn } from "@/lib/board/footprint-match";
import { partsFromPlacements, bomRowsFromFound } from "@/lib/board/find-parts";
import { bodyForLine } from "@/lib/board/bodies";
import { staleChecks, type ReadLine, type SavedLine } from "@/lib/bom/recheck";

/**
 * Phase 79: a BoM with no package column against a placement file with no footprint names (an old PADS report:
 * RefDes, Pins, Layer, X, Y, SMD). Made-up lines and parts.
 */
const line = (description: string, extra: Partial<MatchLineIn> = {}): MatchLineIn => ({ id: "l1", lineNo: 1, refDes: "Q1", pkg: null, mpn: null, dnp: false, description, ...extra });

describe("the file's pin count and mount against the part the line describes", () => {
  it("is a match when the pins, the mount and the land all agree", () => {
    const j = judgeRef("Q1", line("MOSFET N-CH 55V 49A TO 220"), { footprint: null, copper: "1×3 through-hole, 2.54 mm", pins: 3, mount: "THT", padCount: 3 });
    expect(j.status).toBe("match");
    expect(j.why).toMatch(/3 pins, through-hole/);
    const sot = judgeRef("Q2", line("NPN SWITCHING TRANSISTOR SOT 23"), { footprint: null, copper: "SOT-23", pins: 3, mount: "SMD", padCount: 3 });
    expect(sot.status).toBe("match");
  });

  it("stays to check when the file says another mount, or the land has another count of pads", () => {
    expect(judgeRef("Q1", line("MOSFET N-CH 55V 49A TO 220"), { footprint: null, copper: "3 pads", pins: 3, mount: "SMD", padCount: 3 }).status).toBe("check");
    // The part stands on two pads of a five-pin land: it is not on its own land.
    expect(fileAgrees(line("MOSFET N-CH 55V 49A TO 220"), { pins: 3, mount: "THT", copper: "2 through-hole pads", padCount: 2 })).toBeNull();
    // Drilled pads under a part the file calls surface-mount.
    expect(fileAgrees(line("NPN SWITCHING TRANSISTOR SOT 23"), { pins: 3, mount: "SMD", copper: "3 through-hole pads", padCount: 3 })).toBeNull();
  });

  it("says nothing without the file's pin count, or a land under the part, or a part the rules know", () => {
    expect(fileAgrees(line("NPN SWITCHING TRANSISTOR SOT 23"), { pins: null, mount: "SMD", copper: "SOT-23", padCount: 3 })).toBeNull();
    expect(fileAgrees(line("NPN SWITCHING TRANSISTOR SOT 23"), { pins: 3, mount: "SMD", copper: null, padCount: null })).toBeNull();
    expect(fileAgrees(line("CUSTOM ASSEMBLY"), { pins: 3, mount: "SMD", copper: "SOT-23", padCount: 3 })).toBeNull();
  });

  it("reads the mount from the line's words when the part rules do not say", () => {
    expect(lineMount(null, "56E 3W TH 5% CFR RESISTOR")).toBe("THT");
    expect(lineMount(null, "SCHOTTKY DIODE 1A SURFACE MOUNT")).toBe("SMD");
    expect(lineMount(null, "FERRITE BEAD")).toBeNull();
  });

  it("takes a crystal's can pad as its own", () => {
    expect(pinsCheck(line("CRYSTAL 12.000 MHZ HC49"), 3)).toBeNull();
    expect(pinsCheck(line("CRYSTAL 12.000 MHZ HC49"), 5)?.level).toBe("mismatch");
    expect(judgeRef("Y1", line("CRYSTAL 12.000 MHZ HC49"), { footprint: null, copper: "1×3 through-hole, 2.54 mm", pins: 3, mount: "THT", padCount: 3 }).status).toBe("match");
  });

  it("compares the BoM's package with the land when the files name no footprint", () => {
    const j = judgeRef("R1", line("Resistor", { pkg: "0805" }), { footprint: null, copper: "0805", pins: 2, mount: "SMD", padCount: 2 });
    expect(j).toMatchObject({ status: "match" });
    expect(j.why).toMatch(/as the BoM says/);
    const words = judgeRef("J1", line("", { pkg: "1×4 through-hole, 2.54 mm" }), { footprint: null, copper: "1×4 through-hole, 2.54 mm" });
    expect(words.status).toBe("match");
    // Another chip size on the land is still a stop.
    expect(judgeRef("R2", line("Resistor", { pkg: "0603" }), { footprint: null, copper: "0805", pins: 2, mount: "SMD", padCount: 2 }).status).toBe("mismatch");
  });
});

describe("an electrolytic written maker's word first", () => {
  it("is a radial can on two leads, or an SMD can when the line says so", () => {
    expect(bodyForLine({ description: "ELECT. CAP 47MFD/63V" })).toMatchObject({ kind: "can", shape: "electrolytic", pins: 2 });
    expect(bodyForLine({ description: "ELECT. CAP SMD 47MFD/63V" })).toMatchObject({ kind: "can", shape: "smdcan" });
    expect(judgeRef("C7", line("ELECT. CAP 47MFD/63V"), { footprint: null, copper: "1×2 through-hole, 2.54 mm", pins: 2, mount: "THT", padCount: 2 }).status).toBe("match");
  });
});

describe("a package's width in the words", () => {
  it("is not read as its pin count", () => {
    const s = signature("DIGITAL ISOLATOR SOIC 300 mil SOIC 16 PIN");
    expect(s && signatureLabel(s)).toBe("SOIC-16");
    expect(signature("SOIC 300MIL")).toBeNull();
    expect(signatureLabel(signature("SOIC-8 3.9mm")!)).toBe("SOIC-8");
  });
});

describe("a BoM made from Gerbers and a placement file", () => {
  const placed = [
    { refDes: "R1", x: 10, y: 10, rotation: 0, side: "TOP", footprint: null, value: null, pins: 2, mount: "SMD", copper: "0805", padCount: 2 },
    { refDes: "R2", x: 14, y: 10, rotation: 0, side: "TOP", footprint: null, value: null, pins: 2, mount: "SMD", copper: "0805", padCount: 2 },
    { refDes: "J1", x: 30, y: 10, rotation: 90, side: "TOP", footprint: null, value: null, pins: 4, mount: "THT", copper: "1×4 through-hole, 2.54 mm", padCount: 4 },
    { refDes: "U1", x: 20, y: 20, rotation: 0, side: "BOTTOM", footprint: "SO8", value: "LM358", pins: 8, mount: "SMD", copper: "SOIC-8 1.27 mm", padCount: 8 },
  ];

  it("has the file's designators, each named by its footprint or the land it stands on", () => {
    const found = partsFromPlacements(placed);
    expect(found.source).toBe("placement");
    expect(found.parts.map((p) => p.ref)).toEqual(["R1", "R2", "J1", "U1"]);
    expect(found.parts.find((p) => p.ref === "J1")).toMatchObject({ package: "1×4 through-hole, 2.54 mm", tht: true, pads: 4 });
    expect(found.parts.find((p) => p.ref === "U1")).toMatchObject({ package: "SO8", side: "BOTTOM", value: "LM358" });
    const rows = bomRowsFromFound(found);
    // A header, the two 0805s on one line, the header and the IC.
    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r[0] === "R1, R2")?.[5]).toBe("0805");
  });
});

describe("a saved line today's reader knows is not fitted", () => {
  const saved = (dnp: boolean): SavedLine => ({ id: "l7", lineNo: 7, rawMpn: null, rawManufacturer: null, rawDescription: "NOT FITTED PARTS", rawPackage: null, refDes: "R1, R2", qtyPerBoard: 2, dnp, issues: [] });
  const read = (dnp: boolean): ReadLine => ({ lineNo: 7, rawMpn: null, rawManufacturer: null, description: "NOT FITTED PARTS", package: null, refDes: "R1, R2", qty: 2, dnp, issues: [] });

  it("is marked not fitted, and a line already marked is left alone", () => {
    expect(staleChecks([saved(false)], [read(true)])).toEqual([{ id: "l7", lineNo: 7, issues: [], dnp: true }]);
    expect(staleChecks([saved(true)], [read(true)])).toEqual([]);
  });
});
