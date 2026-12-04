/**
 * Expands a reference-designator string into individual designators.
 *   "C1-C4, C7"   → C1 C2 C3 C4 C7
 *   "R1-4"        → R1 R2 R3 R4
 *   "U1 U2;U3"    → U1 U2 U3
 * Unrecognised tokens are kept as-is so nothing is silently dropped.
 */
export function expandRefDes(input: string | null | undefined): string[] {
  if (!input) return [];
  const out: string[] = [];
  // A remark in brackets is about the designators, not one of them ("J7, J26 ( J26 IS REVERSE MOUNTED )"); "&" and
  // "and" join the last two of a list ("JP14, JP15 & JP16").
  const list = input.replace(/\([^)]*\)?|\[[^\]]*\]?/g, " ");
  for (const raw of list.split(/[,;&\s]+/)) {
    const token = raw.trim();
    // A lone dash sets a remark off ("Q1 - Additional"); "to" joins two names as "and" does ("J8 to J10": a cable's ends).
    if (!token || /^(?:and|to)$/i.test(token) || !/[A-Za-z0-9]/.test(token)) continue;
    const range = token.match(/^([A-Za-z_]+)(\d+)\s*[-–:]\s*(?:([A-Za-z_]+))?(\d+)$/);
    if (range) {
      const [, prefix, startStr, endPrefix, endStr] = range;
      const start = Number(startStr);
      const end = Number(endStr);
      if ((!endPrefix || endPrefix.toUpperCase() === prefix.toUpperCase()) && end >= start && end - start < 10000) {
        for (let i = start; i <= end; i++) out.push(`${prefix.toUpperCase()}${i}`);
        continue;
      }
    }
    out.push(token.toUpperCase());
  }
  return out;
}

export function countRefDes(input: string | null | undefined): number {
  return expandRefDes(input).length;
}

/**
 * Whether a token of the designator column names a place on the board. A designator has a number ("R12", "X1A") or
 * is a few letters ("BT", "LED"); a plain word of five letters or more ("WASHERS", "STANDOFF", "LABEL") is the
 * name of hardware somebody wrote where designators go — it is fitted by hand and printed nowhere on the board.
 */
export const isDesignator = (token: string): boolean => (/\d/.test(token) ? /^[A-Za-z]/.test(token) : token.replace(/[^A-Za-z]/g, "").length < 5);

/**
 * The designators of a cell that the board can carry: `expandRefDes` without the names of hardware. A designator
 * starts with a letter ("10MM" is a length). In a cell that carries a plain word of five letters or more — a remark
 * ("Q1 - Additional", "Refer Work Instruction") — the other words without a number belong to the remark too.
 */
export function boardRefs(input: string | null | undefined): string[] {
  const tokens = expandRefDes(input);
  const remark = tokens.some((t) => !/\d/.test(t) && t.replace(/[^A-Za-z]/g, "").length >= 5);
  return tokens.filter((t) => isDesignator(t) && (!remark || /\d/.test(t)));
}


/** Designators as ranges where they run on ("R1–R4, C2"), for lists a person reads. */
export function compressRefs(refs: string[]): string {
  const out: string[] = [];
  let run: { prefix: string; from: number; to: number } | null = null;
  const flush = () => {
    if (run) out.push(run.from === run.to ? `${run.prefix}${run.from}` : `${run.prefix}${run.from}–${run.prefix}${run.to}`);
    run = null;
  };
  for (const r of refs) {
    const m = r.match(/^([A-Za-z_]+)(\d+)$/);
    if (!m) {
      flush();
      out.push(r);
      continue;
    }
    const n = Number(m[2]);
    if (run && run.prefix === m[1] && n === run.to + 1) run.to = n;
    else {
      flush();
      run = { prefix: m[1], from: n, to: n };
    }
  }
  flush();
  return out.join(", ");
}
