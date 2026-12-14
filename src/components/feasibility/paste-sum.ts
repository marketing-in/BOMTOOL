/**
 * The paste for a lot as an equation — printed on the boards + stencil allowance = to issue — with its figures rounded
 * once, to one precision, so they add up as shown (review finding 71). Rounded each on its own they did not:
 * "9.66 g + 300 g = 310 g". Two decimals while either part is under 10 g, else whole grams; the issue shown is the sum
 * of the parts shown, within one unit of that precision of the issue worked out.
 *
 * `unplacedG`: paste for the BoM designators no placement gives (Phase 87, P1·8), a third part of the sum when there
 * is any — `unplaced` is then set.
 */
export function pasteSum(printedG: number, allowanceG: number, unplacedG = 0): { printed: string; allowance: string; issue: string; unplaced?: string } {
  const d = [printedG, allowanceG, unplacedG].some((g) => g > 0 && g < 10) ? 2 : 0;
  const f = 10 ** d;
  const round = (g: number) => Math.round(g * f) / f;
  const p = round(printedG);
  const a = round(allowanceG);
  const u = unplacedG > 0 ? round(unplacedG) : 0;
  const say = (g: number) => `${g.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })} g`;
  return { printed: say(p), allowance: say(a), issue: say(round(p + u + a)), ...(unplacedG > 0 ? { unplaced: say(u) } : {}) };
}
