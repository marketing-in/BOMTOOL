# Phase 74 — Every part type known, so a new board places without a fix

Asked on 4 Dec 2026: the capacitors on the Yuma bridge board were still not placed properly, and every new Gerber
needs a fix. "Make it done by the skill the project has … it has lots of types like MOV … every type of part, use the
part number, fetch it from the internet, download every type of component into this project."

## What was wrong on the Yuma bridge board (56 of 60 → 60 of 60)

| Part | Fault | General rule now |
| --- | --- | --- |
| C1, 100 µF radial 10 × 17 | No body: "C_Radial_10x17mm" read by nothing, the description said "(Axial)". Put on a 4-pad group beside its circle | The footprint column's `C_Radial_DxL` is a can; a radial can accepts any lead spacing it can be formed to (Ø8 on 3.5 or 5) |
| C7, F1 | Their outlines touched (a circle against a slanted box) and became one 28-sided outline: the two parts' four leads one land | A stroke round over 200° is a round part's outline on its own |
| C7, F1, V1 | Names printed at 15 – 25° were never read | Lettering at any angle: glyphs a letter apart, direction from the narrowest band, read like any word; only designators kept |
| L2, SRR1260 | Its two pads were kept apart by a pad between them: the top-side copy of U1's exposed pad (heat through vias) | A pad copied at the same place on the other side stands in no pair's way |
| J1, 24-way Aptiv header | Read as 3 + 18 + 3 pins (power columns at 4.2 mm either side of a 3.33 mm grid); its description made it a 61 mm 2.54 strip | Pin groups side by side in one band with the line's pin count are one land; automotive / sealed headers are not post strips |
| RST1, B3F-1005 | Placed on two of its four pins | A tactile switch is a body on four pins at 6.5 × 4.5; its two pairs are joined |
| F1, D2, RST1 | No body known | Knowledge below |

## Every type of part: where a body now comes from (in order)

1. **Part rules** (`src/knowledge/part-bodies.ts`), now with three families researched from the makers' datasheets,
   each figure cited with its URL:
   - `part-bodies-protection.ts`: varistors (TDK SIOV, Bourns MOV, generic ##D###K, Littelfuse UltraMOV / LA,
     Panasonic ERZ-V), radial PPTCs (Littelfuse RXEF / RUEF / RGEF / RKEF / RHEF, Bourns MF-R / MF-RX / MF-RHT), inrush
     NTCs (EPCOS S236 / 237 / 364, MF72, SCK, SL), GDTs, TVS diodes by series (SMAJ / SMBJ / SMCJ / SMDJ, SMF, P4KE …
     5KP), bridge rectifiers (MBxS, ABS, DFxS / M, DB10x, KBP … GBPC).
   - `part-bodies-passive.ts`: electrolytics whose size is in the part number (Samwha, Chemi-Con, Lelon, Capxon,
     KEMET ES*, Elna), WIMA film boxes, Vishay VY safety discs, Würth WE-CMB / WE-SL2 / WE-TI, TDK ACM / ACT45B,
     Bourns RLB / SRF.
   - `part-bodies-electromech.ts`: tactile switches (Omron B3F / B3FS / B3S / B3SN / B3U, C&K PTS645 / 125 / 526 /
     KMR2, TE FSM, E-Switch TL1105 / TL3301), DIP switches (CTS 206 / 208 / 219, Grayhill 76 / 78), relays (G5LE, SRD,
     G5Q, ALQ, G6K, G2R, HF115F / 46F / 32F, PCH, PCJ, RT1, TQ2), buzzers, coin-cell holders, jacks, Micro-Fit 3.0,
     Phoenix MSTBA / MC, JST side entry.
2. **The distributor's own figures** (`src/lib/board/distributor-body.ts`): when a part is looked up by part number
   (Digi-Key keys are set), its package, size, seated height, lead spacing and mounting are kept on the part as a
   `body` parameter and the placer builds the body from them. Any part the distributor sells has its real size.
3. **KiCad's footprint library** (already in the project, ~14 000 footprints of every kind) by the footprint
   column's exact name — for through-hole and two-terminal parts; IC packages and shelled connectors are read off the
   copper (their copper comes in several groups and a strict pin count would send them to another part's land).
4. The designator's letter and the copper.

New body shapes: `disc` (a varistor, NTC, PPTC or disc capacitor standing on two leads) and `tact` (four pins on a
rectangle); both drawn in 3D.

## The skill

`.claude/skills/bom-verification/SKILL.md` says where each new fault class is fixed, the order a body is looked for,
and how to add a family (datasheet research with sources, one recogniser, one test).

## Tests

- `tests/unit/part-bodies-families.test.ts`: one part number per family against its datasheet figures.
- `tests/unit/distributor-body.test.ts`: distributor parameters (Digi-Key and Nexar formats) to bodies.
- `tests/unit/place-from-silk.test.ts`: a radial can named by D × L; a KiCad-named PPTC; a slanted two-lead land; a
  connector in three pin groups.
- `tests/unit/silk-read.test.ts`: slanted designators at 25°, 45° and 200°; a slanted slogan left unread; a circle
  kept apart from the box it touches.
- `tests/unit/footprints.test.ts`: a through-board pad copy between an inductor's pads.

All made-up parts and boards; nothing of the customer's.

Reader version 8 → 9 and PART_BODIES_VERSION 7 → 8: saved boards are read and placed again the next time they are opened.
