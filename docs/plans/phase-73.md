# Phase 73 — Filled (TrueType) silkscreen lettering: the default parts placed

Asked on 3 Dec 2026: "the default has to place on it when given". The BoM ("Yuma bridge" material status, 33 lines,
60 designators) came with Gerbers but no pick-and-place file, so every place has to come from the silkscreen. The
reader placed 2 of 60.

## Why

The board's legend is Altium TrueType text: each letter is a filled region (G36/G37), about 830 of them, and the
counters of 0, 4, 8, A, B, D, R are cut out afterwards in clear polarity (%LPC). The silkscreen reader only read pen
strokes, so it found no lettering at all.

## Now

- Filled shapes of the silkscreen that overlap are drawn together on a fine grid (8 cells across the letter's stroke,
  the stroke width from area over outline length), the clear-polarity knock-outs taken off, then thinned to centre
  lines (Zhang–Suen). Stubs shorter than about half a stroke go; bends are kept to a sixth of one.
- Each letter is measured on its filled extent less half a stroke (where a pen would have run), because a centre
  line stops short of a pointed top (the apex of an A or a 4).
- The centre lines are then read like any stroke font. The letter shapes gain a TRUETYPE table (Arial, regular and
  bold) measured by `scripts/truetype-glyphs.ts` through the same thinning. Filled letters are compared with those as
  well as the stroke fonts'; pen-stroke lettering never is, so no stroke-font board can read differently.
- Filled shapes that do not read are neither lettering nor part outlines (a logo stays out of both).
- The reader version goes up (7 → 8): saved boards are read again the next time they are opened.

## Result on the customer's board (read locally, nothing saved)

- Top legend: 75 words read, none before; every upright designator on the board.
- With the BoM: **56 of 60** designators placed. Not yet: C7 and F1 (printed at a slant, about 20°, which the reader
  does not look for), J1 (the card-edge fingers) and L2 (read, not tied to its land).

## Tests

`tests/unit/silk-read.test.ts`: made-up words drawn as overlapping filled pieces at four rotations among outlines and
a logo, and a 0 whose counter is a knock-out in the mask.

Corpus sweep (75 boards): only the boards with filled lettering changed, none for the worse. Right lands 2568 → 2647
of 5306: ucap 1 → 27, gamma-detector 1 → 33, mini-sid 2 → 23, ugame 2 → 9, pivr 0 → 1; wrong lands 430 → 445, all
on those boards (names now read whose land is still mis-tied). Stroke-font boards read exactly as before. New baseline
kept.
