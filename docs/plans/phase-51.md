# Phase 51 — Real 3D models of the packages, from KiCad's library

## Why

The board view drew every part from a few drawn shapes: a black block with leads for an IC, a tan block for a
capacitor. KiCad's 3D library holds the real shape of some nine thousand packages — formed leads, the bevel and the
pin-1 mark of a SOIC, the can and base of an electrolytic, the shield of a radio module.

## How, without carrying the library

The whole library is gigabytes; no board needs more than a few dozen models. So a model is fetched the first time a
board shows the part, turned into a compact mesh, and kept:

- `src/lib/board/vrml-mesh.ts` — `meshFromVrml`: a model's VRML text into our mesh: millimetres, y up from the
  board, the origin at the middle of the land (a header's footprint starts at pin 1), turned to lie along our x when
  the body lies along the footprint's y, faces grouped by material, coordinates as 5 µm integers. 5–130 KB a model.
- `src/server/kicad-models.ts` — `kicadMesh(name)`: only names in the footprint table are asked for, at
  kicad-packages3D release 9.0.0 (the last that ships VRML; newer ones are STEP only). Kept in the shared cache for
  180 days; a model the release does not have is remembered as missing. `KICAD_MODELS=off` turns it off,
  `KICAD_MODELS_URL` points at a mirror. Only a KiCad footprint's name leaves the app.
- `/models/kicad/<footprint>` — the mesh for the browser, signed-in users only, kept by the browser.
- `src/lib/board/kicad-look.ts` — `kicadLook`: which model a part gets. Its own footprint's when the CAD data names
  a KiCad footprint (drawn at the model's size); otherwise, for the look only, a chip of its size and kind, the shape
  its body names (header, SMD can, radial can, tantalum, DPAK, TO-220, crystal), a package name every library
  shares, or the plain package of its family and pin count nearest in size — fitted to the part's body, and only when
  near enough to pass for it. What a part is checked against stays the BoM line and the copper.
- The footprint table gained what this needs: where the land's middle lies from the footprint's origin, which way
  the body lies, and the model's file (`scripts/kicad-footprints.ts`).
- Browser: `src/components/viewer/kicad-models.ts` loads a board's models once (creased normals, one geometry per
  model shared by all its parts); the studio (`partModels.js` `meshBody`) draws a loaded model in place of the drawn
  body, without drawn leads, with the part's own materials so tints and selection work as before. A model that has
  not arrived in 12 s is left out: that part is drawn as before.

## Limits, said plainly

- A model's zero rotation is KiCad's. A customer's CAD library may turn its footprints otherwise; the pad aligner
  already lays a part along its pads, so a part can only be the wrong way round end for end.
- The box-build view still draws the drawn bodies.
- The first view of a board with models nobody has fetched yet waits for them (a second or two each, in parallel).

## Tests

`tests/unit/kicad-models.test.ts`: the mesh's units, axes, grouping and triangles; the move to the land's middle and
the turn; which model common packages get; none when nothing passes for the part.
