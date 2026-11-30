# Phase 52 — Pricing that works with DigiKey alone

DigiKey is the one distributor connected for now. Followed through the flow (upload → look-up → Components → quote),
four things stood in the way of a right price.

## 1. A reel was chosen where cut tape is what one buys

Sources were compared on their price a part. DigiKey lists the same part as a reel (minimum order 3,000 at the lowest
price a part), as cut tape and as a Digi-Reel; for a need of 206 the reel "won" and the line was priced at the
reel's price, with a reel's worth of left-overs behind it.

- `Candidate.outlay` (src/lib/costing/strategy.ts): what covering the need from a source costs per part needed, its
  minimum order and pack size bought in full. The plant's order within a tier and the "lowest price" strategy
  compare on it; `unit` stays what the seller charges a part.
- `bestOffer` (src/lib/pricing.ts) picks the offer that costs least to cover the quantity.
- DigiKey adapter: a reel with no pack size in the answer is sold whole (pack size = its minimum order).

## 2. The look-up did not survive on the live site

A look-up or a price refresh is started and left to run. On Vercel the function is frozen once the page is sent, so
the run stopped there and stayed "running" for two hours.

- `startJob` hands the run to the platform with `after()` (outside a request it just runs, as before); the BoM
  pages and the upload page allow 300 s.
- A look-up silent for three minutes is closed as cut off; the next one carries on with the lines still waiting.
- `ensureLookedUp`: a BoM whose lines wait and whose last look-up was none, the simulated market's (made before the
  keys were set), cut off, or had failed calls is looked up when any of its pages is opened.

## 3. Simulated offers beside live ones

Parts seeded with the simulated market kept those offers after DigiKey was connected. A part refreshed while a
distributor is connected now sheds its simulated offers.

## 4. DigiKey's rate limit read as an error

A burst over the limit comes back as 429, or as a 500 naming the quota. The adapter waits (15 s, then 40 s) and asks
again; it asks at most 60 times a minute (the limit is 120).

## Not code: the live site's keys

Vercel has DIGIKEY_SITE, DIGIKEY_CURRENCY and DIGIKEY_DAILY_LIMIT but neither DIGIKEY_CLIENT_ID nor
DIGIKEY_CLIENT_SECRET, so the live site answers from the simulated market only. They have to be added there.

## Tests

tests/unit/lib.test.ts (cut tape over a reel below the reel, the reel above it), tests/unit/strategy.test.ts
(sources ranked on the outlay).

## Checked

The look-up run on the verification BoM with DigiKey alone: 45 of 46 part numbers found in a minute (the one left is
a custom heatsink number DigiKey does not list).
