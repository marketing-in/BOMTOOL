---
name: gerber-format
description: The official Gerber format (Ucamco) as a working reference for this app's board reader — Gerber X1 / X2 / X3, the attribute commands (TF, TA, TO, TD), layer roles (.FileFunction), pad roles (.AperFunction), component layers with designator, rotation, footprint, value and pin 1 written in the file (X3), the Gerber job file and the XNC drill format, with Ucamco's public test files. Use whenever the reader meets a Gerber command or attribute it does not know, a layer is taken for the wrong role, a customer sends Gerber X2 or X3 files or a .gbrjob file, the user asks what a Gerber file contains or "what is X2 / X3", before writing any rule that parses Gerber text, and whenever the user mentions Ucamco or the Gerber specification. Read the specification before writing the rule; do not parse from memory.
---

# The Gerber format, from the people who own it

Ucamco owns the Gerber format and publishes its specification, test files and a reference viewer free of charge.
A rule in our reader that parses Gerber text should follow the specification, not what one customer's CAD tool
happened to write. This skill says where the specification is, what the app reads of it today, and what it does not.

## Where things are

Everything is linked from <https://www.ucamco.com/en/gerber/downloads> (file names as listed there on 7 Dec 2026):

| What | File on that page |
| --- | --- |
| The specification | "Gerber Layer Format Specification", revision 2026.05 (PDF) |
| Formal grammar | "Gerber Layer Format PEG" (.ebnf) |
| Layer test files | "Gerber Layer Format test files" (zip) |
| X3 component layers | "X3 example component layer from spec", "X3 Kit-Dev-Coldfire-Xilinx", "X3 StickHub", "X3 Li-ion charger" (zips) |
| Job file | "Gerber Job Format Specification" 2020.08, "Gerber Job File schema" (JSON), sample and test files |
| Drill | "XNC Format Specification" 2021.11 and test files |
| Whole fabrication sets | "PCB fabrication data test file 1 / 2" (zips) |

Overview pages: <https://www.ucamco.com/en/gerber/demo-1> (X2), `/gerber-x3`, `/gerber-job-file`.
The reference viewer at <https://gerber-viewer.ucamco.com> is an outside service: only public files go there,
never a customer's.

Download into the scratchpad or the git-ignored `.corpus/`, not into the repo: the files are Ucamco's. To check a
file here, use the `gerbonara-crosscheck` skill.

## The format in one page

- **X1**: the image only. Apertures (`%ADD…`), flashes (`D03`), strokes (`D01`), regions (`G36/G37`), units (`%MO`),
  number format (`%FS`), polarity (`%LP`).
- **X2** adds attributes, which do not change the image; a reader that ignores them still draws correctly.
  - `%TF…` file attribute, `%TA…` aperture attribute, `%TO…` object attribute, `%TD…` deletes one.
    KiCad also writes them as comments: `G04 #@! TF.FileFunction,…`.
  - `.FileFunction`: the layer's role — `Copper,L1,Top`, `Soldermask,Top`, `Legend,Top`, `Paste,Top`, `Profile,NP`,
    `Plated,1,2,PTH`, `NonPlated,1,2,NPTH`, `Component,L1,Top`.
  - `.FilePolarity`, `.Part` (single board, array, coupon), `.SameCoordinates`.
  - `.AperFunction`: what a pad is — `SMDPad,CuDef`, `ComponentPad`, `ViaPad`, `BGAPad`, `ConnectorPad`,
    `HeatsinkPad`, `TestPad`, `FiducialPad`, and on component layers `ComponentMain`, `ComponentOutline,…`,
    `ComponentPin`.
  - `.N` net, `.P` designator and pin number, `.C` designator.
