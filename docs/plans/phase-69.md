# Phase 69 — The guided tour: a spotlight walk over the real pages

Asked on 3 Dec 2026: "the app tour also — the user gets the overview and the BoM while the tour happens, the
background blurred 80 %, and the moments cinematic, smooth transitions".

## What it does

- **Start** on the tour page ("Start the guided tour"). Fifteen stops (src/knowledge/tour.ts `GUIDED_TOUR`, data):
  the overview on Home (the four parts, the day's figures, the lines' readiness, the BoMs), then one BoM — upload,
  its seven steps, its files, its lines, the footprint check, the board in 3D, the mismatches, mechanical parts, our
  lines, the estimate — and back to the tour page. The BoM is the one on file with the most matched lines; without a
  BoM the BoM stops are left out.
- **The look**: the page behind is blurred and held back at 80 % (`TOUR_LOOK`); the lit part stays sharp, inside a
  white rim with a soft glow, and can be used (clicks go through the hole). The card sits beside it — below, above,
  or at the side, at the foot on a phone.
- **The moves**: the light glides and reshapes from one part to the next (0.9 s, eased); between pages it closes to
  dark, the page changes, and the light opens on the next part; each part is brought to the middle of the window (a
  tall one just under the top bar, so the card fits below it); the card rises and sharpens into place. With reduced
  motion everything is simply there.
- **Keys**: → next, ← back, Esc ends. Focus follows the card. Following a link from the lit part ends the tour.
  Where it is lives in sessionStorage, so a reload carries on.

## Code

src/components/tour/guided-tour.tsx (mounted in the app frame), src/components/tour/start-tour.tsx, the stops in
src/knowledge/tour.ts, the card's entrance in globals.css, one `data-tour` hook on Home's readiness list.

## Tests

`tests/unit/tour.test.ts` (the stops' data: first and last, targets, real step pages and sections, the 80 %).
`tests/e2e/guided-tour.spec.ts`: the whole walk from the tour page to the end; started again, → and Esc.
