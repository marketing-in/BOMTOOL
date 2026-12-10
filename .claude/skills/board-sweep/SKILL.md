---
name: board-sweep
description: Test the board reader on boards it has never seen, before a customer's board finds the gap. Fetches a corpus of public open-hardware boards (Gerbers, and position files and BoMs where the project publishes them), runs the application's own reader over all of them, scores every board whose position file gives the truth, and says by cause what is systematically wrong — then the fix is a general rule with a made-up test, re-swept to prove nothing else got worse. Use when the user asks why every new board needs a fix, wants the reader "made perfect", "tested on many boards", "more boards downloaded", or a new kind of board added to the test set; after any change to the placement reader, the footprint grouping, the silkscreen lettering or the position-file reader; and before pushing reader work. Also use to add a board, a CAD tool or a file format to the corpus.
---

# Board sweep: find the gaps before a customer's board does

The reader places parts by fixed rules. A rule set proven on three customer boards knows three ways of drawing a
board; the next customer draws a fourth. This skill is the cure: a corpus of public boards of many kinds and from many
CAD tools, a score for each, and a routine — sweep, read the causes, write one general rule, sweep again.

Two rules stand above everything here, and the user has stated both more than once:
- **No AI in the application.** Everything this skill changes is plain code with fixed rules.
- **No rule for one board.** A fix names a way of drawing (a font, a pad style, a file format), never a board, a
  customer, a designator or a part number. If only one board needs it, the rule is not found yet.

## 1. Get the corpus

```bash
npm run corpus:fetch              # what is not on disk yet (a few minutes; ~100 MB)
npm run corpus:fetch -- --list    # what the corpus holds and what is on disk
```

The list is `.claude/skills/board-sweep/corpus.json`: for each board its public repository, the pinned commit, the
paths of its Gerbers, its position file(s) and BoM, the tool that exported it and what kind of board it is. The files
go to `.corpus/<id>/` (git-ignored; `BOARD_CORPUS_DIR` moves it). Only the listed paths are downloaded.

These are third parties' designs under their own licences, here only to test the reader:
- never copy a corpus file, its designators or its part numbers into the repository, a test or this skill;
- tests are made-up boards that draw the same thing (see `tests/unit/footprints.test.ts`, `silk-read.test.ts`);
- nothing from a repository is run or opened by anything but the application's own readers.

## 2. Sweep

```bash
npm run corpus:sweep                                  # every board; writes .corpus/_sweep/sweep.md and sweep.json
npm run corpus:sweep -- --pictures                    # and a placement picture of every board, the truth marked
npm run corpus:sweep -- <text>                        # only boards whose id has the text (nothing is written)
npm run corpus:sweep -- --compare .corpus/_sweep/baseline.json
```

Keep a baseline before changing the reader: `cp .corpus/_sweep/sweep.json .corpus/_sweep/baseline.json`.

**Scored boards** have a position file: the reader is given the designators and must put each on the land the
position file's point lies on.

| Column | Means | When it is high |
| --- | --- | --- |
| Right | The designator is on the land its point lies on | — |
| Wrong land | Placed, on another land | The tie of names to lands (`place-from-silk.ts` `tie`, `misfit`), or the land was split or merged (`footprints.ts`) |
| Not read | Lettering stands by the land but was not read as its name | A font or a way of writing (`silk-font.ts`, `silk-read.ts`) |
| Read, not tied | The name was read, nothing was tied to it | Too far from its land, or the land "cannot be" that part (`REACH`, `misfit`, `prefixFit`) |
| No land | No land under the position file's point | Pads not found (`copper-pads.ts`) or not grouped; also parts with no pads (logos, fiducials): look before fixing |
| Printed | Parts minus those with nothing printed by them | Dense boards hide their designators: nobody can read those off a silkscreen, and they are not held against the reader |

"Not read" is told from "nothing printed" by looking for letter-sized strokes of the board's own lettering height by
the land. On a dense board that is an upper bound — the ends of outlines can pass for letters — so look at the
picture before chasing a font: a part with a red cross and no lettering near it has nothing printed.

**Board sizes** are listed under "Board sizes" with what each was measured on (`outline`, `every-layer`, `extent`,
src/lib/board/board-edge.ts), and `--compare` names every board whose size moved by more than 0.05 mm: after a change
to how the board's edge is read, each one that moved is checked against its outline (and the gerbonara cross-check).

**Boards read on their own** have no position file: only their health is told — how many printed designators got a
land, and how many lands of two pads or more got no name. A through-hole board with many unnamed two-pad lands and
few names tied is the axial-part fault of Phase 60 in another drawing style.

**"Position file does not fit the Gerbers"** means the two are not the same revision, or a frame the scoring cannot
line up. Look at the picture before blaming the reader; a board that stays there is taken out of the corpus or
re-pinned.

## 3. From a number to a rule

1. Take the worst boards of one cause, not the worst board. Open their pictures (`.corpus/_sweep/<id>-top.html`,
   screenshot with Playwright, zoom by setting the SVG's `viewBox` in board millimetres). A red cross with a name is
   where the position file says that part is; green boxes are what the reader named.
2. Say what the drawing does that the rule does not expect — in words that fit any board ("names printed inside the
   outline, turned a quarter", "pads drawn as a rectangle of strokes", "the value printed beside the name").
3. Write the rule where the table above points, and a test on a made-up board that draws the same thing.
4. `npm run corpus:sweep -- --compare .corpus/_sweep/baseline.json`: the boards of that cause go up, **no board goes
   down**. A board that goes down shows the rule is too wide: narrow it, do not special-case the board.
5. The customer boards on file must not move either: `scripts/placement-regress.ts` and `scripts/pins-on-pads.ts`
   (bom-verification skill, steps 3 and 7).
6. Raise the version of what changed so saved boards follow (bom-verification skill, step 9), run the unit tests,
   write what was learned into the tables of the bom-verification skill, commit.

## 4. Grow the corpus

A new kind of board, a new CAD tool or a customer's fault that the corpus did not catch is a reason to add boards —
of the same kind, from public sources, never the customer's own.

- Look for repositories that commit their fabrication output: a Gerber zip or folder, best with a position file
  (`*-pos.csv`, `*.pos`, `CPL-*.csv`, `positions.csv`, `PickAndPlace_*.csv`, `Pick Place for *.txt`, `.mnt` / `.mnb`).
  A tree-only clone lists a repository without downloading it:
  `git clone --depth 1 --filter=blob:none --no-checkout <url> x && git -C x ls-tree -r --name-only HEAD`.
- Add an entry to `corpus.json` with the commit pinned, then `npm run corpus:fetch -- <id>` and
  `npm run corpus:sweep -- <id> --pictures`. Prefer boards with a position file: only they can be scored.
- Aim for variety: through-hole and surface-mount, one side and two, 20 parts and 800, and as many CAD tools as can
  be found — each draws lettering and pads its own way.
- Searches use general words only. Nothing about the user, a customer or this project goes into a request.

## 5. What the sweep cannot say

- A board that prints no designators cannot be placed from its silkscreen by any reader: such a customer must send
  a pick-and-place file. The application reads those from KiCad, Altium, EasyEDA, Eagle, Fritzing and plain CSV
  (`src/lib/board/centroid.ts` `readPlacementFile`), one file or one a side.
- The score is the land, not the rotation: which way round a part lies is checked on the customer boards
  (`scripts/pins-on-pads.ts`).
- A high score on the corpus is not a promise for the next board. It is the reason to expect one, and the routine
  for when it fails: add boards of that kind, sweep, rule, sweep.
