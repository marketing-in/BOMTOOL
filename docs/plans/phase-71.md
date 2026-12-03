# Phase 71 — A house BoM with a two-line header, and PADS Gerbers in folders

Reported on 3 Dec 2026: "I uploaded it but the BoM says no placement". The DG400 HV board's BoM (an .xls) was read with
two columns only, Description and Qty: no designators, so the board had nothing to place. And the board files that
went with it were another board's; the HV board's own Gerbers (a PADS Layout CAM zip in folders) were not read at all.

## What was wrong, and the general rules now

- **Designators under "Circuit ID".** "Circuit ID / Circuit Ref" is a designator column (checked against its cells, as
  "Location" and "Position" are).
- **A header over two lines.** The part-number names were on the line above the header ("MFG Part number · Make ·
  MPN" over "… Qty | | | Remarks"). The row above now names the columns the header row leaves empty or covers with a word
  no field takes, when it names at least two (a title line is never read as a header) (`headerAcross`).
- **The maker in the part-number cell.** "Samwha / SD1E108M10016PA100": the first entry has no figure and the next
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
