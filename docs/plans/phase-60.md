# Phase 60 — A board of leaded parts reads right: axial resistors, every through-hole diode

Asked on 2 Dec 2026: the Gerber of a newly uploaded, mostly through-hole board is not placed right; "every type
of the through-hole diode" must be known; many mismatches. No AI in it, and no rule for one board.

## What was wrong (seen with the placement picture)

A mostly through-hole board of axial resistors and diodes: 36 of 75 designators placed, and most of those on the wrong holes.

1. **Two holes far apart were never one part.** An axial part's holes are 10–16 mm apart, further than a
   neighbour's hole. The copper cannot say which two belong together, so every hole was its own "footprint" (167 on a
   board of about 100 parts) and names fell on whatever two holes were near.
2. **Through-hole diodes were unknown.** "DO41" and "DO201" lines had no body at all.
3. **A resistor's rating was misread.** "1/4W" was read as 4 W (the denominator), so a quarter-watt part was a big one.
4. **An axial part was ranked by a lead spacing it does not have.** The family's "usual" pitch (20.3 mm for 2 W)
   made a 15.5 mm land a misfit and a neighbour's land a fit.
5. **Two names were not read** (a small CAD font that draws R, 4 and V another way; its V read as U).
6. **A hole flashed twice** on one layer gave a lone pad on top of a lead.
7. **In the BoM:** a hardware word in the designator column counted as a missing designator and a quantity mismatch;
   a note under the lines (the layer count, written across two columns) read as a part with no quantity and a maker that is a number; one maker's
   brands run together with slashes not resolved.

## The rules (all general)

| Rule | Where |
| --- | --- |
| A part lying between two holes is told by its body printed between them: one lead pad just past each end of the print, on its centre line, the print midway, no pad inside it. Runs before rows are formed. | `footprints.ts` `drawnBetween` |
| One lead per hole: a hole flashed twice keeps its larger pad. | `footprints.ts` `leadPads` |
| An axial part has no pitch of its own. It fits any holes its body can lie between, stands upright on holes close together, and is not laid as a body on a land it cannot span. | `place-from-silk.ts` `axialCost`, `tie` |
| Its pins stand on the land's holes; the body is shortened only where the holes leave it no room. | `bodies.ts` `leadsOnCopper`, `fitToCopper`, `pinsToCopper` |
| A terminal block on n × 2 holes stands on two solder pins a pole. | `bodies.ts` `terminalOnCopper`, `lands.ts` |
| Every axial diode package by name (DO-35, DO-34, DO-41, DO-15, DO-201 / DO-27, R-1, R-6 / P600, DO-7, SOD-57, SOD-64, T-18, with their DO-204 names) and the families whose number names the package (1N400x, 1N4148, 1N540x, UF, FR, HER, SB, MUR, BZX, P4KE / P6KE / 1.5KE / 5KP, 6A / 10A). Not when the number or the words say surface mount. | `part-bodies.ts` `AXIAL_DIODES`, `axialDiodeOf` |
| A diode has a cathode band; through the board its cathode is the square pad, else the printed symbol says. | `BodySpec.band`, `turnOf`, the `axial` model |
| A rating is read as written: "1/4W" 0.25, "0.6W", "2W". Resistor bodies from 1/8 W up. | `part-bodies.ts` `wattsOf`, `AXIAL_POWER` |
| Three letter shapes of a coarse-grid CAD font (R, 4, V). | `silk-font.ts` |
| Names printed in the BoM's own lettering convention that the BoM leaves out are parts of the board (reported, not placed). | `place-from-silk.ts` `bomWay` |
| A plain word of five letters or more in the designator column is hardware, not a designator. | `refdes.ts` `isDesignator`, `boardRefs` |
| A row with no designator and no quantity whose cells read as the bare board's spec is the board's note. "LAYERS 4" is read. | `scrub.ts` `boardNote`, `bare-board.ts` |
| "Maker BrandA/BrandB" with no spaces is that maker. | `normalise.ts` |
| A screw terminal block has its own 3D model. | `partModels.js` `terminal` |
| The match page counts those unlisted names as "on the board, not in the BoM", each with its land and place. | `SilkRun.unlisted`, `footprint-match.ts` `matchFootprints(…, printed)` |

## Saved boards follow

`READER` 4 → 6, `PART_BODIES_VERSION` 4 → 5, `LINE_CHECKS_VERSION` 1 → 2: the up-to-date routine (Phase 59) reads
saved boards again and replaces line checks by itself.

One change to Phase 59's "no line is removed": a saved line that an older reader made of a note row
is removed by the routine — only while it is still bare (no designators, no quantity, no part chosen, nothing placed
on it), decided from the line's own kept row (`recheck.ts` `boardNoteLines`). The row stays in the uploaded file as
kept. Lines after such a row are found by what they say, since their numbers shift (`staleChecks`).

## Proof

- The board: 36 → 73 of 74 designators placed, every one on its own holes; the one left is the power module the
  board mounts on, which this board does not print. 24 names printed on the board and absent from the BoM are now
  listed for the customer.
- `scripts/pins-on-pads.ts` over all boards: axial 17 off of 20 → 0 off of 62; this board 21 off of 36 → 0 off of 73.
- `scripts/placement-regress.ts` before and after: no other board's placements changed.
- Where the printed diode symbol and the square pad both speak, they agree (4 of 4).
- Tests on made-up boards: `footprints`, `place-from-silk`, `part-bodies`, `lands`, `silk-read`, `bom`, `lib`.
