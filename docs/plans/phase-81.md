# Phase 81 — Working days in the line estimate, a schedule that shows the jobs, other mechanical parts, the real machines in the BoM's line view

Asked on 8 Dec 2026:

1. "In the factory line estimation give the option like make Sunday holiday — a check box — and give the estimation time like that."
2. "The select the other optional component not working."
3. "The line scheduler not work — check every flow and fix the flows."
4. "In see factory line showing old graphical design — give the new one."

## What was wrong

| Seen | Cause | Now |
| --- | --- | --- |
| "This lot done Sun, 13 Dec" on the line estimate | A lot's hours were spread over every day of the week | The plant's weekly holidays (`src/lib/ops/work-calendar.ts`): a line gives its hours on working days only. Tick boxes "Sunday holiday" and "Saturday holiday" on the line estimate, the estimate's shifts panel and the schedule; Sunday is ticked to start with. Kept in a cookie, like the currency |
| The schedule's timeline empty with three open work orders | Bars were drawn from the planned dates only; all three plans were in October, one of the jobs running today | `src/lib/ops/schedule.ts` says what a job is today: running, overrun (still on its line, drawn to the end of today, marked), planned, late (its day passed without it starting), unscheduled |
| Nothing to do about a late job but open it and type dates | — | "Needs a date" on the schedule, with "Next free slot" per job and "Schedule all": each job goes on its line (or the line its BoM fits best) after what that line runs and has planned |
| A job's length typed as a number of days | `scheduleWo` took `days` from the form | The planned end comes from the lot's own running time on that line (the estimate of the BoM's "Line possible" step, the line's measured pace when it has history), on working days. A number of working days can still be typed |
| A work order made with a line and a start had no end, so no bar | `createWorkOrder` saved the start only | Planned at once |
| "Plan ended, still running" on every job that started late | The plan was not looked at again when the job started | A job that starts off its plan gets its end planned again from then |
| A start date showed as the day before | Dates cut from UTC text | The plant's day (India time) everywhere in the schedule |
| Line load 0 % with a job running | Counted planned dates inside the window only | From the same rules as the timeline, in working days |
| Mechanical parts (step 4): only screw, standoff, nut or washer to pick | `MARKABLE` held four kinds | "Another part…": a name (heatsink, bracket, shield can, label … or anything typed) and its length, width and height. Saved as words ("Heatsink 20 × 20 × 10 mm") and drawn as that block, no pins invented |
| The BoM's "SMT line" view drew generic machines | It used the vendored generic models only | The line's own machines as their real make and model, as on the Lines page (`src/components/ops/machine-3d`) |

## Where

- `src/lib/ops/work-calendar.ts` (new, pure): `parseWeek`, `nextWorking`, `finishAfter`, `workingDaysBetween`, `calendarDays`. Days are India time whatever clock the server keeps.
- `src/lib/ops/schedule.ts` (new, pure): `jobState`, `jobSpan`, `lineFreeAt`, `placeJobs`, `clashes`, `lineLoad`.
- `src/server/schedule.ts` (new): `lotOnLine`, `scheduleJob`, `autoSchedule`, `replanOnStart`.
- `src/lib/ops/line-time.ts`, `src/server/line-time.ts`: free time and finish time on the working week.
- `src/app/(app)/operations/actions.ts`: `scheduleWo` (rewritten), `autoScheduleWos` (new), planning on create and on start.
- `src/app/(app)/operations/schedule/page.tsx` (rewritten), `operations/page.tsx` (line load), `work-orders/[id]/page.tsx`.
- `src/components/ops/work-week-picker.tsx`, `auto-schedule.tsx` (new), `wo-actions.tsx`.
- `src/knowledge/mechanical.ts` (`OTHER_PARTS`, `markedPartWords`, `markedPartOf`; `MECHANICAL_VERSION` 2), `src/knowledge/part-bodies.ts` (rule `marked-part`; `PART_BODIES_VERSION` 12), `src/components/bom/mechanical-marker.tsx`.
- The line view: see the commit for the files under `src/vendor/circuitflow/`, `src/components/line/` and `src/lib/ops/sim-stations.ts`.

No migration. The working week is a cookie, not a database setting: a plant-wide setting would need a table and is left until asked for.

## Tests

`tests/unit/work-calendar.test.ts` (new), `tests/unit/schedule.test.ts` (new), `tests/unit/marked-part.test.ts` (new); the line view's station data in the sim-stations tests. Checked in the browser on the local app: the line estimate with the boxes ticked and unticked, the schedule before and after "Schedule all", a work order's Schedule box, another part marked on a board, the BoM's SMT line.
