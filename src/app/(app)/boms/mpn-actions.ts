"use server";

import { requireUser } from "@/lib/auth";
import { normaliseMpn } from "@/lib/normalise";
import { getDisplayCurrency } from "@/lib/prefs";
import { mpnChoicesFor } from "@/server/mpn-options";
import { importMarketResult, searchMarket } from "@/server/sourcing/market";
import { choosePart } from "./[id]/build/actions";

/**
 * Takes one of the part numbers a BoM line offers for its places (its own, a second source in the same cell, an
 * alternates column): the part from our catalogue, or found at the distributors and added to it first. The line then
 * carries that part — the footprint check compares its package with the board, and the board draws it.
 */
export async function chooseMpn(revisionId: string, lineId: string, mpn: string): Promise<{ error?: string; message?: string }> {
  const user = await requireUser("bom.write");
  const choice = (await mpnChoicesFor(revisionId)).find((c) => c.lineId === lineId);
  const opt = choice?.options.find((o) => normaliseMpn(o.mpn) === normaliseMpn(mpn));
  if (!choice || !opt) return { error: "That part number is not one this line offers." };
  let partId = opt.partId;
  if (!partId) {
    const { results } = await searchMarket(opt.mpn, await getDisplayCurrency());
    const same = results.filter((r) => normaliseMpn(r.mpn) === normaliseMpn(opt.mpn));
    const maker = opt.maker?.toLowerCase().split(/\s+/)[0];
    const hit = (maker ? same.find((r) => r.manufacturer.toLowerCase().startsWith(maker)) : null) ?? same[0];
    if (!hit) return { error: `${opt.mpn} is not in our catalogue and no distributor lists it.` };
    if (hit.partId) partId = hit.partId;
    else {
      const added = await importMarketResult(opt.mpn, hit.key, user.id);
      if ("error" in added) return added;
      partId = added.partId;
    }
  }
  const r = await choosePart(revisionId, lineId, partId, null);
  if (r?.error) return { error: r.error };
  return { message: `${opt.mpn} for line ${choice.lineNo}` };
}
