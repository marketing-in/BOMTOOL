/**
 * Every place the customer's product disagrees with itself, in one list: the BoM against the board (footprints,
 * designators, values — a wrong value is a stop, like a wrong footprint), the BoM's own quantities against its designators, its part numbers against its descriptions,
 * and designators claimed twice. Each group says how serious it is and what to ask. Pure.
 */
import { boardRefs } from "@/lib/refdes";
import { readIssue } from "./issues";
import { callKey, markKey, type FootprintMatch, type RefResult } from "@/lib/board/footprint-match";
import { PLACEMENT_KIND_LABEL } from "@/lib/board/placement-class";

export type Level = "green" | "amber" | "red";
export type MismatchKey = "board" | "footprint" | "not-on-board" | "not-read" | "not-in-bom" | "value" | "part" | "check" | "qty" | "conflict" | "mpn" | "refdes" | "duplicate";

/**
 * One mismatch. `key`: where a reviewer's "not a problem" is stored — the Validation page's own flag key
 * (src/lib/validation/checks.ts), so a call made on either page holds on both. `at`: the designator has a place on the
 * board to show. `waived`: why it is not a problem (set on the items of `Mismatches.waived`).
 */
export type MismatchItem = { ref: string | null; lineNo: number | null; mpn: string | null; detail: string; key?: string | null; at?: boolean; waived?: string };
export type MismatchGroup = { key: MismatchKey; title: string; level: Level; ask: string; items: MismatchItem[] };
export type Mismatches = {
  level: Level;
  hasBoard: boolean;
  total: number;
  groups: MismatchGroup[];
  summary: string;
  /** Marked not a problem: listed apart, not counted. */
  waived: (MismatchItem & { group: string })[];
  /** The BoM was read off this board (no BoM supplied): finding no mismatch with the board proves nothing. */
  ownBom?: boolean;
};

export type MismatchLineIn = { lineNo: number; refDes: string | null; qtyPerBoard: number; mpn: string | null; dnp: boolean; issues: string[] };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

const GROUPS: Record<MismatchKey, { title: string; level: Level; ask: string; count: (n: number) => string }> = {
  board: {
    title: "Not on the Gerbers",
    level: "red",
    ask: "These placements have no board, or no copper pad, under them in the Gerbers. Check that the Gerbers and the pick-and-place file are this board's — same board, same revision, same origin — before anything is bought or built.",
    count: (n) => `${plural(n, "placement")} not on the Gerbers`,
  },
  footprint: { title: "Wrong footprint on the board", level: "red", ask: "Ask the customer whether the BoM package or the board's land pattern is right before buying.", count: (n) => `${plural(n, "footprint")} ${n === 1 ? "differs" : "differ"}` },
  "not-on-board": { title: "In the BoM, not on the board", level: "red", ask: "The pick-and-place file has no placement for it: the part has nowhere to go. Ask for the missing placement or a corrected BoM.", count: (n) => `${plural(n, "designator")} not on the board` },
  // With Gerbers alone the board's places are read off its silkscreen: a designator the reader could not tie to a
  // land is the reader's miss (lettering far from its part, a land read in pieces, a line whose words fit no land
  // near it) — almost always the part is on the board. Only a pick-and-place file can say a designator has no place.
  "not-read": {
    title: "In the BoM, not found on the silkscreen",
    level: "amber",
    ask: "Read from the Gerbers alone: the silkscreen reader could not tie these designators to a land. That is the reader's miss, not proof the part has nowhere to go — look for each on the board drawing, or add the pick-and-place file to settle it.",
    count: (n) => `${plural(n, "designator")} not found on the silkscreen`,
  },
  "not-in-bom": {
    title: "On the board, not in the BoM",
    level: "red",
    ask: "A part the board places that no BoM line lists: there is nothing to buy or load for it. Ask whether it is fitted (add its line) or do-not-populate. Fiducials and test points are not listed here: they need no line.",
    count: (n) => `${plural(n, "part")} on the board not in the BoM`,
  },
  value: {
    title: "Value differs between BoM and board",
    level: "red",
    ask: "The BoM and the board files give this designator different values: a different part. Either side can be the wrong one. Ask the customer which is right before buying or placing.",
    count: (n) => `${plural(n, "value")} ${n === 1 ? "differs" : "differ"}`,
  },
  part: { title: "Part name differs from the board", level: "amber", ask: "The board files name another part under this designator. CAD libraries often carry generic names, so confirm the BoM's part is the one meant.", count: (n) => `${plural(n, "part name")} ${n === 1 ? "differs" : "differ"}` },
  check: {
    title: "Footprint to confirm by eye",
    level: "amber",
    ask: "The BoM names no package or one we cannot compare, the footprint is named for another kind of part, or a catalogue match not yet confirmed has another package. Look at the pad on the board drawing and confirm the part fits.",
    count: (n) => `${plural(n, "footprint")} to confirm by eye`,
  },
  qty: {
    title: "Quantity does not match designators",
    level: "amber",
    ask: "The line's quantity and its designator count disagree, or its designators can be read two ways (\"J3 to J5\": one cable between J3 and J5, or J3, J4 and J5). Ask which is right — test points and other marks included: they are not bought, but the BoM still contradicts itself.",
    count: (n) => `${plural(n, "quantity", "quantities")} ${n === 1 ? "does" : "do"} not match the designators`,
  },
  conflict: {
    title: "Two part numbers on one line",
    level: "red",
    ask: "The line's part-number columns, or its description, name two parts of one maker — more than a packing ending apart — or the part-number cell and the maker column name two makers. One of them would be bought silently: ask the customer which is meant.",
    count: (n) => `${plural(n, "line")} ${n === 1 ? "names" : "name"} two part numbers or makers`,
  },
  mpn: { title: "Part number disagrees with its description", level: "red", ask: "What gets bought is not what the designer described (another value, rating or package, or no maker part number at all). Settle it before the order goes out.", count: (n) => `${plural(n, "part number")} ${n === 1 ? "disagrees" : "disagree"} with the description` },
  refdes: { title: "Designator claimed twice", level: "red", ask: "One position has two parts. Ask which line it belongs to.", count: (n) => `${plural(n, "designator")} claimed twice` },
  duplicate: { title: "Same part number on several lines", level: "amber", ask: "Probably fine, but merging the lines avoids double kitting.", count: (n) => `${plural(n, "part number")} on several lines` },
};

