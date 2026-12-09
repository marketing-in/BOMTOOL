import Link from "next/link";
import { Ban } from "lucide-react";
import { BLOCK_KINDS } from "@/knowledge/process-class";
import type { BlockFlag, BlockedLot } from "@/lib/bom/job-spec";
import { cn } from "@/lib/utils";

/**
 * A batch of a part that must not be used (Phase 85, fix workbook D-28): the designators, the code it is told by and
 * the customer's note, in red. `held`: lots in our stores that carry the blocked date or lot code.
 *
 * A block is on a part: a line that carries the part without being named is flagged too, and says so. What can no
 * longer be checked is said in amber — a place that now carries another part than the block was written for, and a
 * designator the block names that has left the BoM.
 */

function Code({ b }: { b: Pick<BlockedLot, "kind" | "code"> }) {
  return (
    <span className="rounded-md border border-risk-red/40 bg-card px-2 py-0.5 text-xs font-medium whitespace-nowrap">
      {BLOCK_KINDS[b.kind].label} <span className="num">{b.code}</span>
    </span>
  );
}

/** "same part as the blocked batch on U3, U4": a line the block reaches by its part, not by name. */
const samePartText = (f: BlockFlag) => (f.block.designators.length ? `same part as the blocked batch on ${f.block.designators.join(", ")}` : "every place this part is used");

/** A place the block names that now carries another part number: the flag stays, and a person checks it. */
function WrittenFor({ f, now }: { f: BlockFlag; now?: string | null }) {
  if (!f.writtenFor) return null;
  return <span className="text-xs font-medium text-risk-amber">written for {f.writtenFor}; this place now carries {now ?? "no part number"} — check it still applies</span>;
}

