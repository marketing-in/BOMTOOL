---
name: interactive-html-bom
description: InteractiveHtmlBom (openscopeproject, MIT) as a working tool and a design reference — one self-contained HTML page where clicking a BoM row lights up its parts on the board drawing and clicking a part finds its row, with sourced / placed tick boxes, front and back views and pin-1 marks. Use when the user wants an "interactive BoM", a page for hand assembly, rework or inspection that ties BoM lines to places on the board, asks to make the BoM and board views work together better (click a line, see the part), wants to compare our board view with a known good one, or mentions InteractiveHtmlBom or ibom. Also use to generate such a page from a board with no KiCad installed, through its generic JSON input.
---

# InteractiveHtmlBom: BoM rows and board positions on one page

[InteractiveHtmlBom](https://github.com/openscopeproject/InteractiveHtmlBom) is the best-known open tool for one
job this platform also does: showing where each BoM line sits on the board. It serves two purposes here — a page we
can generate today, and a pattern to measure our own BoM and board views against.

## Set-up (already done on this machine)

A clone in the project's git-ignored tools folder: `.tools/InteractiveHtmlBom` (commit 363d5df, 13 Nov 2026).
It runs on the Python in `.tools/gerber-venv` (which has `jsonschema`, needed for the generic JSON input).
To get it again: `git clone --depth 1 https://github.com/openscopeproject/InteractiveHtmlBom.git .tools/InteractiveHtmlBom`.

| Input | Works here? |
| --- | --- |
| Generic JSON (`.json`, the format below) | Yes |
| EasyEDA `.json`, Eagle / Fusion 360 `.brd` | Yes, by the tool's own readers |
| KiCad `.kicad_pcb` | No: it needs KiCad's own `pcbnew` module, and KiCad is not installed |

## Make a page

```bash
INTERACTIVE_HTML_BOM_NO_DISPLAY=1 .tools/gerber-venv/bin/python \
  .tools/InteractiveHtmlBom/InteractiveHtmlBom/generate_interactive_bom.py "<board.json>" \
  --no-browser --dest-dir "<output folder>" \
  --extra-fields MPN --show-fields "Value,Footprint,MPN" --highlight-pin1 all
```

It writes `ibom.html`: one file, works offline. `INTERACTIVE_HTML_BOM_NO_DISPLAY=1` is what lets it run with no
window system. Try it on the made-up board beside this file, `example-board.json` (two parts on a 20 × 10 mm board);
this was run and produced a page on 7 Dec 2026.

Useful flags: `--layer-view F|FB|B`, `--bom-view bom-only|left-right|top-bottom`, `--checkboxes "Sourced,Placed"`,
`--dark-mode`, `--dnp-field <name>`, `--group-fields`, `--sort-order`, `--include-tracks`, `--include-nets`.
`--help` lists the rest.

## The generic JSON input

Full description: `.tools/InteractiveHtmlBom/DATAFORMAT.md`; schema:
`InteractiveHtmlBom/ecad/schema/genericjsonpcbdata_v1.schema`. The shape, as in `example-board.json`:

- `spec_version: 1`
- `pcbdata`: `edges_bbox`, `edges` (the outline), `drawings.silkscreen` / `.fabrication` (each `F` and `B`),
  `footprints` (each: `ref`, `center`, `bbox {pos, relpos, size, angle}`, `pads [{layers, pos, size, shape, type,
  pin1?}]`, `drawings`, `layer`), `metadata {title, revision, company, date}`; optional `tracks`, `zones`, `nets`.
- `components`: one per part — `ref`, `val`, `footprint`, `layer`, optional `extra_fields` (MPN, maker …) and `attr`.

Its conventions differ from ours, and a page comes out mirrored or turned if they are missed: the origin is the top
left and **Y grows downwards**; angles are degrees **clockwise**; units are whatever you give (use mm).

To make a page for one of our boards, write a small script that turns the viewer's data (`getViewerData`:
placements, lands, outline) into this JSON. Nothing in the app does that yet; if the user wants it as a feature,
it is an export in TypeScript, planned as a phase like any other.

## What to match in our own BoM and board views

Open the tool's demo (linked from its README) beside `/boms/<id>/board` or `/viewer` and compare:

1. Click a BoM row: every part of that row is lit on the board, and the view moves to them.
2. Click a part on the board: its row is selected and scrolled into view.
3. Rows grouped by value and footprint, with the count and the designators; a filter box for both.
4. Tick boxes per row (Sourced, Placed) that are remembered, with a progress count.
5. Front, back, and both side by side; the back mirrored as it is seen.
6. Pin 1 marked on the selected part or on all.
7. Works on a tablet with touch, dark and light.

Record what ours lacks as findings for the user; build only what they ask for.

## Rules

- A customer's board page stays on this machine; it is not uploaded or committed.
- No Python in the application. Features are built in our stack (Next.js, TypeScript).
- If a generated page is ever handed to someone, its embedded libraries (Split.js, PEP.js, lz-string) and the tool
  itself are MIT-licensed: keep the notices the page carries.
