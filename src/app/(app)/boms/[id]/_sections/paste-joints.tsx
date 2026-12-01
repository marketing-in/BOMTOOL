import { notFound } from "next/navigation";
import { getDisplayCurrency } from "@/lib/prefs";
import { getFeasibility } from "@/server/feasibility";
import { ASSEMBLY } from "@/data/assembly";
import { PageHeader } from "@/components/data/page-header";
import { Figures } from "@/components/bom/figures";
import { JointsFold, PasteFold, SmtLineFold } from "@/components/feasibility/sections";
import { grams, n0 } from "@/components/feasibility/format";
import { moneyIn, qtyLabel } from "@/components/build/format";

/**
 * Step 4, section 3 — what the line prints and solders on this board (Phase 54; these figures sat at the bottom of the
 * estimate before): the joints on one board and how each is inspected, the solder paste and solder for a board and
 * for the lot, and the SMT line station by station.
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
        className="mb-6"
        items={[
          { label: "Joints a board", value: n0(j.total), note: `${n0(j.smt.TOP.joints + j.smt.BOTTOM.joints)} SMT · ${n0(j.tht.joints)} through-hole` },
          { label: "Pins a board", value: n0(f.pinCount), note: j.doubled.parts ? `${n0(j.doubled.parts)} parts counted ×${ASSEMBLY.pins.doubleFactor}` : undefined },
          { label: "Paste a board", value: pasted ? grams(f.paste.gramsPerBoard) : "—", note: pasted ? undefined : "no surface-mount parts" },
          { label: `Paste for ${qtyLabel(f.qty)}`, value: pasted ? grams(f.pasteLot.issueG) : "—", note: pasted ? `${f.pasteLot.jars} × ${ASSEMBLY.paste.jarG} g jar${f.pasteLot.jars === 1 ? "" : "s"}` : undefined },
        ]}
      />

      <div className="space-y-2">
        <JointsFold {...p} />
        <PasteFold {...p} />
        <SmtLineFold {...p} />
      </div>
    </>
  );
}
