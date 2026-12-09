# Phase 72 — Several part numbers for one placement: one placed, the others to choose

Asked on 3 Dec 2026: "in the BoM there are lots of part numbers for one placement (IC): don't place every IC on it,
give a list on the site so the user can select it; only place the default".

## What the BoMs do

Some house BoMs (a customer's production boards among them) give two part numbers on each line: "MFG Part number"
(with its maker in the cell, "TEXAS / SN74LVC2G14DBVR"), "Make", and a second "MPN" column ("74LVC2G14GV", by the maker
in the Make column). The second column was
left unread, so there was nothing to choose from.

## Now

- A second part-number column beside the first is read as the line's alternates (the other part for the same places).
- The maker the part-number cell names ("TEXAS / …", "Diodes(Zetex) / …", "Rohm, MPN: …") is that part's; the maker
  column's, when it is another, is the second part's.
- One part is placed on each designator: the one chosen, else the first (the default). "Choose the part" on the
  footprint check lists every line that offers more than one, the placed one ticked ("default" until someone chooses),
  searchable by designator or part number, twelve shown until "Show all".
- On the customer's files: 49 of board A's 182 lines and 47 of board B's 133 (Phase 71) offer a second part number
  (the rest give the same one twice).

## Tests

`tests/unit/bom.test.ts`, `tests/unit/mpn-options.test.ts` (made-up lines), `tests/e2e/mpn-choice.spec.ts`,
`tests/e2e/xy-in-bom-slot.spec.ts` (run against the local app: pass).
