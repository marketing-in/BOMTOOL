import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Step 1's panel says whether each manual operation is in the route (review finding: the panel took `inRoute`, the
 * page never gave it). The BoM section (src/app/(app)/boms/[id]/_sections/bom.tsx) is run with stand-ins for the
 * database, the analysis, the route and every component; the panel's props are read off what it returns. Made-up BoM.
 */
const h = vi.hoisted(() => ({
  pack: null as unknown,
  route: [] as { key: string }[],
  routeCalls: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); }, redirect: () => { throw new Error("redirect"); } }));
vi.mock("lucide-react", () => ({ Download: () => null }));
vi.mock("@/lib/db", () => ({ db: { alternate: { findMany: async () => [] }, bomRevision: { findUnique: async () => null } } }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ role: "VIEWER" }) }));
vi.mock("@/lib/rbac", () => ({ can: () => false }));
vi.mock("@/lib/prefs", () => ({ getDisplayCurrency: async () => "INR" }));
vi.mock("@/server/bom-delete", () => ({ revisionImpact: async () => null }));
vi.mock("@/server/lines", () => ({
  routeOf: async (id: string) => {
    h.routeCalls.push(id);
    return h.route;
  },
}));
vi.mock("@/server/bom-pipeline", () => ({
  analyseRevision: async () => ({
    revision: {
      id: "rev-1",
      bomId: "bom-1",
      status: "READY",
      revision: "A",
      sourceFileName: "made-up.xlsx",
      sheetName: null,
      buildQty: 10,
      pack: h.pack,
      bom: { name: "Test board", project: { name: "Test board", customer: { name: "Test customer" }, boardSpec: null }, revisions: [] },
    },
    lines: [{ id: "l1", lineNo: 1, refDes: "C1", rawMpn: "MADE-UP-1", partId: null, part: null, allocations: [], matches: [] }],
    scores: null,
    totals: { placementsPerBoard: 1, toBuyLanded: 0, toBuy: 0, fromStock: 0, shortLines: 0, needsReview: 0, unmatched: 0 },
  }),
}));
const stub = () => null;
vi.mock("@/components/sourcing/refresh-button", () => ({ RefreshButton: stub }));
vi.mock("@/components/sourcing/cart-buttons", () => ({ AddShortagesButton: stub }));
vi.mock("@/components/data/page-header", () => ({ PageHeader: stub }));
vi.mock("@/components/ui/button", () => ({ Button: stub }));
vi.mock("@/components/ui/tooltip", () => ({ Tooltip: stub, TooltipContent: stub, TooltipTrigger: stub }));
vi.mock("@/components/bom/bom-grid", () => ({ BomGrid: stub }));
vi.mock("@/components/bom/bom-more-menu", () => ({ BomMoreMenu: stub }));
vi.mock("@/components/bom/bom-files", () => ({ BomFiles: stub }));
vi.mock("@/components/bom/build-qty-form", () => ({ BuildQtyForm: stub }));
vi.mock("@/components/bom/pack-strip", () => ({ PackStrip: stub }));
vi.mock("@/components/bom/job-spec-panel", () => ({ JobSpecPanel: function JobSpecPanel() { return null; } }));

/** The unit tests have no JSX transform: the section is compiled with TypeScript and loaded from a temporary folder. */
async function loadSection() {
  const source = readFileSync(path.resolve(__dirname, "../../src/app/(app)/boms/[id]/_sections/bom.tsx"), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = mkdtempSync(path.join(tmpdir(), "bom-section-"));
  const file = path.join(dir, "section.mjs");
  writeFileSync(file, js);
  try {
    return (await import(/* @vite-ignore */ file)) as { default: (p: { id: string }) => Promise<unknown> };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const { default: BomSection } = await loadSection();

type El = { type: unknown; props: Record<string, unknown> };
const isEl = (v: unknown): v is El => !!v && typeof v === "object" && "type" in v && "props" in v;
function* walk(v: unknown): Generator<El> {
  if (Array.isArray(v)) for (const x of v) yield* walk(x);
  else if (isEl(v)) {
    yield v;
    for (const p of Object.values(v.props ?? {})) yield* walk(p);
  }
}
/** The props the page gives the step-1 panel. */
const panelProps = async () => [...walk(await BomSection({ id: "rev-1" }))].find((e) => typeof e.type === "function" && e.type.name === "JobSpecPanel")!.props;

describe("step 1's panel is told where each manual operation is in the route", () => {
  beforeEach(() => {
    h.routeCalls = [];
  });

  it("gives the panel each operation's place in the route, from the route the build makes", async () => {
    h.pack = { job: { manualOps: [{ key: "heatsink", count: 2 }, { key: "stake", count: 4 }, { key: "clean-tht", count: 1 }] } };
    h.route = [{ key: "place-top" }, { key: "insert" }, { key: "heatsink" }, { key: "clean" }];
    const props = await panelProps();
    expect(h.routeCalls).toEqual(["rev-1"]);
    expect(props.inRoute).toEqual([
      { key: "heatsink", step: "heatsink", note: null },
      { key: "stake", step: null, note: null },
      { key: "clean-tht", step: "clean", note: null },
    ]);
    // The BoM's lines still go to the panel, for the blocked lots.
    expect(props.lines).toEqual([{ id: "l1", lineNo: 1, refDes: "C1", mpn: "MADE-UP-1", partId: null }]);
  });

  it("a BoM with no manual operation does not build the route for it", async () => {
    h.pack = null;
    const props = await panelProps();
    expect(h.routeCalls).toEqual([]);
    expect(props.inRoute).toBeUndefined();
    expect(props.lines).toHaveLength(1);
  });
});
