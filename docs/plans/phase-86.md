# Phase 86 — The accuracy report: angles, positions, board size, part numbers, totals

Asked on 10 Dec 2026, with a tester's accuracy report of the live site run against a customer's board (BoM, XY file,
Gerbers, fab drawing): "still the report say not have the accuracy, fix it". The report lists eight defects. Each is
fixed by a general rule with a made-up test, never by a rule for this board or customer.

## The eight defects

| # | Report says | Cause found | Now |
| --- | --- | --- | --- |
| 1 | Polarised and multi-pin parts turned wrong; hundreds exactly 180° out (High) | The XY reader did not know the angle column header "Orient." (PADS), so every part was stored at 0°. The aligner then turned each part only to fit its land, and a symmetric land cannot tell a half-turn, so half came out reversed | "orient" is read as the angle (`src/lib/board/centroid.ts`). A part that already sits on its pads is turned only for a sign: the square pin-1 pad, a silkscreen mark, the file's own point on one pad; with none, the file's angle keeps the half-turn (`placement-snap.ts` `turnToPins`). A silkscreen reading's bare axis is no longer a hint. Bottom-side angles are read the way the file's own pin-1 points say, only when the top side confirms it (`readFileAngles`). On the tester's board: exactly 180° out 412 → 2; polarised/multi-pin parts agreeing with the file 146 → 261 of 280 |
| 2 | Parts drawn 1–7.6 mm off the XY point in pin-pitch steps (High) | Mostly not a fault: for large leaded parts the file gives pin 1 (or the CAD footprint's origin), not the middle; the app draws the part on its real land. 845 of 857 parts have their pins on pads | Each part keeps the file's own point beside the drawn one: the step-3 film gives `data-file-x/-y/-rotation` next to `data-x/-y/-rotation`, and the hover card and the 3D part card say "File / Drawn" with the reason ("The file gives pin 1 here; drawn at the middle of its land, 5.08 mm away") (`src/lib/board/placed-note.ts`) |
| 3 | Board height over-measured by about 6.7 mm (Medium) | The size was the extent of everything drawn, and the Gerbers letter a layer name below the board edge | The board is the largest closed contour that holds the pads: on the outline layer, or the same contour drawn on two or more layers; else the extent, with an amber note saying so (`src/lib/board/board-edge.ts`). The tester's board now measures within 0.1 mm of its fab drawing; fab quotes drop about 4 % with it |
| 4 | A free-text "MFG Part number" column preferred over the clean MPN column (Medium) | The reader took the first part-number column it found | Every part-number column is read; a cell of words is not a part number; the clean number wins (`src/lib/bom/part-sources.ts` `settleSources`, `scrub.ts` `readPartNumberCell`) |
| 5 | Two different part numbers on one line resolved silently (Medium) | The second column was never compared | New red flag `MPN_CONFLICT` ("Two part numbers on one line", its own group on the mismatch page); `MAKER_CONFLICT` amber where no second part-number column names the maker. Packing endings ("R2", "/NOPB", "-TR") are not conflicts (`samePartNumber`, `nearPartNumber`) |
| 6 | "J8 to J10" ranges and "TP23,TP24" not flagged (Medium) | Ranges written in words were not expanded | New amber flag `REFDES_TO_RANGE`; "to" ranges are expanded and counted against the quantity (`src/lib/refdes.ts` `toJoins`) |
| 7 | Rounded "from" figures don't add up (Low) | Each figure was rounded on its own from unrounded parts | The board price is cut once; the lot is the shown board price × quantity; GST is taken from the shown figures; the total is the shown parts added (`src/lib/costing/components.ts` `shownPrices`) |
| 8 | 11 drawn parts with no XY point within 8 mm (Low) | Not a fault: all 11 are large leaded parts whose file point is pin 1, 6–20 mm from their land's middle; the report's greedy match gave their point to a nearer neighbour. 10 of 11 have every pin on a pad | Covered by the File / Drawn note of defect 2 |

## Versions (saved boards are brought up to date once, on their next view)

- `ALIGNER` 8 → 9 (`src/server/placement-align.ts`): placements re-aligned with the new turning rules.
- `BOARD_EDGE = 1` in the bring-up-to-date stamp (`src/server/up-to-date.ts` `measureEdgeAgain`): the board measured again.
- `LINE_CHECKS_VERSION` 4 → 5, `SUBSTITUTION_VERSION` 2 → 3: the new BoM flags.

Found while checking the screens: the first view of a saved board after an update could show the old figures (step 2
showed the old board size once, then the new one on reload). Next renders a page beside its layout, not after it, and
only the layout waited for the update. Now the layout and every BoM page wait for the same run, once per request
(`src/server/up-to-date-once.ts`, called from the layout, `openRevision` and the view pages).

A saved board whose XY file was read with every angle 0° keeps 0°: the file's bytes are not stored, so it must be
uploaded again. The viewer now says so on such a board.

## Tests

New: `tests/unit/file-angles.test.ts`, `tests/unit/board-edge.test.ts`, `tests/unit/bom-part-sources.test.ts`,
`tests/unit/price-group.test.ts`; added to `placement-file-pins.test.ts`, `bom.test.ts`, `assistant.test.ts`. All on
made-up boards and lines. Corpus sweep (75 public boards): 2657 of 5306 on the right land before and after; 72 boards
keep their size, three are now measured on their real outline instead of a frame or a stray mark.

Skills: `bom-verification` (the "Orient." column, the board edge rule), `gerbonara-crosscheck`, `board-sweep`.

## Left open

- Body choice, not turning: a 9-pin resistor network drawn as a 2-pin body (`drawn-body.ts` `contradicts` does not
  count a 2-pin generic body as contradicted); a 3-pin header on a 4-hole land not moved to its square-pad end; a
  relay and a module on a land with more holes than the body; transformers, heatsinks and spark gaps have no standard
  pin layout.
- A drawn rails frame is now taken as the board edge: a railed panel is quoted at the single board's size.
- A fractional strip quantity (0.05) is stored as a whole number; keeping it needs a schema change.
- Maker conflicts are not flagged where the maker column names a second source.
- The LED model draws no polarity flat: which electrode is pin 1 differs between CAD libraries.
- One KiCad public board suggests the bottom-side mirror may be a half-turn off for KiCad through-hole parts; one
  part, below the rule's threshold.
