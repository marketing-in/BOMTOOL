# Phase 66 — The BoM's files on its first page: replace, delete, then the footprint check

Asked on 2 Dec 2026: "the BoM page: give replace and delete for the Gerber and BoM files; after upload give the
placements directly — the footprint is the starter".

## On step 1, a Files panel

| File | Replace | Delete |
| --- | --- | --- |
| BoM file (name, sheet, lines) | A corrected file goes into the same revision: the lines are read again, the Gerbers, part positions and build quantity stay (`replaceBomFile`). Not while a work order builds it. | The BoM (the same dialog as the More menu). |
| Gerber files (copper layers, size, part positions) | The old Gerbers and positions are deleted first, then the new ones read (`uploadBoardFiles` with `replace`). With none yet: "Add Gerbers". | The Gerbers and positions; the BoM stays. |

## The footprint check is where a BoM and its board start

After any of these uploads the app goes to step 3: the lines are matched with the columns as read (a saved
template, or a mapping it is sure of), the part positions are linked to them, a board read off its silkscreen is
placed again for the new lines, and the footprint check opens. Only columns it is not sure of stop at the mapping
page first.

## Tests

`tests/e2e/bom-files.spec.ts`: on a throwaway BoM from the repository's sample files, replace the BoM file and the
Gerbers from step 1 (each lands on the footprint check), then delete the Gerbers and the BoM.
