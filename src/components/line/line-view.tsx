"use client";

import { useMemo } from "react";
import type { ViewerData } from "@/components/viewer/types";
import type { SimLine } from "@/lib/ops/sim-stations";
import { FactoryLine, type CircuitflowBoard, type CircuitflowPart } from "@/vendor/circuitflow/entry";
import { toCircuitflowBoard } from "@/components/viewer/to-circuitflow";
import "@/vendor/circuitflow/line.css";
import { FullViewStage } from "@/components/ui/full-view";

export default function LineView({ data, line }: { data: ViewerData; line?: SimLine | null }) {
  // The BoM's board on circuitflow's SMT line: its placed parts as circuitflow parts, so each machine plans this board.
  const { board, parts } = useMemo(() => toCircuitflowBoard(data) as { board: CircuitflowBoard; parts: CircuitflowPart[] }, [data]);
  return (
    // The bar keeps clear of the full-view button in the stage's corner, which used to cover the last nozzle choice (important: line.css is unlayered).
    <FullViewStage className="cf-scope [&:fullscreen]:overflow-auto [&:fullscreen]:p-4 [&_.factory-bar]:pr-14!">
      <FactoryLine board={board} parts={parts} line={line ?? null} />
    </FullViewStage>
  );
}
