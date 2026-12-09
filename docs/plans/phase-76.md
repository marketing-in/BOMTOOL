# Phase 76 — An old PADS set that would not read: the drill file by its fit, and a BoM the board contradicts

Asked on 4 Dec 2026, of a customer's production board (board B of Phase 71): "… Gerber is not working in the tool …
make it by its own knowledge and rules, not AI; then I check the second one myself."

## What was wrong (the customer's files were read locally; nothing of theirs is kept)

| Seen | Cause | General rule now |
| --- | --- | --- |
| Board 659 × 504 mm for a 305 × 175 mm board; 1674 "footprints"; no hole under any pad | The NC drill file has no header: inches in 3.3 digits with trailing zeros left out, plotted from another origin than the artwork. Read by the usual 2.4 default its holes were a tenth as far apart, off the board | `drill-fit.ts`: a drill file whose holes do not stand on the copper's pads is read in each format such files come in; the one reading and shift that puts nearly every hole on a pad centre is the file's. The set is rewritten with a note |
| Radial cans and other two-lead parts not placed | Pin 1 square, pin 2 round: the round rings were dropped as open vias | A ring one lead pitch from a square pad of its own hole and size is a pin |
| ICs and resistors "missing" beside their own free lands | The BoM's descriptions are a row out of step with its part numbers over a block of lines | `wordsOfAnother`: a line whose description names a neighbouring line's part (or stands in a run of such lines, or is a passive described as a power part) is tied by its part number and letters, and reported as "the description is another line's". A looser rule (any line the land contradicts) was tried and withdrawn: it put 8 names on wrong lands across the corpus |
| "(", "IS", "BY", "&", ":(QA)" as designators | Remarks in the designator cell; the sign-off row | Brackets are remarks, "&" joins; the sign-off row is no line |

## Result on that board

- Board 305.2 × 180.0 mm (the set's own note says 304.9 × 175.4); 906 footprints.
- 670 of 695 designators placed from the silkscreen (584 of 702 before, with seven of the 702 not designators at all).
- 38 placements reported where the BoM's line and the board disagree (the slipped block of ICs, resistors, transistors).
- Still not placed (25): three surge arresters whose six two-pin lands read as one 2 × 3 grid, and parts whose own
  land is not the usual one for their letter or was taken by a neighbour.

## With the position (XY) file, as it is uploaded in the app

The upload went through to the footprint check but said "0 % match — 674 to check by eye": the BoM has no package
column and the XY file no footprints, so nothing was compared by name, and 310 of the file's 897 parts stood on no land.

- The aligner takes a part's body from the part rules (its part number and description) when no package is named
  anywhere, and leaves out descriptions that are another line's.
- A part still on no land takes the land the silkscreen prints its designator at, when that is where the file puts
  it: 745 of 897 on their lands (587 before). Aligner version 4 re-aligns saved boards.
- With no footprint named on either side, the pads under a part and the package its description names — or a known
  two-pad body a little shorter than a chip-size land — agree as a match: 498 match, 170 to check by eye, 27 do not
  match (the slipped descriptions), where it had been 0 / 674 / 21.

## Tests (made-up boards and lines)

`tests/unit/drill-fit.test.ts`, and additions to `bom.test.ts`, `footprints.test.ts`, `place-from-silk.test.ts`.

## Phase 77 — Both given sets placed and cross-checked (4 Dec 2026)

Asked: "check the given files, there are two; make the placement, check it, report".

- More remarks in designator cells: a lone dash sets a remark off ("Q9 - Extra"), a designator starts with a
  letter ("20mm" is a length), a cell with a plain word of five letters or more is a remark, "to" joins a cable's ends.
- A position file that gives pin 1, not the middle, for through-hole parts: where the file's point stands on a pin of
  the land the silkscreen prints that designator at, the part is centred on that land (ALIGNER 5).
- The two sources of a placement — the position file and the silkscreen reading — are compared land by land
  (a throwaway script): 95.2 % agree on board B, 90.4 % on board A. Where they differ on chips the file
  is right (the silkscreen reading swaps neighbours in dense blocks); the app uses the file there.
