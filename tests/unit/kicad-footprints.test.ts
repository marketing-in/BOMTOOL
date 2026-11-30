import { describe, expect, it } from "vitest";
import { kicadFootprint, kicadLibrary } from "@/knowledge/kicad-footprints";
import { kicadBody } from "@/lib/board/kicad-body";
import { bodyFromFootprint, mountFromFootprint } from "@/lib/board/find-parts";
import { snapPlacements, type SnapIn } from "@/lib/board/placement-snap";
import type { CopperPad } from "@/lib/board/copper-pads";

describe("KiCad's footprint library as knowledge", () => {
  it("is one release of the library, with its licence", () => {
    const lib = kicadLibrary();
    expect(lib.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(lib.footprints).toBeGreaterThan(14000);
    expect(lib.libraries).toBeGreaterThan(100);
    expect(lib.licence).toMatch(/CC-BY-SA 4\.0/);
  });

  it("finds a footprint by its own name, with or without its library, in any case", () => {
    const chip = kicadFootprint("C_0402_1005Metric")!;
    expect(chip).toMatchObject({ library: "Capacitor_SMD", throughHole: false, pins: 2, body: [1, 0.5], exposedPad: false });
    expect(kicadFootprint("Capacitor_SMD:C_0402_1005Metric")).toEqual(chip);
    expect(kicadFootprint("c_0402_1005metric")).toEqual(chip);
    const soic = kicadFootprint("SOIC-8_3.9x4.9mm_P1.27mm")!;
    expect(soic).toMatchObject({ library: "Package_SO", pins: 8, pitch: 1.27, body: [4.9, 3.9] });
    // The land reaches across the body, beyond its leads.
    expect(soic.land[1]).toBeGreaterThan(6);
    expect(kicadFootprint("QFN-32-1EP_5x5mm_P0.5mm_EP3.45x3.45mm")).toMatchObject({ pins: 33, pitch: 0.5, exposedPad: true });
    expect(kicadFootprint("PinHeader_2x05_P2.54mm_Vertical")).toMatchObject({ throughHole: true, pins: 10, pitch: 2.54 });
  });

  it("knows the few other names that mean one footprint only, and guesses nothing", () => {
    // A distributor's brackets, a bare chip size by what the part is, a diode outline, a shared package name.
    expect(kicadFootprint("0603 (1608 metric)")?.name).toBe("R_0603_1608METRIC");
    expect(kicadFootprint("0603", "C")?.name).toBe("C_0603_1608METRIC");
    expect(kicadFootprint("C_1210")?.name).toBe("C_1210_3225METRIC");
    expect(kicadFootprint("SOD-323")?.name).toBe("D_SOD-323");
    expect(kicadFootprint("SMB (DO-214AA)")?.name).toBe("D_SMB");
    // KiCad counts the tab as the fourth pin.
    expect(kicadFootprint("SOT-223 (DCY)")).toMatchObject({ name: "SOT-223", pins: 4, throughHole: false });
    expect(kicadFootprint("DPAK")?.name).toBe("TO-252-2");
    // A family and a pin count fit several footprints (a QFN-24 is 3, 4 or 5 mm square): not one of them is taken.
    expect(kicadFootprint("QFN-24")).toBeNull();
    expect(kicadFootprint("SOIC-8")).toBeNull();
    expect(kicadFootprint("Module")).toBeNull();
    expect(kicadFootprint(null)).toBeNull();
  });
});

describe("a body from a KiCad footprint", () => {
  it("is drawn as its family, at the footprint's own size", () => {
    expect(kicadBody("SOIC-8_3.9x4.9mm_P1.27mm")).toMatchObject({ kind: "gullwing", length: 4.9, width: 3.9, pins: 8, pitch: 1.27 });
    expect(kicadBody("LQFP-64_10x10mm_P0.5mm")).toMatchObject({ kind: "quad", length: 10, width: 10, pins: 64 });
    expect(kicadBody("PinHeader_2x05_P2.54mm_Vertical")).toMatchObject({ kind: "connector", shape: "header", pins: 10, height: 8.5 });
    expect(kicadBody("TO-220-3_Vertical")).toMatchObject({ kind: "power", shape: "to220" });
    expect(kicadBody("SOT-223-3_TabPin2")).toMatchObject({ kind: "gullwing", shape: "sot223", pins: 3 });
    expect(kicadBody("CP_Elec_6.3x7.7")).toMatchObject({ kind: "can", shape: "smdcan", height: 7.7 });
    expect(kicadBody("C_0603_1608Metric")).toMatchObject({ kind: "chip", length: 1.6, pins: 2 });
    expect(kicadBody("BERG_4PIN_1_27MM")).toBeNull();
  });

  it("is what a footprint name gives when no part is matched, and says how it is mounted", () => {
    expect(bodyFromFootprint("TSSOP-20_4.4x6.5mm_P0.65mm")).toMatchObject({ kind: "gullwing", length: 6.5, width: 4.4, pins: 20, pitch: 0.65 });
    expect(bodyFromFootprint("TSSOP-20_4.4x6.5mm_P0.65mm").land).toEqual(kicadFootprint("TSSOP-20_4.4x6.5mm_P0.65mm")!.land);
    expect(mountFromFootprint("DIP-8_W7.62mm")).toBe("THT");
    expect(mountFromFootprint("R_0805_2012Metric")).toBe("SMD");
    // A name outside the library is read as before.
    expect(bodyFromFootprint("BERG_4PIN_1_27MM")).toMatchObject({ kind: "connector", shape: "header", pins: 4 });
  });
});

describe("placing a part by its footprint's own land", () => {
  const pad = (x: number, y: number, w: number, h: number): CopperPad => ({ x, y, w, h, shape: "rect", hole: 0 });

  it("finds pads the body's size alone would not reach", () => {
    // A small body on a wide land: two pads 9 mm apart, the file's point at the centre.
    const top = [pad(15.5, 20, 2, 3), pad(24.5, 20, 2, 3)];
    const part = (land: [number, number] | null): SnapIn => ({ refDes: "L1", x: 20.3, y: 20, rotation: 0, side: "TOP", body: { kind: "generic", length: 5, width: 5, pins: 2, land } });
    expect(snapPlacements([part(null)], { top, bottom: [] }).parts[0].how).toBe("kept");
    const s = snapPlacements([part([11, 3])], { top, bottom: [] }).parts[0];
    expect(s).toMatchObject({ how: "pads", x: 20, y: 20 });
  });
});
