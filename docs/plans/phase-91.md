# Phase 91 — Parts with no DigiKey price (21 Dec 2026)

Of 485 catalogue parts, 41 had no DigiKey price: DigiKey lists 22 with no stock and no price (mostly obsolete); the
other 19 were not matched to an answer. Nine of those 19 are in the answer, under a number DigiKey itself gives as
another name of the product (Molex 430450400 = 0430450400, JST …(LF)(SN)).

- `OtherNames` is read from DigiKey; `pickPart` uses it when no listing has the number itself: same maker, one product only.
- A number listed twice: the listing with a price is taken.
- "No price" says why, on Components and the part page (src/lib/no-price.ts); a packing without a price says so.

BoM lines (the larger share of "no price"): part numbers never matched to a part. The look-up was run again on the local
copy: 35 more lines found, 9 of them by another name. Same maker as the BoM: taken as the same part; no maker in the BoM:
only a distinctive number, and a person confirms. Still missing: 59 numbers, mostly makers DigiKey does not sell.
