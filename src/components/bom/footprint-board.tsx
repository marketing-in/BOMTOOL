"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircuitBoard } from "lucide-react";
import type { MatchStatus, RefResult } from "@/lib/board/footprint-match";
import type { PartBody } from "@/lib/board/placement-film";
import { planFlyIn } from "@/lib/board/fly-in";
import { markKindsLabel, notFittedCounts } from "@/lib/board/placement-class";
import { FilmLegend, LegendGlyph, PlacementFilm, trayWords, type BoardArt } from "@/components/bom/placement-film";
import { ORDER, STATUS } from "@/components/bom/footprint-status";
import type { ViewerData } from "@/components/viewer/types";
import { cn } from "@/lib/utils";
import { FOCUS_PART } from "@/components/bom/problem-controls";

// WebGL only in the browser.
const FootprintStudio = dynamic(() => import("./footprint-studio"), {
  ssr: false,
  loading: () => <div className="viewer-grid grid h-[420px] place-items-center rounded-lg border text-sm text-muted-foreground sm:h-[520px]">Loading the board…</div>,
});

type Mode = "3D" | "2D";

/** Whether this browser can draw WebGL at all: a throwaway context, released at once. */
function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") ?? c.getContext("webgl")) as WebGLRenderingContext | null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

/** The 3D / 2D switch, as on the Lines page. */
function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div role="group" aria-label="Drawing" className="inline-flex rounded-md border bg-card p-0.5 text-xs">
      {(["3D", "2D"] as const).map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={mode === v}
          title={v === "3D" ? "The board in 3D: turn it, flip it, point at a part" : "Flat drawing from above"}
          className={cn("h-7 rounded px-2.5 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring", mode === v ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

const fmt = (n: number) => n.toLocaleString("en-IN");

/**
 * Step 3's board, part by part: in 3D (the default) the assembled board with every part flying in onto its pads and
 * showing its result, or in 2D the flat film (PlacementFilm). Falls back to 2D by itself when WebGL cannot start or the
 * board's 3D data could not be read. The tables below the board are the text alternative.
 */
export function FootprintBoard({
  refs,
  counts,
  board,
  art,
  bodies,
  mask,
  viewer,
  matchLabel,
  plain = false,
}: {
  refs: RefResult[];
  /** What a match is called on this board, where it is not a footprint match. */
  matchLabel?: string;
  /** Nothing was checked (the BoM was read off this board): a part that was read is drawn as it is, with no green pass mark. */
  plain?: boolean;
  counts: Record<MatchStatus, number>;
  board: { widthMm: number; heightMm: number } | null;
  art: BoardArt | null;
  bodies?: Record<string, PartBody>;
  mask?: string | null;
  /** The assembled board for the 3D studio (null: 2D only). */
  viewer: ViewerData | null;
}) {
  const [mode, setMode] = useState<Mode>(viewer ? "3D" : "2D");
  const [can3D, setCan3D] = useState(!!viewer);
  useEffect(() => {
    if (viewer && !hasWebGL()) {
      setCan3D(false);
      setMode("2D");
    }
  }, [viewer]);
  const fail = useCallback(() => {
    setCan3D(false);
    setMode("2D");
  }, []);
  // A designator marked not a problem is drawn as settled: no red blink, no place in the feeder strip.
  const shown = useMemo(() => refs.map((r) => (r.waived && r.status !== "match" ? { ...r, status: (r.x !== null && r.y !== null ? "match" : r.status) as MatchStatus } : r)), [refs]);
  const plan = useMemo(() => planFlyIn(shown.filter((r) => !(r.waived && r.status === "not-on-board"))), [shown]);
  // With Gerbers alone, a designator with no place was not found by the silkscreen reader: amber, not red.
  const tray = useMemo(() => trayWords(refs), [refs]);
  // A problem clicked anywhere on the page (the tables, the mismatches): the board comes into view in 3D and the camera
  // flies to the part (FootprintStudio → the studio's zoomTo). Also on arrival with ?part=R5.
  const figure = useRef<HTMLElement>(null);
  const [zoom, setZoom] = useState<{ ref: string; n: number } | null>(null);
  useEffect(() => {
    const go = (ref: string) => {
      setMode((m) => (can3D ? "3D" : m));
      const el = figure.current ?? document.getElementById("compare");
      el?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
      setZoom((z) => ({ ref: ref.toUpperCase(), n: (z?.n ?? 0) + 1 }));
    };
    const on = (e: Event) => {
      const ref = (e as CustomEvent<{ ref?: string }>).detail?.ref;
      if (ref) go(ref);
    };
    window.addEventListener(FOCUS_PART, on);
    const asked = new URLSearchParams(location.search).get("part");
    if (asked) go(asked);
    return () => window.removeEventListener(FOCUS_PART, on);
  }, [can3D]);
  /** Where the fly-in is: the feeder strip turns red as it ends (at once with reduced motion). */
  const [phase, setPhase] = useState<"wait" | "start" | "end">("wait");
  /**
   * What the 3D board draws dashed, as two different things: parts a BoM line says do not populate, and marks of the
   * board (fiducials, test points, bare pads) where nothing is ever fitted. A designator the check judged is drawn fitted.
   */
  const dashed = useMemo(() => notFittedCounts(viewer?.parts ?? [], new Set(refs.map((r) => r.ref.toUpperCase()))), [viewer, refs]);
  // With nothing checked, the 3D board lays no result on a part that was only read: no green glow, no outline. The
  // parts still fly in (the plan keeps them); only findings about the reading itself keep their marks.
  const studioRefs = useMemo(() => (plain ? shown.filter((r) => r.status !== "match") : shown), [plain, shown]);
  const switcher = can3D ? <ModeSwitch mode={mode} onChange={setMode} /> : null;

  if (!viewer || !can3D) return <PlacementFilm refs={shown} board={board} art={art} bodies={bodies} mask={mask} counts={counts} tools={switcher} matchLabel={matchLabel} plain={plain} />;

  const bottoms = refs.filter((r) => r.x !== null && r.y !== null && (r.side ?? "").toUpperCase() === "BOTTOM").length;
  const label = `The board in 3D, part by part: ${ORDER.filter((s) => counts[s])
    .map((s) => `${counts[s]} ${(s === "match" && matchLabel ? matchLabel : STATUS[s].label).toLowerCase()}`)
    .join(", ")}`;
  // The 3D board stays mounted (hidden) while the 2D film shows: switching back keeps its scene and its board pictures.
  return (
    <div>
      {mode === "2D" ? <PlacementFilm refs={shown} board={board} art={art} bodies={bodies} mask={mask} counts={counts} tools={switcher} matchLabel={matchLabel} plain={plain} /> : null}
      <figure ref={figure} className={cn("scroll-mt-24 overflow-hidden rounded-xl border bg-card", mode === "2D" && "hidden")} aria-label={label}>
        <figcaption className="flex items-center gap-2 px-5 pt-4 text-sm font-semibold">
          <CircuitBoard className="size-4 text-primary" aria-hidden /> The board, part by part
          <span className="ml-auto font-normal">{switcher}</span>
        </figcaption>
        <div className="px-2 pt-3 sm:px-5">
          <FootprintStudio data={viewer} refs={studioRefs} plan={plan} onIntro={setPhase} onFail={fail} zoom={zoom} matchLabel={matchLabel} plain={plain} />
        </div>

        {plan.feeder.length ? (
          <div className={cn("mx-3 mt-3 rounded-lg border border-dashed px-3 py-2 sm:mx-5", tray.box)}>
            <div className={cn("flex items-center gap-1.5 text-xs font-medium", tray.text)}>
              <LegendGlyph s="not-on-board" color={tray.color} /> {tray.head}
            </div>
            <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label={tray.label}>
              {plan.feeder.slice(0, 40).map((t) => (
                <li
                  key={t.ref}
                  data-on={phase !== "wait"}
                  style={phase === "start" ? { transitionDelay: `${t.at}s` } : undefined}
                  className={cn("num rounded border px-1.5 py-0.5 text-xs transition-colors duration-300 motion-reduce:transition-none", tray.lit)}
                >
                  {t.ref}
                </li>
              ))}
              {plan.feeder.length > 40 ? <li className="px-1 py-0.5 text-xs text-muted-foreground">+{fmt(plan.feeder.length - 40)}</li> : null}
            </ul>
          </div>
        ) : null}

        <FilmLegend counts={counts} bottoms={bottoms} bottomNote={bottoms ? "flip the board to see them" : undefined} flip dnp={dashed.dnp} marks={dashed.marks.total ? { count: dashed.marks.total, label: markKindsLabel(dashed.marks) } : undefined} matchLabel={matchLabel} plain={plain} unread={tray.unread} />
      </figure>
    </div>
  );
}
