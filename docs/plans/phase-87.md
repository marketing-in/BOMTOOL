# Phase 87 — the fourteen faults of the 10 December test

A tester checked the live site against three boards (two with the customer's own pick-and-place file as the truth,
one Altium set with no fab note) and wrote fourteen faults, each with what it measured. Overall 88.3 % of 3,924
checks were right; judging a board was the weak side (81.3 %), and the "in the BoM, not on the board" panel was
wrong on all 93 of its flags.

Rules for every fix, as before: a general rule with a made-up test, never a rule for one board; the customer's
files are read on this machine only (no designators, part numbers, coordinates or names in the repo); no AI in
the reader; saved BoMs are brought up to date by a version bump where the reading changed.

## Who does what

| # | Fault | Owner | Files |
| --- | --- | --- | --- |
| P0·2, P0·3 | Pads grouped two at a time: three-pad parts read as 0805, and the wrong land written silently under "accounted for" | helper A | `src/lib/board/footprints.ts`, `copper-pads.ts`, `src/lib/board/footprint-match.ts` |
| P0·1, P2·9, P2·12 | "In the BoM, not on the board" never right; placement recall 83–86 %; designators made up from legend text | helper B | `src/lib/board/place-from-silk.ts`, `silk-read.ts`, `designator-grammar.ts`, `src/server/board.ts`, `src/lib/bom/mismatch.ts` |
| P0·4, P1·5 | Stackup printed as read when it was assumed; Altium outline taken from the wrong layer | helper C | `src/lib/board/board-edge.ts`, `layers.ts`, `cam-names.ts`, the bare-board and Gerber steps |
| P1·8, P2·10, P2·14 | Paste and joints from incomplete placements; four placement counts; the estimate reads as firm | helper D | `src/lib/feasibility/*`, `src/lib/costing/*`, the line, paste and estimate steps, the placement counts |
| P1·6, P1·7, P2·11, P2·13 | Upload drops files after a refusal; `boardError` never shown; line count drifts; 404 after upload | me | `src/app/(app)/boms/actions.ts`, `upload-form.tsx`, the mapping page, the line count |

## Measures

- A local check (`scripts/placement-recall.ts`) reads a board's Gerbers and its pick-and-place file and reports,
  per board: placements found / in the file, false placements, pad count read against the file's pin count, and
  the "not on the board" flags that the file places. Run on the three boards before and after; nothing of them is
  committed.
- `npx vitest run tests/unit`, `tsc`, `eslint`, and the board sweep (no board worse).

## Done — the upload flow (P1·6, P1·7, P2·11, P2·13)

- **P1·6** The upload form is sent by hand (`onSubmit` + a transition), not through the form's `action`: React empties
  a form's file boxes after an action runs, even one that refuses, while the cards and the reading stayed on screen.
  A refusal (a revision label taken) now keeps the files; changing the label and sending again works.
- **P1·7** The cause on the Altium set: its layer report (`.EXTREP`) was taken as the pick-and-place file, reading it
  failed, and the failure was swallowed into `?boardError=1`, which the mapping page only showed when no board was
  saved (the Gerbers had been). Now the Gerbers and the part positions are read in two steps; a failure is logged,
  kept on the revision (`pack.boardProblem`, and a red finding of the upload) and said on the mapping page and the
  footprint step: the file, what failed, and what the numbers rest on instead. A placement file that cannot be read
  no longer stops the flow: it is left out and the silkscreen places the parts. (The `.EXTREP` itself is no longer
  taken for a placement file — helper C.)
- **P2·11** One rule for what is a BoM line (`notALine`, `countLines` in `src/lib/bom/scrub.ts`), used by the lines
  saved and by every count. The upload's summary counted the sheet's rows: a sign-off row, a total under the quantity,
  the bare board's note. It now says lines, and the rows left out by why ("132 lines — the BoM · a sign-off row left
  out"). On the three boards the upload, the mapping page and the steps now say 132, 181 and 13. (The tester's
  "real count 133" on the motherboard counts its sign-off row: the sheet's serial numbers run 1–132.)
- **P2·13** No upload path makes an interim record: a revision is removed only by Delete (one or several), which is
  written to the audit log. An address of a deleted revision now goes to the BoMs list, which says which BoM and
  revision, when and by whom, and opens the same BoM's revision that is left — instead of "no page at this address".

## Done — pad grouping (P0·2, P0·3)

