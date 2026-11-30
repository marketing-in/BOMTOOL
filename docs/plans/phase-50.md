# Phase 50 — KiCad's footprint library as knowledge

## Why

A customer's CAD data names footprints. Until now a name was read by pattern ("SOIC-8", "0603", "BERG_4PIN"), and
what the pattern could not say — how far the land pattern reaches, the real pad pitch, whether it is through-hole —
was estimated from the body. KiCad's official library gives those facts for some fifteen thousand footprints, under
the very names KiCad boards carry.

## What

- `scripts/kicad-footprints.ts "<folder of kicad-footprints>" --tag <release>` reads the library's `.kicad_mod`
  files (as text; its own small s-expression reader, no new dependency) into
  `src/knowledge/data/kicad-footprints.data.ts`: per footprint its library, mount, pin count, land extent, pitch,
  body size and exposed pad. Release 10.0.8: 14,800 footprints from 147 libraries, 1.1 MB. Libraries with no part a
  line assembles (symbols, mounting holes, fiducials, net ties, panel features) are left out. The library itself is
  not kept in the repository.
- `src/knowledge/kicad-footprints.ts`: `kicadFootprint(name)` — the exact name, with or without its library, in any
  case; and the few other names that mean one footprint only: a distributor's brackets dropped ("0603 (1608
  metric)"), a bare chip size by what the part is (R / C / L), diode outlines under `D_`, DPAK / D2PAK. A family and
  a pin count that fit several footprints ("QFN-24", "SOIC-8") are not resolved: nothing is guessed.
- `src/lib/board/kicad-body.ts`: `kicadBody(name)` — our own 3D body for the footprint's family at the footprint's
  size, with its land.
- Used by `bodyFromFootprint` and `mountFromFootprint` (src/lib/board/find-parts.ts) before the name patterns, and by
  the pad aligner: a part is looked for inside its footprint's own land (`SnapBody.land`). `ALIGNER = 3`, so saved
  boards are placed again once.

## Licence

The KiCad libraries are CC-BY-SA 4.0 with KiCad's exception (https://www.kicad.org/libraries/license/). Designs made
with them carry no obligation; a redistributed collection made from them does. The table is such a collection: it
names its source and licence in the file, and stays under that licence. It is used inside our own platform.

## Tests

`tests/unit/kicad-footprints.test.ts`: the release and its size; lookups by name, library prefix and case; the other
names and the names that stay unresolved; bodies by family; mount; the aligner using a footprint's land.

## Checked on the boards on file

Every board placed again with the library on: no part that sat on its pads moved (demo gateway board 76/76, sensor
board 19 + 1 kept). Of the footprint names on file today, few are KiCad's own (the customers' CAD libraries use their
own names); the gain comes with boards made in KiCad and with the names above.

## To refresh

Download a newer release of kicad-footprints, run the script with its tag, run the unit tests.
