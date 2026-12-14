import { describe, expect, it } from "vitest";
import { mountFromCopper, mountFromText, resolveMount } from "@/lib/board/mount";

describe("what a part's own words say about its mount", () => {
  it("reads through-hole from a distributor's description", () => {
    expect(mountFromText("N-Channel 100 V 120A (Tc) 333W (Tc) Through Hole TO-220-3")).toBe("THT");
    expect(mountFromText("Diode 40 V 15A Through Hole TO-220AC")).toBe("THT");
    expect(mountFromText("Aluminium electrolytic 470 uF 35 V radial")).toBe("THT");
    expect(mountFromText("8-bit MCU", "PDIP-28")).toBe("THT");
    expect(mountFromText("1N4007 rectifier", "DO-41")).toBe("THT");
  });

  it("reads surface-mount from the words or from a package that only exists that way", () => {
    expect(mountFromText("10 kΩ ±1% 0.1 W 0603 thick-film chip resistor")).toBe("SMD");
    expect(mountFromText("MOSFET N-CH 60V Surface Mount D2PAK")).toBe("SMD");
    expect(mountFromText("LDO 3.3 V", "SOT-223")).toBe("SMD");
    // Written out, SMD decides: a hybrid connector is placed and reflowed, a DIP switch can be surface-mount.
    expect(mountFromText("USB Type-C 2.0 receptacle, 16-pin, SMD/THT hybrid")).toBe("SMD");
    expect(mountFromText("DIP switch 4 position SMD")).toBe("SMD");
  });

  it("puts a board-level heat sink in by hand, whatever package it names", () => {
    expect(mountFromText("Heat Sink TO-220 Aluminum 8.0W @ 80°C Board Level, Vertical")).toBe("THT");
    expect(mountFromText("Heatsink for D2PAK, surface mount")).toBe("SMD");
  });

  it("says nothing when the words do not", () => {
    expect(mountFromText("CONN HEADER BRKWY 4POS VERT GOLD")).toBeNull();
    expect(mountFromText(null, undefined, "")).toBeNull();
  });
});

