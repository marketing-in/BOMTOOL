# Phase 71 — A house BoM with a two-line header, and PADS Gerbers in folders

Reported on 3 Dec 2026: "I uploaded it but the BoM says no placement". A customer's production board's BoM (an .xls; board A below) was read with
two columns only, Description and Qty: no designators, so the board had nothing to place. And the board files that
went with it were another board's; the board's own Gerbers (a PADS Layout CAM zip in folders) were not read at all.

## What was wrong, and the general rules now

- **Designators under "Circuit ID".** "Circuit ID / Circuit Ref" is a designator column (checked against its cells, as
  "Location" and "Position" are).
- **A header over two lines.** The part-number names were on the line above the header ("MFG Part number · Make ·
  MPN" over "… Qty | | | Remarks"). The row above now names the columns the header row leaves empty or covers with a word
  no field takes, when it names at least two (a title line is never read as a header) (`headerAcross`).
- **The maker in the part-number cell.** "Nichicon / UVR1E102MPD": the first entry has no figure and the next
  has, so it is the maker — taken off the part number, and the line's maker when the BoM gives none.
- **PADS Layout CAM output.** "Routing/art001.pho … art004.pho" are copper levels 1–4 (the highest level is the
  bottom), "sst/sm/sp<level>…" the silkscreen, mask and paste of level 1 (top) or the last (bottom), "dd…" the drill
  drawing; each is stamped with its X2 file function so every later reading agrees.
- **No designator column, no board check.** A BoM uploaded with its board files but no designator column read now
  stops at the mapping page ("No column of designators was found…"), instead of going on to an empty board.

## On the customer's own files (read with the app's readers, nothing saved)

BoM: Circuit ID → 911 designators, MFG Part number → MPN, Make → maker. Gerbers: 10 layers, 1,686 footprints, 535
designators read off the silkscreen, 377 of 911 placed from it alone. The board's XY file (934 placements, mils) fits
the Gerbers (274.8 × 158 mm): uploaded with them, every part is placed.

## Tests

`tests/unit/bom.test.ts` (a made-up house BoM laid out the same way), `tests/unit/board-upload.test.ts` (a made-up
PADS CAM zip in folders). The 75-board corpus reads exactly as before.

## Then (same day): designators by what the column holds, and an XY file in the BoM's place

- **A designator column no header names** ("Circuit ID" was one; the same customer's second board, board B, has no header at all): a column
  no field took whose cells are mostly designators with the usual letters in front ("C1", "R1-R4", "J1, C3") is taken as
  the designators — a guess, so the mapping page still asks (`designatorColumn`). A column of part numbers ("BC547",
  "LM358") or item codes is not one.
- **A placement (XY) file given as the BoM** ("RefDes | Layer | Orient. | X | Y", no part number, description or value:
  `isPlacementOnly`) goes with the board files and places the parts; with Gerbers the board's parts make the BoM, alone
  it is named for what it is.
- On the customer's files: both XY files are known as placement files and both BoMs as BoMs; board B's BoM
  reads 709 designators from its unnamed column, its PADS Gerbers 1,674 footprints, 594 of 709 placed from the
  silkscreen alone.
- `tests/e2e/xy-in-bom-slot.spec.ts` is written; it could not be run here (the local app was not running).