- **X3** adds component layers (`.FileFunction,Component,L1,Top`): one flash per part at its centre, carrying
  `.C` (designator), `.CRot` (rotation), `.CFtp` (footprint), `.CVal` (value), `.CMnt` (mounting: SMD, TH …), and
  per the specification also the maker, part number, package and height (`.CMfr`, `.CMPN`, `.CPgN`, `.CHgt` and
  others — read the exact list in the PDF before coding). Each pin is a flash with `.P,<designator>,<pin>`.
  The attributes named first in that list were seen in Ucamco's own example file.
- **Job file** (`.gbrjob`, JSON): board size, thickness, layer stack, finish, which file is which layer.
- **XNC**: a strict subset of Excellon for drill and rout files.

## What the app reads today

Two readers are in the app, and both matter:

| In the file | Read today | Where |
| --- | --- | --- |
| `.FileFunction` | Yes: the layer's role | `src/lib/board/layers.ts`, `normalise.ts` |
| Pad designators on copper (`.P`, `.C`) | Yes: each pad's designator and pin; the parts are placed from them | `src/vendor/circuitflow/gerber.js`, through `findParts` in `src/lib/board/find-parts.ts` (source "pad-designators") |
| X3 component layer (`.C`, `.CRot`, `.CVal` on the `ComponentMain` flash) | Yes: designator, centre, rotation, value | the same reader (source "component-layer") |
| `.AperFunction` | In part: it marks the component's centre flash | the same reader; read the code before relying on more |
| `.gbrjob` | Not found in either reader | check before relying on it |

`findParts` is used when Gerbers are uploaded (`src/app/(app)/boms/actions.ts`, `src/server/board.ts`): files that
name their own parts are placed from that, before any silkscreen reading. The silkscreen reader
(`place-from-silk.ts`) and the `board-sweep` score do not use the attributes — the sweep tests the silkscreen
reading on purpose, so a board that carries attributes can score low in the sweep and still place exactly in the app.

Before saying the app does not read something, search both readers (`src/lib/board/` and
`src/vendor/circuitflow/`): on 7 Dec 2026 a search of the first alone wrongly reported the attributes as unread.

## Rules when a reading rule comes from here

- Read the section of the PDF first and name the section in the code comment.
- A general rule and a made-up test (a few lines of Gerber text written for the test). No customer file, designator
  or part number in the repo.
- Attributes are the designer's statement; the copper is what is built. Where the two disagree the land wins, as
  everywhere else in the reader — and the disagreement is shown, not hidden.
- Run the `board-sweep` skill afterwards.

## Layer roles learnt from boards (Phase 87)

- `.FileFunction,Profile` is "the board profile and only the board profile" (§5.6.3). `Keep-out` was removed as a file
  function in revision 2017.11 ("use Profile instead"). The drawing functions `Drillmap`, `FabricationDrawing`,
  `Vcutmap`, `AssemblyDrawing`, `ArrayDrawing` and `OtherDrawing,<topic>` are read as drawings (`layers.ts` `fromX2`).
- Where a set has a profile that draws (X2 `Profile`, KiCad Edge.Cuts, Altium `.GM`), it alone is the board's edge: a
  keep-out (`.GKO`) or mechanical (`.GM1`) layer beside it is written `OtherDrawing` at the upload and not measured
  (`upload.ts` `layerRoles`, `board-edge.ts`). With no profile they still give the edge, as before.
- Altium writes a layer report beside its Gerbers, `<board>.EXTREP` ("Gerber File Extension Report": `.GM  Profile`,
  `.GKO  Keep-Out Layer`, `.GM3  Top Designator`). It wins over the extension (`readLayerReport`). It, the `.REP`,
  `.DRR`, `.LDP`, `.APR`, "Status Report.Txt" and the DRC files are reports: never placements, never layers — the
  `.EXTREP` and `.REP` name a "Top Designator" layer and were once taken for a pick-and-place file (`isCamReport`).
- An Altium profile can hold the board's routed slots and mounting holes as filled regions inside a hairline (0.0254 mm)
  rectangle. The board is the rectangle; a tool that drops the hairline measures only to the far edge of the holes.
