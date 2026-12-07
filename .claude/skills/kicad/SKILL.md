---
name: kicad
description: KiCad's own source code and libraries as the reference for every file KiCad writes and this app reads — position files (.pos / CSV), Gerber X2 and X3 with their attributes, Excellon drill files, the Gerber job file, IPC-D-356 netlists, and the official footprint library our footprint table is made from. Use whenever a board made in KiCad reads wrongly (parts shifted, mirrored on the bottom side, turned, a header placed at its pin 1 instead of its middle), before writing or changing any rule that reads a KiCad-written file, when the KiCad footprint table needs checking or refreshing to a newer library release, when the user asks what a column or angle in a KiCad file means, and whenever the user mentions KiCad, kicad-source-mirror, .kicad_pcb, .kicad_mod or a .pos file. Read the writer's code for the fact; do not answer from memory.
---

# KiCad: the writer's own code says what its files mean

Many boards customers send were made in KiCad, and so were 48 of the 75 public boards in the sweep corpus. When a
rule in our reader has to decide what a number in a KiCad file means — which way is up, where a part's point is,
what the angle of a bottom-side part is measured from — the answer is in KiCad's source, in the function that wrote
the number. That is better than a forum answer and better than a guess from one board.

## Where things are

| What | Where |
| --- | --- |
| The program's source | <https://github.com/KiCad/kicad-source-mirror> (a mirror of gitlab.com/kicad/code/kicad), GPL-3.0 |
| The footprint library | <https://gitlab.com/kicad/libraries/kicad-footprints> (mirror on GitHub), CC-BY-SA 4.0 with KiCad's exception |
| 3D models | kicad-packages3D, same licence |

The source is about 4.5 GB: do not clone it. Fetch the one file needed into the git-ignored tools folder:

```bash
curl -sS -L -A "docs-reader" "https://raw.githubusercontent.com/KiCad/kicad-source-mirror/master/<path>" \
  -o ".tools/kicad-source/<path>"
```

Already there (master of 7 Dec 2026): `pcbnew/exporters/place_file_exporter.cpp`, `gerber_placefile_writer.cpp`,
`gendrill_excellon_writer.cpp`, `gerber_jobfile_writer.cpp`, `pcbnew/pcbplot.cpp`, `common/gbr_metadata.cpp` and
`gerbview/X2_gerber_attributes.cpp`. Only the first two have been read for the facts below.

| File KiCad writes or reads | Source file |
| --- | --- |
| Position file (.pos, CSV) | `pcbnew/exporters/place_file_exporter.cpp` |
| Gerber X3 component file | `pcbnew/exporters/gerber_placefile_writer.cpp` |
| Excellon drill, Gerber-format drill | `pcbnew/exporters/gendrill_excellon_writer.cpp`, `gendrill_gerber_writer.cpp` |
| Gerber job file (.gbrjob) | `pcbnew/exporters/gerber_jobfile_writer.cpp` |
| IPC-D-356 netlist, IDF, GenCAD, VRML | `pcbnew/exporters/export_d356.cpp`, `export_idf.cpp`, `export_gencad_writer.cpp`, `exporter_vrml.cpp` |
| Gerber plotting | `common/plotters/GERBER_plotter.cpp` |
| KiCad's own Gerber reader (a third opinion on parsing) | `gerbview/rs274x.cpp`, `rs274d.cpp`, `readgerb.cpp`, `X2_gerber_attributes.cpp`, `aperture_macro.cpp`, `am_primitive.cpp`, `excellon_read_drill_file.cpp`, `job_file_reader.cpp` |

## Facts read from the source (7 Dec 2026)

**Position file** — columns `Ref Val Package PosX PosY Rot Side`:

- The point is the footprint's own anchor, not the middle of its pads. A pin header's anchor is its pin 1. Our table
  keeps the offset for that (`landCentre` in `src/knowledge/kicad-footprints.ts`).
- The origin is the drill / place origin when the designer chose that option, otherwise the page's corner — so
  points far from zero, and negative Y, are normal.
- `PosY` is written as minus KiCad's y: the file's Y runs upward.
- On the bottom side X is negated only if the designer ticked "negate bottom X". A file does not say which, so a
  reader has to try both and keep the one that lands on copper. The sweep's frame search does
  (`scripts/board-sweep.ts`). Whether the app's own aligner does was not confirmed on 7 Dec 2026: prove it with a
  made-up board before relying on it.
- `Rot` is the footprint's orientation exactly as KiCad stores it, in degrees; `Side` is `top` or `bottom`.
- Left out of the file: footprints marked "exclude from position files"; with the options set, everything that is
  not SMD, everything with through-hole pads, parts marked do-not-populate, or parts excluded from the BoM. A part missing from a .pos file is therefore not proof that it is
  not fitted.

**Gerber X3 component file** — `%TF.FileFunction,Component,L<n>,Top|Bot*%`:

- Rotation is the footprint's on the top side. On the bottom it is written as the angle plus 180°, brought into
  −180…180, because KiCad flips a part about the X axis and the Gerber format describes a flip about Y.
- Pin 1 and the other pins are flashed as markers, and the courtyard is drawn as the outline.

## Our KiCad data

- `src/knowledge/data/kicad-footprints.data.ts`: made by `scripts/kicad-footprints.ts` from release 10.0.8 of the
  footprint library (mount, pin count, land extent, pitch, body, land centre, 3D model). To refresh: download a
  newer release of kicad-footprints by hand, run the script with `--tag <release>`, then the unit tests and the
  `board-sweep` skill. Never edit the data file by hand.
- `src/lib/board/kicad-body.ts`, `kicad-look.ts`: a part's 3D body and look from its footprint.
- Gerbers that name their own pads (X2) or carry a component file (X3) are placed from that: see the
  `gerber-format` skill for where that is read.

## Rules

- KiCad's code is GPL-3.0 and this app is not: read it for the fact, write our rule in our own words and code,
  and never paste KiCad's code into the repo. Name the source file in the rule's comment.
- A fact from the source becomes a general rule with a made-up test; then run the `board-sweep` skill.
- Do not install or build KiCad here unless the user asks: it is a large desktop program.
