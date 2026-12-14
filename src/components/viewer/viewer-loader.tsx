"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import type { ViewerData } from "./types";
import type { Mode } from "./board-viewer";

// WebGL only in the browser.
const BoardViewer = dynamic(() => import("./board-viewer"), {
  ssr: false,
  loading: () => <div className="grid h-[62dvh] min-h-[420px] place-items-center rounded-xl border bg-card text-sm text-muted-foreground">Loading 3D viewer…</div>,
});

const CardViewer = dynamic(() => import("./board-viewer"), {
  ssr: false,
  loading: () => <div className="grid h-[46dvh] max-h-[520px] min-h-[340px] place-items-center rounded-xl border bg-card text-sm text-muted-foreground">Loading 3D board…</div>,
});

export function ViewerLoader({
  data,
  initialStep,
  initialMode,
  initialLine,
  compact,
  modes,
}: {
  data: ViewerData;
  initialStep?: string | null;
  initialMode?: Mode;
  initialLine?: string | null;
  compact?: boolean;
  modes?: Mode[];
}) {
  return <BoardViewer data={data} initialStep={initialStep} initialMode={initialMode} initialLine={initialLine} compact={compact} modes={modes} />;
}

/**
 * The assembled board in 3D at the size of a card, one BoM line picked out among all the components (the Components
 * step). A part clicked in it is flown to, cinematically, and named in a small card. Moving from line to line sends
 * the board's data again; `stamp` says whether it changed, so the same board is not drawn again from the start — only
 * the picked-out line moves.
 */
export function LineOnBoard({
  data,
  stamp,
  lineId,
  lineHref,
}: {
  data: ViewerData;
  /** Changes when the board's data does. */
  stamp: string;
  lineId: string;
  /** A BoM line's address with LINE_ID for the line: a clicked part of another line links to it. */
  lineHref?: string;
}) {
  const [kept, setKept] = useState({ stamp, data });
  if (kept.stamp !== stamp) setKept({ stamp, data });
  return <CardViewer data={kept.stamp === stamp ? kept.data : data} initialMode="pcba" modes={["pcba"]} focusLine={lineId} lineHref={lineHref} flyToPick stageOnly compact />;
}
