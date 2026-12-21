import type { Lifecycle } from "@prisma/client";

/**
 * Why a part has no price, in a few words (Phase 91): "no price" on its own reads as a fault of ours, when most such
 * parts are obsolete ones a distributor still lists with no stock and no price. Null when an offer has a price. Pure.
 */
export function noPriceReason(p: { lifecycle: Lifecycle; offers: { priceBreaks: unknown }[] }): string | null {
  if (p.offers.some((o) => Array.isArray(o.priceBreaks) && o.priceBreaks.length > 0)) return null;
  if (p.lifecycle === "OBSOLETE" || p.lifecycle === "EOL") return "Discontinued: no distributor we ask has stock or a price. Choose a replacement.";
  if (p.offers.length) return "In stock at a distributor, but it lists no price. Ask for a quote.";
  return "No distributor we ask lists a price for this part number. Check the number, or ask for a quote.";
}
