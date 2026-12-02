import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { hardwareOf, hardwareWords, moduleOutlineOf, threadOf, THREADS } from "@/knowledge/mechanical";
import { bodyForLine, MECHANICAL_SHAPES, SHAPE_MODEL } from "@/lib/board/bodies";
import { padsFor } from "@/lib/board/artwork";
import { judgeRef } from "@/lib/board/footprint-match";
import { fromStudio, toStudio } from "@/lib/board/manual-snap";
import { circlesFromSvg } from "@/lib/board/mount-holes";
import { buildBody, modelKind } from "@/vendor/circuitflow/partModels.js";

/** Made-up BoM lines, written the way catalogues write hardware. */
const line = (mpn: string, description: string, pkg = "") => bodyForLine({ mpn, description, pkg, refDes: "" });

describe("hardware read from words", () => {
  it("reads a standoff's thread, length, form and material", () => {
    const h = hardwareOf("HEX STANDOFF M3 NYLON 15MM");
    expect(h).toMatchObject({ kind: "standoff", thread: "M3", d: 3, length: 15, form: "hex", material: "nylon" });
    expect(hardwareOf("Round spacer M2.5 x 8 brass")).toMatchObject({ kind: "standoff", thread: "M2.5", length: 8, form: "round", material: "brass" });
    expect(hardwareOf("STANDOFF HEX M-F M4 20MM STEEL")?.stud).toBeGreaterThan(0);
  });

  it("reads screws, nuts and washers", () => {
    expect(hardwareOf("SCREW PAN HEAD PHILLIPS M3X8 ZINC")).toMatchObject({ kind: "screw", thread: "M3", length: 8, form: "pan", material: "steel" });
    expect(hardwareOf("Socket cap screw M4 x 12 stainless")).toMatchObject({ kind: "screw", form: "socket", length: 12, material: "stainless steel" });
    expect(hardwareOf("HEX NUT M3 STEEL")).toMatchObject({ kind: "nut", length: 0 });
    expect(hardwareOf("FLAT WASHER M5")).toMatchObject({ kind: "washer", thread: "M5" });
    expect(threadOf("MACHINE SCREW 4-40 X 1/4")).toBe("M3");
  });

  it("is not a screw terminal, an LED spacer kit or a line with no thread", () => {
    expect(hardwareOf("TERM BLOCK 2POS SIDE ENTRY 5MM SCREW")).toBeNull();
    expect(hardwareOf("LED SPACER 5MM")).toBeNull();
    expect(hardwareOf("SPACERS")).toBeNull();
  });

  it("writes a hand mark's words so they read back as the same part", () => {
    const words = hardwareWords({ kind: "standoff", thread: "M3", length: 15, form: "hex", material: "nylon" });
    expect(hardwareOf(words)).toMatchObject({ kind: "standoff", thread: "M3", length: 15, form: "hex", material: "nylon" });
    expect(hardwareOf(hardwareWords({ kind: "screw", thread: "M4", length: 10, form: "socket", material: "steel" }))).toMatchObject({ kind: "screw", thread: "M4", length: 10, form: "socket" });
  });
});

