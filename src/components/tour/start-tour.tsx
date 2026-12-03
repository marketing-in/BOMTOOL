"use client";

import { Play } from "lucide-react";
import { startGuidedTour } from "@/components/tour/guided-tour";

/** Starts the guided tour; its BoM stops open `bom` (the BoM on file that shows the pages at their fullest). */
export function StartTour({ bom, stops }: { bom: string | null; stops: number }) {
  return (
    <button
      type="button"
      onClick={() => startGuidedTour(bom)}
      className="group inline-flex h-11 items-center gap-2.5 rounded-lg bg-foreground px-5 text-sm font-semibold text-background outline-none transition-transform duration-200 hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:translate-y-0 motion-reduce:transition-none"
    >
      <Play className="size-4 fill-current" aria-hidden />
      Start the guided tour
      <span className="num font-normal opacity-70">{stops} stops</span>
    </button>
  );
}
