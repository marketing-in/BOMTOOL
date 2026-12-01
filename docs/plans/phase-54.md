# Phase 54 — Each step shows only its own thing

Asked on 1 Dec 2026, five points. Two were settled with a question: all nine gates go from the estimate, and paste
and joints become a section of step 4.

## What changes

1. **Step 4, Line possible, gets a third section: Paste & joints.** The joints on one board, the solder paste for a
   board and for the lot, and the SMT line station by station. They sat at the bottom of the estimate. Four headline
   numbers on top, the tables folded. Its own address `/boms/<id>/paste` opens the section.
2. **Step 7, Estimate, is a price and nothing else.** Build quantity, price of a board, the lot, one-off costs and
   delivery; then cost split (open), spend against charge, shifts, consumables, quantities and rates. Gone: the
   verdict "Can we build it?", the OK / watch / blocker counters and ring, the "Our lines / whole process" rows, the
   nine sign-off gates with their signing, waivers and restart, and the board thumbnail.
3. **Whether the BoM and the board match is said in step 3 only.** The estimate's red "do not match" note goes; the
   Gerber step no longer says how many placements are linked to BoM lines; the BoM list cards no longer show
   matched lines and placements (the build quantity stays).
4. **Step 5, Bare board, shows only the bare board.** The 3D view there offers Bare board and Layers; the assembled
   board and the box are not offered.
5. **A 3D or 2D view inside a step takes the full width.** The viewer's side panels sit under it there (bare board
   step, box page) instead of taking a third of the row.

## What stays

- The costing and the figures engine (`src/server/feasibility.ts`, `src/lib/feasibility/*` except the gates).
- The `FeasibilityReview` table and its rows: no schema change, nothing reads them any more. Deleting a BoM still
  names a review signed earlier.
- The box page, now reached from a "Box" link beside the build quantities on the estimate (it hung off the box gate).

## Removed code

`src/lib/feasibility/gates.ts` (checks, verdict, gate states, signing), `src/components/feasibility/gates.tsx` and
`gate-sign.tsx`, `feasibility/actions.ts` (sign, restart), the review facts in the step states. Step 7 has no
done / to-do mark now: nothing judges a price "done".

## Tests

- `workflow.test.ts`: step 4 has three sections, `/paste` resolves to it, the estimate has no state.
- `feasibility.test.ts`: the gate suites go; joints, paste, capacity, SMT line and expenses stay.
- Playwright `phase13`: the box is reached from the estimate's Box link; no gates on the estimate.
