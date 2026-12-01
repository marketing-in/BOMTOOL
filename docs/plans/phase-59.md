# Phase 59 — Saved BoMs and boards come up to date by themselves

Asked on 1 Dec 2026: "why are the old boards the same, not updated … make sure the application does it perfectly,
don't use the AI", and "do not do a particular Gerber file".

## Why old BoMs looked the same

What a BoM keeps from the day it was read does not change when the tool gets better:

- its lines' checks (`BomLine.issues`) — a maker unknown that day stays flagged after the maker is taught;
- the makers the code knows reached the database only by a hand-run script (`npm run knowledge:sync`);
- parts placed off the silkscreen were read again only when the reader's own version was raised, not when the
  knowledge of parts (their pins) grew, and only when that one BoM was opened.

Measured on the 16 local revisions: 13 stale line checks on one BoM, 2 boards placed with older part knowledge.

## What changes

One routine, `src/server/up-to-date.ts`, plain code with fixed rules. No AI is asked anything, and nothing in it
knows one board, customer or part number from another.

1. **Makers.** When the database holds fewer spellings than the code, the code's makers are synced first.
2. **Line checks.** The file as uploaded (`rawRows`, `columnMapping`) is read again with today's checks. A line's
   checks are replaced only when the line is still what the file gave (same part number, maker, description,
   package, designators, quantity, DNP). A line somebody edited, split or added is left alone. No line is added,
   removed or matched again, so chosen parts, alternates and accepted flags stay. Scores are worked out again.
   The rule is pure: `staleChecks` in `src/lib/bom/recheck.ts`.
3. **Board read off the silkscreen.** Placed again when the reading is older than the reader. The reading's mark is
   now the reader's version together with `PART_BODIES_VERSION`, so new part knowledge reaches saved boards too.
   Placements a file gave are never touched; a board that failed to read is left alone.
4. **File-placed parts.** Set on their pads by the current aligner (`ensureAligned`, as before).

Each BoM carries a stamp of what it was last gone over with — line checks version · distributor PN version ·
spellings known | reader · aligner — in `ApiCache` (`bom-up-to-date:<revisionId>`), so there is no schema change.
A BoM whose stamp is current costs one small read.

## When it runs

- Opening a BoM (`boms/[id]/layout.tsx`): before anything of it is shown.
- Opening the list of BoMs (`boms/page.tsx`): when the tool knows more than at the last full run, all BoMs are gone
  over after the page is sent (once; a second visitor within ten minutes does not start another).
- `npm run boms:refresh`: the same for all at once, for an administrator after an update.

## What to raise so saved BoMs follow

| Changed | Raise |
| --- | --- |
| A line check (`scrub.ts`, `line-checks.ts`) | `LINE_CHECKS_VERSION` in `src/lib/bom/scrub.ts` |
| Distributor part number rules | `DISTRIBUTOR_PNS_VERSION` |
| A maker or spelling | nothing: the count of spellings is in the stamp |
| The board reader (`copper-pads`, `footprints`, `silk-read`, `place-from-silk`, `lands`) | `READER` in `src/server/placement-silk.ts` |
| A part's body or pins (`src/knowledge/part-bodies.ts`) | `PART_BODIES_VERSION` |
| The aligner for file-placed parts | `ALIGNER` in `src/server/placement-align.ts` |

What is drawn fresh on every view (3D bodies, the bare board, the line check, the footprint match) needs nothing.

## Tests

- `tests/unit/recheck.test.ts`: a stale check replaced, a new check added, an edited line and an app-added line
  left alone, same checks untouched, a second run finds nothing, the stamp follows the makers known.
- On the local database: first run 13 line checks replaced and 2 boards placed again; second run nothing;
  `scripts/placement-regress.ts` the same before and after.
