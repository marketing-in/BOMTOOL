# Phase 89 — Solder paste and the board's data on the process flow (21 Dec 2026)

Asked: the flow does not show the solder paste values, nor the board's data.

- Step 4, Process route: a strip over the flow with the board's size, layers, thickness, copper, finish, SMT parts and
  solder paste, per side; a figure nobody gave is marked "assumed".
- The flow: grams of paste under each printing step, deposits under each inspection, parts under each placement.
- The step's row: paste, alloy, stencil, apertures, area and volume, where they were read from, a link to Paste & joints.
- No new calculation: `getBuild().paste` through `pasteForStep` (src/components/feasibility/paste-step.ts, tested).

Checked on the running app: the calibration board and a 691-part board, desktop and tablet width, no browser errors.
