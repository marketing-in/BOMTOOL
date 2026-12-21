---
name: bom-verification
description: Verify a customer's BoM and its Gerbers the way this EMS platform does — columns read (MPN, maker, CAD footprint, designators, quantity, distributor part numbers such as Digi-Key / Mouser / LCSC), every line checked (part number against description and package, package conflicts, makers, distributor PNs, custom parts), the board's silkscreen placements and copper checked against the BoM — and turn whatever the app does not know yet into knowledge entries with tests. Use whenever the user gives a BoM (xlsx / csv) with or without a Gerber zip / rar and asks to verify, validate, check, read or "make it refined", says "every BoM I give is like this file", or uploads a BoM whose lines come out unmatched, mis-read or flagged wrongly. Also use when a board's parts come out placed wrongly from its Gerbers (a name on the wrong land, connectors or pin parts not found, transistors or opto-couplers split, a buzzer or other part 'could not be compared'; parts on the right land but turned or shifted so their pins miss the pads, in the 3D view of a board placed from a position / XY file), or when the user asks to make the reader or this skill better: it draws a placement picture to see every fault, fixes the reader with a made-up board as test, and checks no other board got worse.
---

# BoM + Gerber verification

The user's customers send BoMs in two usual forms — a Digi-Key style export (line no. · Manufacturer Part No. ·
description · Manufacturer · CAD footprint name · Ref Des · Quantity · Digi-Key PN) and a Mouser style one (S.NO ·
Description · Reference · Qty · Mfg part number · Manufacturer · Package, makers written "Maker / Brand") — each
with a Gerber zip of the board. A verification
BoM carries deliberate traps; find them all and say exactly what is wrong. Never invent stock, prices or lifecycle.

Work in this order. Each step has a tool; do not skip the picture or the pins-on-pads check. A fault is fixed by a
rule or by knowledge that holds for every board — never by a line that knows this board, its designators or its
part numbers. The proof is step 7: all the boards on file, before and after.

## 1. Read the files with the app's own readers (no database, nothing sent anywhere)

```bash
npx tsx scripts/verify-bom.ts "<bom.xlsx|.xls|.csv>" "<gerbers.zip|.rar|folder>" --out <scratchpad>/report.md
```

Give it the files under their own names: the report compares the issue of the design the two names carry (a BoM
for V1.1 with Gerbers of V1.0). The report gives: the columns as read, the board (designators read off the
silkscreen, placed N of M, missing and extra designators), findings red first, and **knowledge gaps**. Read the
source sheet yourself too — the report is only as good as the app's readers.

## 2. Look at the board: the placement picture

```bash
npx tsx scripts/placement-picture.ts "<bom>" "<gerbers>" --out <scratchpad>/pic            # top side
npx tsx scripts/placement-picture.ts "<bom>" "<gerbers>" --out <scratchpad>/pic --side bottom
```

