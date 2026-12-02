"use client";

import { useState, useTransition } from "react";
import type { WorkOrderStatus } from "@prisma/client";
import { CircleCheck, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { completeWo, removeWo } from "@/app/(app)/operations/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * A work order's two ends: "Complete job" (done; stock still set aside goes back to the stores) and "Remove"
 * (deleted after a confirm; not while the job runs on the line). On the work order's page and on each row of the
 * list, `compact` there.
 */
export function WoFinish({ id, number, status, compact = false, back = false }: { id: string; number: string; status: WorkOrderStatus; compact?: boolean; /** After removing, go back to the list (the work order's own page). */ back?: boolean }) {
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const closed = status === "DONE" || status === "CANCELLED";
  const running = status === "IN_PROGRESS";
  const size = compact ? "h-8 px-2.5 text-xs" : "h-10";
  return (
    <>
      {!closed ? (
        <Button
          variant={compact ? "outline" : "default"}
          className={cn(size, "gap-1.5")}
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await completeWo(id);
              if (r?.error) toast.error(r.error);
              else toast.success(r?.message ?? "Job complete");
            })
          }
        >
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CircleCheck className="size-4" aria-hidden />} Complete job
        </Button>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="outline" className={cn(size, "gap-1.5")} disabled={pending} aria-label={`Remove work order ${number}`} title={running ? "Complete the job, or put it on hold, before removing it" : `Remove ${number}`}>
            <Trash2 className="size-4 text-destructive" aria-hidden /> Remove
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove work order {number}?</DialogTitle>
            <DialogDescription>This cannot be undone.</DialogDescription>
          </DialogHeader>
          {running ? (
            <p role="alert" className="rounded-md border border-risk-red/30 bg-risk-red-soft px-3 py-2 text-sm">
              {number} is running on the line. Complete it or put it on hold first.
            </p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>The work order and its plan are deleted.</li>
              <li>Stock set aside for it and not issued goes back to the stores.</li>
              <li>Stock already issued to the line stays issued.</li>
            </ul>
          )}
          <DialogFooter>
            <Button variant="outline" className="h-10" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              className="h-10"
              disabled={pending || running}
              onClick={() =>
                start(async () => {
                  const r = await removeWo(id, back);
                  if (r?.error) {
                    toast.error(r.error);
                    return;
                  }
                  setOpen(false);
                  toast.success(r?.message ?? `${number} removed`);
                })
              }
            >
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} Remove {number}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
