import { describe, expect, it } from "vitest";
import { meshFromVrml } from "@/lib/board/vrml-mesh";
import { kicadLook } from "@/lib/board/kicad-look";
import { kicadFootprint } from "@/knowledge/kicad-footprints";
import { bodyFor, type BodySpec } from "@/lib/board/bodies";

/** A model as kicad-packages3D writes one: named materials first, then a shape per face set. A 1 × 0.5 × 0.2 slab. */
const SLAB = `#VRML V2.0 utf8
Shape {
	appearance Appearance {material DEF PIN-01 Material {
		diffuseColor 0.824 0.82 0.781
		transparency 0.0
		}
	}
}
Shape {
	appearance Appearance {material DEF IC-BODY-EPOXY-04 Material {
		diffuseColor 0.148 0.145 0.145
		transparency 0.0
		}
	}
}
Shape { geometry IndexedFaceSet
{ creaseAngle 0.50 coordIndex [0,1,2,3,-1]
coord Coordinate { point [0 0 0.2,1 0 0.2,1 0.5 0.2,0 0.5 0.2]
}}
appearance Appearance{material USE IC-BODY-EPOXY-04 }
}
Shape { geometry IndexedFaceSet
{ creaseAngle 0.50 coordIndex [0,1,2,-1]
coord Coordinate { point [0 0 0,1 0 0,1 0.5 0]
}}
appearance Appearance{material USE PIN-01 }
}`;

const ints = (b64: string) => new Int16Array(new Uint8Array(Buffer.from(b64, "base64")).buffer);

describe("a KiCad model as our mesh", () => {
  it("is in millimetres, y up from the board, grouped by material, a quad as two triangles", () => {
    const m = meshFromVrml(SLAB)!;
    // Tenths of an inch: 1 × 0.5 × 0.2 units is 2.54 × 1.27 × 0.508 mm; KiCad's Z is our y, its Y our -z.
    expect(m.size).toEqual([2.54, 0.508, 1.27]);
    expect(m.top).toBe(0.508);
    expect(m.bottom).toBe(0);
    expect(m.triangles).toBe(3);
    expect(m.parts.map((p) => [p.c, p.m])).toEqual([["#262525", 0], ["#d2d1c7", 1]]);
    const body = ints(m.parts[0].p);
    // The corner at KiCad (1, 0.5, 0.2): x 2.54, y 0.508, z -1.27, to the nearest step of q (5 µm).
    for (const [k, want] of [2.54, 0.508, -1.27].entries()) expect(Math.abs(body[6 + k] * m.q - want)).toBeLessThanOrEqual(m.q / 2 + 1e-9);
  });

  it("is moved to the middle of the land, and turned when the body lies along the footprint's y", () => {
    const moved = meshFromVrml(SLAB, { centre: [1.27, 0] })!;
    expect(ints(moved.parts[0].p)[0] * moved.q).toBeCloseTo(-1.27, 3);
    const turned = meshFromVrml(SLAB, { turn: true })!;
    expect(turned.size).toEqual([1.27, 0.508, 2.54]);
  });

  it("is nothing without faces", () => {
    expect(meshFromVrml("#VRML V2.0 utf8\n")).toBeNull();
    expect(meshFromVrml("<html>not found</html>")).toBeNull();
  });
});

describe("which model a part is drawn with", () => {
  const soic8 = bodyFor({ family: "SOIC", name: "SOIC-8", lengthMm: 4.9, widthMm: 3.9, heightMm: 1.5, pinCount: 8 });
  const generic: BodySpec = { kind: "generic", length: 3, width: 3, height: 1.5, color: "#1f1f22", pins: 2, pitch: 1.27 };

  it("is the footprint's own model when the CAD data names a KiCad footprint", () => {
    expect(kicadLook({ footprint: "TSSOP-20_4.4x6.5mm_P0.65mm", body: generic })).toEqual({ key: "TSSOP-20_4.4X6.5MM_P0.65MM", exact: true, body: [6.5, 4.4] });
  });

  it("is the plain package of the family, nearest in size, for a name every library shares", () => {
    expect(kicadLook({ pkg: "SOIC-8", body: soic8 })).toMatchObject({ key: "SOIC-8_3.9X4.9MM_P1.27MM", exact: false });
    expect(kicadLook({ pkg: "LQFP-64", body: bodyFor({ family: "QFP", name: "LQFP-64", lengthMm: 10, widthMm: 10, heightMm: 1.4, pinCount: 64 }) })?.key).toBe("LQFP-64_10X10MM_P0.5MM");
    expect(kicadLook({ pkg: "QFN-24", body: bodyFor({ family: "QFN", name: "QFN-24", lengthMm: 4, widthMm: 4, heightMm: 0.9, pinCount: 24 }) })?.key).toMatch(/^QFN-24-1EP_4X4MM/);
    // A chip by its size and what it is; a header by its rows, ways and pitch; a can by its diameter and height.
    expect(kicadLook({ pkg: "0603", category: "mlcc", body: bodyFor({ family: "CHIP", lengthMm: 1.6, widthMm: 0.8, heightMm: 0.8 }, { category: "mlcc" }) })?.key).toBe("C_0603_1608METRIC");
    expect(kicadLook({ body: { kind: "connector", shape: "header", length: 12.7, width: 5.08, height: 8.5, color: "#1c1c1f", pins: 10, pitch: 2.54 } })?.key).toBe("PINHEADER_2X05_P2.54MM_VERTICAL");
    expect(kicadLook({ body: { kind: "can", shape: "smdcan", length: 6.6, width: 6.6, height: 7.7, color: "#c9ccd2", pins: 2, pitch: 2 } })?.key).toBe("CP_ELEC_6.3X7.7");
  });

  it("is none when nothing in the library passes for the part", () => {
    expect(kicadLook({ pkg: "Module", body: generic })).toBeNull();
    // A SOIC-8 body named as a 28-pin part: no 28-pin SOIC is near that size.
    expect(kicadLook({ pkg: "SOIC-28", body: soic8 })).toBeNull();
  });

  it("only ever names footprints that have a model", () => {
    for (const pkg of ["SOT-23", "SOT-223", "SMB", "TO-252"]) {
      const look = kicadLook({ pkg, body: bodyFor({ family: pkg.startsWith("S") ? "SOT" : "TO", name: pkg, lengthMm: kicadFootprint(pkg === "SMB" ? "D_SMB" : pkg === "TO-252" ? "TO-252-2" : pkg)!.body[0], widthMm: kicadFootprint(pkg === "SMB" ? "D_SMB" : pkg === "TO-252" ? "TO-252-2" : pkg)!.body[1], heightMm: 1.5, pinCount: 3 }) });
      expect(look && kicadFootprint(look.key)?.model).toBeTruthy();
    }
  });
});
