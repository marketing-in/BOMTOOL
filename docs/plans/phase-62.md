# Phase 62 — Resistors as they look, one build quantity, a finish, delete on every card

Asked on 2 Dec 2026, with a photo of leaded resistors: five points. One was settled with a question (only the
Preparation stage goes from the process route; Paste & joints stays).

## 1. A leaded resistor looks like one, with the bands of its own value

- The colour code is data: `src/knowledge/resistor-colours.ts` (IEC 60062 — figure, multiplier and tolerance
  colours, the lacquer of the body).
- `src/lib/board/resistor-bands.ts` `resistorBands(ohms, tolerance)`: two figures for 2 % and wider, three for 1 %
  and tighter (and whenever two cannot write the value), the multiplier, then the tolerance set apart. A zero-ohm
  link is one black band; ± 20 % has no tolerance band.
- The value and tolerance are read from the line's description (`parseDescription`). A line that gives no value
  gets no bands: none are invented. Wirewound and cement parts are coated, not banded.
- `BodySpec.bands`; the studio's `axial` model draws a film resistor as its real body — a cap at each end, a slimmer
  waist, rounded ends — with each band hugging the body where it sits. `part-shapes.tsx` draws the same bands.
- Fixed on the way: "1/4W" was read as a 1 Ω value by the description reader (the numerator of a fraction).

## 2. The last step ends somewhere

At the foot of step 7: **Save and close** (to the BoM list; everything is saved as it is done) and **Start work in
the SMT factory** — the BoM's work order in the Factory part: the one already open for this revision, or a new one
for its build quantity (`boms/work-actions.ts` `startWork`; needs the right to make work orders, else a link to
the lines).

## 3. One build quantity for every step

The build quantity (`BomRevision.buildQty`, "pcs") and the quantities priced side by side (the draft's list) were
two things: changing the first left a list made for the old one, and the estimate fell back to the list's first.

- `quantitiesWith`, `quantitiesAfter` (`src/lib/costing/quote.ts`): the build quantity is always among the
  quantities; a list nobody chose is made again for the new quantity, a chosen list keeps its entries.
- `setBuildQty` updates the list with the quantity; `getBuild` includes the build quantity even for an old draft.
- `BuildQtyPicker` on the bare board and the estimate: choosing a quantity saves it as the BoM's build quantity,
  so every step shows the same quantity and prices. (The estimate's chips were links that only that page knew.)

## 4. Process route without "Preparation"

The route shows Bare board, SMT assembly, Through-hole, … — the Preparation stage (kitting, baking) is not shown.
It still counts in the costing and in the moisture figures.

## 5. Delete on every BoM card

Each card of the BoM list has **BoM** (the same dialog as the More menu: what goes with it, the revision typed to
confirm) and, when it has board files, **Gerbers** (confirm; the BoM stays). Only for users who may edit BoMs. The
Gerber step's button now reads "Delete Gerbers".

## Tests

`part-bodies.test.ts` (bands by value, the banded body), `costing.test.ts` (the quantity rules), `bom.test.ts`
(a fraction is no resistance). Saved boards follow: `PART_BODIES_VERSION` 6, `LINE_CHECKS_VERSION` 3.
