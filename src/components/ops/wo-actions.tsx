"use client";

import { useState, useTransition } from "react";
import type { WorkOrderStatus } from "@prisma/client";
import { CalendarDays, Loader2, PackageCheck, PackageOpen, Undo2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { autoScheduleWos, issueWo, releaseWo, reserveWo, scheduleWo, setWoStatus } from "@/app/(app)/operations/actions";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { WO_FLOW, WO_STATUS } from "@/lib/ops/labels";

type Props = {
  id: string;
  status: WorkOrderStatus;
  lineId: string | null;
  plannedStart: string | null;
  /** The plan on file, in words ("L2 · Tue 9 Dec to Thu 11 Dec"), when there is one. */
  plan?: string | null;
  lines: { id: string; code: string }[];
  hasReservations: boolean;
  canPlan: boolean;
  canStores: boolean;
};

export function WoActions(p: Props) {
  const [pending, start] = useTransition();
  const [line, setLine] = useState(p.lineId ?? "");
  // The plant's day (India time); a plan for a day that has passed starts over from today.
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [date, setDate] = useState(p.plannedStart && (p.plannedStart >= today || p.status === "IN_PROGRESS") ? p.plannedStart : today);
  // Empty: the length comes from the lot's running time on the line. A number sets it by hand, in working days.
  const [days, setDays] = useState("");
  const [open, setOpen] = useState(false);
  const run = (fn: () => Promise<{ error?: string; message?: string } | undefined>) =>
    start(async () => {
      const r = await fn();
      if (r?.error) toast.error(r.error);
      else if (r?.message) {
        toast.success(r.message);
        setOpen(false);
      }
    });
  const next = WO_FLOW[WO_FLOW.indexOf(p.status) + 1];

  return (
    <>
      {p.canPlan ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="h-10"><CalendarDays className="size-4" /> Schedule</Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 space-y-3">
            {p.plan ? <p className="num text-xs text-muted-foreground">{p.plan}</p> : null}
            <Button variant="outline" className="h-10 w-full" disabled={pending} onClick={() => run(() => autoScheduleWos(p.id))} title="On its line, after what the line is running and has planned">
              {pending ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} Next free slot
            </Button>
            <p className="border-t pt-3 text-xs text-muted-foreground">Or pick the line and the day</p>
            <label className="block text-xs">
              Line
              <select value={line} onChange={(e) => setLine(e.target.value)} className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm">
                <option value="">Unassigned</option>
                {p.lines.map((l) => (
                  <option key={l.id} value={l.id}>{l.code}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs">
                Start
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="num mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" />
              </label>
              <label className="block text-xs">
                Working days
                <input type="number" min={0.5} step={0.5} value={days} placeholder="estimate" onChange={(e) => setDays(e.target.value)} className="num mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" />
              </label>
            </div>
            <Button className="h-10 w-full" disabled={pending} onClick={() => run(() => scheduleWo(p.id, { lineId: line || null, plannedStart: date || null, days: days ? Number(days) : null }))}>
              {line && date ? "Save schedule" : "Take off the schedule"}
            </Button>
          </PopoverContent>
        </Popover>
      ) : null}
      {p.canPlan || p.canStores ? (
        <Button variant="outline" className="h-10" disabled={pending} onClick={() => run(() => reserveWo(p.id))}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : <PackageOpen className="size-4" />} Reserve stock
        </Button>
      ) : null}
      {p.hasReservations && (p.canPlan || p.canStores) ? (
        <Button variant="ghost" className="h-10" disabled={pending} onClick={() => run(() => releaseWo(p.id))}>
          <Undo2 className="size-4" /> Release
        </Button>
      ) : null}
      {p.hasReservations && p.canStores ? (
        <Button className="h-10" disabled={pending} onClick={() => run(() => issueWo(p.id))}>
          <PackageCheck className="size-4" /> Issue kit to line
        </Button>
      ) : null}
      {/* The last step of the flow is "Complete job" (wo-finish.tsx), which also gives back unissued stock. */}
      {p.canPlan && next && next !== "DONE" ? (
        <Button variant="outline" className="h-10" disabled={pending} onClick={() => run(() => setWoStatus(p.id, next))}>
          → {WO_STATUS[next].label}
        </Button>
      ) : null}
    </>
  );
}
