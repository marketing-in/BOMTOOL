---
name: gerbonara-crosscheck
description: A second opinion on how this app reads a board's Gerber and drill files, from an independent open-source parser (gerbonara). Prints, for the same files, what gerbonara sees and what the app's own reader sees — board size, flashed pads per layer, drilled holes by diameter — so a reading fault shows as two numbers that disagree. Use whenever a board's size, hole count, pad count or layer looks wrong, when the user doubts the Gerber reader ("is the reader right?", "check with another tool", "pads missing", "holes missing", "board size wrong"), before blaming the placement rules for a fault that may be in the Gerber reading underneath them, and whenever the user mentions gerbonara. A difference found here is fixed in the app's reader by a general rule with a made-up test — never by making the app depend on gerbonara.
---

# Gerbonara cross-check: a second parser reads the same Gerbers

The app reads Gerbers with its own TypeScript reader (`src/lib/board/`). Every placement rule stands on that reading:
if a hole or a pad is missed there, no rule above it can put the part right. [gerbonara](https://github.com/jaseg/gerbonara)
(Apache-2.0) is an independent Python parser for Gerber, Excellon and IPC-356. Two parsers written by different
people rarely make the same mistake, so where they agree the reading is very likely right, and where they differ
there is something to look at.

It is a checking tool on this machine only. The app never calls it: the stack is fixed (CLAUDE.md), the reader works
by fixed rules, and a customer's board must read the same way with or without Python installed.

## Set-up (already done on this machine)

A private Python environment in the project, git-ignored: `.tools/gerber-venv`, with **gerbonara 0.13.0**.
This Mac's Python is 3.9.6 and gerbonara 1.x needs Python 3.10 or newer (1.6 needs 3.12), so the last release that
runs here is pinned. To rebuild it:

```bash
python3 -m venv .tools/gerber-venv
.tools/gerber-venv/bin/python -m pip install "gerbonara==0.13.0" jsonschema
```

If a newer Python is ever installed, use the current gerbonara instead and re-run the check below on a public board
first: its API moved between 0.13 and 1.x, so `scripts/gerber_facts.py` may need a small change.

## Run both sides on the same files

```bash
# what gerbonara sees (a folder or a .zip)
.tools/gerber-venv/bin/python .claude/skills/gerbonara-crosscheck/scripts/gerber_facts.py "<gerbers>"

# what the app's reader sees (a folder, .zip or .rar)
npx tsx --conditions=react-server scripts/gerber-facts.ts "<gerbers>"
```

Both take `--json`. Both read local files only; nothing is sent anywhere and no database is used. Each file is
opened on its own by the gerbonara script, so odd file names do not matter there (gerbonara's own layer guesser
fails on some old Eagle names, which is why the script does not use it).

## How to read the two outputs

| Fact | Should agree? | If it does not |
| --- | --- | --- |
| Drilled holes, in all and by diameter | Yes, exactly | A drill file not recognised, a tool table misread, units or zero suppression wrong. Start here: a missed hole is a missed through-hole pad. |
| Board size | Yes, within one outline line width (gerbonara measures the outline's ink, the app its centre line) — when the outline layer draws only the board | The outline layer was not found, or another layer was taken for it. gerbonara gives each layer's whole extent; the app measures the board's closed contour (`boardFrom`: `outline`, `every-layer` for a set with no outline layer whose CAD tool drew the edge on each layer, `extent` when no closed contour holds the pads). Notes, layer names, dimension text or rails drawn outside the board make gerbonara's figure the larger one, and that is right (src/lib/board/board-edge.ts). |
| Silkscreen flashes | Usually | Rarely matters; lettering is drawn with lines. |
| Copper and mask flashes | Not always | Some CAD tools draw pads with strokes or macros instead of flashing them, and the two sides count those differently. A difference is a reason to open the placement picture (`scripts/placement-picture.ts`), not a fault by itself. |
| A file gerbonara cannot parse | — | Say so and carry on: it is an old release; the app's reader may still be right. |

Checked on a public board (Arduino Uno, in the sweep corpus): holes 169 and 169; board 68.58 × 53.34 mm against an
outline of 68.83 × 53.59 mm drawn with a 0.25 mm line; silkscreen 15 and 15; top copper 176 against 108 flashes
(pads drawn with strokes).

## When the two disagree

1. Find which file and which number, then look at that file's own text (the header, the aperture or tool list).
   The Gerber format itself is in the `gerber-format` skill.
2. Decide which side is right from the file, not from which tool is better known.
3. If the app's reader is wrong, fix it there with a general rule — no board names, designators or part numbers —
   and a made-up test, as the `bom-verification` skill sets out. Then run the `board-sweep` skill to see no other
   board got worse.
4. If gerbonara is wrong, note it in this file under the table so the next reader does not chase it again.

## Rules

- Customer files are read locally and never copied into the repo, a test or this skill.
- Do not add gerbonara, or any Python, to the application or its tests. It checks the reader; it is not the reader.
- No AI reads the board. This skill compares numbers from two parsers; the fix is always a fixed rule.
