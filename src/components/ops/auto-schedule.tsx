"use client";

import { useTransition } from "react";
import { Loader2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { autoScheduleWos } from "@/app/(app)/operations/actions";
import { Button } from "@/components/ui/button";

/**
 * Gives work orders their next free slot (Phase 81): all that need a date, or the one named. The slot is on the
 * job's line — or the line its BoM fits best — after what that line is running and has planned.
 */
export function AutoScheduleButton({ id, number, count, className }: { id?: string; number?: string; count?: number; className?: string }) {
  const [pending, start] = useTransition();
  const run = () =>
    start(async () => {
      const r = await autoScheduleWos(id);
      if (r?.error) toast.error(r.error);
      else if (r?.message) toast.success(r.message);
    });
  return id ? (
    <Button variant="outline" className={`h-10 shrink-0 ${className ?? ""}`} disabled={pending} onClick={run} aria-label={`Give ${number ?? "this work order"} its next free slot`}>
      {pending ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} Next free slot
    </Button>
  ) : (
    <Button className={`h-10 ${className ?? ""}`} disabled={pending} onClick={run}>
      {pending ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} Schedule {count === 1 ? "it" : `all ${count ?? ""}`.trim()}
    </Button>
  );
}
