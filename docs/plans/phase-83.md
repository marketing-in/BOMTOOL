# Phase 83 — Mechanical parts under the components

Asked on 8 Dec 2026: "Move the mechanical part into the components in BoM."

## What changes

Mechanical parts was step 4 of a BoM's process since 3 Dec 2026 (Phase 69). It becomes the second section of the
Components step, so a BoM has seven steps again:

| Before | Now |
| --- | --- |
| 1 BoM · 2 Gerber · 3 Footprint & mismatch · **4 Mechanical parts** · 5 Line possible · 6 Bare board · 7 Components · 8 Estimate | 1 BoM · 2 Gerber · 3 Footprint & mismatch · 4 Line possible · 5 Bare board · 6 Components (**Components, Mechanical parts**) · 7 Estimate |

- The Components page shows the two sections with links to each at the top, as Line possible does for its three.
- The old address `/boms/<id>/mechanical` opens the section on the Components page (`/boms/<id>/build/parts#mechanical`).
- Marking itself is untouched: the same marker, the same saved marks, the same 3D bodies.
- The guided tour's stop for mechanical parts moves to where the section is now, after the line fit.
- Texts that name a step by number ("priced in step 5 — the bare board", "step 6, Components") are right again: they
  were written for seven steps.

## Where

- `src/lib/bom/workflow.ts`: the step removed, its section put on `parts`, the steps renumbered.
- `src/app/(app)/boms/[id]/build/parts/page.tsx`: renders both sections.
- `src/app/(app)/boms/[id]/mechanical/page.tsx`: a redirect to the section.
- `src/app/(app)/boms/[id]/_sections/mechanical.tsx`: its own heading, marked optional.
- `src/knowledge/tour.ts`: the stop's page and place.

No migration, no data change.

## Tests

`tests/unit/workflow.test.ts` and `tests/unit/certain-mapping.test.ts` for seven steps, the section's place and the old
address; `tests/e2e/mechanical-marks.spec.ts` follows the redirect. Checked in the browser on the local app.
