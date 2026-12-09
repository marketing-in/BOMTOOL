import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { RefResult } from "@/lib/board/footprint-match";

/**
 * The unit tests run without a JSX transform (tsconfig keeps JSX for Next to compile), so the card's source is compiled
 * here with TypeScript, written to the system's temporary folder and loaded from there (as job-spec-panel.test.ts does).
 */
async function loadCard() {
  const source = readFileSync(path.resolve(__dirname, "../../src/components/bom/ref-card.tsx"), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = mkdtempSync(path.join(tmpdir(), "ref-card-"));
  const file = path.join(dir, "ref-card.mjs");
  writeFileSync(file, js);
  try {
    return (await import(/* @vite-ignore */ file)) as typeof import("@/components/bom/ref-card");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const { RefCard, refMatchLabel } = await loadCard();

/** The card on step 3's board says what step 3 says (Phase 85): no "Match" where no package was compared. Made-up lines. */
const r = (over: Partial<RefResult> = {}): RefResult => ({ ref: "C5", status: "match", why: "0603", lineNo: 4, mpn: "ZZ-CAP-100N", bomPkg: "0603", footprint: "C_0603_1608Metric", x: 1, y: 2, side: "TOP", how: "name", ...over });
const card = (x: RefResult, props: { matchLabel?: string; plain?: boolean } = {}) => renderToStaticMarkup(createElement(RefCard, { r: x, ...props }));

describe("what a match is called on one designator", () => {
  it("is a match only where its BoM line's own package was compared with the board", () => {
    expect(refMatchLabel(r())).toBe("Match");
    expect(refMatchLabel(r({ how: "pads" }))).toBe("Match");
    // The line names no package: the catalogue part's package, the file's pin count or a person's mark stood in.
    expect(refMatchLabel(r({ bomPkg: null, partPkg: "0603" }))).toBe("Accounted for");
    expect(refMatchLabel(r({ how: "file" }))).toBe("Accounted for");
    expect(refMatchLabel(r({ how: "hand" }))).toBe("Accounted for");
    expect(refMatchLabel(r({ bomPkg: "  ", how: "pads" }))).toBe("Accounted for");
  });

  it("takes the board's own word where the step gives it, and says a part only read off the board was read", () => {
    expect(card(r(), { matchLabel: "Accounted for" })).toContain("Accounted for");
    expect(card(r(), { matchLabel: "Accounted for" })).not.toContain(">Match<");
    const read = card(r(), { plain: true });
    expect(read).toContain("Read from the board");
    expect(read).not.toContain("Match");
    // A finding about the reading itself keeps its own word.
    expect(card(r({ status: "mismatch", why: "no copper under it" }), { plain: true })).toContain("Do not match");
  });

  it("shows the catalogue part's package under BoM when the line's own cell is empty, said as such", () => {
    const html = card(r({ bomPkg: null, partPkg: "SOT-23-5", how: "pads" }));
    expect(html).toContain("catalogue part: </span>SOT-23-5");
    expect(card(r())).not.toContain("catalogue part");
    expect(card(r({ bomPkg: null }))).toContain("—");
  });
});
