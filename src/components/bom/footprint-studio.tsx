"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ban, Crosshair, ScanSearch, X } from "lucide-react";
import { BoardStudio, type StudioIntro, type StudioMark, type StudioPart } from "@/vendor/circuitflow/studio/entry";
import type { RefResult } from "@/lib/board/footprint-match";
import { BLINK_STEADY, blinkAt, deepen, fittedForCheck, flyAt, markFor, type FlyPlan, type MarkColors } from "@/lib/board/fly-in";
import { PLACEMENT_KIND_LABEL, type MarkKind } from "@/lib/board/placement-class";
import { OCHRE, READ } from "@/components/bom/footprint-status";
import { RefCard } from "@/components/bom/ref-card";
import { useBoardTextures, useStudioBoard } from "@/components/viewer/board-textures";
import type { ViewerData } from "@/components/viewer/types";

/**
 * The marks lie on the solder mask, so they take the bright (dark-theme) risk colours whatever the page theme, as the
 * 2D film does: the light ones vanish on green. Read from the tokens once, in the browser.
 */
function markColors(): MarkColors {
  const el = document.createElement("span");
  el.className = "dark";
  el.hidden = true;
  document.body.appendChild(el);
  const css = getComputedStyle(el);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const colors = { green: read("--risk-green", "#6fcf8e"), red: read("--risk-red", "#f07a70"), tint: deepen(read("--risk-red", "#f07a70")), ochre: OCHRE };
  el.remove();
  return colors;
}

const CARD = "w-60 rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-lg";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The card of a part the footprint check did not judge, saying why: a mark of the board (a fiducial, a test point, a
 * bare pad or hole) has nothing to fit; a do-not-populate part was left out on purpose; on a board whose BoM was read
 * off the board itself a part was only read.
 */
function Unjudged({ name, mark, dnp, plain }: { name: string; mark: MarkKind | undefined; dnp: boolean; plain: boolean }) {
  const [Icon, said, more] = mark
    ? [Crosshair, `${cap(PLACEMENT_KIND_LABEL[mark].one)} — nothing to fit`, "A mark of the board: no BoM line is needed."]
    : dnp
      ? [Ban, "Do not populate", "Its BoM line says do not populate: left out of the check on purpose."]
      : plain
        ? [ScanSearch, READ.label, "No BoM was supplied, so there is nothing to check it against."]
        : [null, "Not in the footprint check", null];
  return (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <span className="num text-sm font-semibold">{name}</span>
        <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
          {Icon ? <Icon className="size-3.5 self-center" aria-hidden /> : null}
          {said}
        </span>
      </div>
      {more ? <p className="mt-1 text-muted-foreground">{more}</p> : null}
    </>
  );
}

/**
 * Step 3's board in 3D: the circuitflow studio with the footprint check laid over it. When a third of the board is in
 * view the parts fly in from above the picture and land on their pads (src/lib/board/fly-in.ts plans it); then a match
 * glows green for a moment, "check by eye" keeps an ochre outline, a mismatch blinks red, and a placed part with no
 * BoM line is bare pads in a dotted red outline. Hover a part (or tap it) for what was found.
 */
