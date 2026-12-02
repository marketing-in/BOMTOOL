"use client";

import Link from "next/link";
import { useTransition } from "react";
import { usePathname } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Factory, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { startWork } from "@/app/(app)/boms/work-actions";
import { WORKFLOW, locate, neighbours } from "@/lib/bom/workflow";

/** Back and Next at the foot of every step, so a BoM is taken through its process one step at a time. */
export function WorkflowFooter({
  id,
  matchBlocked = false,
  heldNote,
  work = null,
  canStart = false,
}: {
  id: string;
  /** The work order already open for this BoM in the Factory part, when there is one. */
  work?: { id: string; number: string } | null;
  /** The user may make work orders. */
  canStart?: boolean;
  /** A footprint or a value does not match the board: going on from step 3 is possible, but not the main action. */
  matchBlocked?: boolean;
  /** What to fix first, named for what is red ("Fix the values first"). */
  heldNote?: string | null;
}) {
  const pathname = usePathname();
  const [starting, start] = useTransition();
  const base = `/boms/${id}`;
  const { step } = locate(pathname.startsWith(base) ? pathname.slice(base.length) : "");
  if (!step) return null;
  const { prev, next } = neighbours(step);
  const held = matchBlocked && step.key === "footprint";
  const link = "inline-flex h-11 items-center gap-2 rounded-md px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <nav aria-label="Process steps" className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t pt-5 print:hidden">
      {prev ? (
        <Link href={`${base}${prev.path}`} className={`${link} border bg-card hover:bg-part-soft`}>
          <ArrowLeft className="size-4" aria-hidden /> {prev.n}. {prev.label}
        </Link>
      ) : (
        <span />
      )}
      <span className="order-first w-full text-center text-xs text-muted-foreground sm:order-none sm:w-auto">
        Step {step.n} of {WORKFLOW.length}
      </span>
      {next && held ? (
        <span className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-risk-red">{heldNote || "Fix the footprints and values first"}</span>
          <Link href={`${base}${next.path}`} className={`${link} border bg-card hover:bg-muted`}>
            Continue anyway: {next.n}. {next.label} <ArrowRight className="size-4" aria-hidden />
          </Link>
        </span>
      ) : next ? (
        <Link href={`${base}${next.path}`} className={`${link} bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80`}>
          Next: {next.n}. {next.label}
          {next.optional ? " (optional)" : ""} <ArrowRight className="size-4" aria-hidden />
        </Link>
      ) : (
        // The last step: everything is saved as it is done, so "save" closes the BoM; "start work" takes it to the
        // Factory part as a work order for its build quantity (the one already open, when there is one).
        <span className="flex flex-wrap items-center justify-end gap-2">
          <Link href="/boms" className={`${link} border bg-card hover:bg-part-soft`}>
            <Check className="size-4" aria-hidden /> Save and close
          </Link>
          {work ? (
            <Link href={`/operations/work-orders/${work.id}`} className={`${link} bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80`}>
              <Factory className="size-4" aria-hidden /> Open work order {work.number} <ArrowRight className="size-4" aria-hidden />
            </Link>
          ) : canStart ? (
            <button
              type="button"
              disabled={starting}
              onClick={() =>
                start(async () => {
                  const res = await startWork(id);
                  if (res?.error) toast.error(res.error);
                })
              }
              className={`${link} bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80 disabled:opacity-70`}
            >
              {starting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Factory className="size-4" aria-hidden />} Start work in the SMT factory <ArrowRight className="size-4" aria-hidden />
            </button>
          ) : (
            <Link href="/operations/lines" className={`${link} bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80`}>
              <Factory className="size-4" aria-hidden /> To the SMT factory <ArrowRight className="size-4" aria-hidden />
            </Link>
          )}
        </span>
      )}
    </nav>
  );
}
