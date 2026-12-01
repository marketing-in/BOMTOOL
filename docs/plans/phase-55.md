# Phase 55 — The bare board: flat as well, and closer to the real thing

Asked on 1 Dec 2026: in the bare board step "give 2D, and only the bare board", and "more detail for the 3D model,
more realistic".

## 2D

- The bare board view gets the same **3D / 2D** switch the assembled board has.
- 2D is the board flat from straight above: the face the 3D board wears, drawn as a picture
  (`src/components/viewer/bare-flat.tsx`), with its width and height marked along two edges like a fab drawing.
  **Top / Bottom** picks the side; the bottom is shown as seen from below.
- Drag moves it, scroll or pinch zooms, the zoom and reset buttons work, arrow keys and + / − from the keyboard.
- Nothing but the board: no parts, no box. The step still offers only Bare board and Layers.

## 3D, closer to a real board (Gerber boards)

- **What each spot is made of** (`gerberFace` → `Face.surface`): lacquer only over the solder mask, pads that shine
  as metal in their finish (satin gold for ENIG, brighter for HASL), matt silkscreen. Before, one glossy coat lay
  over everything, pads included.
- **Drilled holes are holes** (`gerberCore`): where a drill went through, both faces are cut away, and thin sheets of
  laminate between the faces carry the same holes with the plating drawn around each, so a hole shows its barrel.
- **Sharper artwork**: 20 px a millimetre instead of 16 (still capped at 4096 px a side).

A board drawn from the project spec (no Gerbers) is unchanged: it has no real copper or drill files to read.

## Not done

- The board is still a rectangle: a routed outline or an inner cut-out from the outline layer is not cut.
- The assembled-board view (the studio) keeps its own board; this phase is the bare board.

## Checks

Looked at in the local app, GW-200: 3D angled, close up and from below; 2D top, bottom and zoomed.
Playwright `phase13`: the bare board step offers Bare board and Layers, and 2D shows the flat board, top and bottom.
