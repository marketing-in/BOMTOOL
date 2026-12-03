import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { isPlacementOnly, sortBoardFiles } from "@/lib/board/upload";

const gerber = "%FSLAX26Y26*%\n%MOMM*%\nG04 top copper*\nM02*\n";
const drill = "M48\nMETRIC\n%\nT01C0.300\nM30\n";
const centroid = "Designator,Mid X,Mid Y,Rotation,Layer\nU1,10,20,90,T\n";

describe("board file upload", () => {
  it("opens a Gerber zip and sorts layers, drill and the centroid", () => {
    const zip = zipSync({
      "gerbers/board.GTL": strToU8(gerber),
      "gerbers/board.GBL": strToU8(gerber),
      "gerbers/board.DRL": strToU8(drill),
      "assembly/board-PickPlace.csv": strToU8(centroid),
      "readme.md": strToU8("# fab notes"),
      "__MACOSX/gerbers/._board.GTL": strToU8("junk"),
    });
    const r = sortBoardFiles([{ name: "board.zip", bytes: zip }]);
    expect(r.gerbers.map((g) => g.name).sort()).toEqual(["board.DRL", "board.GBL", "board.GTL"]);
    expect(r.centroid?.name).toBe("board-PickPlace.csv");
    expect(r.skipped).toEqual(["readme.md"]);
  });

  it("reads one placement file a side as one, and a file in a format of its own as a plain table", () => {
    const top = "Ref,Val,Package,PosX,PosY,Rot,Side\nR1,1k,R_0402,10,20,0,top\n";
    const bottom = "Ref,Val,Package,PosX,PosY,Rot,Side\nC7,100n,C_0402,30,40,90,bottom\n";
    const both = sortBoardFiles([
      { name: "board-F_Cu.gbr", bytes: strToU8(gerber) },
      { name: "board-top-pos.csv", bytes: strToU8(top) },
      { name: "board-bottom-pos.csv", bytes: strToU8(bottom) },
    ]);
    const text = new TextDecoder().decode(both.centroid!.bytes);
    expect(text).toContain('"R1","10","20","0","Top"');
    expect(text).toContain('"C7","30","40","90","Bottom"');
    expect(both.notes.join(" ")).toMatch(/2 placement files read as one/);
    // Mount files with no header, named only by their extension.
    const mounts = sortBoardFiles([
      { name: "board.GTL", bytes: strToU8(gerber) },
      { name: "board.mnt", bytes: strToU8("R1 10.00 20.00 0 1k 0402\n") },
      { name: "board.mnb", bytes: strToU8("C7 30.00 40.00 90 100n 0402\n") },
    ]);
    expect(new TextDecoder().decode(mounts.centroid!.bytes)).toMatch(/"R1".*"Top"[\s\S]*"C7".*"Bottom"/);
    // One plain file stays the customer's own file.
    const plain = sortBoardFiles([{ name: "board-PickPlace.csv", bytes: strToU8(centroid) }]);
    expect(plain.centroid?.name).toBe("board-PickPlace.csv");
    expect(new TextDecoder().decode(plain.centroid!.bytes)).toBe(centroid);
  });

  it("takes loose files as they are, and never mistakes a drill file for a centroid", () => {
    const r = sortBoardFiles([
      { name: "board-F_Cu.gbr", bytes: strToU8(gerber) },
      { name: "board-PTH.drl", bytes: strToU8(drill) },
      { name: "positions.txt", bytes: strToU8("M48\nINCH\n") },
    ]);
    expect(r.gerbers.map((g) => g.name)).toEqual(["board-F_Cu.gbr", "board-PTH.drl", "positions.txt"]);
    expect(r.centroid).toBeNull();
  });

  it("refuses a zip that expands too far, and skips oversized entries", () => {
    const big = new Uint8Array(600 * 1024); // zeros: compresses to almost nothing
    const zip = zipSync({ "a.GTL": big, "b.GTL": big, "c.GTL": big });
    expect(zip.length).toBeLessThan(64 * 1024);
    expect(() => sortBoardFiles([{ name: "bomb.zip", bytes: zip }], { expanded: 1024 * 1024, entry: 1024 * 1024 })).toThrow(/expands to more than 1 MB/);
    expect(sortBoardFiles([{ name: "big.zip", bytes: zip }], { expanded: 4 * 1024 * 1024, entry: 512 * 1024 }).gerbers).toEqual([]);
  });

  it("opens RAR archives before sorting: other files pass through, a damaged RAR says so", async () => {
    const { openArchives } = await import("@/lib/board/archive");
    const gerber = { name: "top.gtl", bytes: new TextEncoder().encode("%FSLAX24Y24*%\n%MOMM*%\nM02*\n") };
    expect(await openArchives([gerber])).toEqual([gerber]);
    const damaged = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    await expect(openArchives([{ name: "gerbers.rar", bytes: damaged }])).rejects.toThrow(/“gerbers\.rar” could not be opened/);
  });

  it("says so when the board files come as a RAR (not unpacked first), 7-Zip or gzip archive, whatever the file is called", () => {
    const rar = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0xcf, 0x90, 0x73]);
    expect(() => sortBoardFiles([{ name: "Ti-Circle_Gerberpnl.rar", bytes: rar }])).toThrow(/“Ti-Circle_Gerberpnl\.rar” is a RAR archive\. This tool opens \.zip and \.rar archives/);
    expect(() => sortBoardFiles([{ name: "gerbers.zip", bytes: rar }])).toThrow(/RAR archive/);
    expect(() => sortBoardFiles([{ name: "g.7z", bytes: new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]) }])).toThrow(/7-Zip archive/);
    expect(() => sortBoardFiles([{ name: "g.tgz", bytes: new Uint8Array([0x1f, 0x8b, 8, 0]) }])).toThrow(/gzip \/ tar archive/);
  });
});

