"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarOff, Loader2 } from "lucide-react";
import { DAY_NAMES, WEEK_COOKIE, weekValue, type WorkWeek } from "@/lib/ops/work-calendar";
import { cn } from "@/lib/utils";

/**
 * The plant's weekly holidays as tick boxes (Phase 81): "Sunday holiday", "Saturday holiday". Ticking one moves every
 * finish date on the line estimate and the schedule to working days. Kept for this browser, like the currency.
 */
export function WorkWeekPicker({ week, days = [0, 6], className }: { week: WorkWeek; days?: number[]; className?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // The box answers the tap at once; the dates follow when the page has been worked out again.
  const [off, setOff] = useState(week.offDays);
  const fromServer = week.offDays.join(",");
  useEffect(() => setOff(fromServer ? fromServer.split(",").map(Number) : []), [fromServer]);
  const toggle = (day: number, on: boolean) => {
    const next = on ? [...new Set([...off, day])] : off.filter((d) => d !== day);
    setOff(next);
    document.cookie = `${WEEK_COOKIE}=${weekValue({ offDays: next })}; path=/; max-age=31536000; samesite=lax`;
    start(() => router.refresh());
  };
  return (
    <fieldset className={cn("inline-flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1 rounded-md border bg-card px-3 py-1.5 text-sm", className)} aria-busy={pending}>
      <legend className="sr-only">Weekly holidays</legend>
      <CalendarOff className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      {days.map((d) => (
        <label key={d} className="inline-flex min-h-9 cursor-pointer items-center gap-2">
          <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={off.includes(d)} onChange={(e) => toggle(d, e.target.checked)} />
          {DAY_NAMES[d]} holiday
        </label>
      ))}
      {/* The page works the dates out again on the server: say so while it does. */}
      {pending ? (
        <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden /> Updating dates…
        </span>
      ) : null}
    </fieldset>
  );
}
