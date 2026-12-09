import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement, type ReactNode } from "react";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildNeeds, checkPlant, type LineIn } from "@/lib/ops/machines";
import type { AsmPart } from "@/lib/feasibility/joints";

/**
 * Step 4's machine check (src/components/ops/line-fit.tsx; review finding 64): "Planned line" is the line the process
 * route plans the job on — the one the price, step 7 and the schedule go by — and the machine check's own pick, when
 * it is another line, is named as what it is. Rendered to HTML with made-up lines and a made-up board.
 */

vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: ReactNode; href: string }) => createElement("a", { href, ...rest }, children) }));
// The pop-overs, as what they hold: they are interaction only.
vi.mock("@/components/viz/info", () => ({ Info: ({ children }: { children: ReactNode }) => createElement("span", null, children) }));
vi.mock("@/components/viz/tip", () => ({ Tip: ({ children }: { children: ReactNode }) => createElement("span", null, children) }));

/** The unit tests run without a JSX transform: the component is compiled here, in the system's temporary folder. */
async function loadPanel() {
  const source = readFileSync(path.resolve(__dirname, "../../src/components/ops/line-fit.tsx"), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = mkdtempSync(path.join(tmpdir(), "line-fit-"));
  const file = path.join(dir, "panel.mjs");
  writeFileSync(file, js);
  try {
    return (await import(/* @vite-ignore */ file)) as typeof import("@/components/ops/line-fit");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const { LineFitPanel } = await loadPanel();

const machines = (types: string[]) => types.map((type, i) => ({ type, vendor: "Acme", model: type.slice(0, 2), position: i + 1, specs: null }));
const cap = { minChip: "0201", minPitchMm: 0.3, maxBoardMm: [400, 300] as [number, number] };
// L1, first on file, has no SPI or AOI (amber); L2 has every station (green).
const L1: LineIn = { id: "l1", code: "L1", name: "Line 1", type: "SMT", capability: cap, machines: machines(["STENCIL_PRINTER", "PICK_AND_PLACE", "REFLOW_OVEN"]) };
const L2: LineIn = { id: "l2", code: "L2", name: "Line 2", type: "SMT", capability: cap, machines: machines(["STENCIL_PRINTER", "SPI", "PICK_AND_PLACE", "REFLOW_OVEN", "AOI"]) };
const chips: AsmPart[] = Array.from({ length: 40 }, (_, i) => ({ refDes: `C${i + 1}`, side: "TOP", mount: "SMT", kind: "chip", pkg: "0603", pins: 2, pitchMm: 0, lengthMm: 1.6, widthMm: 0.8 }));
const needs = buildNeeds(chips, { widthMm: 100, heightMm: 60, thicknessMm: 1.6 });
/** The lane of one line in the markup: from its code to the next lane. */
const lane = (markup: string, code: string) => markup.slice(markup.indexOf(`>${code}</span>`), markup.indexOf("</li>", markup.indexOf(`>${code}</span>`)));

describe("finding 64 · Planned line is the route's line", () => {
  it("calls the route's line planned, and names the check's pick apart when it differs", () => {
    // The route places a small run on L1; the check ranks L2 (green) before L1 (amber).
    const plant = checkPlant([L1, L2], needs, { smt: "L1" });
    const markup = renderToStaticMarkup(createElement(LineFitPanel, { plant, canEdit: false }));
    expect(lane(markup, "L1")).toMatch(/Planned line/);
    expect(lane(markup, "L1")).not.toMatch(/Best fit by the machine check/);
    expect(lane(markup, "L2")).toMatch(/Best fit by the machine check/);
    expect(lane(markup, "L2")).not.toMatch(/Planned line/);
  });

  it("is one answer when the route and the check name the same line", () => {
    const plant = checkPlant([L1, L2], needs, { smt: "L2" });
    const markup = renderToStaticMarkup(createElement(LineFitPanel, { plant, canEdit: false }));
    expect(lane(markup, "L2")).toMatch(/Planned line/);
    expect(markup).not.toMatch(/Best fit by the machine check/);
  });
});
