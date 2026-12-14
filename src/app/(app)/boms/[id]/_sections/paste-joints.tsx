import { notFound } from "next/navigation";
import { getDisplayCurrency } from "@/lib/prefs";
import { getFeasibility } from "@/server/feasibility";
import { ASSEMBLY } from "@/data/assembly";
import { allowanceNote } from "@/lib/feasibility/paste";
import { PageHeader } from "@/components/data/page-header";
import { Figures } from "@/components/bom/figures";
import { JointsFold, PasteFold, SmtLineFold } from "@/components/feasibility/sections";
import { grams, n0 } from "@/components/feasibility/format";
import { pasteSum } from "@/components/feasibility/paste-sum";
import { moneyIn, qtyLabel } from "@/components/build/format";
import { PLACEMENT_TERMS, placedLevel, termCount } from "@/lib/board/placement-counts";

/**
 * Step 4, section 3 — what the line prints and solders on this board (Phase 54; these figures sat at the bottom of the
 * estimate before): the joints on one board and how each is inspected, the solder paste and solder for a board and
 * for the lot, and the SMT line station by station.
 *
 * The paste is named by its alloy with the density it was weighed at (Phase 85, fix workbook RC-12): a leaded job is
 * Sn63Pb37 here as on the route and the line sheet, and a cost worked out without a leaded price says so.
 *
 * What the figures rest on is said first when the placements miss BoM designators (Phase 87, P1·8): the joints and
 * pins are then of the placed parts only, and paste worked out from them gets an estimate for the rest as its own
 * figure in the issue — amber, or red when many are missing — so the jars are not ordered short.
 */
export default async function PasteJointsSection({ id, searchParams }: { id: string; searchParams: { qty?: string } }) {
  const want = Number(searchParams.qty);
  const [f, currency] = await Promise.all([getFeasibility(id, Number.isFinite(want) && want > 0 ? want : undefined), getDisplayCurrency()]);
  if (!f) notFound();
  const m = moneyIn(currency);
  const j = f.joints;
  const pasted = f.paste.sides.length > 0;
  const p = { f, m, id };
  // What the figures rest on (Phase 87, P1·8): the BoM designators the placements give. Short of all of them, the
  // joints and pins are of the placed ones only, and the paste worked out from them carries an allowance for the rest.
  const placed = f.placed && f.placed.notPlaced > 0 ? f.placed : null;
  const short = placed ? placedLevel(placed) : null;
  const partial = short ? (short === "red" ? "red" : "amber") : undefined;
  const fromParts = placed && f.unplaced.basis === "packages";
  // The lot's paste in figures that add up as shown (fix workbook D-30, finding 71): a board × the boards, the parts
  // not placed, the stencil allowance, the issue.
  const lot = pasteSum(f.pasteLot.printedG, f.pasteLot.allowanceG, f.pasteLot.unplacedG);
  const jars = `${f.pasteLot.jars} × ${ASSEMBLY.paste.jarG} g jar${f.pasteLot.jars === 1 ? "" : "s"}`;

  return (
    <>
      <PageHeader level={2} title="Paste & joints" />

      <Figures
        className={f.solderAlloy.priceNote && (pasted || j.tht.joints > 0) ? "mb-3" : "mb-6"}
        items={[
          placed && { label: PLACEMENT_TERMS.bomPlaced.label, value: `${n0(placed.placed)} of ${n0(placed.designators)}`, tone: partial, note: "joints & paste rest on these", title: PLACEMENT_TERMS.bomPlaced.means },
          { label: "Joints a board", value: n0(j.total), tone: partial, note: `${n0(j.smt.TOP.joints + j.smt.BOTTOM.joints)} SMT · ${n0(j.tht.joints)} through-hole${placed ? " · placed only" : ""}` },
          { label: "Pins a board", value: n0(f.pinCount), tone: partial, note: placed ? "placed only" : j.doubled.parts ? `${n0(j.doubled.parts)} parts counted ×${ASSEMBLY.pins.doubleFactor}` : undefined },
          {
            label: "Paste a board",
            value: pasted ? grams(f.paste.gramsPerBoard) : "—",
            tone: fromParts ? partial : undefined,
            note: pasted ? (fromParts ? "placed only" : `${f.solderAlloy.paste} · ${f.solderAlloy.pasteDensityGPerCm3.toFixed(2)} g/cm³`) : "no surface-mount parts",
            title: pasted ? `Weighed as ${f.solderAlloy.paste} paste, ${f.solderAlloy.pasteDensityGPerCm3.toFixed(2)} g/cm³ wet, for the ${termCount("smt", j.placements)}${placed && f.unplaced.basis === "measured" ? "; measured off the board, so every aperture is in it" : ""}.` : undefined,
          },
          pasted && { label: `On ${qtyLabel(f.qty)}`, value: lot.printed, note: "a board × the boards" },
          pasted && !!lot.unplaced && { label: "Not placed", value: `+${lot.unplaced}`, tone: partial, note: `estimate, ${n0(f.unplaced.designators)} designators`, title: "Paste for the BoM designators no placement gives: the placed ones' average for each. An estimate until they are placed." },
          pasted && { label: "Stencil allowance", value: lot.allowance, note: allowanceNote(f.pasteLot), title: "Paste no board carries: the bead left on each stencil and what the wipes take. Scrapped, so it does not shrink with the lot." },
          pasted && { label: "To issue", value: lot.issue, tone: lot.unplaced ? partial : undefined, note: lot.unplaced ? `${jars} · incl. estimate` : jars },
        ]}
      />
      {/* No price of this job's alloy on file: the cost of its paste and bar is at another alloy's rate, and says so. */}
      {f.solderAlloy.priceNote && (pasted || j.tht.joints > 0) ? <p className="mb-6 text-xs text-muted-foreground">{f.solderAlloy.priceNote}</p> : null}

      <div className="space-y-2">
        <JointsFold {...p} />
        <PasteFold {...p} />
        <SmtLineFold {...p} />
      </div>
    </>
  );
}
