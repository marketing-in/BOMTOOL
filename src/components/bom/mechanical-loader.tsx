"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type MechanicalMarker from "./mechanical-marker";

// WebGL only in the browser.
const Marker = dynamic(() => import("./mechanical-marker"), {
  ssr: false,
  loading: () => <div className="viewer-grid grid h-[440px] place-items-center rounded-xl border text-sm text-muted-foreground sm:h-[560px]">Loading the board…</div>,
});

export function MechanicalLoader(props: ComponentProps<typeof MechanicalMarker>) {
  return <Marker {...props} />;
}
