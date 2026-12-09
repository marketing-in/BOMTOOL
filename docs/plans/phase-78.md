# Phase 78 — An old industrial board placed from its own files: pin counts, through-hole knowledge, re-uploads

Asked on 4 Dec 2026, after the checks of a customer's two production boards (boards A and B of Phase 71): "the
folder [of board A] also does not work properly, even the Gerber is not accepted, the preview Gerber does not place perfectly — make more detailed information and knowledge
for it." The folder holds a BoM (.xls), a Gerber zip (PADS photoplots, a headerless drill file), an XY file
(RefDes, Pins, Layer, Orient., X, Y, SMD — mils, no footprints) and slides with photos of the built board.

## What was wrong

| Seen | Cause | General rule now |
| --- | --- | --- |
| Board A's upload kept another board | The upload form named every BoM of the product by its heading ("… -BILL OF MATERIAL") and revision "7 Date: 02.03.2024"; an earlier upload under that name held a different board, and Gerbers sent with a BoM already on file were dropped when a board existed | The labelled "Board name:" names the BoM, the heading the project; "Rev. No:7 Date: …" in one cell is two details (`pairsInCell`); a re-upload's Gerbers of another size replace the board and its positions (`sameBoardSize`) |
| An XY workbook in a quick look was not read | The Excel file was decoded as text | `placementText`: any placement file, as a table in millimetres |
| 72 parts off their pads or kept on board A | The XY file's Pins and SMD columns were thrown away, and a part with no known body was looked for in a 3.4 mm window | Pins / mount kept on each placement; exact pin count in the fit; pads symmetric about the point; the one land of the part's pin count; two in-line lands of a SIP; alternate footprints after the BoM's parts |
| 170 parts drawn as grey boxes | Families no rule knew, words in forms no rule read ("SOT 23", "TO 92", "S014", "CAP.0805", "SOP14" after a gate's number) | Package spelling, pin counts read joined first, diodes by part number, Walsin chips, PLCC, IXYS, and `part-bodies-through-hole.ts` (below) |
| A strip of 40 posts drawn on a 2-hole test point | A strip sold long is cut to the board | `headerOnCopper` cuts a strip of 20+ posts to its land |
| A "not installed" line drawn and bought | Not read as not fitted | `DNP_TEXT` |
| A BoM that slipped descriptions a row (board B, a block of 26 lines) found only by hand | — | `pinsCheck`: the file's pin count against the part the line describes |

## Knowledge added (every figure from the maker's drawing, URL in `source`)

Trimmers (Bourns 3296 / 3299 / 3266 / 3386 / 3362 / 3006 / 3009 by style, Vishay T93 / 64), Bourns 4600 SIP networks,
Ohmite Slim-Mox, leaded resistors by series (Multicomp MCMF, TE ROX, Vishay CW, TT LOB, Bourns FW) and by rating
(Yageo MFR / RSF), HV disc capacitors (Vishay 564R and S series, TDK CK45), Panasonic JW relays, Standex-Meder HM and
Cynergy3 DBT high-voltage reed relays, TDK EC90X gas tube, Keystone quick-fit tabs, SIP DC/DC converters (Mornsun
K78, Recom R-78, Minmax MAU), 2CL HV diodes, Andhra crystal holder codes, DIP opto-couplers, "Relimate" headers
(Protectron P9052 JST-XH type, P9044 JST-VH type), Molex KK 396, PLCC-68 socket; test points, solder jumpers and
cut-lead wire links as what they are. Custom parts (a transformer "custom made") stay the family's usual body: no
drawing exists and the silkscreen outline round them is not their size.

## Results (the customer's two boards, read locally, nothing kept in the repo)

| Board | On their pads before → after | Kept at the file point | Off copper |
| --- | --- | --- | --- |
| Board A (934 in the XY file) | 862 → 913 | 40 → 6 | 32 → 15 (fiducials, mounting holes, not-fitted) |
| Board B (897) | 745 → 834 | 89 → 3 | 63 → 60 (test pads not in the BoM) |

Corpus sweep: 2651 → 2657 designators on the right land, wrong lands unchanged (445).

## Versions

`ALIGNER` 5 → 6 (saved boards are aligned again when opened), `PART_BODIES_VERSION` 8 → 9. Migration
`20261204120000_phase78_placement_pins` adds `Placement.pins` and `Placement.mount` (nullable; applied with
`migrate deploy` after a full data dump to `.db-backups/`).

## Tests

`tests/unit/part-bodies-through-hole.test.ts`, `tests/unit/placement-file-pins.test.ts`, new cases in
`placement-snap.test.ts` and `workbook-pages.test.ts`; all made-up lines and boards.
