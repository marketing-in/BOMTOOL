import { describe, expect, it } from "vitest";
import { pinsOf } from "@/lib/board/lands";
import { bodyForLine, type BodySpec } from "@/lib/board/bodies";

const body = (description: string, pkg = "", mpn = "HOUSE-1", refDes = "X1") => bodyForLine({ mpn, description, pkg, refDes })!;
const xs = (b: BodySpec) => pinsOf(b).map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]);

describe("where a part's own pins stand", () => {
  it("puts leaded parts on their pins in a line, under the middle of the body", () => {
    // A standing TO-220: three leads at 2.54 mm.
    expect(xs(body("MOSFET N-CH 100V 33A Through Hole TO-220-3"))).toEqual([[-2.54, 0], [0, 0], [2.54, 0]]);
    // An axial 5 W resistor: its two leads 25.4 mm apart.
    expect(xs(body("Wirewound Resistors - Through Hole 5W 1 ohm 1%", "Axial", "HOUSE-2", "R1"))).toEqual([[-12.7, 0], [12.7, 0]]);
    // A buzzer on 7.6 mm.
    expect(xs(body("5V BUZZER - PCB MOUNT", "BUZZER"))).toEqual([[-3.8, 0], [3.8, 0]]);
    // A wire-to-board header: one row at its own pitch.
    expect(xs(body("4 Positions Header Connector 0.156\" (3.96mm) Through Hole Tin", "", "B4P-VH"))).toEqual([[-5.94, 0], [-1.98, 0], [1.98, 0], [5.94, 0]]);
  });

  it("gives a SOT-223 three leads on one side and its tab on the other", () => {
    const pins = xs(body("IC REG LINEAR ADJ 1A", "SOT-223"));
    expect(pins).toHaveLength(4);
    const [tab, ...leads] = pins;
    expect(tab[0]).toBe(0);
    expect(leads.map((p) => p[0])).toEqual([-2.3, 0, 2.3]);
    // The tab on the far side of the body from the leads.
    expect(Math.sign(tab[1])).toBe(-Math.sign(leads[0][1]));
  });

  it("stands a two-row header on its pin grid", () => {
    expect(pinsOf(body("Headers & Wire Housings 14 Ckt Housing", "", "55959-1430"))).toHaveLength(14);
  });
});