describe("the mount the route plans with", () => {
  it("keeps a catalogue mount somebody chose", () => {
    expect(resolveMount({ catalogue: "THT", text: ["Surface Mount"] })).toBe("THT");
    expect(resolveMount({ catalogue: "PRESS_FIT", shape: "header" })).toBe("PRESS_FIT");
    expect(resolveMount({ catalogue: "CHASSIS" })).toBe("CHASSIS");
  });

  it("does not take the catalogue's SMD on trust: it is the default every looked-up part gets", () => {
    // The TO-220 parts and heat sinks that sent a 38 mm part to the pick-and-place.
    expect(resolveMount({ catalogue: "SMD", text: ["P-Channel 60 V 47A (Tc) 160W (Tc) Through Hole TO-220AB"] })).toBe("THT");
    expect(resolveMount({ catalogue: "SMD", text: ["Heat Sink TO-220 Aluminum Board Level"], shape: "heatsink" })).toBe("THT");
    // The words say nothing: drilled pads, then the footprint, then a body that only exists with leads.
    expect(resolveMount({ catalogue: "SMD", text: ["CONN HEADER 4POS 4.2MM VERT GOLD"], pads: "THT" })).toBe("THT");
    expect(resolveMount({ catalogue: "SMD", text: ["1:100 Current Sense Transformer"], shape: "ct-transformer" })).toBe("THT");
    expect(resolveMount({ catalogue: null, footprint: "THT" })).toBe("THT");
  });

  it("reads the land a part was placed on: drilled is through-hole, surface pads are surface-mount, a hole or one pad says nothing", () => {
    expect(mountFromCopper("2×10 through-hole, 2.54 mm")).toBe("THT");
    expect(mountFromCopper("3 through-hole pads, 5.08 mm")).toBe("THT");
    expect(mountFromCopper("DIP-8 2.54 mm")).toBe("THT");
    expect(mountFromCopper("0805")).toBe("SMD");
    expect(mountFromCopper("TSSOP-16 0.65 mm")).toBe("SMD");
    expect(mountFromCopper("QFN-24 + EP 0.5 mm")).toBe("SMD");
    expect(mountFromCopper("2 pads 9.4 × 1.3 mm")).toBe("SMD");
    expect(mountFromCopper("mounting hole")).toBeNull();
    expect(mountFromCopper("1 pad")).toBeNull();
    expect(mountFromCopper(null)).toBeNull();
    expect(mountFromCopper("  ")).toBeNull();
  });

  // Phase 87, P1·8: a board read off its Gerbers alone, with a BoM whose lines named another variant or the wrong
  // designators, split its joints wrongly between reflow and the wave. Made-up lines; the land decides.
  it("goes by the land over the line's words when there is no placement file", () => {
    // A resistor network on a line written for the through-hole SIP, standing on a TSSOP land: placed and reflowed.
    expect(resolveMount({ catalogue: null, text: ["Resistor array 4k7 x8, SIP-9"], pads: mountFromCopper("TSSOP-16 0.65 mm") })).toBe("SMD");
    // A line that says TO-220, on chip pads; an 8-pin DIP opto-isolator line, on an SOIC land.
    expect(resolveMount({ catalogue: "SMD", text: ["N-channel FET 60 V, TO220"], pads: mountFromCopper("0805") })).toBe("SMD");
    expect(resolveMount({ catalogue: null, text: ["Opto-isolator, DIP 8 pin"], pads: mountFromCopper("SOIC-8 1.27 mm") })).toBe("SMD");
    // A catalogue match to the through-hole variant of a part the board has as surface-mount.
    expect(resolveMount({ catalogue: "THT", text: ["Dual op-amp"], pads: "SMD" })).toBe("SMD");
    // And the other way: a line that says SMD over a drilled row of pins is through-hole.
    expect(resolveMount({ catalogue: null, text: ["Comparator x4, SOP-14"], pads: mountFromCopper("1×5 through-hole, 3.75 mm") })).toBe("THT");
    expect(resolveMount({ catalogue: null, text: ["Resistor 2k2 1% 0805"], pads: mountFromCopper("1×9 through-hole, 2.54 mm") })).toBe("THT");
  });

  it("keeps a hybrid on drilled pads with the mounter, press-fit as press-fit, and hardware as hardware", () => {
    expect(resolveMount({ catalogue: null, text: ["Micro-USB receptacle, SMT/THT"], pads: "THT" })).toBe("SMD");
    expect(resolveMount({ catalogue: null, text: ["Power jack, pin-in-paste"], pads: "THT" })).toBe("SMD");
    expect(resolveMount({ catalogue: "PRESS_FIT", pads: "THT" })).toBe("PRESS_FIT");
    expect(resolveMount({ catalogue: "CHASSIS", pads: "SMD" })).toBe("CHASSIS");
    expect(resolveMount({ catalogue: "CABLE", pads: "THT" })).toBe("CABLE");
    // A placement file's own column still comes first: it is this designator on this board.
    expect(resolveMount({ catalogue: null, text: ["Timer, DIP-8"], pads: "SMD", file: "THT" })).toBe("THT");
  });

  it("falls back to the words where the copper says nothing", () => {
    expect(resolveMount({ catalogue: "SMD", text: ["Diode 40 V 15A Through Hole TO-220AC"], pads: mountFromCopper("mounting hole") })).toBe("THT");
    expect(resolveMount({ catalogue: null, text: ["Resistor array, SIP-9"], pads: mountFromCopper("1 pad") })).toBe("THT");
  });

  it("leaves a surface-mount part surface-mount", () => {
    expect(resolveMount({ catalogue: "SMD", text: ["100 nF 50 V X7R 0603 MLCC"], pads: "SMD" })).toBe("SMD");
    // A hybrid connector stands on drilled pads for its shell, and is still placed by the machine.
    expect(resolveMount({ catalogue: "SMD", text: ["USB Type-C receptacle, SMD/THT hybrid"], pads: "THT" })).toBe("SMD");
    expect(resolveMount({ catalogue: "SMD", text: ["10-pin 1.27 mm dual-row SMD header"], shape: "header" })).toBe("SMD");
    expect(resolveMount({ catalogue: "SMD" })).toBe("SMD");
    expect(resolveMount({})).toBeNull();
    expect(resolveMount({ pads: "SMD" })).toBe("SMD");
  });
});
