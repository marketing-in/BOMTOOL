"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteManyBoms } from "@/app/(app)/boms/delete-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Row = { id: string; name: string; revision: string; customer: string; hasBoard: boolean };

/**
 * The overall delete of the BoM list (Phase 64): tick the BoMs — or all of them — and delete them, or only their
 * Gerbers. Typed "DELETE" to confirm. BoMs that work orders build are skipped and named.
 */
export function BomBulkDelete({ rows }: { rows: Row[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [what, setWhat] = useState<"boms" | "gerbers">("boms");
  const [typed, setTyped] = useState("");
  const [pending, start] = useTransition();
  const pool = useMemo(() => (what === "gerbers" ? rows.filter((r) => r.hasBoard) : rows), [rows, what]);
  const picked = pool.filter((r) => chosen.has(r.id));
  const all = pool.length > 0 && picked.length === pool.length;
  const toggle = (id: string) => setChosen((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const reset = () => {
    setChosen(new Set());
    setTyped("");
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-10 gap-1.5">
          <Trash2 className="size-4 text-destructive" aria-hidden /> Delete…
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Delete BoMs or Gerbers</DialogTitle>
          <DialogDescription>Choose what to delete and which BoMs. This cannot be undone.</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label="What to delete" className="grid grid-cols-2 gap-2">
          {([["boms", "BoMs", "With their lines, Gerbers, placements and quotes"], ["gerbers", "Only Gerbers", "The BoMs and their lines stay"]] as const).map(([k, label, note]) => (
            <button key={k} type="button" role="radio" aria-checked={what === k} onClick={() => { setWhat(k); setChosen(new Set()); }} className={cn("rounded-md border px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", what === k ? "border-destructive bg-risk-red-soft" : "bg-card hover:bg-muted")}>
              <span className="block font-medium">{label}</span>
              <span className="block text-xs text-muted-foreground">{note}</span>
            </button>
          ))}
        </div>
        <div className="rounded-md border">
          <label className="flex items-center gap-2.5 border-b px-3 py-2 text-sm font-medium">
            <input type="checkbox" checked={all} disabled={!pool.length} onChange={() => setChosen(all ? new Set() : new Set(pool.map((r) => r.id)))} className="size-4 accent-[var(--destructive)]" />
            All {pool.length} {what === "gerbers" ? "BoMs with Gerbers" : "BoMs"}
            <span className="ml-auto text-xs font-normal text-muted-foreground">{picked.length} chosen</span>
          </label>
          <ul className="max-h-64 divide-y overflow-y-auto">
            {pool.map((r) => (
              <li key={r.id}>
                <label className="flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/50">
                  <input type="checkbox" checked={chosen.has(r.id)} onChange={() => toggle(r.id)} className="size-4 accent-[var(--destructive)]" />
                  <span className="min-w-0 flex-1 truncate">{r.name} <span className="num text-xs text-muted-foreground">rev {r.revision}</span></span>
                  <span className="shrink-0 truncate text-xs text-muted-foreground">{r.customer}</span>
                </label>
              </li>
            ))}
            {!pool.length ? <li className="px-3 py-3 text-sm text-muted-foreground">No BoM has Gerbers.</li> : null}
          </ul>
        </div>
        <label className="block text-sm">
          Type <span className="num rounded bg-muted px-1.5 py-0.5 font-semibold">DELETE</span> to confirm
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" aria-label="Type DELETE to confirm" className="num mt-1.5 h-10 w-full rounded-md border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </label>
        <DialogFooter>
          <Button variant="outline" className="h-10" onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="destructive"
            className="h-10"
            disabled={pending || !picked.length || typed.trim().toUpperCase() !== "DELETE"}
            onClick={() =>
              start(async () => {
                const r = await deleteManyBoms(picked.map((p) => p.id), what, typed);
                if (r.error) {
                  toast.error(r.error);
                  return;
                }
                toast.success(r.message ?? "Deleted");
                if (r.skipped?.length) toast.warning(`Not deleted: ${r.skipped.join(" · ")}`, { duration: 12000 });
                setOpen(false);
                reset();
                router.refresh();
              })
            }
          >
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
            {what === "gerbers" ? `Delete Gerbers of ${picked.length}` : `Delete ${picked.length} BoM${picked.length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
