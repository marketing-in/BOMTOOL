# Phase 61 — The reader tested on boards it has never seen

Asked on 2 Dec 2026: "why does the board not understand before, every time you fix it" — and, offered a wide test on
public boards: "download it, give as skill".

## Why

The placement reader works by fixed rules. Proven on three customer boards, it knew three ways of drawing a board;
each new customer drew another. Finding the gaps one customer board at a time is the wrong order.

## What is built

1. **A corpus of public open-hardware boards.** `.claude/skills/board-sweep/corpus.json` lists 75 boards — Gerbers,
   and position files and BoMs where the project publishes them — each pinned to a commit of its public repository:
   KiCad, Altium, EasyEDA, Eagle, DipTrace and Fritzing exports; through-hole kits, keyboards, FPGA boards, motor
   drivers and power boards; 14 to 860 parts. `npm run corpus:fetch` downloads only the listed paths into `.corpus/`
   (git-ignored). They are third parties' designs: never copied into the repository or its tests.
2. **A sweep that scores the reader** (`npm run corpus:sweep`, `scripts/board-sweep.ts`). A board with a position
   file is scored against it: right land, wrong land, and for the missing the cause (not read, read but not tied, no
   land, nothing printed). A board without one is read on its own and only its health is told. It draws a placement
   picture of every board with the truth marked, and compares against an earlier run.
3. **The steps of a reading, from the library** (`readBoardOnSilk`), so the picture and the score show exactly what
   the application does.
4. **A skill** (`.claude/skills/board-sweep`): fetch, sweep, read the causes, write one general rule with a made-up
   test, sweep again; how to add boards.

## What the first sweep found in the application

- **Position files the application could not read** — 15 of 50: UTF-16 tab-separated lists (EasyEDA), tables lined up
  with spaces whose headers are two words and whose comments have spaces (Altium "Pick Place" .txt, KiCad .pos with
  values like "1uF, 10V"), a unit in brackets in the column name ("X (in)"), lists with notes above the header
  (Fritzing), Eagle's .mnt / .mnb, and **one file a side** (only the first of two was used, so a board lost its
  bottom side). Fixed in `src/lib/board/centroid.ts` (`readPlacementFile`, `splitAlignedTable`, `parseEagleMount`),
  `src/lib/bom/parse.ts` (`decodeText` reads UTF-16 — EasyEDA BoMs too) and `src/lib/board/upload.ts` (several
  placement files are read as one).
- **The baseline of the silkscreen reader**, 44 scored boards: of 4,007 designators that are printed on a board,
  63 % are put on the right land; 444 on a wrong land, 694 not read, 271 read but not tied, 73 with no land.
  1,299 more have nothing printed by them (dense boards hide their designators): those need a position file.

## Next (the routine of the skill)

Take the causes in order of size — lettering not read, wrong land, read but not tied — look at the pictures of the
worst boards of each, write the general rule, sweep again against `.corpus/_sweep/baseline.json`.

## Tests

`tests/unit/board.test.ts` (every position-file format, made up), `tests/unit/board-upload.test.ts` (one file a
side, mount files). The corpus itself is not part of the test suite: it is fetched, not committed.
