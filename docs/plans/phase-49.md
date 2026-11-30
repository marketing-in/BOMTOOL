# Phase 49 — Placements that belong to the board, large boards read safely, and an architecture report

## Why

An audit of every board on file (30 Nov 2026) found three faults:

1. **A foreign placement file was force-fitted.** A 7-part sample placement list uploaded with another board's
   Gerbers was shifted 46 × 116 mm onto a row of connector pins and reported as aligned. On a dense board a handful of
   points lands "within 1.5 mm of a pad" at some offset whatever the file is, so that count proves nothing.
2. **Parts left on pin 1.** On a pick-and-place file whose points are pin 1, a one-pin part on a large pad (the point
   near the pad's edge) and a two-pad part nobody sized (a battery clip, pads far apart) stayed where the file put them.
3. **Large boards on the live database.** The layer-by-layer view and both placement steps still picked the drawings
   apart in SQL. Postgres unpacks the whole value per expression; Neon's small compute runs out of memory (53200),
   the queries failed silently, and the board showed blank layers or was never placed.

Boards saved before Phase 44 were also aligned only when their 3D view was opened; the footprint check read them
unaligned.

## What

- `src/lib/board/placement-snap.ts`
  - `registerPlacements`: an offset is believed only when the file's chips come to rest on chip lands of their own
    size (`onOwnLand`: two alike pads as far apart as the chip is long, the point on one of them or half-way). Fewer
    than three chips: only for files of six parts or more.
  - One-pin parts take the pad their point is on (by the pad's rectangle, not its centre within 1 mm).
  - `widePair`: an unsized two-pad part on pin 1 goes half-way to the one alike pad in line with it; a row of alike
    pads is left alone.
- `src/server/placement-align.ts`: `ALIGNER = 2` kept on the board (`alignment.version`); `ensureAligned` re-aligns
  boards the current aligner has not done, once, and marks a board that cannot be aligned. The alignment is written
  beside whatever else the board's alignment holds.
- `src/server/workflow.ts`: `alignedOnce` (per request) before the footprint match and the fit check; the viewer
  uses it too.
- Safe reads: `placement-align.ts` and `placement-silk.ts` read the artwork in one plain read and pick layers in
  code; `board-thumb.ts` (`boardStackFor`) reads the slim artwork, which now carries each large drawing's head
  (`board-slim2` cache key).
- `docs/architecture/`: the architecture and workflow report (HTML source, PDF, the cover picture).

## Tests

`tests/unit/placement-snap.test.ts`: a foreign file on a dense board is not shifted; a one-pin part on the edge of a
large pad; a wide two-pad part on pin 1, and a row of alike pads left alone. Synthetic pads only.

## Checked on the boards on file

Demo gateway board 76/76 on pads · sensor board 19 on pads + 1 kept (the not-fitted alternate) · power board 139/139
from the silkscreen (untouched) · the two boards with another board's placements now red ("The Gerbers do not fit the
placements").
