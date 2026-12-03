# Phase 68 — "Not a problem" on the footprint check, and a problem flown to in 3D

Asked on 3 Dec 2026: "in the footprint match sometimes the BoM has fewer components than the Gerber file; in that type
of problem sometimes it is not an issue, so add a not-a-problem button on it, also a full no-problem button on the
header of the error popup. If the user clicks a particular problem, go to the 3D of that particular chip, a
cinematic zoom on it."

## Not a problem

- Every problem row of the footprint check ("To fix or check") and of the mismatches has **Not a problem**; each
  mismatch group's header and the "To fix or check" header have **All not a problem**. Marked rows move to
  **Marked not a problem** (with **Undo** and **Undo all**).
- A call is Validation's accepted call on the same key — `footprint:R5` (a wrong or unchecked footprint),
  `placement:TP9` (on one side only), `part:12-CODE` (a BoM line's own issue), `refdes:R4` — so the two pages agree
  (`markNotProblem`, audited; engineering, quality and purchasing only).
- Waived designators leave the counts and the level (`waiveRefs` in src/lib/board/footprint-match.ts): a board whose
  only problems are marked reads green, the ring shows them as a lighter slice ("clear"), and the 3D board draws them
  settled (no red blink).
- The page holds the calls (src/components/bom/calls-context.tsx): the footprint check and the mismatches are worked
  out in the browser from the check as found plus the calls, so a call shows at once and is saved behind.

### Why not a refresh

Refreshing the step-3 page from the server (router.refresh, or revalidating in the action) was found to hang now and
then — on the code before this phase too: React kept the refreshed page suspended for good, the button "Saving…".
The data was saved (a reload showed it); the page never showed it. Diagnosed with a stand-in for React DevTools' hook
(root lanes suspended, never pinged) and the Flight payloads; not a slow server (the payload arrived in 0.2–0.9 s),
not a stylesheet or an image, not the 3D boards, the lazy loader, icons or shared objects between sections (each
ruled out by removing it). The calls therefore do not depend on a refresh at all. The hang itself is still there for
other refreshes of this page (the mechanical marker's) and is a separate fault to chase.

## A problem flown to

- A designator in the tables (each one, up to a dozen a row) and in the mismatches is a link: the board comes into
  view in 3D, and the camera flies to the part — a crane move round the board, closing in and coming down to about
  55° (2.1 s, eased; at once with reduced motion), the board turned over for a bottom part, the layers joined — and
  the part's card is pinned. Also on arrival with `?part=R5`.

## Tests

`tests/unit/not-a-problem.test.ts` (made-up board): keys, a waived pad out of the counts and level, the BoM's own
issues waived, keys and places on mismatches. `tests/e2e/not-a-problem.spec.ts`: on a throwaway BoM, click a
designator (board in view, card pinned), one row, all, reload (saved), undo all, reload — at a person's pace.