describe("archives with folders and archives inside", () => {
  const top = (tag: string) => `%FSLAX26Y26*%\n%MOMM*%\nG04 top ${tag}*\nM02*\n`;
  const bot = (tag: string) => `%FSLAX26Y26*%\n%MOMM*%\nG04 bottom ${tag}*\nM02*\n`;

  it("opens a zip inside the zip, and one inside that", () => {
    const inner2 = zipSync({ "board.DRL": strToU8(drill) });
    const inner = zipSync({ "out/board.GTL": strToU8(top("a")), "out/board.GBL": strToU8(bot("a")), "drills.zip": inner2 });
    const r = sortBoardFiles([{ name: "customer.zip", bytes: zipSync({ "fab/gerbers.zip": inner, "readme.txt": strToU8("hello") }) }]);
    expect(r.gerbers.map((g) => g.name).sort()).toEqual(["board.DRL", "board.GBL", "board.GTL"]);
  });

  it("reads one set where the archive holds the board and its panel, and the drills beside them", () => {
    const zip = zipSync({
      "Gerber/board.GTL": strToU8(top("board")),
      "Gerber/board.GBL": strToU8(bot("board")),
      "Panel/panel.GTL": strToU8(top("panel")),
      "Panel/panel.GBL": strToU8(bot("panel")),
      "Panel/panel.DRL": strToU8(drill + "; panel\n"),
      "NC Drill/board.DRL": strToU8(drill),
    });
    const r = sortBoardFiles([{ name: "job.zip", bytes: zip }]);
    expect(r.gerbers.map((g) => g.name).sort()).toEqual(["board.DRL", "board.GBL", "board.GTL"]);
    expect(r.notes.join(" ")).toMatch(/read the set in “Gerber”; left out the repeated layers in “Panel”/);
  });

  it("leaves out an old revision's folder and exact copies, and keeps an archive of one set as it was", () => {
    const zip = zipSync({
      "rev B/board.GTL": strToU8(top("B")),
      "rev B/board.GBL": strToU8(bot("B")),
      "rev B/board.DRL": strToU8(drill),
      "old/rev A/board.GTL": strToU8(top("A")),
      "old/rev A/board.GBL": strToU8(bot("A")),
      "copy/board.GTL": strToU8(top("B")),
    });
    const r = sortBoardFiles([{ name: "job.zip", bytes: zip }]);
    expect(r.gerbers.map((g) => g.text)).toEqual(expect.arrayContaining([expect.stringContaining("top B"), expect.stringContaining("bottom B")]));
    expect(r.gerbers.some((g) => g.text.includes("top A"))).toBe(false);
    expect(r.gerbers.filter((g) => g.name === "board.GTL")).toHaveLength(1);
    // Two layers drawn alike in one folder are both kept: only another folder's copy is one.
    const one = sortBoardFiles([{ name: "x.zip", bytes: zipSync({ "g/a.GTL": strToU8(gerber), "g/a.GBL": strToU8(gerber) }) }]);
    expect(one.gerbers).toHaveLength(2);
  });

  it("names the archive inside when it cannot be opened", () => {
    const sevenZip = new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]);
    expect(() => sortBoardFiles([{ name: "job.zip", bytes: zipSync({ "inner/layers.7z": sevenZip }) }])).toThrow(/“inner\/layers\.7z” is a 7-Zip archive inside the upload/);
  });
});

