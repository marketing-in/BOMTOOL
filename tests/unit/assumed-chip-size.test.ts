import { describe, expect, it } from "vitest";
import { bodyFromFootprint } from "@/lib/board/find-parts";
import { drawnBody } from "@/lib/board/drawn-body";
import { placedChipSize, smallestChip } from "@/lib/ops/chip-size";
import { asmParts, asmPartsFromFound } from "@/lib/feasibility/parts";
import { buildNeeds } from "@/lib/ops/machines";
import { padsOf } from "@/lib/feasibility/paste";

/**
 * Review finding 63: a footprint name that gives no size ("C", "R_SMD", "CAP") was drawn at its kind's usual size —
 * 1.6 × 0.8 mm — and that guess was read as an 0603. A board of 0402 chips came out "chips down to 0603". The guess is
 * now marked (`assumed`), the land under the part wins over it, and no chip size is read from it. Made-up board.
 */
const packages = [{ name: "0402", family: "CHIP", lengthMm: 1, widthMm: 0.5, heightMm: 0.35, pinCount: 2, pitchMm: null }];
/** An 0402 land as the aligner keeps it: the label it reads as, its extent, two pads. */
const land0402 = { label: "0402", length: 1.52, width: 0.62, pads: 2 };
/** Chips whose footprints are named only by their kind, and one named the IPC-7351 way. */
const board = [
  { ref: "C1", footprint: "C" },
  { ref: "R1", footprint: "R_SMD" },
  { ref: "C2", footprint: "CAP" },
  { ref: "C3", footprint: "CAPC1005X55N" },
];

const draw = (ref: string, footprint: string, copper: typeof land0402 | null) => drawnBody({ ref, pkg: null, line: null, footprint, copper, packages });

describe("a body assumed for its kind is never a chip size (review finding 63)", () => {
  it("marks a footprint name that gives no size, and only that", () => {
    for (const [f, kind] of [["C", "capacitor"], ["R_SMD", "resistor"], ["CAP", "capacitor"]] as const) {
      expect(bodyFromFootprint(f, kind)).toMatchObject({ kind: "chip", length: 1.6, width: 0.8, assumed: true });
    }
    // A size in the name is read, not assumed.
    expect(bodyFromFootprint("C_0603_1608Metric", "capacitor").assumed).toBeUndefined();
    expect(bodyFromFootprint("0805", "resistor").assumed).toBeUndefined();
    expect(bodyFromFootprint("SOIC-8_L4.9-W3.9-P1.27-LS6.0-BL").assumed).toBeUndefined();
  });

  it("reads an IPC-7351 chip name as the size it states", () => {
    expect(bodyFromFootprint("CAPC1005X55N", "capacitor")).toMatchObject({ kind: "chip", length: 1, width: 0.5 });
    expect(bodyFromFootprint("CAPC1005X55N", "capacitor").assumed).toBeUndefined();
    expect(bodyFromFootprint("RESC1608X55N", "resistor")).toMatchObject({ length: 1.6, width: 0.8 });
    expect(placedChipSize({ refDes: "C3", pkg: null, footprint: "CAPC1005X55N", body: draw("C3", "CAPC1005X55N", null) })).toBe("0402");
  });

  it("on 0402 lands: drawn as the land, and the route reads 0402, not 0603", () => {
    for (const { ref, footprint } of board) {
      const body = draw(ref, footprint, land0402);
      expect([body.length, body.width]).toEqual([1, 0.5]);
      expect(body.assumed).toBeUndefined();
      expect(placedChipSize({ refDes: ref, pkg: null, footprint, body })).toBe("0402");
    }
  });

  it("with no land to read: the usual size is drawn, marked, and gives no chip size", () => {
    for (const { ref, footprint } of board.slice(0, 3)) {
      const body = draw(ref, footprint, null);
      expect(body).toMatchObject({ length: 1.6, width: 0.8, assumed: true });
      expect(placedChipSize({ refDes: ref, pkg: null, footprint, body })).toBeNull();
    }
  });

  it("the smallest chip, the line fit and the paste never use an assumed size", () => {
    const route = [{ key: "place-top", side: "TOP" as const, refs: board.map((b) => b.ref) }];
    const viewer = (copper: typeof land0402 | null) => board.map(({ ref, footprint }) => ({ refDes: ref, side: "TOP" as const, body: draw(ref, footprint, copper), pkg: null, dnp: false }));
    const fit = (copper: typeof land0402 | null) => {
      const asm = asmParts(viewer(copper), route).parts;
      return { smallest: smallestChip(asm), needs: buildNeeds(asm, { widthMm: 50, heightMm: 40, thicknessMm: 1.6 }).smt.smallestChip, asm };
    };
    // On their lands every chip is an 0402.
    expect(fit(land0402)).toMatchObject({ smallest: "0402", needs: "0402" });
    // No lands: only the IPC name says a size; the three guesses say none (they read "0603" before).
    const bare = fit(null);
    expect([bare.smallest, bare.needs]).toEqual(["0402", "0402"]);
    const c1 = bare.asm.find((p) => p.refDes === "C1")!;
    expect(c1.assumed).toBe(true);
    expect(smallestChip(bare.asm.filter((p) => p.refDes !== "C3"))).toBeNull();
    // The paste for a guessed chip is not an 0603's pads.
    expect(padsOf(c1).areaMm2).not.toBe(padsOf({ ...c1, assumed: false }).areaMm2);
    // A quick look's parts carry the mark the same way.
    const found = asmPartsFromFound([{ ref: "C1", side: "TOP", package: "2-pad SMD, 1.37 mm", pads: 2, tht: false }], () => bodyFromFootprint("C", "capacitor"));
    expect(found[0].assumed).toBe(true);
    expect(smallestChip(found)).toBeNull();
  });
});