/** The package a designator's line stands for, with whose it is: the BoM's own, or the matched catalogue part's. */
const linePkg = (r: Pick<RefResult, "bomPkg" | "partPkg">, none: string) => (r.bomPkg ? `BoM ${r.bomPkg}` : r.partPkg ? `matched part ${r.partPkg}` : `BoM ${none}`);

const ORDER: MismatchKey[] = ["board", "footprint", "value", "not-on-board", "not-in-bom", "conflict", "mpn", "refdes", "qty", "part", "check", "not-read", "duplicate"];
const RED_MPN = new Set(["MPN_VALUE_MISMATCH", "MPN_VOLTAGE_LOW", "MPN_SIZE_MISMATCH"]);

export function findMismatches(match: FootprintMatch, lines: MismatchLineIn[], accepted: Map<string, string | null> = new Map()): Mismatches {
  const items = new Map<MismatchKey, MismatchItem[]>();
  const levels = new Map<MismatchKey, Level>();
  const waived: (MismatchItem & { group: string })[] = [];
  const add = (k: MismatchKey, it: MismatchItem, level?: Level) => {
    // A reviewer said it is not a problem: listed apart, once per group it would have been in.
    const why = it.waived ?? (it.key && accepted.has(it.key) ? accepted.get(it.key) || "Not a problem" : null);
    if (why) {
      waived.push({ ...it, waived: why, group: GROUPS[k].title });
      return;
    }
    items.set(k, [...(items.get(k) ?? []), it]);
    if (level === "red" || (level && !levels.has(k))) levels.set(k, level);
  };

  // ── The BoM against the board. A designator wrong in more than one way is listed under each (footprint and value).
  for (const r of match.refs) {
    const it: MismatchItem = { ref: r.ref, lineNo: r.lineNo, mpn: r.mpn, detail: r.why, key: callKey(r), at: r.x !== null && r.y !== null, ...(r.waived ? { waived: r.waived } : {}) };
    if (r.notes?.length) {
      const into = new Map<MismatchKey, { details: string[]; level: Level }>();
      for (const note of r.notes) {
        // A wrong value is red; a milli/mega slip to confirm sits in the same group, amber. A catalogue package that
        // disagrees on an unconfirmed match is a footprint to confirm, not a wrong footprint.
        const k: MismatchKey =
          note.on === "board" ? "board" : note.on === "value" ? "value" : note.on === "part" ? "part" : (note.on === "footprint" || note.on === "copper" || note.on === "catalogue") && note.level === "mismatch" ? "footprint" : "check";
        const level: Level = note.level === "mismatch" ? "red" : "amber";
        const got = into.get(k);
        into.set(k, { details: [...(got?.details ?? []), note.detail], level: got?.level === "red" ? "red" : level });
      }
      for (const [k, { details, level }] of into) add(k, { ...it, detail: details.join("; ") }, level);
    } else if (r.status === "mismatch") add("footprint", { ...it, detail: `${linePkg(r, "—")} · board ${r.footprint ?? "—"}` });
    else if (r.status === "not-on-board") add(r.unread ? "not-read" : "not-on-board", it);
    else if (r.status === "not-in-bom") add("not-in-bom", { ...it, detail: `${r.footprint ?? "no footprint"} on the ${r.side === "BOTTOM" ? "bottom" : "top"}` });
    else if (r.status === "check") add("check", { ...it, detail: `${linePkg(r, "names no package")} · board ${r.footprint ?? "—"}` });
  }
  // A fiducial or a test point the Gerbers do not have where the placement list puts it: no part is at stake, so it
  // is to check, not a stop — but it is a finding about the files, and is listed with the placements that miss.
  for (const x of match.marks ?? []) {
    if (!x.note || x.printed || !(x.kind === "fiducial" || x.kind === "test-point")) continue;
    add("board", { ref: x.ref, lineNo: null, mpn: null, detail: `${PLACEMENT_KIND_LABEL[x.kind].one}: ${x.note}`, key: markKey(x), at: x.x !== null && x.y !== null, ...(x.waived ? { waived: x.waived } : {}) }, "amber");
  }

  // ── The BoM against itself
  const owner = new Map<string, { lineNo: number; dnp: boolean }>();
  for (const l of lines) {
    for (const stored of l.issues) {
      const { code, detail, info } = readIssue(stored);
      const base = { ref: null, lineNo: l.lineNo, mpn: l.mpn, key: `part:${l.lineNo}-${code}` };
      if (code === "QTY_REFDES_MISMATCH" || code === "MISSING_QTY" || code === "REFDES_TO_RANGE") {
        // The line's own words when it has them: the quantity as the BoM writes it ("0.05"), or both readings of "to".
        const refs = boardRefs(l.refDes).length;
        add("qty", { ...base, detail: code === "MISSING_QTY" ? "no quantity and no designators" : (detail ?? `quantity ${l.qtyPerBoard} · ${plural(refs, "designator")}`) }, code === "MISSING_QTY" ? "red" : "amber");
      } else if (code === "MPN_CONFLICT" || code === "MAKER_CONFLICT") add("conflict", { ...base, detail: detail ?? info?.help ?? code }, code === "MPN_CONFLICT" ? "red" : "amber");
      else if (code.startsWith("MPN_") || code === "PACKAGE_CONFLICT" || code === "GENERIC_MPN") add("mpn", { ...base, detail: detail ?? info?.help ?? code }, RED_MPN.has(code) || code === "PACKAGE_CONFLICT" ? "red" : "amber");
      else if (code === "DUPLICATE_MPN") add("duplicate", { ...base, detail: `${l.mpn ?? "this part"} is on another line too` });
    }
    // The designators the board can carry: a remark in the cell ("R20 - Extra") is not one, and two lines that
    // carry the same remark do not claim the same place.
    for (const ref of boardRefs(l.refDes)) {
      const prev = owner.get(ref);
      if (!prev) owner.set(ref, { lineNo: l.lineNo, dnp: l.dnp });
      else if (prev.lineNo !== l.lineNo) {
        const oneFitted = prev.dnp !== l.dnp;
        add("refdes", { ref, lineNo: l.lineNo, mpn: l.mpn, key: `refdes:${ref}`, detail: oneFitted ? `fitted on one line and do-not-populate on line ${prev.lineNo}` : `also on line ${prev.lineNo}` }, oneFitted ? "amber" : "red");
      }
    }
  }

  const groups: MismatchGroup[] = ORDER.filter((k) => items.get(k)?.length).map((k) => ({
    key: k,
    title: GROUPS[k].title,
    ask: GROUPS[k].ask,
    level: k === "qty" || k === "mpn" || k === "conflict" || k === "refdes" || k === "value" || k === "board" ? (levels.get(k) ?? GROUPS[k].level) : GROUPS[k].level,
    items: items.get(k)!,
  }));
  const total = groups.reduce((s, g) => s + g.items.length, 0);
  const level: Level = groups.some((g) => g.level === "red") ? "red" : groups.length ? "amber" : "green";
  const ownBom = !!match.basis?.ownBom;
  const summary = !total
    ? ownBom
      ? "Read from the board; no BoM supplied to check against. Nothing in the board's own parts list disagrees with itself."
      : match.hasBoard
        ? "No mismatches: the BoM agrees with the board and with itself."
        : "The BoM agrees with itself. Add Gerbers or a pick-and-place file to check it against the board."
    : `${plural(total, "mismatch", "mismatches")} in ${plural(groups.length, "group")}: ${groups.map((g) => GROUPS[g.key].count(g.items.length)).join(" · ")}.`;
  return { level, hasBoard: match.hasBoard, total, groups, summary: waived.length && total ? `${summary.replace(/\.$/, "")} · ${waived.length.toLocaleString("en-IN")} marked not a problem.` : waived.length ? `${summary.replace(/\.$/, "")} — ${waived.length.toLocaleString("en-IN")} marked not a problem.` : summary, waived, ...(ownBom ? { ownBom } : {}) };
}

/** The strip's one-line note for the step. */
export function mismatchNote(m: Pick<Mismatches, "total" | "level" | "hasBoard"> & Partial<Pick<Mismatches, "ownBom">>): string {
  if (!m.total) return m.ownBom ? "Read from the board; no BoM to check against" : m.hasBoard ? "No mismatches" : "BoM consistent; no board to check yet";
  return `${plural(m.total, "mismatch", "mismatches")} to settle`;
}