It writes `placements-<side>.html` (copper, drills and silkscreen with every footprint boxed and named) and
`placements.json` (every placement, footprint and label as data). Screenshot the HTML with Playwright and read the
image — whole board first, then crops of every crowded area (set the SVG's `viewBox` to the crop in board mm).
Green box = placed by its printed designator, orange = placed by fit, grey dashed = a footprint nobody claimed,
red text ✗ = a designator read off the silkscreen that was not placed.

A board is read right when every name sits on the land its own silkscreen prints it at. Go over the picture for:

| What you see | What it means | Where it is fixed |
| --- | --- | --- |
| A connector or pin part with one pad boxed and its other pin bare; "1×2 … 12 mm" across two connectors | Pads drawn as short thick strokes, not flashes (pin 1 a rectangle, the rest drawn) | `src/lib/board/copper-pads.ts` `flashesFromSvg` |
| Two holes inside a big transistor tab named as a 2-pin part | Heat vias in a pad taken for leads | `copper-pads.ts` (via in pad), `footprints.ts` `inPad` |
| One box over the tabs of two transistors; their leads named as "1812" chips, one with a neighbour's name | Tabs of two-lead DPAKs paired with each other | `footprints.ts` `tabOfLeads`, `tiles` |
| Half an opto-coupler or SMD DIP named "1206", the other half dashed | Rows at 2.54 mm with nearly square pads | `footprints.ts` `dipLands` |
| A long resistor outline with a 2-pin row at one end and a lone pad at the other | An axial part drawn for two lead spacings | `footprints.ts` (axial, in `throughHole`) |
| A board of leaded resistors and diodes where every hole is its own dashed box, and names sit on a neighbour's holes (half the BoM "missing") | Axial parts: two holes 7–30 mm apart are one part only because its body is printed between them | `footprints.ts` `drawnBetween` (body outline midway between two lead pads, none inside it) |
| An axial part's name on two wire pads beside it, its own long land dashed | The body was laid on a land it cannot span; the part's family pitch was trusted | `place-from-silk.ts` `axialCost`, `lies` in `tie`; `bodies.ts` `leadsOnCopper` |
| A lone pad right on top of a lead pad, a pair that will not form | The same hole flashed twice on one layer | `footprints.ts` `leadPads` (one lead per hole) |
| The board's size (step 2, step 5) larger than the fab drawing, the bare-board price high with it | Something drawn outside the board was counted: a layer name or fab note lettered under it on every layer (a CAD tool with no outline layer), dimension text or a sheet on the outline layer, a rail frame round the board | `src/lib/board/board-edge.ts`: the board is the closed contour of the outline layer, else the one drawn on several layers (a mask or legend among them), that holds the copper's pads; inside a larger one that also holds them (rails, a sheet) the inner one. Step 2 and 5 say what it was measured on, amber when only the drawing's extent was found. Check with `scripts/gerber-facts.ts` (`boardFrom`) and the gerbonara cross-check; raise `BOARD_EDGE` |
| A clearly printed name not read at all, or read at 0.4–0.6 confidence; a V read as U | A CAD font that draws some letters another way (R with a deep bowl, 4 with the bar at half height, V with upright sides) | `src/lib/board/silk-font.ts`: measure the glyph on its own grid and add the shape; `tests/unit/silk-read.test.ts` |
| Next to nothing read off a board whose silkscreen plainly prints its names ("placed 2 of 60"); the legend file unusually large, full of G36 regions and few D02 | TrueType lettering (Altium "TrueType" text): each letter a filled region, the counters of 0 4 8 A B D R cut out in clear polarity (%LPC) | `silk-read.ts` `filledLetters` / `lettersInGrid` (filled → centre lines, knock-outs taken off); a TrueType font it reads badly: add it with `scripts/truetype-glyphs.ts "<font>" "bold <font>"` to `silk-font.ts` TRUETYPE |
| A name printed at a slant (20°, 45°: beside a part set at an angle) not read, or read across two level words | Slanted words are read by `silk-read.ts` `slantedWords` (direction from the narrowest band of the glyphs); glyphs of a level row never join a slanted word; a slanted name takes a through-hole land any way round, a surface land only when its pads lie askew too | `silk-read.ts` `slantedWords`, `place-from-silk.ts` `tie` / `slantOf` |
| A radial can (C1) on a 4-pad group beside its own circle, its two holes inside the circle left free | The line had no body ("C_Radial_10x17mm" read by nothing; the description said "Axial") — the footprint column decides the form | `part-bodies.ts` radial-can `pkg` (C_Radial_DxL), `place-from-silk.ts` `canPitchCost` (an Ø8 on 3.5 or 5 mm) |
| Two parts' leads boxed as one 4-pad group where a circle touches the next part's outline | The circle and the outline it touches were joined into one closed shape | `silk-read.ts` `isRoundStroke` (a stroke round over 200° stays its own outline) |
| A big SMD part's two pads read as two lone pads (an inductor over a regulator) | A pad between them that is a copy of the other side's exposed pad (heat through vias) stood in the way | `footprints.ts` `throughBoardTwins` |
| A connector "missing" while its pins are boxed as 2 – 3 groups side by side (power columns either side of a signal grid) | One land split by pitch | `place-from-silk.ts` `joinPinGroups` (pin count from the connector body, or "24 WAY / PIN / POS" in the line); a tactile switch's two pairs the same way |
| The board several times too large, no hole under any pad, through-hole parts boxed as surface pads (twice the footprints) | A drill file with no format header (old PADS / CAM350: `%`, `T1C.02F197S55`, `X00202Y-00116`), read 2.4 when it is 3.3, from another origin than the artwork | `src/lib/board/drill-fit.ts`: the reading and shift under which the holes stand on the copper's pads; `normalise.ts` rewrites the file and notes it. A format it lacks goes in `READINGS` | 
| Two-lead parts (radial cans, 2-pin headers) each a lone "1 through-hole pad", their names untied | Pin 1 square, the other pin round: the round rings alone looked like open vias | `footprints.ts` `openVias` (a ring one lead pitch from a square pad of its own hole and size is a pin) |
| Names "missing" beside their own free lands; the BoM's descriptions tell of the neighbouring line's part ("LM2903 … 8 PIN SOIC" beside STM32F103C8T6, the next line's part LM2903DR) | The customer's descriptions slipped a row against the part numbers over a block of lines; or a passive's line (R, C, L) describes a power part | `place-from-silk.ts` `wordsOfAnother`: known from the BoM alone (a neighbour's part named, a run of such lines, a passive described with three or more leads). Such a line is tied by its part number and letters, listed under mismatches as "the description is another line's", and drawn from its land (`board-view.ts`). Never loosen this to "any line the land contradicts": on sound BoMs that sends names to neighbours' lands (tried, 8 wrong on the corpus) |
| Words as designators ("(", "IS", "BY", "&"), a line ":(QA)" | A remark in the designator cell ("J4 ( J4 IS MOUNTED ON TOP )", "JP2, JP3 & JP4"); the sign-off row under the BoM | `src/lib/refdes.ts` `expandRefDes` (brackets are remarks, "&" joins); `src/lib/bom/scrub.ts` `isSignOffRow` |
| With a position file: "0 % match", hundreds "to check by eye", many parts "kept" or "off-copper" | No package column in the BoM and no footprints in the XY file: no body for the aligner, no names to compare | `src/server/placement-align.ts` (body from the part rules; the land the silkscreen names for a part still unset; raise `ALIGNER`), `footprint-match.ts` `padsAgree` (pads against the described package, or a known two-pad body on a chip-size land) |
| A connector drawn as a low strip with one row of tall gold posts, or as a plain box | No body known, so the studio's pin-header model drew it; or a housing with nothing known of its pins | Shape `housing` (`bodies.ts`): stands over the board's own pins, no posts. Its real pins are kept at placement (`SilkPlacement.pins` → `SilkRun.pinFields`) and drawn as one contact and one solder tail each (`partModels.js` 'housing'); a right-angle one deeper than its pin field lies out to the board edge (`board-view.ts`). A maker's overall size goes in `part-bodies-electromech.ts` with its source. All fixed rules: no AI anywhere in the reader |
| A 4-pad LED or other multi-pin chip-sized part put on a neighbour's 2-pad land | A chip-kind body with more than two pins taken for a two-terminal chip | `place-from-silk.ts` `wantOf` (two-terminal chip only when `pins <= 2`) |
| The BoM's footprint says D_SMA but the copper is SMC-sized | The part number names the package (SMCJ = DO-214AB): the part number wins, report the footprint column | `part-bodies-protection.ts` tvs-by-series |
| Names in the BoM's own lettering (V9 on a board of V1…V40, X3B beside X3A) not listed as "on the board, not in the BoM" | Letters no usual designator starts with, or a letter after the number | `place-from-silk.ts` `bomWay`: the BoM's own convention counts |
| A "2×4 pin header" lying across four resistors or diodes; a "1×3 strip" over three test pads | Two-hole parts side by side at one pitch, or single pads in a line — each with its own outline (a box, or two facing brackets "[ ]") | `footprints.ts` `outlineOwners`: pads in different part outlines are never one row; an outline holding exactly two lead pads is one part. `silk-read.ts` `cornersOf`: facing brackets are one outline |
| A pin grid over chips that each have a hole at both pads | A land drawn for a chip *or* a leaded part: the holes are the chip land's | `footprints.ts` `onSurfaceLand` |
| The board is a sliver, or "a panel of 2 boards" that is one board | Small shapes repeating in the outline layer (break-off tabs, slots) taken for boards | `src/lib/board/panel.ts` `sameInEvery`: the windows must hold most of the artwork |
| The board is several times too large, a small board in an empty sheet | The outline layer also holds a drawing sheet, title block or dimensions | `src/lib/board/normalise.ts` (the outline shapes round the copper are kept, when they still go all the way round it) |
| A hardware word ("WASHERS", "STANDOFF") reported missing from the silkscreen | A name written in the designator column | `src/lib/refdes.ts` `boardRefs` / `isDesignator` |
| A name ✗ in red beside a free land that fits it | The label was read but the tie cost too much: check the line's body (step 3) | `place-from-silk.ts` `wantOf`, `misfit` |
| Gerbers only: every bottom part a running number (P3 … P14) though its name is printed there, the top read by name; perhaps one stray name such as CI0 | The bottom legend is drawn to be read from above — **not** mirrored as CAD tools draw it — and was read mirrored all the same (a 1 turned over reads as the letter I). A report that says "the bottom is not mirrored before reading" has it the wrong way round: draw a made-up legend both ways before believing either | `silk-read.ts` `readSilk` (`usual`): the side's usual way stands unless the other way reads three designators surely, three times as many, at less cost; `place-from-silk.ts` `readBoardOnSilk` passes the side. `tests/unit/silk-bottom-legend.test.ts` |
| Names such as CI0, RI5, R2I on a legend that draws no 1 anywhere; or the opposite — pin names (SPI2, DI, RI) turned into designators (SP12, D1, R1) on a side that happens to have no 1 | A font whose 1 is a plain bar: the strokes read the letter I (a flagged 1 and a bar are never alike to the reader; O and 0 are the same strokes in two fonts and settled by the word already). Whether the bar is the 1 is a fact about the **board**, not about one side: a bottom side of C20 … C29 has no 1 and the top prints R1 with a flag; a bottom side of R12 … R19 has no usual designator of its own to count | `designator-grammar.ts` `designatorByGrammar` — the letters a designator starts with, then figures — called in `silk-read.ts` `openSilk` … `finish` after the lexicon, with the evidence of both sides (`LegendEvidence`, weighed in `place-from-silk.ts` `readBoardOnSilk`): a 1 of its own on either side stops it on both, the ten designators are counted over both, no name is made that either side says. A word with no figure ("RI", "TPIO") only with letters the board numbers parts by: HI and TI are words on a board with no H1 or T1. A board with no 1 on either side cannot be told from a bar-1 legend: that stays the rule's known limit |
| Gerbers only: fiducials and test points gone from the count; two test points side by side as one "two-pad part" (P1); or the opposite — hundreds of "test points" TP1 … TPn on a board that has a dozen; a resistor gone and TP1 / TP2 on its two pads | Lone pads were dropped as "not parts", named or not; two alike pads a chip's length apart pair like a chip. And the other way: a lone pad is mostly **not** a test point — half of a land the copper could not group, a jumper pad, a contact (public boards: 200 – 460 of them) — and a test point's name also stands at each end of a part it probes | `place-from-silk.ts` `PlaceResult.marks` (`BoardMark`), each called only what the board says: **test point** by its printed name alone (on a drilled pad too); **fiducial** by its name or the copper's own rule (a small round pad standing clear); **bare pad** (`pad`) for a pad nobody names that the board draws on its own — a box or ring round the one pad. Any other unnamed lone pad is counted (`lonePads`, said in a note) and is no placement. `splitNamedMarks` (a mark's name at each of two pads: two marks) only when no part's designator stands at the land, no paste is on a pad, the pads are probe-sized and each has exactly one name; `boxedApart` and "no paste on a land nobody named" (Gerbers only) make no part of it — never of fine leads under 0.245 mm, which the copper reader makes no lone land of (that threw once: guard every `loneLand`). A name the reader makes up is written `FID(3)` / `PAD(1)` (`madeUpMarkName`): no legend has brackets and `expandRefDes` drops them, so it can never meet a real designator. Saved as placements by `find-parts.ts` `markPlacement` (footprint "Fiducial" / "Test point" / "Bare pad", which `placement-class.ts` classes) from both paths: `src/server/board.ts` `placementsOfFound` (Gerbers only) and `src/server/placement-silk.ts` `rowsOfReading` (with the BoM) — the same Gerbers count the same either way. Test the count on the corpus with every board read on its own, not only the sweep: the sweep gives the reader the designators and never takes this path |
| A BoM designator "missing" whose look-alike is printed (DO1 / D01) | Letter O and figure 0, I and 1 | `place-from-silk.ts` `lookAlike` — and report it |
| Two lands for one connector (2.54 mm and 2.00 mm), the name on the wrong one | The line's body has the wrong pitch | `src/knowledge/part-bodies.ts` (step 3) |
| A part "missing" on the top | Look at `--side bottom` before calling it missing | — |
| A designator on the board the BoM does not list | Not fitted, or missing from the BoM: say so | report |
| Gerbers only (no XY file): step 4's through-hole joints above the XY file's through-hole pins and its SMT joints below; SOIC / TSSOP / QFN / chip parts in the "Wave / selective" rows | The BoM line's words ("SIP", "DIP", "TO-220", or "SMD" on a drilled row) decided the mount over the land the part stands on — a line written for another variant, or listing the wrong designators | `src/lib/board/mount.ts`: `mountFromCopper` (drilled land THT, surface land SMD, a mounting hole or one lone pad says nothing) and `resolveMount` (XY column first, then the land; only a hybrid's words — SMD/THT, pin-in-paste — keep drilled pads on the mounter). Check: with the XY file's mount column held back, the app's mount against it per pin (`tests/unit/mount.test.ts`) |
| Step 4's paste and joints from a board whose placements miss BoM designators | They are of the placed parts only; the paste was ordered short | Not a reader fault to hide: `src/lib/board/placement-counts.ts` `bomPlaced` says "N of M BoM designators placed" on step 4, and `paste.ts` `unplacedPaste` adds the rest as its own figure in the issue. Fix the recall; the figures follow |
| Dozens of SOT-23 / SC-70 parts named "0805" with a lone pad beside each (red against their description, or "accounted for" when the line names no package) | The library draws the lone pin's pad longer across than the pair's; the SOT-23 tile wanted three identical pads | `footprints.ts` `tiles` (`thirdLead`: as wide along the pair's line, up to twice as long across, never round) |
| Every SOT-23-5 of a board read as two "2 pads 4.5 × 0.6 mm" and a lone pad, though one on its own reads right | Its outer pair stood "alone" as a pair, so each SOT-23-5 proved the others' pairs to be chips | `footprints.ts` `draft` (two leads facing a row of three are no pair standing alone) and `seenAs` (a part's own pads are no evidence) |
| A leaded crystal "1×2 through-hole" with a big lone surface pad between its leads | The pad its can is soldered to: the footprint's third pin | `footprints.ts` `casePads` (read "… + case pad"); `place-from-silk.ts` `disagrees` lets a 2-pin HC-49 stand on it |
| A flat-cable / FPC connector two pads short, its name tied to a lone pad past one end | The two hold-down pads | `footprints.ts` `holdDowns` (alike, larger than a lead, mirror images about the row's middle; read "N pads", never "SOIC-N") |
| A part "accounted for" on a land of another pad count | No package to compare, and nothing compared the pads with the pins | `footprint-match.ts` `landPinsCheck`: check by eye (catalogue package first, then the part rules; more pads than pins only for small parts) |

- Before changing the grouping for "N-pad parts read as 2", count pads against a position file's Pins column per
  family (SOT-23, SOT-23-5, crystal, connector, relay): one symptom was four causes, none of them "pairing stops".
- Not readable from the copper alone, left to the guard: a relay whose pins stand in no row with no closed outline
  round it, a pin with a drill hit and no copper, a SIP with pins left out (2, a gap, 3) and no position file.
- With Gerbers only, "in the BoM, not on the board" is the reader's miss, never proof: it is amber "not found on the
  silkscreen — check by eye" (`RefResult.unread`, `mismatch.ts` "not-read"); red only when a pick-and-place file lacks
  the designator. Measure a reading against the customer's XY file with `scripts/placement-recall.ts <gerbers> <xy>
  [bom]` (found / false / misses by cause / pads vs the file's Pins / "not found" the file places) before and after.
- Names printed in a block with a leader arrow to a cluster of small parts (a dense board's callout) are tied by the
  arrow, in the block's arrangement, after the names printed by their own parts (`leaderArrows`, `leaderBlocks`,
  `pointedTies`); a BoM block whose descriptions slipped a row is told by values too (`slipSteps`, `ownWords`), and a
  name the BoM's own numbering rules out (X0, a leading zero, a pin-1 "1" run on) takes no land (`outsideNumbering`).

Raw numbers when the picture is not enough: dump pads, holes and mask openings round a spot from `placements.json`,
or read the Gerber itself (a pad that is a `D01` draw with a round aperture, not a `D03` flash).

## 3. Do the parts stand on their pads? (every board, not this one)

```bash
npx tsx --conditions=react-server scripts/pins-on-pads.ts            # every Gerber board on file
npx tsx --conditions=react-server scripts/pins-on-pads.ts "<name>" --all
```

Each placed part is laid down as the 3D view draws it and each of its own pins (`src/lib/board/lands.ts` `pinsOf`)
is looked up on the board's real copper. The list says what would seat a failing part — "turned 90°", "off its land
by 2.5 mm", "pitch or pin count differs", "no land fits" — and the summary **by kind of body over all boards** says
what is systematically wrong. Fix the kind, never the board:

| The summary says | The cause | Where it is fixed |
| --- | --- | --- |
| Every part of one shape is off (all `to220`, all `terminal`, all `sot223`) | That shape's pin layout is wrong or missing | `src/lib/board/lands.ts` `drilledLands` (through-hole), `src/lib/board/artwork.ts` `padsFor` (surface-mount) |
| One part "off its land by N mm" on a land with more pads than pins | A land drawn for two lead spacings or two parts | `place-from-silk.ts` `seatByPins` seats it; check its body's pitch |
| A part "turned 180°" | Nothing on the board said which way round; the pins do | `seatByPins`, or the mark it should have read (`turnOf`) |
| A tab part drawn small on a big land | The BoM's package column is wrong; the part number says | `src/knowledge/part-bodies.ts` `POWER_BY_NUMBER` |
| Every `axial` part "pitch differs" or "no land fits" | An axial part has no pitch of its own: its leads are bent to the holes | `src/lib/board/bodies.ts` `leadsOnCopper` (the land's pitch; the body shortened only if it has no room) |
| A terminal block "off its land", one pole on two holes | High-current blocks stand on two solder pins a pole | `bodies.ts` `terminalOnCopper` (`solder`), `lands.ts` |
| Transformers, relays, modules "no land fits" | No standard pin layout: a known gap | say so in the report |
| Every part of a board is off | The Gerbers are another board's, or the placement file's frame is not the board's | the board is already red in step 3 |

A board is done when this list is empty or every line left is one of the last two rows.

### A placement file that gives each part's pin count (Phase 78)

PADS and Allegro reports ("RefDes, Pins, Layer, Orient., X, Y, SMD", in mils, no footprint column) say how many pads
each part has and whether it is through-hole. `src/lib/board/centroid.ts` reads both (`pins`, `mount`; Placement
columns of the same names) and the aligner (`src/server/placement-align.ts`) uses them:

| The part | What puts it right | Where |
| --- | --- | --- |
| On fewer pads than it has (a DIP-4 on one row, a 4-pin header on 2) | the file's count is the footprint's: a fit is scored on exactly that many pads, extra ones dearer than missing | `placement-snap.ts` `bestFit` (`exactPins`) |
| Off copper, its point the middle of its pads (a disc, a relay with pins 50 mm apart) | the pads that stand in pairs symmetric about the point, as many as it has pins | `aboutPoint` |
| Still on no land | the one land of exactly its pin count its point stands on or right by; a land another part on the same side (or a through-hole part) stands on is not taken | `onLandOfItsPins` |
| A SIP with pins left out (2, a gap, 3) | two drilled lands in one line whose pads add up to its count | the same |
| A footprint in the file and not in the BoM (an alternate drawn over a fitted part) | snapped after the BoM's own parts, so it cannot take their pads | `snapPlacements` order (`unlisted`) |

The footprint check compares the file's pin count with the part the line describes (`footprint-match.ts`
`pinsCheck`): a three-way header on a four-hole land, and a whole block of slipped descriptions (an 8-pin chip's words
on a 160-pin part), come out as mismatches with no help. A strip sold long ("1 X 36 PIN HEADER STICK") is cut to its land
(`headerOnCopper`) and never flagged.

### No package in the BoM, no footprint in the file (Phase 79)

A BoM with no package column against such a report left every part "no package in the BoM and no footprint on the
board": 274 of 934 to check by eye on an old industrial board, and a BoM made from the Gerbers and the XY file alone
scored 0 of 998. What both sides do say is now compared (`footprint-match.ts`):

| Seen | Rule | Where |
| --- | --- | --- |
| Hundreds of parts "to check by eye" though they sit right | the file's pin count and SMD / THT, the land's pad count and drilling, against the part the line describes (part rules + words "SMD", "THROUGH HOLE", "TH") — all agreeing is a match | `fileAgrees`, `lineMount` |
| A BoM package and a land that reads the same, no footprint name | the BoM's package against the copper the part stands on (with the file's pin count, the land must have that many pads) | `judgeRef` (`onLand`) |
| A crystal on three holes flagged | an HC-49 may have a pad for its can | `pinsFit` |
| "SOIC 150 mil" read as a 150-pin SOIC | a number in mil / mm after the family is its width | `signature` |
| An SOIC on the bottom put on a DIP land's holes, turned 90° | a part the file calls SMD takes no drilled pad | `placement-snap.ts` `sidePads` (`smd`) |
| A five-pin regulator moved off its five pads onto two | the silkscreen's land does not take a part off a land of exactly the file's pin count | `onPrintedLand` |
| A surge arrester on the capacitor's land beside it, the capacitor left at its point | a land whose middle is another fitted part's file point is that part's | `onPrintedLand` |
| A BoM from Gerbers + XY with the silkscreen's designators (some missing, some extra) | the file's designators, each named by the land it is set on | `find-parts.ts` `partsFromPlacements`, upload action |
| "PARTS NOT INSTALLED" fitted on a BoM saved before the words were known, live and local counting differently | the not-fitted mark is refreshed with the line checks (`LINE_CHECKS_VERSION` 4) | `recheck.ts` `staleChecks` |
| "ELECT. CAP (R) 22MFD/35V" with no body | the maker's word first: a radial can (SMD when the line says so) | `part-bodies.ts` `radial-can`, `smd-can` |
| Test pins drawn as whole 40-way strips off the board | a strip sold long on one hole is one post | `bodies.ts` `headerOnCopper` |
| A 2-pin part on a 4-pad land the silkscreen grouped | never a printed land of more pads than the file's pin count | `onPrintedLand` |

Left to check by eye on purpose: custom parts (a transformer, "INDUCTOR … (custom)"), cable assemblies, open and
shorted jumpers with no body, and lines whose words are another line's (a slipped BoM).

### On the right land but drawn wrongly: pins off the pads (Phase 80)

A board placed from a position file can match its BoM and still look wrong: ICs across their pads, cans beside their
holes. The footprint check does not see it — only this step does. The rule of the house: **the land is what is
built**. A file's rotation is in its CAD library's frame (which way an SOIC's rows or a can's leads lie at 0° is the
library's choice; PADS, Allegro, Altium and KiCad differ), so it is never believed against the pads.

Order of work, every time:

1. `scripts/pins-on-pads.ts --all` before touching anything; keep the output. Boards read from their silkscreen
   should show 0 — a fault only on position-file boards is in `src/server/placement-align.ts`.
2. Read the summary **by kind of body**, not the parts. One kind mostly "turned 90°" is one rule, not fifty parts.
3. For the parts left, dump what the app knows — the file's pins and mount, `snap`, the copper label and extent,
   the body drawn — and sort them into causes. Fix a cause where the table says.
4. Re-align (`alignPlacements`), run the check again, and the footprint check's counts: they must not drop.
5. Run the aligner twice on one board: the counts must be the same both times.

| The check says | Cause | Rule, and where |
| --- | --- | --- |
| A whole kind "turned 90°" (gullwing, electrolytic, to220, dip, axial) | The file's zero is not ours; a near-square land does not show which way the part lies | `placement-snap.ts` `turnToPins`, the aligner's last stage (`ALIGNER` 8): every quarter turn tried with the body the viewer draws, the most pins on copper wins |
| Two turns seat alike | Nothing on the pads says which | In order: the one square pad among round ones is pin 1; the silkscreen reading's turn (`hints`); the turn the same body on that side was given by those signs; the file's angle; a quarter turn anticlockwise. Never a guess per board |
| A two-lead part "off its land", its copper "2 through-hole pads" with no pitch | Two holes set at an angle | `turnToPins` lays it along them (45°, or 4° off an axis); read along them the land is "1×2 through-hole, N mm" |
| A part drawn as what its line says on a land that cannot be it (a resistor as a TO-220) | The BoM's words slipped a row, and with a position file no silkscreen reading reports it | `drawn-body.ts` `contradicts`: the file's pin count or SMD / THT against the described part → the land is drawn. A connector may have four mounting pads more; a module or a guess contradicts nothing |
| A 3 × 3 mm block with two pins on a land of four holes | The last-resort guess | `drawnBody`: a part nothing describes is the size of its land, with no pins invented (`BodySpec.noPins`) |
| Fiducials, holes, solder links, test points as parts | In the file, on no BoM line | `board-view.ts` `bomNamesTheFile`: not fitted (dashed) when the BoM names most of the file's designators |
| All `to92` "pitch or pin count differs" | Middle lead bent out: a triangle of holes | `bodies.ts` `bentOnCopper`, `lands.ts` (`bend`) |
| `to220` on two holes, or on three 5.45 mm apart | A two-lead TO-220; a TO-247 | `bodies.ts` `leadsOnCopper` |
| Cans, discs, LEDs a little beside their holes | Radial leads are formed to the holes too | `leadsOnCopper` (`RADIAL_LEADS`), no further than the part's size + 2.5 mm — beyond that the land is another part's and stays a fault |
| An eight-pad resistor array drawn as a TSSOP | Two rows under 3.2 mm across are no gull-wing | `bodyFromCopper` gives nothing; the land's size is drawn |
| Counts that differ from run to run | Input order from the database | `placement-align.ts`: `orderBy` on placements and lines. Any new query the aligner makes needs one |
| A chip with a footprint name that gives no size ("C", "R_SMD", "CAP") reported as an 0603 everywhere | The kind's usual body (1.6 × 0.8 mm) was taken as the part's size | The body is marked `assumed` (`find-parts.ts` `bodyFromFootprintName`); the land under it wins (`drawnBody`); an assumed size is never a chip size (`chip-size.ts` `chipSizeOf`, `placedChipSize`). IPC-7351 names state their size: CAPC1005X55N is an 0402 (`byIpcName`) |

The body the aligner turns must be the body the viewer draws: both call `drawnBody` (src/lib/board/drawn-body.ts).
A new way to choose a body goes there, never in one of the two.

### Which way round, and a tester's "offset / wrong angle" report (Phase 87)

A tester who compares the drawing with the XY file assumes the file gives each part's centre and true angle. It
gives the footprint's **origin** (pin 1 of a leaded part in PADS and Allegro, sometimes a point off every pad) and
its **library's** angle. So judge every such finding against the copper first — the drawing is right when the
pins stand on the pads and pin 1 is where the board shows it — and only then fix:

| Seen | Cause | Rule, and where |
| --- | --- | --- |
| Parts "1–8 mm off in pin-pitch steps along their own axis" | The file's point is pin 1; the part is drawn on its land's middle — right | Nothing to fix. The step-3 film's SVG gives each part `data-x/-y/-rotation` (drawn) beside `data-file-x/-y/-rotation` (the file's own, mm), both in the file's frame; the hover card and the 3D part card say why they differ (`src/lib/board/placed-note.ts`, `Alignment.placed`) |
| A PADS report ("RefDes, Pins, Layer, Orient., X, Y, SMD") with every part at 0°, polarised parts half the time the wrong way round | The reader did not know "Orient." as the angle column | `centroid.ts` SYN `rot` ("orient"). The bytes are not kept: a saved board keeps 0°, the aligner marks it (`angles.none`) and the viewer asks for the file again |
| A can or diode that seats both ways drawn with pin 1 on the round hole, or off the file's own pin-1 point | A part that seated at the file's angle was never asked which way round | `turnToPins`: a seated part turns only for a sign — the square pad, a polarity mark the silkscreen reading read (`SilkPlacement.turn` set; its bare axis is no hint), the file's point on one pad when the file gives pin 1 (`signs.pin1At`). No sign: the file's angle keeps the half-turn |
| The top right, every bottom polarised part a half-turn off | The file mirrors bottom parts about the other axis than the viewer (a PADS report was) | `readFileAngles`: the top's pin-1 points confirm the file's points are pin 1 at its own angles; the bottom's then say "half" / "negate" (only one reading may fit every bottom part). Applied before `turnToPins`, noted on the board (`anglesNote`). The drawn number then differs from the file's by that rule — same way round on the board |
| "Unmatched" parts in such a report | Large leaded parts drawn on their land's middle 6–20 mm from their pin-1 point, nearer another part's point | Nothing to fix; their note says so |

Measure in memory: `planAlignment` (src/server/placement-align.ts) runs the aligner without writing, so a saved
board is measured without being changed (`scripts/pins-on-pads.ts` opens boards through the viewer, which may align
them first).

Stays off its pads on purpose, and is said so in the report: relays, transformers and modules (no standard pin
layout), a part on no land ("kept", "off-copper"), a part whose leads cannot reach its holes.

## 4. Know every part by what it is

A line the app cannot picture ("no body") is placed by its letters alone and comes out "check by eye: the pads
could not be compared with BUZZER". Every such line needs a body: `bodyForLine` reads `src/knowledge/part-bodies.ts`
(part number first, then description, then package column; first recogniser wins, specific before general).

The placer looks for a body in this order (`place-from-silk.ts` `wantOf`), so a new board needs no code when any of
them knows the part:

1. the part rules by part number / description / footprint (part-bodies.ts and its three family files);
2. the distributor's own figures for the matched part (`body` parameter, kept on lookup when Digi-Key or Nexar keys
   are set — the app fetches them by part number, nothing of the customer's is sent but the part number);
3. KiCad's footprint library by the footprint column's exact name (through-hole and two-terminal parts);
4. the designator's letter and the copper alone.

Run `npx tsx scripts/verify-bom.ts`: "Package names nothing reads" lists the lines none of 1 – 3 knew. For each, find the
maker's datasheet (a background research agent returning figures and URLs only is fine for a whole family) and add a
recogniser with its source and a test — never a figure that is not in the datasheet.

| The part | What says so | Its body |
| --- | --- | --- |
| Buzzer, sounder | BUZZER, SOUNDER, MAGNETIC TRANSDUCER; LS / BZ designators; a circle on the silkscreen | shape `buzzer`: Ø12 × 9.5 mm on 7.6 mm (Ø9 on 5 mm) |
| Opto-coupler, SMD | OPTOCOUPLER / PHOTOCOUPLER + SMD, SURF, LEAD BEND, "(TP1"; SMD-4, DIP-8 SMD | gull-wing at 2.54 mm, 4 / 6 / 8 pins, no `dip` shape |
| DIP with bent-out leads | "DIP-8 SMD", "SMD DIP-6" | the same: surface-mount, not through-hole |
| Axial resistor | WIREWOUND, CEMENT, METAL OXIDE, "Axial" + a resistor's words or an R designator | shape `axial`, sized by the watts — `wattsOf` reads "1/4W", "0.25W", "0.6 W", "2W" (a fraction is not its denominator) |
| Leaded resistor, how it looks | its value and tolerance in the description ("2.2K OHM 5%") | a tan body with a cap at each end and **the colour bands of its own value** (`src/knowledge/resistor-colours.ts`, `src/lib/board/resistor-bands.ts`): two figures + multiplier + tolerance for 2 % and wider, three figures for 1 % and tighter; one black band for a zero-ohm link. No value in the line → no bands (never invented). Wirewound / cement: coated, not banded |
| Through-hole diode, every kind | the package in words: DO-35 / DO-204AH, DO-34, DO-41 / DO-204AL, DO-15 / DO-204AC, DO-201 / DO-201AD / DO-27, R-1, R-6 / P600, DO-7, SOD-57, SOD-64, T-18 — written "DO41", "DO-41" or "DO 41"; or the number alone: 1N400x, UF400x, 1N581x, 1N47xx, BZX85, P4KE → DO-41 · 1N4148, 1N914, BAT4x, BZX55 / 79, 1N52xx → DO-35 · 1N540x, UF540x, 1N582x, SB3xx / SB5xx, MUR4x0, 1.5KE → DO-201 · P6KE, 1N539x, RL20x → DO-15 · 6A / 10A, P600, 5KP → R-6 · 1N53xx → T-18 (`axialDiodeOf`) | shape `axial` with a `band` (the cathode, at pin 1): glass orange with a black band, moulded black with a silver band. Not when the number ends W / WS / HW / FL / UR or the line says SMD / SOD-123 / SMA |
| Diode, which way round | the diode symbol printed by it; through the board, the one square pad of its two holes is the cathode | `place-from-silk.ts` `turnOf` — the two must agree where a board has both |
| Screw terminal block | TERM BLOCK n POS; any land of n × 2 holes | shape `terminal`, model `terminal` (green, a screw a pole) |
| Wire-to-board header | JST VH 3.96 mm, XH 2.5 mm, Molex KK; "2 Positions Header 0.156\" (3.96mm)" | `kk-header`, pins and pitch from the line |
| Molex Milli-Grid | 55959-, 87831-, 87832-, 87833-xx… (circuits = first two digits) | `box-header`, two rows at 2.00 mm |
| Diode package with a space | "SOD -123", "SOD 323" | read as SOD-123 / SOD-323 |
| Power transistor | its own number: IRFR… DPAK, IRFS… and …S D2PAK, STD / STB / STP, MJD / MJB, NTD / NTB, FQD / FQB, SUD / SUM, AOD / AOB, IXYS IX_H TO-247 / IX_P TO-220 / IX_A TO-263 | the package the number names, whatever the package column says |
| Package words typed apart | "SOT 23", "TO 92", "DO 41", "SC 70", and "S014" with a zero for the O | `bodies.ts` `packageSpelling` joins only the registered numbers ("5 TO 12V" stays) |
| A pin count beside a package word | "SOP16", "8-SOIC", "20-Pin PDIP", "SOIC 20 PIN", "144 PIN … LQFP" | `pinsBeside`: joined first; a number a space away only when nothing joined says it — never "04" of "74 HC 04", "485" of "MAX 485", "150 mil", or the end of a part number |
| A chip size after a word and a dot | "ML CAP.0805" | `CHIP_SIZE` (a dot after a letter is no decimal point) |
| Small diodes by their number | BAS32L, BAS85, LL4148, BZV55 MiniMELF; RGL1x, GL41 MELF; BAV99, BAT54, BZX84 SOT-23 (a W after the number is SOT-323 / SOD-123); S1x, SS12–16 SMA; SM6T SMB, SM15T SMC; "LLDS", "SMCJ" as words | `DIODE_BY_NUMBER`, `DIODE_PACKAGES` |
| Walsin chips | 0603B472K500CT (MLCC), WR06X4701FTL (WR04 / 06 / 08 / 12 / 25) | `walsin-chip` |
| PLCC | "PLCC68", "68 PIN PLCC" (JEDEC MO-047); a PLCC socket 30.8 square, 8.28 tall | `plcc`, `plcc-socket` |
| Not a part | TEST POINT(S), SOLDERING PAD, SMD SHORT JUMPER(S) with no part number: tin on the pad; CUT LEAD JUMPER: a 0.6 mm wire across its holes; NOT INSTALLED / OPEN JUMPER: not fitted (`scrub.ts` `DNP_TEXT`) | `part-bodies-through-hole.ts` `bare-pad`, `wire-link` |
| Sizes the line writes | "12.5MM X 3.8MM (L X D)", "(OD)6 x (H)11mm … Pitch: 2.5mm" (standing), "(OD)5 x (L)8" (lying), "FERRITE BEAD 5 X 3mm" | `written-length-by-diameter`, `written-outer-diameter`, `written-bead` |
| Through-hole parts of an older industrial board | DIP opto-couplers (K1010, SFH618, PC817), "Relimate" / RMC headers (Protectron P9052 = JST XH type, P9044 = JST VH type — not Molex KK), Bourns / Vishay trimmers by series and style, Bourns 4600 SIP networks, Ohmite Slim-Mox, leaded resistors by series (MCMF, ROX, CW, LOB, FW: the part number's size, not the description's watts), HV discs (Vishay 564R / S series, TDK CK45), Panasonic JW and HV reed relays (Meder HM, Cynergy3 DBT), TDK EC90X gas tube, Keystone quick-fit tabs, SIP DC/DC (Mornsun K78, Recom R-78, Minmax MAU), 2CL HV diodes, Andhra crystal holder codes (49S2 HC-49/S, 49U2, 3X82) | `src/knowledge/part-bodies-through-hole.ts`, each with its datasheet URL |

A custom part (a transformer, an inductor "custom made") has no datasheet: its body stays the family's usual one. The
silkscreen outline round it is not its size — on the board this was tried on it framed two parts, or only the base.

Lead-formed parts (axial resistors, diodes, inductors) have **no pitch of their own**: never rank or seat them by
the family's usual spacing. The board's holes say it (`leadsOnCopper`), and a body that cannot lie between two holes
stands upright on them.

A new **shape** is five places, or the 3D view falls back to a grey box: `BodyShape` and `THROUGH_HOLE_SHAPES` in
`src/lib/board/bodies.ts`, `SHAPE_MODEL` there, the model in `src/vendor/circuitflow/partModels.js` (its name in
`MODELS`, the body in the first `switch`, the details in the second), and `ShapedBody` in
`src/components/viewer/part-shapes.tsx`. `tests/unit/part-bodies.test.ts` ("draws every named shape") fails until
all five agree.

### Gerber archives (Phase 70)

| What the customer sent | What happens | Where |
| --- | --- | --- |
| Folders in the zip; a zip or RAR inside the zip | Opened down to four levels; each file keeps its folder | `src/lib/board/upload.ts` `unzipDeep`, `src/lib/board/archive.ts` |
| Two sets of layers (board and panel, rev A and rev B, a copy) | One set read — the Gerber/fab/CAM folder before panel/old/stencil; a note names what was left out | `pickLayerSet` |
| Several MPNs for one place (cell, alternates column, description) | Footprint check, "Choose the part" | `src/lib/bom/mpn-options.ts` |

### Mechanical parts (Phase 67)

| What the BoM has | What happens | Where |
| --- | --- | --- |
| Screws, standoffs, nuts, washers ("HEX STANDOFF M3 NYLON 15MM") | Sized from the thread (ISO tables); never a land, never counted on the line | `src/knowledge/mechanical.ts` `hardwareOf`, `THREADS` |
| A power module the board sits on (IGBT sixpack) | Drawn from the maker's outline when its family is listed; add a family only from a datasheet drawing | `POWER_MODULES` in the same file |
| A line with no designators ("SPACERS", qty 8) or a part the silkscreen does not name | Not placed by the reader: the user marks it on step 3, "Mechanical parts" (`snap: "manual"`) | `src/server/mechanical.ts` |

A footprint check that says such a line is "not on the board" is not a reader fault: mark it.

## 5. Check every trap a verification BoM hides

Go through the lines yourself as an EMS engineer; for each, does the report catch it?

- Part number vs description: value, voltage, tolerance, dielectric, case size (src/lib/bom/line-checks.ts).
- Package: description vs package column vs the copper under the part (a part whose number means D2PAK, written
  "TO-252-3" in the BoM, on a TO-263 land: the BoM's error — say which of the two is right and why).
- A word where a part number belongs ("TRANSFORMER", a description copied into the part-number column): a custom
  or unnamed part.
- Designators: quantity vs count, duplicates across lines, odd prefixes (an L on a connector line, a V for a
  valve output: check the silkscreen — if the board prints them too, they are the designer's names, not typos),
  gaps, look-alikes (DO1 / D01).
- Makers: spellings resolve to one maker; "Maker / Brand" resolves to the maker.
- Distributor PNs: missing, not that distributor's shape, another maker's prefix, an ordering ending the MPN lacks.
- A line with no price: first ask whether the distributor lists the part under another number (DigiKey's `OtherNames`,
  read by `pickPart` in src/server/sourcing/index.ts), then whether it is discontinued or not sold there. Lines matched
  before a matching fix need their look-up run again (Validation, "Look up").
- Matching: a part named by the customer is never swapped for another — equivalents are suggestions only.
- Board: every designator on its own pads (step 2); big parts drawn big; on the board and not in the BoM.
- The issue of the design: BoM title and file name against the Gerber archive's name and the silkscreen.

## 6. Turn what the app does not know into knowledge (with a test each)

| Gap | Where it goes | Test |
| --- | --- | --- |
| Maker spelling | `prisma/seed-data/manufacturers.ts` (aliases), then `npm run knowledge:sync` adds it to the running DB | tests/unit/lib.test.ts |
| Package / footprint name form | `src/lib/board/footprint-match.ts` `signature()` (NAMED / FAMILY / pin-count-first) | tests/unit/footprint-match.test.ts |
| A part's 3D body, or a part nothing pictures | `src/knowledge/part-bodies.ts` (sizes from the maker's datasheet, cite it in `source`; bump `PART_BODIES_VERSION`) | tests/unit/part-bodies.test.ts |
| A protection part (MOV, PPTC, NTC, GDT, TVS series, bridge), a passive whose size is in its part number (electrolytic size codes, WIMA boxes, VY discs, chokes), an electromechanical part (tactile / DIP switch, relay, buzzer, coin-cell holder, jack, Micro-Fit / Phoenix / JST side-entry header) | `src/knowledge/part-bodies-protection.ts`, `part-bodies-passive.ts`, `part-bodies-electromech.ts` — one recogniser per family, every figure from the maker's drawing with its URL in `source`; research a new family with a background agent that returns figures and URLs only | tests/unit/part-bodies-families.test.ts |
| A line no rule knows but whose footprint column is a KiCad library name (Fuse_BelFuse_…, L_Bourns_SRR1260, SW_PUSH_6mm, RV_Disc_…) | Nothing to add: `place-from-silk.ts` `libraryBody` reads KiCad's table (src/knowledge/data/kicad-footprints.data.ts) — for through-hole and two-terminal parts only, never IC packages or shelled connectors (their copper comes in several groups) | tests/unit/place-from-silk.test.ts |
| A part the distributor knows but no rule does | Nothing to add when DIGIKEY / NEXAR keys are set: a lookup keeps the distributor's package, size, height and lead spacing as the part's `body` parameter (`src/lib/board/distributor-body.ts`, `refresh.ts` `keepBodyFacts`) and the placer uses it | tests/unit/distributor-body.test.ts |
| Pads the reader does not see | `src/lib/board/copper-pads.ts` | tests/unit/placement-snap.test.ts ("copper pads from the layer drawings") |
| Pads grouped into the wrong footprints | `src/lib/board/footprints.ts` | tests/unit/footprints.test.ts |
| A designator tied to the wrong land, or flagged wrongly | `src/lib/board/place-from-silk.ts` | tests/unit/place-from-silk.test.ts |
| A shape's pins not where the part's really are | `src/lib/board/lands.ts`, `src/lib/board/artwork.ts` `padsFor` | tests/unit/lands.test.ts |
| A maker's part-number scheme for packages | `src/knowledge/part-bodies.ts` `POWER_BY_NUMBER` (only schemes you are sure of) | tests/unit/part-bodies.test.ts |
| A fiducial, test point or mounting hole listed as "on the board, not in the BoM", or counted as an SMT placement; a real part dropped from the job because the BoM forgot it; a through-hole part counted with the SMD ones | `src/lib/board/placement-class.ts` — every placement is classified from its own data first (no pins: fiducial; one pin: test point or bare pad; the file's SMD column: which pass), then the BoM says what is fitted. Never decide what a placement is from whether the BoM lists it | tests/unit/placement-class.test.ts, tests/unit/ts-cal-01.test.ts |
| Step 3's buckets do not add up to step 2's placements | `src/lib/board/footprint-match.ts` `matchFootprints` (`tally`): each placement goes in exactly one bucket — judged, not in the BoM, excluded (do not populate), a mark, or listed twice. A new way to set a placement aside needs a bucket of its own | tests/unit/board-against-bom.test.ts |
| A package conflict with no word on who is right | `adjudicate()` in `src/lib/board/footprint-match.ts`: the part number's own package (`packageByNumber` in `src/knowledge/part-bodies.ts`, chip sizes from `mpn-decode.ts`) rules on every conflict. Add a maker's scheme there, only one you are sure of | tests/unit/board-against-bom.test.ts |
| Distributor prefix or PN shape | `src/knowledge/distributor-pns.ts` (bump `DISTRIBUTOR_PNS_VERSION`; only prefixes you are sure of) | tests/unit/distributor-pns.test.ts |
| Header spelling of a column | `src/lib/bom/columns.ts` SYNONYMS | tests/unit/distributor-pns.test.ts / bom.test.ts |
| Description wording | `src/lib/bom/describe.ts` | tests/unit/bom.test.ts |
| Part number family | `src/lib/bom/mpn-decode.ts` | tests/unit/bom.test.ts |
| A part-number cell of words taken as the part number ("Size: (OD)9 x (H)12mm…", "Make: X/", "… (no specific part number)", "Model: …, custom part", "Maker / Maker / PART", "MAKER: PART"), the clean number in the row's other part-number column unused, the line "no source · no price" | `src/lib/bom/scrub.ts` `readPartNumberCell` (labels, makers in front, bracketed remarks, custom words, sentences, sizes) and `partNumbersOfRow` (the cell, else the other column, else a labelled number in the description): one reading for the upload, the distributor lookup (`lookup.ts`), the choice of part and the grid (`mpn-options.ts` `linePartNumber`). No number anywhere: `GENERIC_MPN` "custom / no part number", nothing sourced. The words stay in `rawMpn`, so the written-size body rules still read them | tests/unit/bom-part-sources.test.ts |
| Two part numbers of one maker on a line (MFG column against the MPN column and the description, a character apart), one bought silently | `src/lib/bom/part-sources.ts` `settleSources`: same maker and near is a conflict (`MPN_CONFLICT`, red, the number two sources agree on is the part, the odd one never tried); another maker's number is a second source; a packing ending is one part (`samePartNumber`, `ORDERING_SUFFIXES` — onsemi "R2" added). A maker conflict only where the BoM has no second part-number column (`MAKER_CONFLICT`): in a "Maker / PART · Make · MPN" BoM the Make column is the second source's maker | tests/unit/bom-part-sources.test.ts |
| "J3 to J5" counted as one part where a run may be meant, a line of test points whose quantity is not their count, "0.05" shown as 1 | `src/lib/refdes.ts` `toJoins` → `REFDES_TO_RANGE` (one part between two ends, and what a run would need); `QTY_REFDES_MISMATCH` on every line, marks too, with a fractional quantity as written. Listed in step 3's quantity group and on the validation page | tests/unit/bom-part-sources.test.ts |
| A number in the alternates column read as a value ("4410W-2-103LF" as 4410 W), "(LF)(SN)" read as a maker | `scrub.ts` `NOT_A_NUMBER` (a value ends its word), `readAlternates` ("(Maker)" set off by a space) | tests/unit/bom-part-sources.test.ts |

Tests use made-up boards and lines shaped like the customer's (pads at the same sizes and distances, descriptions
in the same wording, house part numbers), never the customer's own file, designators or MPN list.

## 7. Prove nothing else got worse

A reader change is a change for every board. Before calling it done:

```bash
npx tsx --conditions=react-server scripts/placement-regress.ts > after.txt      # every Gerber board on file, read-only
git stash push -q -- src tests && npx tsx --conditions=react-server scripts/placement-regress.ts > before.txt; git stash pop -q
```

Every board's "now" count must be the same or better, with nothing moved that was right, and
`scripts/pins-on-pads.ts` must list no new part on any board. Then
`npx vitest run tests/unit`, `npx tsc --noEmit` (with a tsconfig that leaves out `.next*` while the app rebuilds)
and `npx eslint`. Re-run steps 1 – 2 until the report and the picture are right.

When the reader got better, raise `SILK_READER` in `src/server/placement-silk.ts`: boards placed by the old reader
are then read once more the next time they are opened, so a saved BoM is corrected without being uploaded again.

## 8. In the app

The upload form takes the BoM's name and revision from its title block (`src/lib/bom/details.ts`): a labelled
"Board name:" is the BoM's name and a bare heading every BoM of the product carries ("PRODUCT -BILL OF MATERIAL") the
project, so two boards of one product are two BoMs; "Rev. No:13 Date: 17.07.2025" in one cell is two details
(`pairsInCell`). A BoM uploaded again under the same name and revision keeps its revision; Gerbers sent with it
replace the board on file when they are another board (another size), with the positions read for it
(`sameBoardSize`). An XY workbook in a Gerber quick look is read with the app's own placement reader
(`placementText`), never decoded as text.

Upload the BoM with its Gerbers (/boms/new): it goes straight to the footprint match, and its Validation page
(/boms/<id>/validation) shows the same findings as flags a reviewer accepts (false call, with a reason) or prohibits.
Open step 3 and the 3D view of the BoM after a reader change and look: the match count, "to fix or check", and the
parts standing on their lands. After matching, part numbers not in the catalogue are looked up at the distributors
**only when live keys are set** in .env; check `configured()` — empty strings are not keys. Lookups send part
numbers only.

## 9. Saved BoMs follow: raise the version of what you changed

A fix that only new uploads see is half a fix. The application brings saved BoMs up to date by itself
(`src/server/up-to-date.ts`: when a BoM or the list is opened, or `npm run boms:refresh` for all at once) — fixed
rules, no AI, the same for every board — but only for what says it is newer:

| You changed | Raise |
| --- | --- |
| A line check (`src/lib/bom/scrub.ts`, `line-checks.ts`) | `LINE_CHECKS_VERSION` (scrub.ts) |
| Distributor PN rules | `DISTRIBUTOR_PNS_VERSION` |
| A maker or spelling | nothing — the routine syncs makers and counts them |
| The board reader (copper-pads, footprints, silk-read, place-from-silk, lands) | `READER` in `src/server/placement-silk.ts` |
| A part's body or pins (`src/knowledge/part-bodies.ts`) | `PART_BODIES_VERSION` |
| The aligner of file-placed parts | `ALIGNER` in `src/server/placement-align.ts` |
| The placement-file reader (`src/lib/board/centroid.ts`) | nothing can: the file's bytes are not kept — a saved board keeps what was read at upload, and the file is uploaded again |
| How the board's size is measured (`src/lib/board/board-edge.ts`) | `BOARD_EDGE` — saved boards and quick looks are measured again from their kept layer drawings |

Then prove it: `npm run boms:refresh` says what it replaced; run it again and it must say nothing was done;
`scripts/placement-regress.ts` before and after must differ only where the fix was meant. Never write a rule that
names one board, customer, designator or part number — if only one board needs it, the rule is not found yet.

A reading already stored with the current version is not read again: when the reader changes twice in one piece of
work, raise `READER` again (or the saved boards keep the first of the two readings).

The line checks are replaced, never the part: a saved line keeps the part it was matched to and its review mark (the
routine cannot tell a person's choice from the matcher's). After a fix that reads a line's part number differently —
the other column's number for a cell of words, the number two sources agree on in a conflict — a saved BoM gets the
finding on the line; its part is chosen again on step 3 or 6, or the distributor look-up is run again, or the BoM is
uploaded again as a new revision. Keep `rawMpn` and `rawManufacturer` read as before when changing how a cell is read:
they are how the routine knows a saved line is still the file's (`recheck.ts` `staleChecks`).

Why an old board can still look the same: its parts were placed by a pick-and-place file (the reader does not
replace those), its line was edited in the app (its checks are left alone), or the change is not on the live site
yet (not pushed).

A BoM **made from its own board** (Gerbers only, "… — components from the Gerbers") is the exception to "read again":
its lines are the parts the reader found, so reading it again would re-make the BoM and lose what was chosen on it.
Bringing it up to date gives it only the board's marks from today's reader (`placement-silk.ts` `marksFromBoard`:
fiducials, test points and bare pads, on no line; a mark is not added where it stands on a part the BoM already has
that today's reader no longer finds). The names an older reader gave its parts (P1 … P13 where the legend prints
R12 …) stay: to get today's reading of the parts, the Gerbers are uploaded again **as a new revision**. A stored
quick look carries its reader's version (`FoundParts.readerVersion`, `board.ts` `readByOlderReader`).

## Safety

- Never run `prisma migrate dev`, `migrate reset`, `db push --force-reset` or anything with `--shadow-database-url`
  against the dev database (it once wiped it). Use `npx prisma migrate status`. Dump before any risky DB step.
- Customer files stay where the user put them: work on copies in the scratchpad, pass paths as arguments, and put
  nothing of theirs (file, designator list, MPN list) into the repo or a test.
- Commit after each working step, as the project's CLAUDE.md asks; push only when the user asks. Don't touch the
  app on port 3000.
- Report what you checked and what you could not (no live keys, no Gerbers, a part you could not identify) plainly.
