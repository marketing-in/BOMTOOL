# Phase 88 — an overview at the end, and the component on the 3D board

The user asked (14 Dec 2026): "in bom line add an overview at the last, give the full overview" and "in the component
add the 3D visual in the component and highlight the component in the components". "BoM line" is the BoM's line of
steps down the left side (the user's own words for it in an earlier request); "the component" is step 6, Components.

## 1. Step 8 — Overview

A last step after the estimate, `/boms/<id>/overview`, that gathers what the seven steps came to. It judges nothing
of its own and adds no figure: every number is the one its step shows.

- `src/lib/bom/workflow.ts`: step 8 `overview` (section `overview`, anchor `#overview`), marked `summary: true` —
  left out of a BoM's progress (the cards still say "x of 7 steps"), never the step to take next. The estimate now
  leads on to it; the last step's foot (Save and close, Start work) moves to it with no change of its own.
- `src/app/(app)/boms/[id]/_sections/overview.tsx`, top to bottom:
  1. The job: the board's picture, firm price or estimate, how many things are open, and four figures — price a
     board, the lot, working days on the line, the wait for material (the estimate's own helpers).
  2. Step by step: one row per step, its number in the step's colour, what it came to in a few words, its key figure,
     and the way back to it. Step 4's answer is step 4's own rule (`lineChoice`, moved into `src/server/line-time.ts`
     so the two pages cannot drift apart).
  3. Where a board's price goes (the estimate's rows by group), where the lot's time goes (the capacity plan's
     stages), the components by risk and by source.
  4. Still open: the steps not done, the build's warnings and why the price is not a quote, red first, each with
     the step that settles it (`src/lib/bom/overview.ts`, pure).

## 2. Components — the line on the 3D board

- The line's card now has the assembled board in 3D right under the part (it was a flat map at the foot of the
  page, with 3D one click away). The line's designators are outlined, every other part darkened, and the board
  turns to the bottom when all of them are there (`focusLine` on the viewer; `src/lib/board/line-focus.ts`, pure).
- The flat map stays one click away for a slow tablet, and holds from line to line once chosen.
- Moving from line to line keeps the same 3D board: it sits at the same place on every line's card, and a
  fingerprint of the board's data (`src/server/viewer-stamp.ts`) tells it when the board itself changed, so it is not
  drawn again from the start — only the picked-out line moves.
- The header names the designators picked out, and says when the BoM has more than the files place.

## Checks

- Tests: `tests/unit/workflow.test.ts` (eight steps, the overview last and left out of progress),
  `tests/unit/line-focus.test.ts`, `tests/unit/overview.test.ts`.
- `tsc`, all unit tests, eslint on the changed files; the two pages looked at in a local copy on port 3100.

## Done

- Step 8 Overview is live in the step rail and at the end of Back / Next; the last step's buttons (Save and close,
  Start work) now sit under it. Looked at on the made-up calibration board (TS-CAL-01): the job band, the seven step
  rows with their colours, the four bars and five open points all read from the steps' own figures.
- Components: the 3D board under the part, the line picked out. The first look showed the highlight was not enough:
  a thin outline round an 0805 is lost at the overview's distance, and tall parts hide small ones behind them. So
  the 3D studio (src/vendor/circuitflow/studio/Board.jsx) now also lights the picked-out parts and puts a yellow tag
  with each designator above them, drawn over everything — up to 40 at a time, so a whole process step on the 3D view
  page keeps its outlines only. In the card the 3D page's long notes (angles, parts underneath) are left out; the
  card's header says what it needs.
- A line whose parts are all underneath turns the board over by itself; the next line turns it back.
- The header lists the designators the way a person counts them (R2 before R10), so a run reads as one range.

## Checks

- `tsc` clean; 140 test files, 1,966 tests pass; eslint clean on every changed file (the vendored studio is outside
  eslint, and built and ran in the local copy).
- Local copy on port 3100, built into its own folder (`.next-check`, deleted after) so the copy on port 3000 was not
  touched: the Overview, the Components card on a top-side line, on a bottom-side line and on a line of two tall
  capacitors; no browser errors.

## Added — a clicked part, flown to (same day)

The user asked: "in the component, if the user clicks the component in the 3D, show the part in the cinematic way".

- In the Components card a click on a part flies the camera to it — the studio's own crane move (out a little, then
  in, ~2 s; at once with reduced motion), the board turning over for a part underneath.
- A small card names it: designator, side, line, part number and description, with **Open line N** when it belongs to
  another BoM line (the same page, that line picked out) and **Whole board** to fly back. The hover tip is not shown
  for the clicked part, so the two do not repeat each other.
- Picking another line in the list flies back out to the whole board, then picks the new line out.
- The 3D studio got the way back: `home {n}` (src/vendor/circuitflow/studio/Board.jsx), a glide of the camera and
  its target to the overview — not a jump.
- Checked in the local copy (port 3100, own build folder): a click on a power transistor, mid-flight and landed;
  Whole board; a second click, then another line in the list — back to the whole board with the new line's tags.

## Fixed — the clicked part singled out, long lines marked (15 Dec)

Tried on a 934-placement board at the user's request ("if I click in the 3D view, highlight it and zoom it in a
cinematic way"):

- The clicked part was not singled out: it had the same yellow outline as the other 92 parts of its line. Now, in
  the card, a click makes it the one part picked out — everything else darkened, a stronger glow, its tag over it —
  while the camera flies to it. Whole board, a click on the empty board, or another line puts the line back.
- A line of more than 40 parts had no marks at all and could not be seen on the whole board; it now gets a small
  yellow dot over each part (up to 800, so a process step on the 3D view page gets them too).
- Tags and dots keep one size on screen, as a map's labels do: readable over the whole board, small beside a part
  the camera has flown to (the old tag covered the chip).
- The card's title wrapped to three lines ("On / the / board") beside a long list of designators: the title stays on
  one line and the list ends in "…" (the whole list on hover).