describe("PADS Layout CAM output: layers named by level, in folders", () => {
  const g = (tag: string) => `*\nG04 PADS Layout generated Gerber (RS-274-X) file*\n%MOIN*%\n%FSLAX35Y35*%\nG04 ${tag}*\nM02*\n`;
  it("reads art001 … art004 as top, inner and bottom copper, and the silk, mask and drill drawing by their level", () => {
    const zip = zipSync({
      "CAM/Routing/art001.pho": strToU8(g("1")),
      "CAM/Routing/art002.pho": strToU8(g("2")),
      "CAM/Routing/art003.pho": strToU8(g("3")),
      "CAM/Routing/art004.pho": strToU8(g("4")),
      "CAM/Routing/art001.rep": strToU8("Photo-Plotter Apertures Report"),
      "CAM/Silk Screen/sst001026.pho": strToU8(g("silk top")),
      "CAM/Silk Screen/sst004029.pho": strToU8(g("silk bottom")),
      "CAM/Solder Mask/sm001021.pho": strToU8(g("mask top")),
      "CAM/Solder Mask/sm004028.pho": strToU8(g("mask bottom")),
      "CAM/Drill Drawing/dd001024.pho": strToU8(g("drill drawing")),
      "CAM/NC Drill/drl001.drl": strToU8(drill),
      "CAM/default.lst": strToU8("No Name Plotter"),
    });
    const r = sortBoardFiles([{ name: "cam.zip", bytes: zip }]);
    const fn = (name: string) => r.gerbers.find((x) => x.name === name)?.text.match(/%TF\.FileFunction,([^*]+)\*%/)?.[1] ?? null;
    expect(fn("art001.pho")).toBe("Copper,L1,Top");
    expect(fn("art002.pho")).toBe("Copper,L2,Inr");
    expect(fn("art003.pho")).toBe("Copper,L3,Inr");
    expect(fn("art004.pho")).toBe("Copper,L4,Bot");
    expect(fn("sst001026.pho")).toBe("Legend,Top");
    expect(fn("sst004029.pho")).toBe("Legend,Bot");
    expect(fn("sm004028.pho")).toBe("Soldermask,Bot");
    expect(r.gerbers.map((x) => x.name)).toEqual(expect.arrayContaining(["dd001024.pho", "drl001.drl"]));
    expect(r.skipped).toEqual(expect.arrayContaining(["art001.rep", "default.lst"]));
  });
});

describe("a placement (XY) file is known by its header", () => {
  const csv = (text: string) => ({ name: "xy.csv", bytes: strToU8(text) });
  it("knows designators with X and Y and nothing a BoM has, whatever tool wrote it", () => {
    expect(isPlacementOnly(csv("RefDes,Pins,Layer,Orient.,X,Y,SMD\nC1,2,Top,90,3230,1048.03,No\nC2,2,Bottom,90,3745,798.03,Yes\n"))).toBe(true);
    expect(isPlacementOnly({ name: "board.pos", bytes: strToU8("# Ref Val Package PosX PosY Rot Side\n") })).toBe(true);
  });
  it("does not take a BoM that also gives positions for one", () => {
    expect(isPlacementOnly(csv("Designator,MPN,Description,X,Y\nC1,GRM188R71H104KA93D,CAP 100N,10,20\nC2,GRM188R71H104KA93D,CAP 100N,12,20\n"))).toBe(false);
    expect(isPlacementOnly(csv("RefDes,MPN,Qty\nR1,RC0603FR-0710KL,1\nR2,RC0603FR-0710KL,1\n"))).toBe(false);
  });
});
