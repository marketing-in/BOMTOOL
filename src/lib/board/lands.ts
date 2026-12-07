/**
 * Where a part's own pins stand, in the part's frame (x along its length, mm, centred): the lands the 3D studio draws
 * under a part, and what the pins-on-pads check compares with the board's real pads. Pure.
 */
import { padsFor } from "./artwork";
import { THROUGH_HOLE_SHAPES, type BodySpec } from "./bodies";

/** Through-hole bodies: their pads are drilled, so the studio draws pins and the solder fillets underneath. */
export const isThroughHole = (b: BodySpec) => (b.shape ? THROUGH_HOLE_SHAPES.has(b.shape) : false) || b.kind === "connector";

/** A header whose length and width are its columns and rows at its pitch, as the body table makes them. */
export function onPinGrid(b: BodySpec): boolean {
  const pitch = b.pitch || 2.54;
  const [rows, cols] = [Math.round(b.width / pitch), Math.round(b.length / pitch)];
  return rows >= 1 && cols >= 1 && rows * cols === b.pins;
}

export type Land = { x: number; y: number; d: number };

/**
 * Drilled lands for the through-hole shapes whose pins are not one row along the body: a pin grid under a header, two
 * rows under a Mini-Fit or a bobbin, the two solder pins of a heatsink. Null: the pads the body's kind gives.
 */
export function drilledLands(b: BodySpec): Land[] | null {
  const pitch = b.pitch || 2.54;
  const grid = (cols: number, rows: number, dx: number, dy: number, d: number): Land[] =>
    Array.from({ length: cols * rows }, (_, i) => ({ x: ((i % cols) - (cols - 1) / 2) * dx, y: (Math.floor(i / cols) - (rows - 1) / 2) * dy, d }));
  switch (b.shape) {
    case "header": {
      if (!onPinGrid(b)) return null;
      const rows = Math.max(1, Math.round(b.width / pitch));
      return grid(Math.max(1, Math.round(b.pins / rows)), rows, pitch, pitch, pitch * 0.65);
    }
    case "box-header":
    case "latch-header":
      return grid(Math.max(1, Math.round(b.pins / 2)), 2, pitch, pitch, pitch * 0.65);
    case "minifit":
      // Mini-Fit pins: 4.2 mm along the row, the two rows 5.5 mm apart.
      return grid(Math.max(1, Math.round(b.pins / 2)), 2, pitch, 5.5, 2.8);
    case "kk-header":
      return grid(Math.max(1, b.pins), 1, pitch, 0, pitch * 0.65);
    case "transformer":
    case "ct-transformer": {
      const per = Math.max(1, Math.ceil(b.pins / 2));
      return grid(per, 2, Math.min(pitch, (b.length * 0.9) / per), Math.max(pitch, b.width - 3), 2.2);
    }
    // Leaded parts standing or lying on two or three pins in a line, the pins under the middle of the body.
    case "to220":
      return grid(Math.max(2, b.pins || 3), 1, pitch || 2.54, 0, 1.8);
    case "to92":
      // The middle lead bent out of the row (a triangle of holes): the outer two a pitch either side of it.
      if (b.bend && b.pins === 3) return [{ x: -pitch, y: 0, d: 1.2 }, { x: 0, y: b.bend, d: 1.2 }, { x: pitch, y: 0, d: 1.2 }];
      return grid(Math.max(2, b.pins || 3), 1, pitch || 1.27, 0, 1.2);
    case "terminal": {
      // One pin a pole, unless the land was drilled for more (two solder pins a pole).
      const [n, step] = b.solder ?? [b.pins, pitch];
      return grid(Math.max(1, n), 1, step, 0, Math.min(pitch, step) * 0.5);
    }
    // A tactile switch: its four pins at the corners of a rectangle, `pitch` along the body and 4.5 mm (5.0 mm for the
    // 12 mm types) across.
    case "tact":
      return grid(2, 2, pitch, pitch >= 10 ? 5.0 : 4.5, 1.0);
    // A housing over the board's own pin field: no pins of its own to lay out (their places are the copper's).
    case "housing":
      return [];
    case "disc":
    case "axial":
    case "electrolytic":
    case "buzzer":
    case "led":
    case "hc49":
      return grid(2, 1, pitch || b.length * 0.5, 0, 1.8);
    case "heatsink":
      return grid(b.pins, 1, pitch, 0, 3.6);
    default:
      return null;
  }
}


/** Every pin of a part as a point in its own frame: its drilled lands, else the pads its kind is soldered to. */
export function pinsOf(b: BodySpec): { x: number; y: number }[] {
  // Drawn the size of its land because nothing describes it: its pins are the board's own pads.
  if (b.noPins) return [];
  const lands = drilledLands(b);
  if (lands) return lands.map((q) => ({ x: q.x, y: q.y }));
  return padsFor(b).map((q) => ({ x: q.x, y: q.y }));
}
