# Phase 82 — The whole factory in one hall, to look over and to walk

Asked on 8 Dec 2026: "Use this machine line, make whole factory in the SMT line section — all three lines as a setup and able to walk."

## What was there

Factory → Lines & machines (`/operations/lines`) shows one line at a time (tabs L1, L2, L3). Each machine is drawn as its real make and model, and the one line can be turned in 3D, seen as a floor plan, or walked along.

## What is built

A first tab **Whole factory** (`/operations/lines?line=factory`): every active line that has machines, stood together in one production hall. The first line stays the page's opening view; the hall is drawn only when its tab is opened.

- **The lines** are the same ones the line tabs draw (`buildLine`), so a machine looks the same in both places. They run left to right in flow order, their first machines on one line, one behind the other, each with 2.5 m clear on the operator's side and 1.5 m behind, so a person can walk between any two lines and all the way round.
- **The hall**: epoxy floor with joints, yellow lane lines round each line, green walkways with yellow edges in front of each line, a main cross aisle and an end aisle, hatched keep-clear floor at the doors, each line's code painted at its head; white sandwich-panel walls with seams, I-columns with yellow and black guards on a regular bay, a window in each bay, a roll-up door with bollards, a personnel door and an emergency exit with their signs, an electrical board, a fire point, ESD and PPE signs; a hanging sign over the start of each line ("L1 · Yamaha M20 i-Pulse"); cable trays with a drop to each machine, rows of lamps, roof trusses and purlins.
- **Three ways to look**
  - *Overview* (opens first): from above the operator's side; drag to turn, wheel or pinch to zoom. A wall between the eye and the hall is not drawn, and the roof skin is seen only from below.
  - *Plan*: straight down, to scale, line codes on it.
  - *Walk*: at eye height (1.6 m), starting inside the personnel door, looking down the main aisle. Drag to look; arrow keys, W A S D or the pad on the screen to move. Machines, link conveyors, cable drops, the door bollards and the walls stop you. A card says which machine you stand at, with a link to its line's tab.
- Clicking a machine in Overview or Plan marks it on the floor and shows the same card.
- Full view, as on the other 3D stages.
- Under the view: one card per line (code, name, type, machines, running or idle) that opens its tab, and the line "Lines placed as a layout, not to the building's plan."
- A running line (one with open work orders) runs: towers green, heads moving. An idle one shows amber. Nothing moves for a viewer who prefers reduced motion.
- A line that cannot be drawn is left out and named under the view; the hall still stands. No lines: a plain message. No WebGL: the same words the line view uses.

## Also in a BoM's SMT line

Asked the same day, looking at a BoM's 3D view → SMT line: "all three also a viewable tab".

The line picker there (L1 · L2 · L3) gets a last tab **All lines** (`?smt=all`). It shows the same hall, with the same Overview / Plan / Walk, in place of the one-line simulation; the header reads "All lines · 3 lines · 20 machines". The picker now shows whenever there is at least one line. One line's simulation is unchanged and stays the opening view. From a BoM, "Open line L2" and the line cards lead to that BoM's own SMT line for L2; a line that has no simulation there opens on the Lines page. Each page hands the stage every line's link (`href`), since a function cannot be passed from the server to a client component.

## Where

- `src/lib/ops/factory-layout.ts` (new, pure): `layoutFactory` — where each line stands, the hall's bounds, bays, doors, aisles, lane lines, cable drops, where the feet may go; `blocked`, `walkStep`, `nearestMachine`; `fitDistance` (how far back a camera must stand to see a box).
- `src/components/ops/factory-scene.ts` (new): `buildFactory` — the lines built and stood in place, the hall drawn from the layout (static parts merged by material, materials made once), lights, what is hidden from where.
- `src/components/ops/factory-3d.tsx` (new): the canvas, the three cameras, walking, picking, the line tags.
- `src/components/ops/factory-stage.tsx` (new): the panel — Overview / Plan / Walk, full view, the "you are at" card, the line cards.
- `src/app/(app)/operations/lines/page.tsx`: the tab and the stage.
- `src/app/(app)/boms/[id]/_sections/smt-line.tsx`: see "Also in a BoM's SMT line" below.
- `src/components/ops/line-3d.tsx`: the walking pad and key table exported, to be shared. The single-line view is not changed.

No migration, no new package.

## Speed

Three lines are about three times the one-line scene: 20 machines, about 980 separate things to draw. Measured, drawing them is what costs; moving all 20 machines takes 0.04 ms a frame.

- Each line's still parts (housings, frames, lettering) are merged across its machines into one mesh per material: about 510 things to draw, the same triangles. What moves, the lamps, the screens and see-through covers stay with their machine.
- The hall itself is about 80 meshes: static parts merged by material, every material made once.
- Pixel ratio at most 1.5. One light casts shadows; its shadow map is redrawn every fourth frame (every sixteenth when frames come slowly), and once only when nothing moves.
- Nothing is allocated per frame. While walking only machines within 15 m are moved; in the overview and the plan all are.
- Nothing is drawn while the view is scrolled out of sight.

## Tests

`tests/unit/factory-layout.test.ts` (new, made-up machines): lines do not overlap; every line is inside the hall with its margins; aisles at least 2.5 m in front and 1.5 m behind; first machines on one line; the walk start is inside and free; `blocked` is true inside a machine and false in an aisle; every aisle can be reached on foot from the start; a line with no machines is left out; one line and five lines lay out; the minimum hall size; `fitDistance` keeps every corner in view.

`tests/unit/factory-scene.test.ts` (new): the hall builds from made-up lines, a line whose build throws is left out and named, every machine stands inside the hall, walls between the eye and the hall are hidden, the plan hides what hangs overhead; with our real machines, merging draws every triangle with far fewer meshes and link conveyors still stop the walker.

Checked in the browser on the local app: Overview, Plan, Walk (start, forward, stopped by a machine, the card), full view, a resized window, the L1 tab as before, and a BoM's SMT line with All lines and back to L2.
