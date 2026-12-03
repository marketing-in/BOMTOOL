import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDED_TOUR, TOUR, TOUR_LOOK, tourStops } from "@/knowledge/tour";
import { WORKFLOW } from "@/lib/bom/workflow";
import { OTHER, PARTS, locatePage } from "@/components/shell/nav";

const pageFor = (href: string) => path.join(process.cwd(), "src/app/(app)", href.replace("{bom}", "[id]"), "page.tsx");

describe("app tour", () => {
  it("opens a page that exists at every stop", () => {
    for (const s of tourStops()) expect([s.key, existsSync(pageFor(s.href))]).toEqual([s.key, true]);
  });

  it("gives every stop something to read and something to try", () => {
    const stops = tourStops();
    expect(stops.length).toBeGreaterThanOrEqual(15);
    expect(new Set(stops.map((s) => s.key)).size).toBe(stops.length);
    for (const s of stops) {
      expect(s.what.length).toBeGreaterThan(30);
      expect(s.tryIt.length).toBeGreaterThan(0);
      expect(s.who.length).toBeGreaterThan(0);
      expect(s.menu.length).toBeGreaterThan(0);
    }
    expect(TOUR.map((c) => c.title[0])).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  });

  it("has four parts in the menu, in order, with the BoM tool a part of its own before Engineering", () => {
    expect(PARTS.map((p) => `${p.n} ${p.label}`)).toEqual(["1 BoM tool", "2 Engineering", "3 Supply", "4 Factory"]);
    expect(PARTS.find((p) => p.key === "bom")!.pages.map((i) => i.label)).toEqual(["BoMs", "Upload BoM & Gerbers"]);
    expect(PARTS.find((p) => p.key === "supply")!.pages.map((i) => i.label)).toEqual(["Parts catalogue", "Sourcing & RFQ", "Inventory"]);
    expect(locatePage("/boms").part?.key).toBe("bom");
    expect(locatePage("/boms/abc/lines").part?.key).toBe("bom");
    expect(locatePage("/parts/abc").part?.key).toBe("supply");
    expect(locatePage("/boms/abc/lines").page?.label).toBe("BoMs");
    expect(locatePage("/boms/new").page?.label).toBe("Upload BoM & Gerbers");
    expect(locatePage("/operations/lines").page?.label).toBe("Lines & machines");
    expect(locatePage("/inventory").part?.key).toBe("supply");
    expect(locatePage("/").part).toBeNull();
  });

  it("is in the account menu, and every page of every part leads to a page", () => {
    const items = [...PARTS.flatMap((p) => p.pages), ...OTHER];
    expect(items.find((i) => i.href === "/tour")?.label).toBe("App tour");
    expect(items.find((i) => i.href === "/reverse")?.label).toBe("Reverse engineering");
    for (const i of items) expect([i.href, existsSync(pageFor(i.href))]).toEqual([i.href, true]);
  });

  it("covers the pages a job passes through", () => {
    const hrefs = tourStops().map((s) => s.href);
    for (const must of ["/boms/new", "/viewer/new", "/boms/{bom}/build/parts", "/boms/{bom}/feasibility", "/boms/{bom}/reverse", "/sourcing", "/operations", "/compliance"]) expect(hrefs).toContain(must);
  });
});

describe("the guided tour", () => {
  it("starts with the overview, walks one BoM and ends on the tour page", () => {
    expect(GUIDED_TOUR[0].chapter).toBe("Overview");
    expect(GUIDED_TOUR.at(-1)).toMatchObject({ key: "end", path: "/tour", target: [] });
    expect(new Set(GUIDED_TOUR.map((s) => s.key)).size).toBe(GUIDED_TOUR.length);
  });

  it("lights something on every stop but the last, and keeps its text short", () => {
    for (const s of GUIDED_TOUR.slice(0, -1)) {
      expect(s.target.length, s.key).toBeGreaterThan(0);
      expect(s.path.startsWith("/"), s.key).toBe(true);
      expect(s.text.length, s.key).toBeLessThanOrEqual(200);
      expect(s.title.length, s.key).toBeLessThanOrEqual(40);
    }
  });

  it("stands on pages that exist", () => {
    for (const s of GUIDED_TOUR) expect([s.key, existsSync(pageFor(s.path))]).toEqual([s.key, true]);
  });

  it("points its BoM stops at the step pages and sections the BoM really has", () => {
    const anchors = new Set(WORKFLOW.flatMap((st) => st.sections.map((x) => `#${x.anchor}`)));
    const paths = new Set(WORKFLOW.map((st) => `/boms/{bom}${st.path}`));
    for (const s of GUIDED_TOUR.filter((x) => x.path.includes("{bom}"))) {
      expect(paths.has(s.path), s.key).toBe(true);
      for (const t of s.target.filter((x) => /^#[\w-]+$/.test(x))) expect(anchors.has(t), `${s.key} ${t}`).toBe(true);
    }
  });

  it("holds the page back at the strength asked for", () => {
    expect(TOUR_LOOK.strength).toBe(0.8);
    expect(TOUR_LOOK.blurPx).toBeGreaterThan(0);
  });
});
