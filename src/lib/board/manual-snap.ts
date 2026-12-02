import type { Prisma } from "@prisma/client";

/**
 * A placement the user marked by hand on the board (Phase 67): a screw, a standoff, a power module under the board.
 * Stored with `snap: "manual"`. No reading of the board replaces it, the pad aligner never moves it, and it does not
 * count as a file that placed the board's parts.
 */
export const MANUAL = "manual";

/** Every placement but those marked by hand. */
export const NOT_MANUAL: Prisma.PlacementWhereInput = { OR: [{ snap: null }, { snap: { not: MANUAL } }] };

/** Placements a file gave (a pick-and-place file, a placement sheet, the Gerbers' own data): not read off the silkscreen, not marked by hand. */
export const FROM_FILES: Prisma.PlacementWhereInput = { OR: [{ snap: null }, { snap: { notIn: ["silk", MANUAL] } }] };

export type Box = { x: number; y: number; w: number; h: number };

/** Board millimetres (y up) to the board studio's (centred on the board's box, y down), and back. */
export const toStudio = (b: Box, x: number, y: number) => ({ x: x - b.x - b.w / 2, y: -(y - b.y - b.h / 2) });
export const fromStudio = (b: Box, x: number, y: number) => ({ x: x + b.x + b.w / 2, y: -y + b.y + b.h / 2 });
