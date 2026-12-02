# Phase 63 — What the first sweep taught the reader

The routine of the board-sweep skill, first round: the worst boards of each cause were looked at in their placement
pictures, and each fault was written as a rule for every board, with a made-up test.

## Faults found on public boards, and their rules

| What the picture showed | The rule | Where |
| --- | --- | --- |
| A board cut down to a 33 × 4 mm sliver, "a panel of 2 boards" | A panel's windows must hold most of the artwork. Two break-off tabs that repeat in the outline layer are not boards. | `panel.ts` `sameInEvery` |
| A 100 × 60 mm board drawn as 356 × 210 mm | The outline layer also held a drawing sheet. Where the outline reaches far beyond the holes and the copper, only the outline shapes round the copper are kept — when they still go all the way round it. | `normalise.ts` |
| A "2 × 4 pin header" lying across four resistors; a "1 × 3 strip" over three named pads | The print keeps parts apart: an outline holding exactly two lead pads is one part, and pads standing in different part outlines are never joined into a row. A ring the size of its pad is the pad's own mark; a box round pin 1 that shares a side with the box round the other pins is the same part. | `footprints.ts` `outlineOwners`, `throughHole` |
| Two facing brackets "[ ]" round a part not seen as its outline | A bracket marks two corners; two brackets facing each other are one outline, upright or lying down. | `silk-read.ts` `cornersOf` |
| A pin grid over chips that have a hole at each pad | A land drawn for a chip or a leaded part: when both surface pads of a land carry an overlapping hole, the holes are that land's. | `footprints.ts` `onSurfaceLand` |
| Position-file rows with long values dropped | A value of many words ("100 Ohm, 1%, 1/16W, 0402") is given back to its column whatever its length. | `centroid.ts` `splitAlignedTable` |

## Proof

- Sweep against the baseline of Phase 61 (44 scored boards): 2,525 → 2,568 designators on the right land. Up:
  one keyboard 0 → 22 (it had been cut to a sliver), the through-hole engine controller 132 → 163, an amplifier
  199 → 204, the large radio board 261 → 269, and three boards by one each; a motor board read on its own ties
  56 names instead of 42. Down: the dense radio panel 145 → 141 of 418 — brackets read as outlines move a few
  ties among the 90 it already has wrong, which is the crowded-board problem named below, not a rule too wide —
  and one board whose position file does not fit its Gerbers (not scored) by one.
- The customer boards on file: `scripts/placement-regress.ts` unchanged.
- Tests on made-up boards: `footprints.test.ts`, `silk-read.test.ts`, `board-set.test.ts`, `board.test.ts`.
- `READER` 6 → 7: saved boards read off the silkscreen are read again by themselves.

## What the sweep still shows

Dense two-sided boards (hundreds of 0402 parts, names printed in a tight block beside the parts) are the bulk of
what is left: names tied to a neighbour's land, and names read but too far from any land to tie. That is the next
round — and the honest limit of reading a silkscreen: a board that hides its designators needs a position file.
