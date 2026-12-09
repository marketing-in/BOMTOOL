import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

/**
 * Step 4's SMT line view opens on the line the route plans the job on (PlantCheck.planned) — the line the price, the
 * shifts and step 4's "Planned line" go by — not the machine check's best fit (review finding 64). With nothing
 * planned it shows the best fit and says so. The section (src/app/(app)/boms/[id]/_sections/smt-line.tsx) is run with
 * stand-ins for the database, the board and the line check; made-up lines.
 */
const h = vi.hoisted(() => ({
  plant: null as unknown,
}));

const machines = (...types: string[]) => types.map((type, i) => ({ id: `m${i}`, type, vendor: "Acme", model: `${type.slice(0, 3)}-1`, position: i + 1, specs: null }));
const FULL = ["STENCIL_PRINTER", "PICK_AND_PLACE", "REFLOW_OVEN"];

vi.mock("server-only", () => ({}));
vi.mock("next/link", () => ({ default: function Link() { return null; } }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); } }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ role: "VIEWER" }) }));
vi.mock("@/lib/prefs", () => ({ getDisplayCurrency: async () => "INR" }));
vi.mock("@/lib/db", () => ({
  db: {
    line: {
      findMany: async () => [
        { code: "S1", name: "SMT line S1", machines: machines(...FULL) },
        { code: "S2", name: "SMT line S2", machines: machines(...FULL) },
        // A line with no oven on file: it cannot be shown as a line.
        { code: "S3", name: "SMT line S3", machines: machines("STENCIL_PRINTER", "PICK_AND_PLACE") },
      ],
    },
  },
}));
vi.mock("@/server/board-view", () => ({ getViewerData: async () => ({ route: [{ key: "place-top", refs: ["C1", "C2", "R1"] }] }) }));
vi.mock("@/server/lines", () => ({ lineFitFor: async () => h.plant, loadLines: async () => [] }));
vi.mock("@/components/data/page-header", () => ({ PageHeader: () => null }));
vi.mock("@/components/line/line-loader", () => ({ LineLoader: function LineLoader() { return null; } }));
vi.mock("@/components/ops/factory-stage", () => ({ FactoryStage: () => null }));

/** The unit tests have no JSX transform: the section is compiled with TypeScript and loaded from a temporary folder. */
async function loadSection() {
  const source = readFileSync(path.resolve(__dirname, "../../src/app/(app)/boms/[id]/_sections/smt-line.tsx"), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = mkdtempSync(path.join(tmpdir(), "smt-line-section-"));
  const file = path.join(dir, "section.mjs");
  writeFileSync(file, js);
  try {
    return (await import(/* @vite-ignore */ file)) as { default: (p: { id: string; searchParams: { smt?: string } }) => Promise<unknown> };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const { default: SmtLineSection } = await loadSection();

type El = { type: unknown; props: Record<string, unknown> };
const isEl = (v: unknown): v is El => !!v && typeof v === "object" && "type" in v && "props" in v;
function* walk(v: unknown): Generator<El> {
  if (Array.isArray(v)) for (const x of v) yield* walk(x);
  else if (isEl(v)) {
    yield v;
    for (const p of Object.values(v.props ?? {})) yield* walk(p);
  }
}
const named = (e: El, name: string) => typeof e.type === "function" && e.type.name === name;
/** The text of an element and everything in it. */
const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : Array.isArray(v) ? v.map(text).join("") : isEl(v) ? text(v.props.children) : "");

/** What the section shows: the line it simulates, the words on each line's tab, and the note above the line. */
async function view(plant: { use: { smt?: string }; planned: { smt?: string } } | null, smt?: string) {
  h.plant = plant;
  const els = [...walk(await SmtLineSection({ id: "rev-1", searchParams: smt ? { smt } : {} }))];
  const line = els.find((e) => named(e, "LineLoader"))!.props.line as { code: string } | null;
  // Each line's tab: its code, then the word beside it ("S2planned").
  const tabs = Object.fromEntries(
    els
      .filter((e) => named(e, "Link"))
      .map((e) => text(e.props.children).match(/^(S\d)(.*)$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map((m) => [m[1], m[2]]),
  );
  const note = els.filter((e) => e.type === "p").map((e) => text(e.props.children)).find((t) => /planned/.test(t)) ?? null;
  return { line: line?.code ?? null, tabs, note };
}

describe("step 4's SMT line view opens on the planned line", () => {
  it("shows the route's planned line, not the machine check's best fit", async () => {
    const v = await view({ use: { smt: "S1" }, planned: { smt: "S2" } });
    expect(v.line).toBe("S2");
    expect(v.tabs).toMatchObject({ S1: "best fit", S2: "planned" });
    expect(v.note).toBeNull();
  });

  it("a line picked by hand still wins", async () => {
    expect((await view({ use: { smt: "S1" }, planned: { smt: "S2" } }, "S1")).line).toBe("S1");
  });

  it("with nothing planned, shows the best fit and says so", async () => {
    const v = await view({ use: { smt: "S1" }, planned: {} });
    expect(v.line).toBe("S1");
    expect(v.tabs).toMatchObject({ S1: "best fit", S2: "" });
    expect(v.note).toBe("No SMT line is planned for this board yet. Showing S1, the best fit by the machine check.");
  });

  it("a planned line that cannot be shown is named, and what is shown instead", async () => {
    const v = await view({ use: { smt: "S1" }, planned: { smt: "S3" } });
    expect(v.line).toBe("S1");
    expect(v.note).toBe("The planned line, S3, is missing a printer, placer or oven on file. Showing S1.");
  });

  it("no line check at all: the first line, said so", async () => {
    const v = await view(null);
    expect(v.line).toBe("S1");
    expect(v.note).toBe("No SMT line is planned for this board yet. Showing S1.");
  });
});