export default function FootprintStudio({
  data,
  refs,
  plan,
  onIntro,
  onFail,
  zoom = null,
  matchLabel,
  plain = false,
}: {
  data: ViewerData;
  refs: RefResult[];
  plan: FlyPlan;
  /** What a match is called on this board, where it is not a footprint match ("Accounted for", "Read from the board"). */
  matchLabel?: string;
  /**
   * Nothing was checked (the BoM was read off this board): a part that was read lays no result on the board and its
   * card says "Read from the board" — whether the caller passes its match or leaves it out of `refs`.
   */
  plain?: boolean;
  /** Fly the camera to this designator (a new `n` flies again) and pin its card. */
  zoom?: { ref: string; n: number } | null;
  onIntro?: (phase: "start" | "end") => void;
  onFail?: () => void;
}) {
  const tex = useBoardTextures(data);
  const studio = useStudioBoard(data, tex);
  const byRef = useMemo(() => new Map(refs.map((r) => [r.ref.toUpperCase(), r])), [refs]);
  // A designator on a fitted line and on a DNP line is judged against the fitted one: drawn fitted, as the check counts it.
  const parts = useMemo(() => (studio ? fittedForCheck(studio.parts, new Set(byRef.keys())) : null), [studio, byRef]);
  // What each placement is when it is no part (a fiducial, a test point, a bare pad): drawn not fitted, like a
  // do-not-populate part, but no such thing — its card says what it is.
  const kindOf = useMemo(() => new Map(data.parts.flatMap((p) => (p.mark ? [[p.refDes.toUpperCase(), p.mark] as const] : []))), [data.parts]);
  const colors = useMemo(markColors, []);
  const marks = useMemo(() => {
    if (!parts) return null;
    const out: Record<string, StudioMark> = {};
    for (const p of parts) {
      const r = p.dnp ? null : byRef.get(p.ref.toUpperCase());
      // A part only read off the board was checked against nothing: no green, no outline.
      const m = r && !(plain && r.status === "match") ? markFor(r.status, colors) : null;
      if (m) out[p.ref] = m;
    }
    return out;
  }, [parts, byRef, colors, plain]);
  const intro = useMemo<StudioIntro>(
    () => ({
      duration: plan.duration,
      at: (ref, t) => {
        const p = plan.byRef[ref.toUpperCase()];
        return p ? flyAt(p, t) : null;
      },
      blink: blinkAt,
      steady: BLINK_STEADY,
    }),
    [plan],
  );

  const [selected, setSelected] = useState<string | null>(null);
  // The part asked for: its studio designator (the board's own spelling), picked so its card is pinned.
  const zoomTo = useMemo(() => {
    if (!zoom || !parts) return null;
    const p = parts.find((x) => x.ref.toUpperCase() === zoom.ref);
    return p ? { ref: p.ref, n: zoom.n } : null;
  }, [zoom, parts]);
  useEffect(() => {
    if (zoomTo) setSelected(zoomTo.ref);
  }, [zoomTo]);
  const [full, setFull] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen?.().catch(() => {});
  }, []);

  // What was found for a part: the hover card beside it, and the card a tap pins.
  const found = useCallback(
    (p: StudioPart) => {
      const r = byRef.get(p.ref.toUpperCase());
      return r ? (
        <RefCard r={r} bottom={p.side === "bottom"} matchLabel={matchLabel} plain={plain} />
      ) : (
        <Unjudged name={p.ref} mark={kindOf.get(p.ref.toUpperCase())} dnp={!!p.dnp} plain={plain} />
      );
    },
    [byRef, kindOf, matchLabel, plain],
  );
  // The picked part's card is pinned top left: no second card beside the pointer.
  const tip = useCallback((p: StudioPart) => (p.ref === selected ? null : <div className={CARD}>{found(p)}</div>), [found, selected]);
  const picked = selected ? (parts?.find((p) => p.ref === selected) ?? null) : null;

  return (
    <div ref={stage} className="viewer-grid relative h-[420px] overflow-hidden rounded-lg border sm:h-[520px] [&:fullscreen]:h-dvh [&:fullscreen]:rounded-none [&:fullscreen]:border-0">
      {studio && parts && marks ? (
        <BoardStudio
          board={studio.board}
          parts={parts}
          mode="3D"
          selected={selected}
          onSelect={(p) => setSelected(p?.ref ?? null)}
          renderTip={tip}
          intro={intro}
          marks={marks}
          onIntro={onIntro}
          onFail={onFail}
          onToggleFull={toggleFull}
          full={full}
          clearTools
          zoomTo={zoomTo}
        />
      ) : (
        <div className="grid h-full place-items-center text-sm text-muted-foreground">Rendering board…</div>
      )}
      {picked ? (
        // A tapped part keeps its card (touch screens have no hover).
        <div className="absolute top-3 left-3 z-20 max-w-[calc(100%-4.5rem)]" aria-live="polite">
          <div className={`relative ${CARD} pr-8`}>
            {found(picked)}
            <button
              type="button"
              onClick={() => setSelected(null)}
              aria-label="Close"
              className="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
