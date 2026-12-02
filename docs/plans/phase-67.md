# Phase 67 — Mechanical parts: the power module in 3D, and screws and standoffs marked by hand

Asked on 2 Dec 2026: "in the 3D model we have an IGBT mechanical part in Q1 on the recent board — generate that too;
some boards have mechanical parts like screws: give a manual add option so the user can mark them one by one, in 3D
and in 2D too".

## What the board did not show

The IGBT drive board's line 12 (Q1) is a power module the board is mounted on, and line 13 eight M3 nylon standoffs
(no designators, "SPACERS"). Neither has a printed name or a land, so the silkscreen reader placed neither and the
3D board showed neither.

## Knowledge (src/knowledge/mechanical.ts, versioned)

- Hardware by thread M2 … M6: pan and socket heads (ISO 7045 / 4762), hex nuts (ISO 4032), washers (ISO 7089),
  hex standoff across-flats and round spacer diameters. `hardwareOf(words)` reads kind, thread, length, form,
  material and an M-F stud from a line's or a mark's words; screw terminals, LED spacers and lines without a thread
  are not hardware.
- Power modules by part number, only outlines read off a datasheet: Infineon EconoPACK+ D (FS/FF/FP…R..O..), from
  the FS450R17OP4P datasheet's package outline — 164.6 × 152 mm, baseplate 157.5 × 137, 17 mm housing, 20.55 mm to
  the PressFIT pin tips, 12 M6 power terminals, 8 baseplate holes.
- Body shapes `screw`, `standoff`, `nut`, `washer`, `power-module` (src/lib/board/bodies.ts `MECHANICAL_SHAPES`):
  no pads, no leads, no KiCad land model, mount CHASSIS (not counted as SMT or THT on the line). Models in
  partModels.js: a screw's head with its drive and the shank through the board, a hex or round standoff with its
  bores (and stud), nut, washer, and the module's housing, baseplate, terminals with nuts, mounting bosses and pins.
  `PART_BODIES_VERSION` 7, so saved boards are drawn again.

## Marking by hand (step 3, new section "Mechanical parts")

- Pick what goes on: a BoM line the board does not place (its next designator, or "MP" numbers for a line that names
  none) or a screw / standoff / nut / washer by thread, length, head or body and material. Side and turn.
- "Mark on the board", then click — in 3D the face clicked is the side; in 2D the side chosen. A click near a
  mounting hole (2.2–8.5 mm drills, ringed while marking) lands on its centre. Esc stops.
- The list: turn a quarter, move to the other side, remove; remove all. Every change audited.
- Each mark is a placement with `snap: "manual"` (src/lib/board/manual-snap.ts): no reading of the board replaces it,
  the pad aligner does not move it, a new placement file keeps it, it does not stop the silkscreen reader, and it is
  not checked against copper. In the footprint check a marked BoM designator counts as placed ("marked on the board
  by hand"); "MP" marks are drawn, not counted.

- Replacing the BoM file keeps the marks (a designator mark finds its new line by its designator; an "MP" mark
  keeps its line's words). Deleting or replacing the Gerbers removes them with the old board's positions.
- Mounting holes: drilled 2.2–8.5 mm, or drawn as circles on the outline layer (`src/lib/board/mount-holes.ts`).
- Validation does not flag a hand mark as "on the board, not in the BoM".

## Tests

`tests/unit/mechanical.test.ts`: hardware words, bodies and their models, the module outline, the hand-mark verdict
the frame conversion and outline circles — all on made-up lines. `tests/e2e/mechanical-marks.spec.ts`: on a throwaway
BoM, mark a standoff in 2D, turn it, remove it.
