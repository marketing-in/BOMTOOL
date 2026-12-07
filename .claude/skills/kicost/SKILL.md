---
name: kicost
description: KiCost (hildogjr, MIT) as a design reference for BoM costing in this platform — a cost spreadsheet built from a BoM with quantity price breaks per distributor, a board-quantity cell that reprices everything, stock on hand, and order lists to paste into each distributor's cart. Use when working on the costing sheet, quote or price-break logic, the purchase list or cart export, hand-entered prices for custom parts, do-not-populate handling in cost, merging several BoMs into one buy, or the column names a KiCad / Altium / Eagle BoM export uses for part numbers, and whenever the user mentions KiCost or asks "how do other tools cost a BoM". It is a reference, not installed: our own adapters fetch the prices.
---

# KiCost: how an open tool costs a BoM

[KiCost](https://github.com/hildogjr/KiCost) reads a BoM (KiCad XML, or Altium, Proteus, Eagle, Upverter, plain
CSV) and writes a spreadsheet of what the board costs at each distributor. This platform already does the fetching
through its own adapters (`src/server/sourcing/adapters/`: Digi-Key, Mouser, element14, LCSC, Nexar, and a mock), so
KiCost is not run here. It is worth knowing for the decisions it has already worked through.

Documentation: <https://hildogjr.github.io/KiCost/> (the usage guide is `docs/usage.rst` in the repository).

## Not installed, on purpose

`pip install kicost` pulls in wxPython (a desktop GUI toolkit) and Digi-Key API clients, and it needs distributor
keys of its own to return prices. That is a heavy install for something the app already does. If the user wants to
see its spreadsheet for a comparison, install it into `.tools/gerber-venv` then, on a public or made-up BoM, and say
that it sends the part numbers to the distributors it queries.

## What to take from it

| KiCost does | Use it for here |
| --- | --- |
| Accepts many names for the part-number column: `manf#`, `mpn`, `pn`, `p#`, `part_num`, `part#`, `manf_num`, `man#`, `mfg#`, `mfr#`, `mnf#` (with `-`, `_` or nothing between), and per-distributor columns such as `digikey#`, `mouser#` | Check `src/lib/bom/columns.ts` SYNONYMS knows each; add the missing ones with a test |
| A distributor's own stock code on a line is used first, before the maker's part number | The same order when a line carries both |
| Hand-entered price breaks for custom or unlisted parts: a field `kicost:pricing` = `1:$1.50; 10:$1.00; 100:$0.75`, any ISO currency (`EUR1.00`), and `kicost:link` for the document | A compact way to enter a custom part's price ladder in a price list; never a guessed price |
| One cell holds the number of boards; every unit price, extended price and total follows it through the price breaks | The quote's quantity ladder: the price at a quantity is the break at or below the total buy, not the unit price times quantity |
| Per distributor and line: stock, unit price at the quantity, extended price, and the cheapest highlighted; lines short of stock or not found are marked | The colour rules of the costing grid |
| A purchase column per distributor that builds a "part number, quantity" list to paste into that distributor's cart | Cart and PO export (`/sourcing/cart`, `/sourcing/pos`) |
| `DNP` / `NOPOP` fields leave a line out of the cost; `--variant` costs one build variant | Not-fitted lines never enter the cost; variants if a customer sends them |
| Several BoMs merged into one buy (`-i bom1.xml bom2.csv`) | Combined buying across projects, where price breaks improve |
| CSV with no header: one column is part numbers; two is part number, designators; three is quantity, part number, designators | A fallback reading for a bare CSV |

Distributors it covers: Arrow, Digi-Key, Mouser, Newark, Farnell, RS, TME.

## Rules that stand above anything borrowed

- Never invent stock or prices. A part with no offer shows as not found.
- INR by default with live exchange rates, USD and EUR shown, GST and import duty estimated (CLAUDE.md).
- Our stock and excess first, then authorised distributors, then marketplace.
- Lookups send part numbers only; no customer or project names.
- Anything built from this is TypeScript in our stack, behind the adapter interface, with a test.