- The grouper did not stop at two pads; four rules failed on how libraries draw these lands. A SOT-23 whose third
  pad is longer than the other two (`thirdLead`); a SOT-23-5 whose two leads were taken for chips because other
  SOT-23-5s' leads were counted as proof (`draft`, `seenAs`: a part's own pads are no evidence about it); a leaded
  crystal's case pad between its leads (`casePads`); a connector's two hold-down pads past the ends of its row
  (`holdDowns`). "SOT 23" with a space is read as a package name.
- Guard (`landPinsCheck` in `footprint-match.ts`): a land with fewer pads than the part's pins (from the matched
  catalogue package, else the part rules) is never "accounted for" silently: it is "check by eye".
- HV board: "footprint does not match" 28 → 6 (the six are real); three-pin parts accounted as 0805: 22 → 0.
- Not readable from copper alone (left to the guard): a relay pin with no copper, a 5-pin SIP with a gap and no
  outline, a connector with a skipped position.
- `READER` 13, `ALIGNER` 10: saved boards take the new lands.

## Done — "not on the board", recall, invented names (P0·1, P2·9, P2·12)

- With Gerbers only, a designator the silkscreen reading could not tie to a land is "In the BoM, not found on the
  silkscreen — check by eye" (amber). Red "not on the board" is kept for a pick-and-place file that lacks it.
- The dominant cause of the misses: leader-arrow callouts, a block of names printed away from a cluster of parts
  with an arrow pointing at them. Arrows are now read (`leaderArrows`, `leaderBlocks`, `pointedTies`).
- Also: a line's own "THROUGH HOLE" / "SMD" wins over its package family's usual mounting; groups inside a drawn
  body outline that add up to the line's pin count are one land (a socket); a BoM run whose descriptions slipped a
  row is found by values too; resistor networks never take a two-pad land; a name numbered 0, written with a
  leading zero, or far past the BoM's numbering for its letter takes no land, and a pin-1 "1" run on into a name is
  read back to the BoM's name.
- `scripts/placement-recall.ts <gerbers> <xy> [bom]` measures it (run on this machine; nothing of a board is kept).
  Found on own land: motherboard 80.8 → 84.4 %, HV 81.3 → 86.0 %; false placements 29 → 11 and 73 → 46; invented
  names 4 → 0; "not on the board" flags 29 → 12 and 66 → 48, all now amber "not found on the silkscreen".
- Left: bent leader arrows; names printed 10–27 mm from their part with no arrow; a relay land with no outline.

## Done — stackup provenance and the Altium outline (P0·4, P1·5)

- The fab note (`Read me.txt`) was never read: the boards' 1.6 mm / ENIG / 1 oz were defaults that happened to
  match it. Now read (`src/lib/board/stackup.ts`); every figure says where it came from (the BoM / project spec, the
  note, counted in the Gerbers, or assumed). Assumed figures are marked on the Bare board and Gerbers steps, the 3D
  view, the layer stack, the estimate and the assistant. Boards saved before keep "assumed" until their Gerbers are
  uploaded again (the raw files are not kept).
- Outline: `.GM` was not known as Altium's profile and the keep-out and mechanical layers were measured together.
  The layer report (`.EXTREP`) is read for each file's role, a profile is measured alone, and CAM reports are never
  layers or placement files. `BOARD_EDGE` 2. The tester's 161.7 × 99.0 mm is the corner of the mounting-hole areas
  inside the edge: the profile is a 162.5 × 100.58 mm rectangle, which the app now measures on that layer alone.
- A layer report's "ASM TOP" / "ASSY BOT" is an assembly drawing, not a solder mask (found by the board sweep: a
  12-layer board had lost half its lands).

## Done — honest numbers (P1·8, P2·10, P2·14)

- Mount: the land a part stands on decides SMD or through-hole before the line's words (`mountFromCopper`). Against
  the motherboard's file every SMD pin is right; before, 47 SMD parts were called through-hole.
- Placement terms defined once (`src/lib/board/placement-counts.ts`) and each count labelled with its term; the
  46 vs 47 test points was a bare pad counted with them.
- Step 4 says "BoM designators placed N of M"; joints and pins are "placed only"; paste gets an allowance for the
  designators not placed.
- Estimate: a strip at the top says "Estimate, not a quote" or "Firm price", the lines priced, the bare board's price
  basis (a fab's quote, our stock, our estimate, a sample fab, none) and any assumed stackup figure. The lot is a
  quote only with every line priced and the bare board quoted or from stock.

## Checks

`tsc` clean · 1,960 unit tests pass · board sweep over 75 boards against the run before this phase: right lands
2,657 → 2,674, wrong lands 445 → 439; 16 boards up, three down by one or two names each (usbi2c, ulx3s, upduino).