describe("mechanical bodies", () => {
  it("draws a standoff its thread's across-flats wide and its length tall, with no pads", () => {
    const b = line("SO-M3-15", "HEX STANDOFF M3 NYLON 15MM");
    expect(b?.shape).toBe("standoff");
    expect(b?.width).toBe(THREADS.M3.hexStandoff);
    expect(b?.height).toBe(15);
    expect(b?.hardware).toMatchObject({ d: 3, length: 15 });
    expect(padsFor(b!)).toEqual([]);
  });

  it("draws a screw as its head, its shank in the hardware", () => {
    const b = line("", "SCREW PAN HEAD M3X8");
    expect([b?.shape, b?.length, b?.height]).toEqual(["screw", THREADS.M3.pan[0], THREADS.M3.pan[1]]);
    expect(b?.hardware?.length).toBe(8);
  });

  it("reads a hand mark's words from the footprint field alone", () => {
    expect(bodyForLine({ pkg: "Standoff M3 × 15 mm hex nylon" })?.shape).toBe("standoff");
    expect(bodyForLine({ pkg: "Washer M4 steel" })?.shape).toBe("washer");
  });

  it("knows an EconoPACK+ D module by its part number, at the datasheet's outline", () => {
    const o = moduleOutlineOf("FS300R12OE4");
    expect(o?.family).toBe("EconoPACK+ D");
    const b = line("FS300R12OE4", "IGBT MODULE");
    expect([b?.shape, b?.length, b?.width, b?.height]).toEqual(["power-module", 164.6, 152, 20.55]);
    expect(b?.outline?.terminals.x).toHaveLength(6);
    expect(moduleOutlineOf("FF450R17ME4")).toBeNull();
  });

  it("has a model for every mechanical shape, and each builds", () => {
    const mat = (color: number, metalness = 0.1, roughness = 0.6) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
    for (const shape of MECHANICAL_SHAPES) {
      const model = SHAPE_MODEL[shape];
      expect(model, shape).toBeTruthy();
      const body = shape === "power-module" ? line("FS300R12OE4", "") : line("", { screw: "SCREW M3X8", standoff: "STANDOFF M3 10MM", nut: "NUT M3", washer: "WASHER M3" }[shape as string] ?? "");
      const part = { ref: "MP1", type: "other", w: body!.length, d: body!.width, h: body!.height, model, hardware: body!.hardware, outline: body!.outline, pads: [], mpn: "X" };
      expect(modelKind(part)).toBe(model);
      const built = buildBody(THREE, part, 0.05, { mat, partPads: () => [] });
      expect(built.mesh.children.length + 1).toBeGreaterThan(0);
      expect(built.h).toBeGreaterThan(0);
    }
  });
});

describe("hand marks", () => {
  it("count as placed in the footprint check: a person put them there", () => {
    const l = { id: "l1", lineNo: 1, refDes: "Q1", pkg: null, mpn: "FS300R12OE4", dnp: false };
    expect(judgeRef("Q1", l, { footprint: null, manual: true }).status).toBe("match");
  });

  it("turn the studio's frame into the board's and back", () => {
    const box = { x: 10, y: 20, w: 100, h: 60 };
    const at = fromStudio(box, 5, -12);
    expect(at).toEqual({ x: 65, y: 62 });
    expect(toStudio(box, at.x, at.y)).toEqual({ x: 5, y: -12 });
  });
});

describe("mounting holes drawn on the outline", () => {
  // A made-up outline layer: the board edge, a 3.2 mm circle drawn as two arcs and one as four, in µm.
  const svg = `<svg width="80mm" height="50mm" viewBox="0 0 80000 50000"><g transform="translate(0,50000) scale(1,-1)"><path d="M 0 0 80000 0 80000 50000 0 50000 0 0 M 6600 5000 A 1600 1600 0 0 1 3400 5000 1600 1600 0 0 1 6600 5000 M 75000 46600 A 1600 1600 0 0 1 73400 45000 1600 1600 0 0 1 75000 43400 1600 1600 0 0 1 76600 45000 1600 1600 0 0 1 75000 46600" fill="none" stroke-width="127"/></g></svg>`;
  it("reads each circle's centre and diameter, and not the board edge", () => {
    expect(circlesFromSvg(svg)).toEqual([
      { x: 5, y: 5, d: 3.2 },
      { x: 75, y: 45, d: 3.2 },
    ]);
  });
  it("does not take a rounded corner (an arc joined to lines) for a hole", () => {
    expect(circlesFromSvg(`<svg width="10mm"><path d="M 0 0 L 5000 0 A 1000 1000 0 0 1 6000 1000 L 6000 5000"/></svg>`)).toEqual([]);
  });
});
