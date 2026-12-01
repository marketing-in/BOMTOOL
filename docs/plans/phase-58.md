# Phase 58 — Every part's pins on its pads: a check over all boards, and what it found

Asked on 1 Dec 2026: parts still not placed properly, some missing, "it still does not understand the pins'
placements" — and do not tune for one Gerber: improve the data for all.

## The check

`scripts/pins-on-pads.ts` lays every placed part of every Gerber board on file down as the 3D view draws it and looks
each of its own pins up on the board's real copper. A failing part is told what would seat it (another turn, a
shift, another pitch) and the failures are summed **by kind of body over all boards**: a kind that fails everywhere
is a rule or a piece of knowledge to fix, never a board to patch.

First run, by kind: `to220` 4 of 4 off, `terminal` 3 of 3, `sot223` 3 of 3, `axial` 2 of 2, `hc49-smd` 1 of 1,
transformers 2 of 2, generic connectors 2 of 2, a module 1 of 1, chips 17 of 372 (all on the two boards whose
Gerbers are another board's, which step 3 already shows red).

## What it led to

- **Pin layouts** (`src/lib/board/lands.ts`, new; `padsFor` in `artwork.ts`): a standing TO-220 and a TO-92 on a row
  of leads, a terminal block's pins under its middle, axial parts, radial cans, buzzers and LEDs on two pins at
  their pitch, a SOT-223 as three leads and a tab (it was drawn as two rows of two), an HC-49 laid flat on a pad at
  each end. These were being drawn on the pads a generic body of their kind has.
- **Seat by pins** (`place-from-silk.ts` `seatByPins`): a part whose pins do not all stand on copper in the middle
  of its land is moved to where they do, or turned half a turn when only that seats it. An axial resistor on a land
  drawn for two lead spacings now sits on the pair its own spacing fits.
- **A power transistor's package from its number** (`part-bodies.ts` `POWER_BY_NUMBER`): Infineon / IR, ST, onsemi,
  Vishay and AOS schemes. A D2PAK written "TO-252" in a BoM is drawn a D2PAK, and the mismatch note says the part
  number sides with the board.
- `SILK_READER` 4: boards placed off their silkscreen are read once more when opened.

After: `to220`, `terminal`, `axial`, `hc49-smd` and the valve board's `sot223` are on their pads. The valve board:
229 of 229 parts with every pin on a pad.

## Still off, and why

- Transformers, relays, castellated modules and unnamed connectors: no standard pin layout. Their pins should be
  taken from the land itself; the placement keeps no pad list yet (it would need a column on `Placement`).
- Parts placed by a pick-and-place file keep the file's rotation: a USB and an RJ45 jack read "turned 90°".
- A SOT-223 soldered on a TO-263 land (a verification trap) and the two boards with the wrong Gerbers: real
  mismatches, shown as such.

## Tests

`lands.test.ts` (new), `place-from-silk.test.ts` (seat by pins), `part-bodies.test.ts` and `footprint-match.test.ts`
(package from the number). The other boards on file: placed counts unchanged (`scripts/placement-regress.ts`).
