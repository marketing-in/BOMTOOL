"use client";

import { Check, Crosshair, Undo2 } from "lucide-react";
import { useCalls } from "@/components/bom/calls-context";
import { cn } from "@/lib/utils";

/** The event the step-3 board listens for: fly the camera to one designator (src/components/bom/footprint-board.tsx). */
export const FOCUS_PART = "bom:focus-part";

export function focusPart(ref: string) {
  window.dispatchEvent(new CustomEvent(FOCUS_PART, { detail: { ref } }));
}

/**
 * A designator that shows itself on the board: the 3D board on this page flies to it. Without a place on the board
 * (in the BoM, not on the board) it is plain text.
 */
export function FocusPart({ refDes, at = true, className }: { refDes: string; at?: boolean; className?: string }) {
  if (!at) return <span className={cn("num", className)}>{refDes}</span>;
  return (
    <button
      type="button"
      onClick={() => focusPart(refDes)}
      title={`Show ${refDes} on the board`}
      className={cn("num group/fp inline-flex items-center gap-1 rounded-sm font-medium text-part underline decoration-part/30 underline-offset-4 outline-none hover:decoration-part focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      {refDes}
      <Crosshair className="size-3 opacity-0 transition-opacity duration-150 group-hover/fp:opacity-100 group-focus-visible/fp:opacity-100" aria-hidden />
    </button>
  );
}

/**
 * "Not a problem" for one flag or a group of them (`all`), or "Undo" to bring them back. The page shows it at once
 * (src/components/bom/calls-context.tsx) and saves it behind. Inside a <summary> it does not open or close the group.
 * Nothing for a reader who may not make calls.
 */
export function NotProblemButton({ keys, undo = false, all = false, label, className }: { keys: string[]; undo?: boolean; all?: boolean; label?: string; className?: string }) {
  const calls = useCalls();
  if (!keys.length || !calls.mayCall) return null;
  const saving = keys.some((k) => calls.saving.has(k));
  const text = label ?? (undo ? (all ? "Undo all" : "Undo") : all ? "All not a problem" : "Not a problem");
  return (
    <button
      type="button"
      aria-label={label ? undefined : `${text}${all ? ` (${keys.length})` : ""}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void calls.mark(keys, !undo);
      }}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
        undo ? "bg-card text-muted-foreground hover:text-foreground" : "border-risk-green/40 bg-card text-risk-green hover:bg-risk-green-soft",
        className,
      )}
    >
      {undo ? <Undo2 className="size-3.5" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
      {text}
      {all ? <span className="num font-normal opacity-70">{keys.length}</span> : null}
      {saving ? <span className="sr-only"> (saving)</span> : null}
    </button>
  );
}
