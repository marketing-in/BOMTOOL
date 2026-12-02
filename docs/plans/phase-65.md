# Phase 65 — A BoM given with its Gerbers has steps 1 and 2 done

Asked on 2 Dec 2026: "if the user gives BoM and Gerber direct to the footprint, then the BoM and Gerber pages are not
needed — make them ticked, that's enough."

An upload with both files goes straight to step 3. From now on, once its columns are mapped and it has lines:

- **Step 1, BoM** is done. Lines still to match to a part no longer hold it: Components (step 6) is where they are
  matched, and the note says how many ("16 lines · 3 to match in Components"). Without Gerbers the old rule stays.
- **Step 2, Gerber** is done whenever there are Gerbers — with a placement file or without (the parts are then read
  off the board, and step 3 says how well). A placement file with no Gerbers still needs a look.

Rule in `src/lib/bom/workflow.ts` `sectionStates`; tests in `tests/unit/workflow.test.ts`.
