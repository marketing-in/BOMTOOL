# Phase 56 — A board in production cannot read "not possible"; the BoM tool first in the menu

Asked on 1 Dec 2026: the THINKSEMI verification BoM shows "our machines cannot build it" on step 4, yet the plant
builds that board. Show the data properly. And separate the BoM tool, before Engineering.

## Why step 4 was wrong

1. **Every looked-up part is marked surface-mount.** `Part.mountType` defaults to SMD and nothing set it when a
   distributor look-up created the part. So the TO-220 diode and transistors ("Through Hole" in their own
   description), the current-sense transformer and two board-level heat sinks went to the pick-and-place. The heat
   sinks are 38.1 mm tall; the placers take 25 and 28 mm; the SMT side read "does not fit" on all three lines.
2. **A missing line was read as "impossible".** Only the three SMT lines are on file. Through-hole parts are inserted
   and soldered by hand; with no through-hole line on file the plant answer was red.
3. **The sentence named the wrong reason.** It quoted the step's first reason, "finest pitch not on file", which is
   only a missing limit; the real stop was the tall part.
4. **Finest pitch "not on file".** Yamaha's sheets give placement accuracy (±0.035 mm, ±0.025 mm), not a pitch.

## What changes

- `src/lib/board/mount.ts` — `resolveMount`: a catalogue mount somebody chose stands; an SMD or missing one gives way
  to the line's own words ("Through Hole", "Surface Mount", package names, heat sink), then drilled pads on the
  board, the footprint's name, and a body that only exists with leads. Used where the process route is built
  (`src/server/board-view.ts`), so joints, paste, the line check and the estimate all follow.
- New catalogue parts take their mount from their description (`src/server/sourcing/refresh.ts`).
- `src/lib/ops/machines.ts`:
  - no through-hole line on file: a point to check ("inserted and soldered by hand"), unless the board needs a
    press or a coater; no box-build line on file: a point to check; no SMT line: still a stop;
  - finest pitch from the placer's accuracy when no pitch is stated, by the package-reach rule already in use
    (0.8 mm and coarser: any placer that does 0603 or ±100 µm; 0.5–0.65 mm: ±50 µm or better; finer: stated only);
  - a step's reasons list what stops it first.

THINKSEMI after: 123 placed, 16 through-hole; "Our machines can build it: L1 for the surface-mount side. To check:
no through-hole line on file — 16 through-hole parts inserted and soldered by hand."

## The menu

Four parts, in this order: **BoM tool** (BoMs, Upload BoM & Gerbers) · Engineering · Supply (Parts catalogue,
Sourcing & RFQ, Inventory) · Factory. The BoM tool takes back its own colour (`--part-bom`). The tour's "where to
find it" lines are renumbered.

## Not changed

- Parts already in the catalogue keep their stored SMD: the route no longer trusts it, but work-order planning
  (`src/server/operations.ts`) still reads the stored value.
- The demo GW-200 board stays "not as it stands": it has BGAs and there is no X-ray on file.
- No through-hole line is added to the plant data: the plant has not given one.

## Tests

`mount.test.ts` (new), `machines.test.ts` (pitch from accuracy, real reason first, hand work), `tour.test.ts` (four
parts), Playwright `zzz-site-ui` (menu order).
