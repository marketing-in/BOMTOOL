import { notFound } from "next/navigation";
import { getDisplayCurrency } from "@/lib/prefs";
import { getFeasibility } from "@/server/feasibility";
import { ASSEMBLY } from "@/data/assembly";
import { allowanceNote } from "@/lib/feasibility/paste";
import { PageHeader } from "@/components/data/page-header";
import { Figures } from "@/components/bom/figures";
import { JointsFold, PasteFold, SmtLineFold } from "@/components/feasibility/sections";
import { grams, n0 } from "@/components/feasibility/format";
import { moneyIn, qtyLabel } from "@/components/build/format";

/**
 * Step 4, section 3 — what the line prints and solders on this board (Phase 54; these figures sat at the bottom of the
 * estimate before): the joints on one board and how each is inspected, the solder paste and solder for a board and
 * for the lot, and the SMT line station by station.
 *
 * The paste is named by its alloy with the density it was weighed at (Phase 85, fix workbook RC-12): a leaded job is
 * Sn63Pb37 here as on the route and the line sheet, and a cost worked out without a leaded price says so.
 */
export default async function PasteJointsSection({ id, searchParams }: { id: string; searchParams: { qty?: string } }) {
  const want = Number(searchParams.qty);
  const [f, currency] = await Promise.all([getFeasibility(id, Number.isFinite(want) && want > 0 ? want : undefined), getDisplayCurrency()]);
  if (!f) notFound();
  const m = moneyIn(currency);
  const j = f.joints;
  const pasted = f.paste.sides.length > 0;
  const p = { f, m, id };

  return (
    <>
      <PageHeader level={2} title="Paste & joints" />

      <Figures
        className={f.solderAlloy.priceNote && (pasted || j.tht.joints > 0) ? "mb-3" : "mb-6"}
        items={[
          { label: "Joints a board", value: n0(j.total), note: `${n0(j.smt.TOP.joints + j.smt.BOTTOM.joints)} SMT · ${n0(j.tht.joints)} through-hole` },
          { label: "Pins a board", value: n0(f.pinCount), note: j.doubled.parts ? `${n0(j.doubled.parts)} parts counted ×${ASSEMBLY.pins.doubleFactor}` : undefined },
          { label: "Paste a board", value: pasted ? grams(f.paste.gramsPerBoard) : "—", note: pasted ? `${f.solderAlloy.paste} · ${f.solderAlloy.pasteDensityGPerCm3.toFixed(2)} g/cm³` : "no surface-mount parts", title: pasted ? `Weighed as ${f.solderAlloy.paste} paste, ${f.solderAlloy.pasteDensityGPerCm3.toFixed(2)} g/cm³ wet.` : undefined },
          // The lot's paste in figures that add up (fix workbook D-30): a board × the boards, the stencil allowance, the issue.
          pasted && { label: `On ${qtyLabel(f.qty)}`, value: grams(f.pasteLot.printedG), note: "a board × the boards" },
          pasted && { label: "Stencil allowance", value: grams(f.pasteLot.allowanceG), note: allowanceNote(f.pasteLot), title: "Paste no board carries: the bead left on each stencil and what the wipes take. Scrapped, so it does not shrink with the lot." },
          pasted && { label: "To issue", value: grams(f.pasteLot.issueG), note: `${f.pasteLot.jars} × ${ASSEMBLY.paste.jarG} g jar${f.pasteLot.jars === 1 ? "" : "s"}` },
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
