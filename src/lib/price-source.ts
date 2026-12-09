/**
 * How a price or a seller from the simulated market is marked (fix workbook D-34). The word stands on its own —
 * its own element beside the figure, with a space before it — so a price never reads as "₹8.52mock" on screen, in a
 * screen reader or when the cell is copied; and it says "simulated", the word the rest of the app uses.
 */
export const SIMULATED_LABEL = "simulated";
export const SIMULATED_HINT = "Simulated market data — not a seller's quote";

/** A price as plain text (a select option, an export): the figure, then the marker in brackets. */
export function priceWithSource(price: string, simulated: boolean): string {
  return simulated ? `${price} (${SIMULATED_LABEL})` : price;
}

/** A row of facts in plain text (a select option): "DigiKey · ₹8.52 · 4,000 in stock · simulated". */
export function factsWithSource(facts: (string | null | undefined | false)[], simulated: boolean): string {
  return [...facts.filter((f): f is string => !!f), ...(simulated ? [SIMULATED_LABEL] : [])].join(" · ");
}
