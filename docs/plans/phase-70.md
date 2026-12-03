# Phase 70 — Choose the part, Mechanical parts as a step, Gerbers in folders and archives inside archives

Asked on 3 Dec 2026: "in the BoM there are several options for one placement: in the footprint give an option so the
user can select the particular MPN · that mechanical part, add it as a separate step · a Gerber zip sometimes has lots
of folders, and sometimes another zip inside the zip: fix that, get the Gerbers".

## Choose the part (step 3)

A BoM line that offers more than one part number for its places — "A / B" in the MPN cell, an alternates column
("MPN (Maker)" entries), a number written into the description — shows them side by side in **Choose the part** on the
footprint check, each with its package from our catalogue (or "not in our catalogue yet") and the one the line carries
ticked; the "To fix or check" table points to it ("2 part numbers · choose"). Taking another one sets that part on the
line (`chooseMpn` → `choosePart`, as Components does; a part not in the catalogue is found at the distributors and
added first), and the page is read again with it: the footprint check compares the chosen part's package with the
board. The options are read as the upload reads them (src/lib/bom/mpn-options.ts, scrub.ts); a slash inside one part
number ("LM2596S-5.0/NOPB") is not a second option.

## Mechanical parts: step 4

The hand-marking of Phase 67 is its own step, **4 · Mechanical parts**, marked optional (most boards have nothing to
mark, so it is never the step to take next). Line possible, Bare board, Components and Estimate are now 5–8. Its page
is /boms/<id>/mechanical; the tour's stop goes there.

## Gerbers in folders, archives inside archives

- Zips and RARs inside the upload are opened, and those inside them, down to four levels (`unzipDeep`,
  `openArchives`); each file keeps the folder it came from. A 7-Zip or gzip inside is named in the message.
- An archive with more than one set of layers (the board and its panel, this revision and the last, a copy) is read as
  one set (`pickLayerSet`): the folder with the most of the board's layers, one named for the Gerbers / fab / CAM before
  one named for a panel, an old revision, a stencil or drawings. A folder that draws the same copper, mask or legend
  again is left out; one that only adds a kind the set lacks (its drills) fills in; exact copies are dropped. The upload
  says which folder was read and which were left out.
- The board corpus (75 boards) reads exactly as before.

## Tests

`tests/unit/board-upload.test.ts` (a zip in a zip in a zip; the board and its panel with the drills beside them; an old
revision and a copy; a 7-Zip inside), `tests/unit/mpn-options.test.ts`, `tests/unit/workflow.test.ts` (eight steps),
`tests/e2e/mpn-choice.spec.ts` (a throwaway BoM with two part numbers for U2 and Gerbers as a zip in a zip: the board
is read, the other part number taken), `tests/e2e/mechanical-marks.spec.ts` (at its own step).
