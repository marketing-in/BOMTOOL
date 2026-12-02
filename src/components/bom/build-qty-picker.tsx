"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { setBuildQty } from "@/app/(app)/boms/actions";
import { qtyLabel } from "@/components/build/format";
import { cn } from "@/lib/utils";

/**
 * The BoM's one build quantity, changed from any step (Phase 62): the quantities priced side by side as buttons, and
 * a box for another number. Choosing one saves it as the BoM's build quantity, so the bare board, the components and
 * the estimate all show the same quantity and its prices — not a quantity that only this page knows.
 */
export function BuildQtyPicker({ revisionId, quantities, current, disabled, className }: { revisionId: string; quantities: number[]; current: number; disabled?: boolean; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const choose = (n: number) => {
    if (!Number.isInteger(n) || n < 1 || n === current) return;
    setBusy(n);
    start(async () => {
      const res = await setBuildQty(revisionId, n);
      setBusy(null);
      if (res?.error) {
        toast.error(res.error);
        return;
      }
      setOther("");
      toast.success(`Build quantity ${n.toLocaleString("en-IN")}: every step now prices at it`);
      // Without an old "?qty=" in the address, which would keep this page at the quantity it was opened with.
      router.replace(pathname);
      router.refresh();
    });
  };
  const chip = "num inline-flex h-10 items-center gap-1.5 rounded-md border px-3.5 text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";
  return (
    <div role="group" aria-label="Build quantity" className={cn("flex flex-wrap items-center gap-2", className)}>
      <span className="text-xs text-muted-foreground">Build quantity</span>
      {quantities.map((n) => (
        <button key={n} type="button" disabled={disabled || pending} aria-pressed={n === current} onClick={() => choose(n)} className={cn(chip, n === current ? "border-primary bg-primary font-semibold text-primary-foreground" : "bg-card hover:bg-part-soft")}>
          {busy === n ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          {qtyLabel(n)}
        </button>
      ))}
      {disabled ? null : (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            choose(Number(other));
          }}
        >
          <label htmlFor={`qty-other-${revisionId}`} className="sr-only">Another build quantity</label>
          <input id={`qty-other-${revisionId}`} type="number" min={1} inputMode="numeric" placeholder="Other" value={other} disabled={pending} onChange={(e) => setOther(e.target.value)} className="num h-10 w-24 rounded-md border bg-card px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          {other && Number(other) !== current ? (
            <button type="submit" disabled={pending} className={cn(chip, "bg-card hover:bg-part-soft")}>
              {pending && busy === Number(other) ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              Apply
            </button>
          ) : null}
        </form>
      )}
    </div>
  );
}
