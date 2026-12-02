# Phase 64 — Ending a job, deleting in bulk, the BoM tool in blue

Asked on 2 Dec 2026: "the work order only has create job: give remove and complete job options", "give an overall
delete button for BoM and Gerber", and the favicon as the ThinkSemi logo, Engineering pink and the BoM tool blue.

## Work orders

- **Complete job** (`completeWorkOrder`): the order is marked done, its finish stamped once, and stock set aside and
  not issued goes back to the stores. It replaces the flow's last "→ Done" step.
- **Remove** (`removeWorkOrder`): after a confirm, stock set aside and not issued goes back, then the order is
  deleted; issued stock stays issued and its movements are kept. A job running on the line is not removed.
- Both on the work order's page and on every row of the list. Removing the work orders of a BoM is what lets the
  BoM itself be deleted (a BoM that work orders build cannot be).

## Overall delete on the BoM list

"Delete…" beside Upload BoM: choose BoMs (or all of them) and delete them — or only their Gerbers, the BoMs stay.
Typed "DELETE" to confirm; BoMs that work orders build are skipped and named (`deleteManyBoms`). Every delete is in
the audit log, marked as bulk.

## Colours and icon

The BoM tool part is the ThinkSemi logo's blue (#1d56c9; dark #7fa8ff), Engineering is pink (#c0266e; dark #f584b5)
— `globals.css`, the board viewer's selection and the Engineering explorers' selection. The favicon and app icon
are the logo's mark (`src/app/icon.svg`, `favicon.ico` at 16, 32 and 48 px).
