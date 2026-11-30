# Phase 53 — Step 7 without the customer quotation

Asked on 30 Nov 2026: "remove the quote option, we don't need it". Chosen scope: the Quote part of step 7 only.

## What goes

- The **Quote** section of step 7: price cards, quote terms (client currency, validity, notes), **Issue quote**,
  the quotation print page, the quotation Excel, the list of issued quotes.
- Its code: `_sections/quote.tsx`, `build/print`, `build/export`, `customerQuoteWorkbook`, `issueQuote`,
  `saveQuoteTerms`, the cost stack chart that only the quote drew.

## What stays

- Step 7, now named **Estimate**, with one section. Old addresses (`/build/quote`, `/build/print`) open it.
- The **build quantities** and the **rates** (line rate, labour, test, margin, NRE). The estimate is computed
  from them, so they move into the Estimate under one fold, "Quantities and rates".
- The costing engine (`src/lib/costing/quote.ts`) and the draft row that holds the chosen board, sources, box,
  quantities and rates (`CustomerQuote`). No schema change, no migration. Quotes issued earlier stay in the
  database; nothing shows them any more.
- The Material quote in a BoM's More menu and the supplier RFQs in Sourcing — not part of this request.

## Follow-ons in the same change

- The cost gate's "fix" links pointed at the Quote step: an unpriced board now points to Bare board, unpriced
  lines to Components, a thin margin to the rates.
- Wording that named the removed step ("Build & quote", "Quote this board", "then the quote") says estimate.
- Deleting a BoM mentions customer quotes only when some were issued earlier.
- The tour loses its "The quote" stop; the architecture report names step 7 "Estimate".

## Tests

- `workflow.test.ts`: seven steps, step 7 has one section, old addresses resolve to it.
- `bom-delete.test.ts`: the wording for issued quotes.
- `feasibility` gates: where the cost gate sends you.
- Playwright `phase13`: ends at the estimate (quantities re-priced there) instead of issuing a quote.
