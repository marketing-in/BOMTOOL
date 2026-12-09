# Phase 85 — The Fix Workbook: 34 defects, 15 root causes

Asked on 8 Dec 2026: "BoM Tool Complete Fix Workbook · PDF — fix everything, as a test file, fix every thing."

The workbook (8 Dec 2026, 17 pages) records three test runs against the live site: a customer's production board (their own files), a
made-up calibration board with planted faults (TS-CAL-01), and that board with Gerbers only. It groups 34 defects
under 15 root causes, each with an acceptance test, and scores the tool 16 of 32 on the calibration board.

## How it is worked

- The calibration kit is made-up, so it is kept as a test fixture: `tests/fixtures/ts-cal-01/` (rev 1.0 — ten Gerber
  and drill files, the BoM, the XY file and `_groundtruth.json`; the rev 1.1 kit with paste layers and silkscreen
  placement marks was not on this machine). `tests/unit/ts-cal-01.test.ts` runs the app's own readers over it and
  compares with the ground truth.
- The production board's files are a customer's: read locally for the regression figures only. Nothing of theirs goes in the
  repository; every test for a defect seen on that board uses made-up lines of the same shape.
- The workbook tested the deployed site, which is older than this code: each defect is reproduced on the local code
  first, and one that no longer reproduces is recorded as such, not "fixed" again.
- Every fix is a general rule with a test, never a rule for one board.

## The blocks

| Block | Root causes | Defects |
| --- | --- | --- |
| 1 | RC-3 substitutes filtered on the part they replace | D-01 |
| 2 | RC-1 placements classified from their own data (fiducial, test point, SMD, side) | D-02 … D-07 |
| 3 | RC-2 the buckets sum to the placements, with "excluded — do not populate"; RC-5 no match claim without a BoM | D-08 … D-11, D-14 |
| 4 | RC-4 bottom legend mirrored before it is read; RC-13 paste for the lot from paste a board | D-12, D-13, D-30 |
| 5 | RC-6 one component cost, with its coverage; RC-9 `.xls` annotations | D-15, D-16, D-22 |
| 6 | RC-11 what "match" compared, package adjudged from the part number; RC-14 every BoM row counted, chip size | D-24, D-25, D-31, D-32 |
| 7 | RC-7 line time and material lead time apart; RC-8 one figure across steps, a two-machine line; RC-10 positions in mm; RC-15 the 404 page, "mock" in a price, slow pages | D-17 … D-21, D-23, D-33 … D-35 |
| 8 | RC-12 process (RoHS / Non-RoHS), IPC class, blocked lot codes, manual operations | D-26 … D-29 |

Block 8 was first planned as new database fields, which would have needed a migration on the live database. It is
built without one (decided 8 Dec 2026):

### Block 8 — process, IPC class, blocked lots, manual operations (no schema change)

- **Where it is kept.** The BoM's process (RoHS / Non-RoHS), IPC class (2 / 3), blocked lots and manual operations sit
  under one key, `job`, of the revision's job-pack JSON (`BomRevision.pack`), read and written only through
  `src/lib/bom/job-spec.ts`. Two routines write that column — an upload and "replace the BoM file" — and both now go
  through `packWithJob`; "bring up to date" never writes it. A new revision of the same BoM starts with the last
  revision's fields, marked "carried over". A blocked lot is held by designator and part number, not by line id,
  because replacing the file makes new lines.
- **Defaults are shown as defaults.** Nothing set reads as RoHS, class 2, with "default — not set" beside it.
- **One class.** The bare board's IPC class (step 5) is the BoM's class; its own `?? 2` default is gone.
- **Lines.** Two marks in `Line.capability` — `leaded`, `ipcClass3` — set on Factory → Lines & machines (yes / no /
  not set). No mark is written for our real lines, in the seed data or the database: until a person marks a line, a
  leaded or class 3 job shows it amber, "not confirmed", and does not plan the job on it. `npm run plant:sync` keeps
  the marks.
- **Route** (`src/lib/ops/route.ts`). Leaded: a "line set for leaded solder" step with the watch-out, the tin-lead
  paste, oven profile and pot on the printing, reflow and wave steps. Class 3: the class 3 limits on AOI, X-ray,
  through-hole soldering, the bare board and final inspection, and a workmanship inspection of every board before
  test. Manual operations in their place: cleaning after SMT, cleaning after through-hole, heatsinks, transformers and
  mechanical parts, cable soldering, glue and staking points, conformal coating.
