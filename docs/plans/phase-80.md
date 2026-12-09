# Phase 80 — A filed part's own pins on its land's pads

Asked on 7 Dec 2026, after Phase 79: "still a lot of placement problems, the pins are misplaced — make the reader
work well; no AI reading it; make it by the rules and the skill."

Phase 79 put the parts of a position-file board on the right lands. They were still drawn wrongly on them: the
pins-on-pads check (`scripts/pins-on-pads.ts`, the skill's step 3) found 149 of 909 parts of board A (a customer's older
production board, Phase 71) with their pins off the pads, 239 of 897 on board B, and none on the boards read from their silkscreen. So the fault
was in what only a position file goes through. No AI is involved anywhere: every fix below is a fixed rule.

## What was wrong

| Seen | Cause | General rule now |
| --- | --- | --- |
| ICs, cans, TO-220s, DIPs, axial parts a quarter turn off their pads (board A: 100 of 149) | A file's rotation is in its CAD library's frame; whether an SOIC's rows or a can's leads lie along 0° is the library's choice. The snap tried only "as filed" and "+90°", and not at all on a near-square land; the later stages kept the file's angle | `turnToPins` (placement-snap.ts), the aligner's last stage: the body the viewer draws is laid on its land at every quarter turn, and shifted so a pin stands on a pad; the turn with the most pins on copper is taken |
| Which of two turns that seat alike (a two-lead part, a symmetric IC) | Nothing said | In order: the one square pad among round ones takes pin 1; the way round the silkscreen reading set the part; the turn most parts of the same body on that side were given by those signs; the file's angle; a quarter turn anticlockwise |
| Two-lead parts on holes set at an angle (a varistor at 45°, a footprint laid a little askew) | Only quarter turns | A two-lead part lies along its two holes at whatever angle; read along them the land is "1×2 through-hole, N mm" and the leads take that pitch |
| The aligner and the viewer chose the body in two places | Two copies of the rules | `drawn-body.ts` `drawnBody`: one routine for both, so what is turned is what is drawn |
| A resistor drawn as a TO-220, a crystal as an SOP-14 (board B: the slipped rows) | The line's words were drawn although the file gives another pin count or mounting | `contradicts`: the file's pin count or SMD / THT against the described part — then the land is drawn (a connector may have up to four mounting pads more; a module or a guess contradicts nothing) |
| A custom inductor on four holes as a 3 × 3 mm block with two invented pins | The last-resort guess | A part nothing describes is drawn the size of its land, tall when the land is drilled, and no pins are invented for it (`noPins`); on no land, the small block without pins |
| Fiducials, holes, solder links, test points drawn as red parts | A designator the placement file lists and no BoM line names was drawn as fitted | Not fitted (dashed), when the BoM names most of the file's designators (`bomNamesTheFile`); a BoM with no designators says nothing of what is fitted |
| TO-92s on a triangle of holes | Pins assumed in a row at 1.27 mm | `bentOnCopper`: a row at its own pitch, or the middle lead bent out (`bend`) |
| A two-lead TO-220 (a power resistor, a diode) with three pins; a TO-247 with TO-220 pins | The land was not asked | `leadsOnCopper`: two holes 5.08 mm apart are the outer leads; three at 5.45 mm are the larger case |
| A radial can, disc or LED with its leads beside its holes | Only axial parts had their leads bent to the land | The same for radial two-lead parts, as far as the leads reach (the part's size + 2.5 mm) |
| A resistor array's eight small pads as a TSSOP | Two rows under 3.2 mm across read as gull-wing | `bodyFromCopper` returns nothing; the land's own size is drawn |
| Results a little different on every run | Placements came from the database in no set order, and the last run's update reorders them; where two parts fit a pad alike the first takes it | `orderBy` on the aligner's placements and lines |

## Results (read locally, nothing of the customer's kept in the repo)

Parts whose own pins miss their pads, of the parts whose pins are known:

| Board | Before | After |
| --- | --- | --- |
| Board A (BoM + Gerbers + XY) | 149 of 909 | 12 of 857 |
| Board B | 239 of 897 | 5 of 651 |
| Board A with a BoM that has no designators | 528 of 934 | 0 of 610 |
| Board A's Gerbers + XY, no BoM | 217 of 934 | 2 of 670 |
| GW-200 | 3 of 74 | 2 of 74 |
| Turbo, Vayona, Yuma (read from the silkscreen) | 0 | 0 |

Fewer parts are judged because parts nothing describes have no pins to judge (they are drawn the size of their land)
and designators the BoM does not list are not fitted. The footprint check did not drop: board A 824 → 825 match, 42 → 41
to check, 2 mismatches (a rectifier's case now known from its number); board B 594 / 61 / 40 as before.

Left, on purpose (no standard pin layout, or a land that is not the part's): two relays, the custom transformer, two
surge arresters and a trimmer on no land, a SIP module with pins left out, a heatsink, a disc and a can on holes
wider than their leads reach, a SOT-23-5 drawn with six pads.

Corpus sweep: unchanged (2657 right, 445 wrong). `scripts/placement-regress.ts`: no part moved or lost on the boards
read from their silkscreen (the nine it lists on one board are marks made by hand, which no reader places).

Knowledge added on the way: rectifier families by case — S2 / ES2 / RS2 are SMB, S3 / ES3 / RS3 are SMC, as S1 was
SMA (`part-bodies.ts` `DIODE_BY_NUMBER`).

## Versions

`ALIGNER` 7 → 8 (saved boards are aligned again when opened), `PART_BODIES_VERSION` 10 → 11. No migration.

## Tests

`tests/unit/turn-to-pins.test.ts` (new, 15 cases): quarter turns top and bottom, the square pad, the silkscreen's
hint, parts drawn alike, holes at an angle, a land for two lead spacings, parts left alone; and `drawnBody`: the
described part, the land on a contradiction, a land-sized part with no pins, a bent TO-92 and the aligner seating it,
a two-lead TO-220, a TO-247, radial leads, a connector's mounting pads. All made-up boards and lines.
