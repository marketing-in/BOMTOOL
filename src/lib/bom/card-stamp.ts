/**
 * The stamp a BoM card's kept progress is held under (Phase 85, D-35; src/server/card-progress.ts). Pure.
 *
 * Each part is a hash of one kind of input; the stamp is all of them in a fixed order. Two stamps are equal only when
 * every input is: the code's version, the revision's own words, its lines, its placements, the "not a problem" calls,
 * the draft choices and the board. A kept answer is shown only under an equal stamp, so it is never an old answer.
 */
export type StampParts = { code: string; revision: string; lines: string; placements: string; calls: string; quotes: string; board: string };

const ORDER: (keyof StampParts)[] = ["code", "revision", "lines", "placements", "calls", "quotes", "board"];

export function stampOf(parts: StampParts): string {
  // A part may be empty (a BoM with no board has no placements): its place is kept, so an empty lines hash and an
  // empty placements hash never swap.
  return ORDER.map((k) => `${k}=${parts[k]}`).join(";");
}

/** Which inputs differ between two stamps — for the log line that says why a card was worked out again. */
export function stampDiff(a: string, b: string): string[] {
  const read = (s: string) => new Map(s.split(";").map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)] as const));
  const [x, y] = [read(a), read(b)];
  return ORDER.filter((k) => x.get(k) !== y.get(k));
}