- **Price.** Each addition is its own row of the estimate: the leaded changeover (once a lot), the class 3 inspection
  (a board), each manual operation (seconds a board at the labour rate), and what class 3 adds to the bare board.
  The figures are estimates with their reasoning in `src/data/costing.ts` (`PROCESS_CLASS_COST`) and
  `src/data/assembly.ts` (`manual`, `profileLeaded`); the words are in `src/knowledge/process-class.ts`.
- **Blocked lots.** A blocked batch is taken out of the stock a line can count on, in one place (the analysis,
  `src/server/bom-pipeline.ts`): the allocation, "to buy", the shortage, clear-to-build and the work order's pick all
  agree, and a work order says why a line has no pick. A pick made before the block was written is held back, not
  issued, and is not cover. A block is on a part: the same part on another line is held too. A top marking is not in
  the stores' records, so it is flagged for the eye only.
- **Saves.** Each save of these fields locks the revision's row (`SELECT … FOR UPDATE`), so two saves close together
  never undo each other; replacing the BoM file reads them under the same lock.
- **Leaded solder.** Paste and bar solder are weighed by the leaded alloy (`src/knowledge/solder-alloys.ts`); no
  leaded price is on file, so the lead-free rate is used and the screens say so.
- **Tests.** `tests/unit/job-spec.test.ts`, `tests/unit/process-class.test.ts` — made-up lines, parts and codes.

## Results

Every defect was first reproduced on the local code. Two independent reviews of the change (one of the first seven
blocks, one of block 8) found 87 + 34 more faults; each was reproduced, fixed with a test or shown not to be a fault.

### The calibration board, uploaded to the local app (9 Dec 2026)

| # | Check | Workbook's answer | Now |
| --- | --- | --- | --- |
| A5 | BoM lines | 18 | 18 (1 do not populate) |
| A7 | Smallest chip | 0603 | 0603 |
| C3 | Package conflict ruled from the part number | the board is right | "the part number … is a D2PAK: the description is wrong, the board is right" (U3, Q1) |
| D1, D2 | SMT placements | 41: 29 / 12 | 41: 29 / 12 |
| D3, D4 | Fiducials and test points | not listed as missing BoM lines | their own bucket, 4 fiducials · 4 test points |
| E1 | Substitutes for a 1000 µF 25 V electrolytic | none below 1000 µF, no chip, nothing under 25 V | only drop-ins, one-click; anything else a deviation needing approval |
| E3 | Component cost | one figure | one figure on the header, the cards and the estimate, "13 of 16 lines priced" |
| F1, F2 | Buckets sum to placements, DNP said | 55, "excluded — do not populate (3)" | 55 = 40 + 2 + 2 + 3 excluded + 8 marks |
| G5 | Gerbers only, placements | 55 | 55: 47 components + 8 bare pads (rev 1.0 prints no names at its marks, so a fiducial cannot be told from a test point) |
| G6 | Gerbers only, match claim | none | "Read from the board; no BoM supplied to check against", no percentage, no pass |
| G7 | Paste for 100 boards | about 12 g + a named allowance | 13 g on the boards + 301 g stencil allowance = 314 g |
| — | Delivery | line time and material apart | "1 working day on the line · material to at least 30 wk (longest: …; not known for 2 lines with no part)" |
| — | A wrong address | the app's own page | "There is no page at this address", with All BoMs and Home |

Not checked here: G3 and G4 (designators read off the silkscreen by name) need the rev 1.1 kit, which prints the
names; only rev 1.0 is on this machine. Reading bottom legends drawn either way, and `CI0` as `C10`, are proven on
made-up legends in `tests/unit/silk-bottom-legend.test.ts`.

### The customer's board, read locally

934 placements = 825 accounted for + 41 + 2 + 4 + 24 excluded + 38 marks; 691 SMT (326 top, 365 bottom); 181 lines; no
phantom designator, 3 real duplicates; the stray part's position in mm inside the board; one component cost.

### Plant facts a person should confirm

Which lines may run leaded solder or Class 3 (no line is marked; such a job is planned on none until one is); the
leaded changeover, Class 3 inspection and manual-operation times; the leaded paste price; the selective-soldering
temperatures; the order of hand work around depanelling and test. Each is an estimate kept with its reasoning in
`src/data/assembly.ts`, `src/data/costing.ts`, `src/knowledge/process-class.ts` or `src/knowledge/solder-alloys.ts`.
