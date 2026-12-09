# Phase 79 — Placements and the footprint check for a BoM with no packages and a file with no footprints

Asked on 7 Dec 2026, after the live site was fixed: "but the placement was different, so fix it, also some placement
mismatch". Board A of Phase 71 (a customer's older production board: a BoM with no package column, a PADS XY report: RefDes, Pins, Layer, Orient., X, Y, SMD,
no footprint names) showed 601 of 934 designators matching and 288 to check by eye; the live site counted 264. The
same Gerbers with the XY file and no BoM made a BoM of 998 designators off the silkscreen that scored 0 matches.

## What was wrong

| Seen | Cause | General rule now |
| --- | --- | --- |
| 274 parts "no package in the BoM and no footprint on the board" | Only a package name on one side could be compared | `fileAgrees`: the file's pin count and SMD / THT, the land's pad count and drilling, against the part the line describes; all agreeing is a match. `onLand`: the BoM's package against the land when the file names no footprint |
| Live 264 to check, local 288 | A "not installed" line was read as not fitted only by uploads after Phase 78; a saved line whose not-fitted mark changed was skipped by the refresh | `staleChecks` returns the file's not-fitted mark; `LINE_CHECKS_VERSION` 4 refreshes saved BoMs |
| An SOIC-16 underneath on 16 drilled pads, turned 90° | The snap counted a through-hole land's pads for a surface-mount part | A part the file calls SMD takes no drilled pad (`sidePads`, `smd`) |
| A five-pin regulator moved off its five pads onto two | The silkscreen's land replaced a fit of exactly the file's pin count | `onPrintedLand` keeps a land of exactly that count |
| A surge arrester on the capacitor's land beside it, the capacitor left at its file point | The silkscreen's land was taken though another part's file point is its middle | `onPrintedLand` leaves such a land to that part |
| An SOIC red: "the description says SOIC-150" | "SOIC 150 mil" read the width as the pin count | `signature`: a number in mil / mm after the family is a width |
| A crystal red: three pads for a two-lead crystal | An HC-49's can is often soldered to a third pad | `pinsFit` allows it |
| A BoM from Gerbers + XY: 998 silkscreen designators, 0 matching | The board reader could not line the mils file up with the Gerbers, so the silkscreen was read instead | With a placement file, the BoM is the file's designators, named by the land each is set on (`partsFromPlacements`) |
| "ELECT. CAP 47MFD/63V" had no body | The radial-can rule wanted "CAP" before "ELEC" | Both word orders; "SMD" makes it an SMD can |
| Two test pins drawn as 40-way strips running off the board's edge | A strip sold long was cut only to a land read as a row of holes | `headerOnCopper`: one post on one hole |
| A 2-pin part set on a land of four pads the silkscreen grouped | The silkscreen's land was taken whatever its pad count | `onPrintedLand`: never a land of more pads than the file's pin count |

## Results (read locally, nothing of the customer's kept in the repo)

| Board | Match before → after | To check by eye | Mismatch |
| --- | --- | --- | --- |
| Board A (910 fitted) | 601 → 824 | 288 → 42 | 3 → 2: a SOT-323 diode on SOT-23 pads, a three-way connector on four holes |
| Board B (897) | 591 → 594 | 64 → 61 | 40 → 40 (the slipped description rows, as in Phase 78) |
| Board A's Gerbers + XY file, no BoM | 0 of 998 → 898 of 934 | 770 → 35 | 34 → 0 (one hole the file places off the copper stays red) |

Left to check by eye on purpose: the custom transformer and inductors, cable assemblies, open and shorted jumpers,
the relays (their pins are not all drilled pads the copper reader sees), the surge arresters.

Corpus sweep: unchanged (2657 right, 445 wrong).

## Versions

`ALIGNER` 6 → 7 (saved boards are aligned again when opened), `LINE_CHECKS_VERSION` 3 → 4, `PART_BODIES_VERSION`
9 → 10. No migration.

## Tests

`tests/unit/footprint-file-pins.test.ts` (new), new cases in `placement-snap.test.ts`; one expectation in
`place-from-silk.test.ts` changed: a file's part with no footprint name, on a land that reads as the BoM's package, is
on its land. All made-up lines and boards.
