import { ScanSearch } from "lucide-react";
import { matchKind, type Basis, type RefResult } from "@/lib/board/footprint-match";
import { ACCOUNTED, READ, STATUS } from "@/components/bom/footprint-status";
import { cn } from "@/lib/utils";

/**
 * What a match is called for one designator when the board's own word is not given: step 3's rule (matchKind) applied
 * to this designator alone. "Match" only where it compared its BoM line's own package with the board (a footprint
 * name, or the land under the part); "Accounted for" where it rests on something else — the matched catalogue part's
 * package, the pads against the line's words, the file's pin count, a person's mark.
 */
export function refMatchLabel(r: Pick<RefResult, "how" | "bomPkg">): string {
  const own = !!r.bomPkg?.trim();
  const basis: Basis = {
    ownBom: false,
    packages: own,
    values: false,
    byName: r.how === "name" ? 1 : 0,
    byPads: r.how === "pads" ? 1 : 0,
    byFile: r.how === "file" ? 1 : 0,
    byHand: r.how === "hand" ? 1 : 0,
    ownPkg: own && (r.how === "name" || r.how === "pads") ? 1 : 0,
    other: { part: 0, pads: 0, file: 0, hand: 0 },
  };
  return matchKind({ basis }) === "accounted" ? ACCOUNTED.label : STATUS.match.label;
}

/**
 * What the footprint check found for one designator: its result, the BoM line and MPN, the BoM's package (and value) against the
 * board's footprint (and value), and why. The inside of the card on the board (2D film and 3D); the caller gives the box.
 *
 * `matchLabel`: what a match is called on this board (step 3's word for the whole board: "Accounted for", "Read from
 * the board"); without it the designator's own (refMatchLabel). `plain`: nothing was checked (the BoM was read off this
 * board) — a part that was read says so, with no pass mark.
 */
export function RefCard({ r, bottom, matchLabel, plain = false }: { r: RefResult; bottom?: boolean; matchLabel?: string; plain?: boolean }) {
  if (plain && r.status === "match")
    return (
      <>
        <div className="flex items-baseline justify-between gap-2">
          <span className="num text-sm font-semibold">{r.ref}</span>
          <span className={cn("inline-flex items-center gap-1 font-medium", READ.text)}>
            <ScanSearch className="size-3.5" aria-hidden />
            {matchLabel ?? READ.label}
          </span>
        </div>
        <p className="num mt-1.5 truncate">{r.footprint ?? r.bomPkg ?? "—"}</p>
        {bottom ? <p className="mt-1 text-muted-foreground">Bottom side</p> : null}
      </>
    );
  const S = STATUS[r.status];
  // The BoM's own package cell; where it is empty, the package of the catalogue part its line was matched to, said as such.
  const own = r.bomPkg?.trim() ? r.bomPkg : null;
  return (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <span className="num text-sm font-semibold">{r.ref}</span>
        <span className={cn("inline-flex items-center gap-1 font-medium", S.text)}>
          <S.icon className="size-3.5" aria-hidden />
          {r.status === "match" ? (matchLabel ?? refMatchLabel(r)) : S.label}
        </span>
      </div>
      {r.mpn ? (
        <div className="num mt-1 truncate">
          {r.lineNo ? <span className="text-muted-foreground">L{r.lineNo} </span> : null}
          {r.mpn}
        </div>
      ) : null}
      <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
        <dt className="text-muted-foreground">BoM</dt>
        <dd className="num truncate">
          {own ?? (r.partPkg ? <><span className="text-muted-foreground">catalogue part: </span>{r.partPkg}</> : "—")}
          {r.values ? ` · ${r.values.bom}` : ""}
        </dd>
        <dt className="text-muted-foreground">Board</dt>
        <dd className="num truncate">{r.footprint ?? "—"}{r.values ? ` · ${r.values.board}` : ""}</dd>
      </dl>
      {r.status !== "match" ? <p className="mt-1.5 text-muted-foreground">{r.why}</p> : null}
      {r.waived ? <p className="mt-1 font-medium text-risk-green">Not a problem{/^not a problem\.?$/i.test(r.waived.trim()) ? "" : ` · ${r.waived}`}</p> : null}
      {bottom ? <p className="mt-1 text-muted-foreground">Bottom side</p> : null}
    </>
  );
}
