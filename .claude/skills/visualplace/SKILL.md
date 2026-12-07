---
name: visualplace
description: VisualPlace (CompuPhase) as a reference for the job this platform does with a customer's production files — checking a pick-and-place / centroid / XY file against the board's Gerbers before assembly, lining the file up with the artwork, correcting part rotations that follow a CAD library's own zero instead of the IPC-7351 one, matching BoM packages to the footprints on the board, guiding hand assembly line by line, and exporting placement data for a pick-and-place machine. Use when parts from a position file sit shifted, mirrored or turned on the board, when deciding what "0 degrees" means for a package, when a CAD tool's footprint names need mapping to standard package names, when working on the hand-assembly or build pages, on a placement export for a machine, or on tape and feeder orientation, and whenever the user mentions VisualPlace, zero orientation, IPC-7351 rotation or "check the pick and place file". Its manual and data tables are kept locally; the program itself is Windows-only and is not installed.
---

# VisualPlace: checking production files before assembly

[VisualPlace](https://compuphase.com/visualplace/visualplace_en.htm) is a free program (copyright CompuPhase;
free for personal and commercial use) made for exactly the trouble this platform keeps meeting: a position file
from the customer's CAD tool that is incomplete, shifted, or turned against the board it belongs to. Its makers have
worked through the same questions for fifteen years and wrote the answers down in a 134-page manual. That manual is
the value here, more than the program.

## What is on this machine

The program runs on Windows (or Linux through Wine), so it is **not installed** on this Mac and nothing of it is
run. Kept in the git-ignored tools folder, from the official download, are its documents and data tables only:

| Path under `.tools/visualplace/` | What it is |
| --- | --- |
| `doc/VisualPlace.pdf` | The manual, version 4.1 (June 2026) |
| `doc/ReleaseNotes.pdf` | What changed, by version |
| `data/kicad.ini`, `eagle.ini`, `protel.ini`, `allegro.ini`, `cadstar.ini`, `diptrace.ini`, `target3001.ini`, `ultiboard5.ini` | Per CAD tool: its footprint names mapped to standard package names, some with a rotation correction |
| `data/packagemap.ini` | General rules for package names, and the names that mean a fiducial |
| `demo/…-pos.csv`, `…-bom.csv` | Its own generic placement and BoM files, for a made-up demo board |

To get them again: download `visualplace.zip` from the page above into the scratchpad and extract only `doc/`,
`data/` and `demo/`. Read the PDF with the `pdf` skill or `pypdf` in `.tools/gerber-venv`.

Where to look in the manual: preparing a project and aligning the origin (pages 9–15), manual population (page 41
on), **appendix B: normal orientations of components** (page 72 on, with a picture per package family),
**appendix C: notes per CAD tool** (page 76 on), appendix E: scanning a board's silkscreen for positions (page 95 on).

## How it does each job, beside how we do it

| Job | VisualPlace | Ours |
| --- | --- | --- |
| Line the position file up with the Gerbers | From Gerber X2 attributes when the files carry them; otherwise it assumes the file's origin is the board outline's lower-left or upper-left corner; otherwise the user aligns by hand | `src/server/placement-align.ts` and `src/lib/board/placement-snap.ts`: by fit to the copper lands and the silkscreen. Gerbers that name their own pads or carry a component layer need no lining up: they are placed from the file (see the `gerber-format` skill) |
| What 0° means | IPC-7351 and IEC 61188-7 Level A: one fixed "normal orientation" per package family (appendix B). A CAD library that draws a footprint another way gets a correction in that tool's table, e.g. `MSOP10=MSOP10,90` | `turnToPins` (Phase 80): the part is turned until its own pins stand on its land's pads, so no table is needed where the copper decides. Appendix B is the reference for the cases the copper cannot decide — a symmetric part, which end is pin 1 |
| CAD footprint name to a standard package | A map per CAD tool, plus general rules: a four-digit size inside a name is the chip size, a metric size is turned into its imperial name, UQFN / VQFN / WQFN are QFN | `src/lib/board/footprint-match.ts` `signature()` and `src/knowledge/kicad-footprints.ts` |
| Fiducials | By footprint name (`fiducial…`, `fidu-…`), with origin marks told apart | Fiducials are handled in several board files (`footprints.ts`, `place-from-silk.ts`, `board-view.ts`); read those before adding a rule. A designator the BoM does not list is shown as not fitted |
| No position file at all | Reads the designators off the silkscreen by character recognition, matches them to the BoM, then finds the footprint shapes | `silk-read.ts`, `place-from-silk.ts`: the same idea, by fixed rules |
| Hand assembly | Walk the BoM a group at a time (same value and package): how many, where on the board, and which way round for diodes and LEDs; tick off; assembly stages; made for a foot switch | The build pages under `/boms/<id>/build` and the board view |
| Machine programming | Checked data is exported through plug-ins; its plain CSV states origin, units, axis direction, rotation sense and the zero orientation in the header | `/boms/<id>/export` |
| Tape and feeders | EIA-481 says how a part lies in its tape, which is not always its IPC zero; the manual lists both per package family | Feeders appear in the line and machine code (`src/lib/ops/`); read it before adding anything about how a part lies in its tape |

The header of its own placement file is a good pattern for any placement file we write, because it removes every
ambiguity a reader otherwise has to guess:

```text
# Report origin: (0.0/0.0) = lower left corner of PCB
# Units: inch, degrees
# Cartesian coordinate system (Y-axis is upward, rotations are counter-clockwise)
# Zero orientation according to IPC-7351 and IEC 61188-7 Level A
# Fiducial: 0.2200 0.2550 Ref Top
```

## Using it on a fault

1. A position-file board is drawn shifted, mirrored or turned. Measure first with `scripts/pins-on-pads.ts`, as the
   `bom-verification` skill sets out.
2. Read what VisualPlace does for that case (table above, then the manual's section). Note where its answer
   depends on something our reader does not use yet — the outline's corner as origin, X2 attributes, a normal
   orientation per package family.
3. If that is the gap, write it as a general rule in our reader with a made-up test. Take the principle and the
   published standards (IPC-7351, IEC 61188-7, EIA-481), not the tables.
4. Run the `board-sweep` skill to see no other board got worse.

## Rules

- The data tables are CompuPhase's work. Read them to check our own rules against; do not copy them into the
  repo, the knowledge files or a test. A rule of ours is written from the standard and proven on boards.
- The program is not run here, and no customer file is sent to CompuPhase or anyone else.
- No AI reads the board, and nothing board- or customer-specific goes into the reader.
- A rotation table is the last resort. Where the copper shows which way a part sits, the copper decides; a table
  only settles what the copper leaves open.
