import { CircleAlert, TriangleAlert } from "lucide-react";
import type { BoardFit } from "@/lib/board/placement-fit";
import { cn } from "@/lib/utils";

/**
 * Whether the placements sit on the Gerbers (src/lib/board/placement-fit.ts), said where the board is shown: nothing
 * when they do; amber naming the few that miss; red when the files are not the same board.
 */
export function BoardFitNote({ fit, className }: { fit: BoardFit | null; className?: string }) {
  if (!fit || fit.level === "green") return null;
  const red = fit.foreign;
  const Icon = red ? CircleAlert : TriangleAlert;
  const misses = [...fit.outside, ...fit.offPad];
  return (
    <div role={red ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-xl border px-4 py-3 text-sm", red ? "border-risk-red/30 bg-risk-red-soft" : "border-risk-amber/30 bg-risk-amber-soft", className)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", red ? "text-risk-red" : "text-risk-amber")} aria-hidden />
      <div className="min-w-0">
        <p className={cn("font-semibold", red ? "text-risk-red" : "text-risk-amber")}>{red ? "The Gerbers do not fit the placements" : "Some placements are not on the Gerbers"}</p>
        <p className="mt-0.5">{fit.note}</p>
        {/* Each miss with where it is, in the placement file's own numbers or from the board's corner (never the Gerbers' frame). */}
        {!red && misses.length ? (
          <ul className="mt-1.5 space-y-0.5 text-xs">
            {misses.slice(0, 8).map((ref) => (
              <li key={ref}>
                <span className="num font-medium">{ref}</span>: {fit.why[ref.toUpperCase()] ?? "not on the Gerbers"}
              </li>
            ))}
          </ul>
        ) : null}
        {!red && misses.length ? <p className="mt-1 text-xs text-muted-foreground">A part among them is marked “Do not match” in step 3; a fiducial or a test point is listed there to check, a mounting hole or a bare pad with the marks.</p> : null}
        {red ? <p className="mt-1 text-xs text-muted-foreground">Upload this board&apos;s own Gerbers (or its pick-and-place file) before going on.</p> : null}
      </div>
    </div>
  );
}