/** Every blocked lot of the BoM, above the list of lines: one row for each line it concerns, linked to that line. */
export function BlockedBanner({ rows, orphans, hrefOf, editHref }: { rows: { lineId: string; mpn: string | null; flag: BlockFlag }[]; orphans: BlockedLot[]; hrefOf: (lineId: string) => string; editHref: string }) {
  if (!rows.length && !orphans.length) return null;
  const byEye = [...rows.map((r) => r.flag.block), ...orphans].some((b) => !BLOCK_KINDS[b.kind].onLabel);
  // One batch can concern several lines: count batches, not rows.
  const batches = new Set(rows.map((r) => r.flag.block.id)).size;
  // Designators a block names that left the BoM, once a block.
  const gone = [...new Map(rows.filter((r) => r.flag.missing?.length).map((r) => [r.flag.block.id, r.flag])).values()];
  return (
    <section role="alert" aria-label="Blocked lots" className={cn("mb-4 rounded-xl border px-4 py-3", rows.length ? "border-risk-red/30 bg-risk-red-soft" : "border-risk-amber/40 bg-risk-amber-soft")}>
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Ban className={cn("size-4 shrink-0", rows.length ? "text-risk-red" : "text-risk-amber")} aria-hidden />
        {rows.length ? `${batches === 1 ? "A batch" : `${batches} batches`} must not be used` : "A blocked lot no line carries"}
      </h3>
      <ul className="mt-2 space-y-1.5 text-sm">
        {rows.map((r) => (
          <li key={`${r.lineId}:${r.flag.block.id}`} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Link href={hrefOf(r.lineId)} className="num font-semibold underline decoration-risk-red/40 underline-offset-2 hover:decoration-risk-red">{r.flag.designators.join(", ")}</Link>
            {/* The part the block was written against; the line's own when the block has none. */}
            <span className="num text-muted-foreground">{r.flag.block.mpn ?? r.mpn ?? "no part number"}</span>
            <Code b={r.flag.block} />
            {r.flag.block.reason ? <span>{r.flag.block.reason}</span> : null}
            {r.flag.by === "part" ? <span className="text-xs text-muted-foreground">{samePartText(r.flag)}</span> : null}
            <WrittenFor f={r.flag} now={r.mpn} />
          </li>
        ))}
        {gone.map((f) => (
          <li key={`gone:${f.block.id}`} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="num font-semibold">{f.missing!.join(", ")}</span>
            <span className="num text-muted-foreground">{f.block.mpn ?? "no part number"}</span>
            <Code b={f.block} />
            <span className="text-xs font-medium text-risk-amber">not on this BoM any more — check it still applies</span>
          </li>
        ))}
        {orphans.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="num font-semibold">{b.designators.join(", ") || "—"}</span>
            <span className="num text-muted-foreground">{b.mpn ?? "no part number"}</span>
            <Code b={b} />
            <span className="text-xs font-medium text-risk-amber">not on this BoM any more — check it still applies</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        Check every reel, tube and tray of these parts before kitting.{byEye ? " A top marking is on the part, not on the label: stores cannot tell it from their records." : ""}{" "}
        <Link href={editHref} className="underline decoration-border hover:text-foreground">Edit on step 1</Link>
      </p>
    </section>
  );
}

type HeldLot = { where: string; code: string; qty: number; /** Pieces of the lot set aside for work orders, beside the free `qty`. */ reserved?: number };

const lotWords = (h: HeldLot) => `${h.where} (${h.qty.toLocaleString("en-IN")} pcs, ${h.code}${h.reserved ? `; ${h.reserved.toLocaleString("en-IN")} more set aside for work orders` : ""})`;

/**
 * The blocked lots of one line, on its own page, with the lots in our stores that carry a blocked code. `held`:
 * lots the block holds — out of the stock above and of the quote's plan. `unsure`: lots of the part this place
 * carries now that have a code blocked for the part it carried before — not held, said in amber for a person to check.
 */
export function BlockedNote({ flags, held, unsure, mpn }: { flags: BlockFlag[]; held?: HeldLot[]; unsure?: (HeldLot & { writtenFor: string | null })[]; /** The part this line carries now. */ mpn?: string | null }) {
  if (!flags.length) return null;
  const byEye = flags.some((f) => !BLOCK_KINDS[f.block.kind].onLabel);
  return (
    <section role="alert" aria-label="Blocked lot" className="rounded-xl border border-risk-red/30 bg-risk-red-soft px-4 py-3 text-sm">
      <h3 className="flex items-center gap-2 font-semibold">
        <Ban className="size-4 shrink-0 text-risk-red" aria-hidden /> Blocked lot — do not use
      </h3>
      <ul className="mt-2 space-y-1.5">
        {flags.map((f) => (
          <li key={f.block.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="num font-semibold">{f.designators.join(", ")}</span>
            <Code b={f.block} />
            {f.block.reason ? <span>{f.block.reason}</span> : null}
            {f.by === "part" ? <span className="text-xs text-muted-foreground">{samePartText(f)}</span> : null}
            <WrittenFor f={f} now={mpn} />
            {f.missing?.length ? <span className="text-xs font-medium text-risk-amber">{f.missing.join(", ")} not on this BoM any more — check it still applies</span> : null}
          </li>
        ))}
      </ul>
      {held?.length ? (
        <p className="mt-2 font-medium text-risk-red">
          In our stores with this code: {held.map(lotWords).join("; ")}. Not counted as stock for this BoM, and not issued to its work orders.
        </p>
      ) : held && !unsure?.length ? (
        <p className="mt-2 text-xs text-muted-foreground">No lot in our stores is recorded with a blocked date or lot code.{byEye ? " A top marking is not in the stores' records: look at the parts." : ""}</p>
      ) : null}
      {unsure?.length ? (
        <p className="mt-2 font-medium text-risk-amber">
          Not held — the block was written for {[...new Set(unsure.map((u) => u.writtenFor ?? "another part"))].join(", ")}: {unsure.map(lotWords).join("; ")}. Check before use.
        </p>
      ) : null}
    </section>
  );
}
