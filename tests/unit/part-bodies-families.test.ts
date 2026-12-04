import { describe, expect, it } from "vitest";
import { bodyForLine } from "@/lib/board/bodies";
import { pinsOf } from "@/lib/board/lands";
import * as THREE from "three";
import { buildBody } from "@/vendor/circuitflow/partModels.js";

// One part number from each family the Phase 74 rules read, with what the maker's datasheet says its body is.
const b = (mpn: string, description = "", pkg = "") => bodyForLine({ mpn, description, pkg, refDes: "X1" });

describe("protection parts by part number", () => {
  it("varistors: the disc, its thickness by voltage, its seated height and lead spacing", () => {
    expect(b("S14K275")).toMatchObject({ shape: "disc", length: 15.5, width: 5, height: 18.5, pitch: 7.5 });
    expect(b("MOV-14D471K")).toMatchObject({ shape: "disc", length: 16.5, width: 5.4, height: 20, pitch: 7.5 });
    expect(b("14D471K", "VARISTOR 470V")).toMatchObject({ length: 16.5, pitch: 7.5 });
    expect(b("V275LA20AP")).toMatchObject({ shape: "disc", length: 17, width: 5.6, height: 20, pitch: 7.5 });
    expect(b("V14E275P")).toMatchObject({ length: 17, pitch: 7.5 });
    expect(b("ERZ-V14D471")).toMatchObject({ length: 15.5, pitch: 7.5 });
  });

  it("radial PPTCs by hold current: an RXEF110 is not an MF-R110", () => {
    expect(b("RXEF110")).toMatchObject({ shape: "disc", length: 12.8, width: 3, height: 17.5, pitch: 5.1 });
    expect(b("RXEF250")).toMatchObject({ pitch: 10.2 });
    expect(b("MF-R110")).toMatchObject({ length: 8.9, height: 14, pitch: 5.1 });
    expect(b("MF-RX110")).toMatchObject({ length: 13, width: 3.1, height: 18 });
  });

  it("a radial resettable fuse described in words, on a radial footprint, is not made an SMD 1812", () => {
    expect(b("HOUSE-PTC-1", "Resettable fuse 1.1A", "Fuse_BelFuse_0ZRE0005FF_L8.3mm_W3.8mm")).toBeNull();
    expect(b("HOUSE-PTC-2", "Resettable fuse 1.1A 1812", "")).toMatchObject({ kind: "chip", shape: "fuse" });
  });

  it("inrush NTCs, gas discharge tubes", () => {
    expect(b("B57237S0100M000")).toMatchObject({ shape: "disc", length: 15, width: 7, height: 22, pitch: 7.5 });
    expect(b("MF72-5D11")).toMatchObject({ length: 13, pitch: 7.5 });
    expect(b("5D-11", "NTC THERMISTOR 5R")).toMatchObject({ length: 13 });
    expect(b("2027-35-B")).toMatchObject({ shape: "axial", width: 8.4 });
  });

  it("TVS diodes take the package their series names, whatever the footprint column says", () => {
    expect(b("SMCJ90A", "Default Diode", "D_SMA")).toMatchObject({ kind: "molded", length: 7.11, width: 6.22 });
    expect(b("SMAJ5.0A")).toMatchObject({ length: 4.5, width: 2.79 });
    expect(b("SMBJ24CA")).toMatchObject({ length: 4.57, width: 3.94 });
    expect(b("P6KE200A")).toMatchObject({ shape: "axial", length: 6.55, width: 3.5 });
    expect(b("1.5KE400A")).toMatchObject({ shape: "axial", length: 9.5 });
  });

  it("bridge rectifiers: four leads, the package's own size", () => {
    expect(b("MB10S")).toMatchObject({ kind: "gullwing", pins: 4, length: 4.95, width: 4.1, height: 2.7 });
    expect(b("DF10M")).toMatchObject({ shape: "dip", pins: 4, pitch: 5.1 });
    expect(b("KBP206")).toMatchObject({ pins: 4, length: 14.75, pitch: 3.81 });
    expect(b("GBU8K")).toBeNull();
    expect(b("GBU810")).toMatchObject({ length: 22.3, height: 18.8 });
  });
});

describe("passives by part number", () => {
  it("radial cans whose size the maker writes into the part number", () => {
    expect(b("SD2A476M0811MPG180")).toMatchObject({ shape: "electrolytic", length: 8, height: 11.5, pitch: 3.5 });
    expect(b("EKZE101ELL101MJ20S")).toMatchObject({ length: 10, height: 20, pitch: 5 });
    expect(b("ESK107M050AH4AA")).toMatchObject({ length: 10, height: 20 });
  });

  it("film boxes, safety discs, chokes", () => {
    expect(b("MKS2C041001A00KSSD")).toMatchObject({ length: 7.2, width: 2.5, height: 6.5, pitch: 5 });
    expect(b("VY2102M35Y5US63V7")).toMatchObject({ shape: "disc", length: 9, pitch: 7.5 });
    expect(b("744821110")).toMatchObject({ length: 15.5, height: 18, pins: 4, pitch: 10 });
    expect(b("ACM4532-102-2P-T000")).toMatchObject({ length: 4.5, width: 3.2, height: 3, pins: 4 });
    expect(b("RLB0914-101KL")).toMatchObject({ length: 8.7, pitch: 5 });
  });
});

