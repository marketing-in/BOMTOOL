import { describe, expect, it } from "vitest";
import { pinsOf } from "@/lib/board/lands";
import { bodyForLine, fitToCopper, leadsOnCopper, pinsToCopper, terminalOnCopper, type BodySpec } from "@/lib/board/bodies";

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

describe("pins that stand where the board was drilled for them", () => {
  const on = (label: string) => ({ label });

  it("gives an axial part the lead spacing of its holes, whatever its family usually has", () => {
    const quarter = body("RES 2.2K OHM 1% 1/4W AXIAL");
    expect(quarter.pitch).toBe(10.16);
    expect(xs(leadsOnCopper(quarter, on("1×2 through-hole, 11 mm")))).toEqual([[-5.5, 0], [5.5, 0]]);
    expect(xs(leadsOnCopper(quarter, on("1×2 through-hole, 7.5 mm")))).toEqual([[-3.75, 0], [3.75, 0]]);
    // The body keeps its size where it has room, and is shortened where the holes leave less than the family's usual body needs.
    expect(leadsOnCopper(quarter, on("1×2 through-hole, 11 mm")).length).toBe(6.3);
    const twoWatt = leadsOnCopper(body("RES 33 OHM 5% 2W AXIAL"), on("1×2 through-hole, 15.5 mm"));
    expect([twoWatt.pitch, twoWatt.length, twoWatt.width]).toEqual([15.5, 13.1, 5]);
    // A diode the same way.
    expect(xs(leadsOnCopper(body("DIODE STANDARD 600V 1A DO41"), on("1×2 through-hole, 10.36 mm")))).toEqual([[-5.18, 0], [5.18, 0]]);
  });

  it("leaves every other body and every other copper alone", () => {
    const quarter = body("RES 2.2K OHM 1% 1/4W AXIAL");
    expect(leadsOnCopper(quarter, on("0805"))).toBe(quarter);
    expect(leadsOnCopper(quarter, on("3 through-hole pads, 5 mm"))).toBe(quarter);
    expect(leadsOnCopper(quarter, null)).toBe(quarter);
    const header = body("CONN HEADER VERT 2POS 2.54MM");
    expect(leadsOnCopper(header, on("1×2 through-hole, 5 mm"))).toBe(header);
  });

  it("stands a terminal block on two solder pins a pole when its land has them", () => {
    const one = body("TERM BLOCK 1POS 5.08MM PCB");
    expect(xs(one)).toEqual([[0, 0]]);
    const seated = terminalOnCopper(one, on("1×2 through-hole, 4 mm"));
    expect(xs(seated)).toEqual([[-2, 0], [2, 0]]);
    // Still one pole: only where its pins stand has changed.
    expect([seated.pins, seated.length]).toEqual([one.pins, one.length]);
    expect(xs(terminalOnCopper(body("TERM BLOCK 3POS 5.08MM"), on("1×6 through-hole, 2.54 mm")))).toHaveLength(6);
    // A land with as many holes as poles, or one that is no multiple of them, says nothing new.
    const two = body("TERM BLOCK 2POS 5.08MM");
    expect(terminalOnCopper(two, on("1×2 through-hole, 5.08 mm"))).toBe(two);
    expect(terminalOnCopper(two, on("1×3 through-hole, 5.08 mm"))).toBe(two);
    // Both corrections in one: what the viewer and the placer use.
    expect(xs(fitToCopper(one, on("1×2 through-hole, 4 mm")))).toEqual(xs(pinsToCopper(one, on("1×2 through-hole, 4 mm"))));
  });
});
