/**
 * One BoM line picked out on the board (the Components step's 3D view): which placed designators are that line's, and
 * which side of the board to show them from. Pure.
 */

type Placed = { refDes: string; lineId?: string | null; side: "TOP" | "BOTTOM" };

/** The designators placed on the board for this BoM line, in the order a person counts them (R2 before R10); none for no line. */
export function lineDesignators(parts: readonly Placed[], lineId: string | null | undefined): string[] {
  if (!lineId) return [];
  return parts
    .filter((p) => p.lineId === lineId)
    .map((p) => p.refDes)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }));
}

/**
 * The side to look at the line from: the bottom only when every one of its parts is there, the top when any is on the
 * top; null when the line has nothing placed (the view stays as it is).
 */
export function lineSide(parts: readonly Placed[], lineId: string | null | undefined): "TOP" | "BOTTOM" | null {
  if (!lineId) return null;
  const mine = parts.filter((p) => p.lineId === lineId);
  if (!mine.length) return null;
  return mine.every((p) => p.side === "BOTTOM") ? "BOTTOM" : "TOP";
}
