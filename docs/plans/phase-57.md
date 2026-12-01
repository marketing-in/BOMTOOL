# Phase 57 — Reading a board whose pads are drawn, not flashed; parts known by what they are

Asked on 1 Dec 2026 about one customer's valve-driver board: many wrong placements, "the pin type" parts worst,
parts identified at the wrong land, some semiconductors placed badly, some data mismatches; identify the buzzer
and parts like it; make the bom-verification skill better.

Before: 206 of 229 designators placed, 23 "not on the board", 8 "do not match", 19 "check by eye" (78 % match).
After: 229 of 229 placed, 227 match, 2 do not match — and those two are the BoM's own error.

## What was wrong, and where it is fixed

| Fault | Cause | Fix |
| --- | --- | --- |
| Every 2-pin and 4-pin wire-to-board connector lost a pin, or was not found (23 designators) | This CAD flashes pin 1 (a rectangle) and draws every other pin as a short thick stroke with a round aperture. Only flashes were read as pads. | `copper-pads.ts`: a stroke no longer than it is wide, 0.7 mm or wider, is a pad when a lead's hole goes through it or the mask is drawn open the same way. |
| Two holes in a transistor's tab named as a connector | Heat vias through a DPAK / D2PAK tab read as leads; a via at the tab's centre made the tab itself "through-hole". | `copper-pads.ts` (a small hole in a pad 3.5 × its size is a via in pad), `footprints.ts` `inPad`. |
| Two DPAKs side by side read as one big two-pad part, their leads as "1812" chips, one named for the neighbouring SOT-23 | Tabs of two-lead DPAKs paired with each other before the leads found them. | `footprints.ts` `tabOfLeads`: tabs of two-lead parts never pair with each other. |
| Opto-couplers (SMD-4) and a DIP-8 SMD split into "1206" pairs | Nearly square pads at 2.54 mm are neither lead rows nor chips. | `footprints.ts` `dipLands`: rows at 2.54 mm facing each other 7.3 – 10.7 mm apart are one part, unless the board uses the same pads alone as chips. |
| Two axial 5 W resistors not found | Three holes on a line (two lead spacings): a pair and a lone pad. | `footprints.ts`: joined when the printed body runs between them. `place-from-silk.ts`: three pads are still an axial part's land. |
| A designator printed with a look-alike character would be "missing" | Letter O / figure 0, I / 1, S / 5, B / 8, Z / 2. | `place-from-silk.ts` `lookAlike`; reported as `respelt`. |
| "4 mm" for a 3.96 mm header, "5.1" for 5.08 | Pin lines rounded to 0.1 mm. | `placement-snap.ts`: the mean of the pins, snapped to real lead pitches. |
| The 26-pin header named on the 2.54 mm land beside its own 2.00 mm one | The line's body was a 1 × 26 header at 2.54 mm. | `part-bodies.ts`: Molex Milli-Grid, two rows at 2.00 mm. |
| Buzzer, opto-couplers, axial resistors, "SOD -123" diodes: "check by eye — could not be compared" | No body for the line, so nothing to compare the land with. | `part-bodies.ts`: buzzer (new shape), SMD opto-coupler, SMD DIP, axial power resistor; "SOD -123" with a space in `footprint-match.ts` and the diode table. |
| Eight makers "not recognised" | "Maker / Brand" and "(SHORT)" forms; three makers missing. | `normalise.ts` (`resolveManufacturer`), `prisma/seed-data/manufacturers.ts`. |

## Shown, not fixed (they are the customer's to settle)

- Two MOSFETs: the BoM says TO-252-3, the part number is a D2PAK and the board has a TO-263 land.
- One D2PAK land printed on the board with no line in the BoM.
- The BoM is for V1.1, the Gerbers are V1.0 (`scripts/verify-bom.ts` now compares the two names).
- One resistor line with no part number.

## New tools

- `scripts/placement-picture.ts` — the board with every footprint boxed and named, as HTML and JSON.
- `scripts/placement-regress.ts` — every Gerber board on file read again, against what is stored (read-only).
- `SILK_READER` 3: boards placed by the old reader are read once more when opened (`src/server/workflow.ts`).
- 3D: a buzzer and an axial resistor have their own models in both viewers.
- `.claude/skills/bom-verification/SKILL.md` rewritten: the picture first, a table of what each fault looks like
  and where it is fixed, the parts to know by name, the five places a new shape needs, the regression run.

## Checked

- The other twelve Gerber boards on file read the same before and after (placed and missing counts unchanged).
- Unit tests for each rule with made-up boards: `placement-snap`, `footprints`, `place-from-silk`, `part-bodies`,
  `footprint-match`, `lib`.
- In the local app: step 3 of the board, and its 3D view.

## Not done

- The silkscreen's own "V-1.0" is not read (dotted text); the revision check uses the file names only.
- A routed, non-rectangular board outline is still drawn as a rectangle.
