# Phase 84 — Layers on the Bare board step show the layers

Asked on 8 Dec 2026: "In the bare board part, if the user uses Layers, it doesn't show the layers."

## What was wrong

Checked on every board in the local app (six boards, 82 mm to 305 mm long):

| Seen | Cause | Now |
| --- | --- | --- |
| On a large board "Layers" looked like the plain board: the sheets lay almost on each other | The distance between sheets was a fixed 1.5 to 14.5 mm, chosen for a 100 mm board; on a 275 mm board it is lost | The distance grows with the board's long side (`src/lib/board/stack-view.ts`); boards up to 100 mm are drawn as before |
| The layers were hidden under the components, on the step that is about the bare board | The layer view always drew the placed parts above and below the stack | Where the assembled board is not offered (the Bare board step) the layer view draws the board's own layers only. The 3D view page keeps the components floating over the stack |

## Where

- `src/lib/board/stack-view.ts` (new, pure): `stackScale`, `stackGap`.
- `src/components/viewer/board-viewer.tsx`: the stack, the camera's frame and the floor use the scaled distance; no parts in the stack when the viewer does not offer the assembled board.

No migration, no data change.

## Tests

`tests/unit/stack-view.test.ts` (new). Checked in the browser on the local app: Layers on the Bare board step for a small, a large and the seed board. Layers on the 3D view page was not opened again; it keeps its components by the same line of code.
