# Phase 75 — The 3D board like the product: connector housings, leads under discs

Asked on 4 Dec 2026, with a screenshot of the footprint step's 3D board: "why does this have the pins, and it does not
look accurate".

## What was wrong

- J1, the 24-way Aptiv SICMA header (HCCPHPE24BKA90F), had no body: any connector fell to the studio's pin-header
  model, a low strip with one row of 24 tall gold posts — the "pins".
- F1, the radial PPTC, was a disc with nothing under it: it floated.

## Now

- A body shape `housing`: a connector block that stands over the board's own drilled pins and draws no posts of its
  own. A connector nothing describes, on a pin field that is no plain row or grid, is a housing over its pins
  (`place-from-silk.ts` `housingOnPins`).
- The Aptiv SICMA 24-way 90° header by part number: 46.2 along its pins, 40.2 deep, 27.3 tall (Aptiv SICMA sealed
  series datasheet, drawing 33501039; Mouser and TTI list the same for the part number).
- A right-angle housing deeper than its pin field lies from its pins out towards the board edge it faces
  (`board-view.ts`): its rear stands at the pins, and it is drawn as such headers are built — a narrower block over
  the pin field, the full width from the pins out to the mating face. The overall size is the maker's; the step
  between the two blocks is drawn from the pin field, not from a maker's drawing.
- A disc part stands on its two leads.
- A connector's pin groups are joined by its body's pin count when the body is a housing.

## Tests

`tests/unit/part-bodies-families.test.ts` (the SICMA header: a housing, no pins of its own),
`tests/unit/place-from-silk.test.ts` (a housing over an odd pin field; plain grids and other kinds untouched).
