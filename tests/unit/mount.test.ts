import { describe, expect, it } from "vitest";
import { mountFromText, resolveMount } from "@/lib/board/mount";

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