describe("electromechanical parts by part number", () => {
  it("a 6 mm tactile switch stands on four pins at the corners of 6.5 × 4.5 mm", () => {
    const sw = b("B3F-1005", "Tactile Switches 6MM THRU-HOLE", "SW_PUSH_6mm")!;
    expect(sw).toMatchObject({ shape: "tact", length: 6, width: 6, height: 4.5, pins: 4, pitch: 6.5 });
    const xs = pinsOf(sw).map((p) => p.x).sort((a, c) => a - c);
    const ys = pinsOf(sw).map((p) => p.y).sort((a, c) => a - c);
    expect(xs[3] - xs[0]).toBeCloseTo(6.5, 5);
    expect(ys[3] - ys[0]).toBeCloseTo(4.5, 5);
    expect(b("PTS645SM43SMTR92LFS")).toMatchObject({ kind: "gullwing", pins: 4 });
    expect(b("FSM4JH")).toMatchObject({ height: 5, pins: 4 });
    expect(b("TL1105SPF160Q")).toMatchObject({ shape: "tact", height: 4.3 });
  });

  it("relays, DIP switches, buzzers, coin-cell holders, jacks, headers", () => {
    expect(b("G5LE-1 DC12")).toMatchObject({ shape: "relay", length: 22.5, width: 16.5, height: 19, pins: 5 });
    expect(b("SRD-05VDC-SL-C")).toMatchObject({ shape: "relay", length: 19.2, pins: 5 });
    expect(b("G6K-2F-Y DC5")).toMatchObject({ shape: "dip", pins: 8 });
    expect(b("206-8")).toMatchObject({ shape: "dip", pins: 16, length: 22.5 });
    expect(b("CEM-1203(42)")).toMatchObject({ shape: "buzzer", length: 12, pitch: 6.5 });
    expect(b("3002")).toMatchObject({ length: 21.1, width: 19.9 });
    expect(b("HR911105A")).toMatchObject({ kind: "connector", length: 21.3 });
    expect(b("43650-0300")).toMatchObject({ kind: "connector", pins: 3, pitch: 3 });
    expect(b("1757255", "MSTBA 2,5/3-G-5,08")).toMatchObject({ shape: "terminal", pins: 3, pitch: 5.08 });
  });

  it("an automotive header is no 2.54 mm post strip, whatever its description says", () => {
    // The Aptiv SICMA 24-way 90° header: 46.2 along its pins, 40.2 deep, 27.3 tall, a housing over the board's own pins.
    const sicma = b("HCCPHPE24BKA90F", "Automotive Connectors 24 WAY PIN HEADER", "HCCPHPE24BKA90F")!;
    expect(sicma).toMatchObject({ kind: "connector", shape: "housing", length: 46.2, width: 40.2, height: 27.3, pins: 24 });
    expect(pinsOf(sicma)).toEqual([]);
    expect(b("HOUSE-AUTO-1", "Automotive Connectors 24 WAY PIN HEADER", "HOUSE_24W")).toBeNull();
    expect(b("HOUSE-HDR-1", "PIN HEADER 1X24 2.54MM", "")).toMatchObject({ shape: "header", pins: 24 });
  });
});

describe("a connector housing drawn from the board's own pins", () => {
  const mat = (color: number) => new THREE.MeshStandardMaterial({ color });
  const build = (extra: Record<string, unknown>) => buildBody(THREE, { ref: "J1", value: "", mpn: "", package: "", type: "other", w: 46.2, d: 40.2, h: 27.3, model: "housing", pins: 6, pitch: 2.54, ...extra }, 0.1, { mat, partPads: () => [] });
  const pins: [number, number, number][] = [[-5, -3, 2.2], [0, -3, 2], [5, -3, 2.2], [-5, 3, 2.2], [0, 3, 2], [5, 3, 2.2]];

  it("a right-angle header: one contact in the open face and one solder tail per real pin", () => {
    const { mesh } = build({ front: 1, land: [12.2, 8.2], over: 16, pinsAt: pins });
    expect(mesh.children).toHaveLength(12);
    // The tails go down through the board, under the pins' own places.
    const tails = mesh.children.filter((c: THREE.Object3D) => c.position.y < -1.3);
    expect(tails).toHaveLength(6);
    expect(tails.map((c: THREE.Object3D) => Math.round(c.position.x * 10))).toEqual(expect.arrayContaining([-5, 0, 5]));
  });

  it("a vertical one: a shroud open at the top over the same pins; with no pins known, the plain block", () => {
    expect(build({ pinsAt: pins }).mesh.children).toHaveLength(12);
    expect(build({}).mesh.children).toHaveLength(0);
  });
});
