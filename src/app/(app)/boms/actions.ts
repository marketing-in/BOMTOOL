"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { quantitiesAfter } from "@/lib/costing/quote";
import { requireUser } from "@/lib/auth";
import { MAX_BOM_BYTES } from "@/lib/bom/parse";
import { autoMap, detectHeaderRow, headerSignature, templateMapping } from "@/lib/bom/columns";
import { BOM_AMONG_BOARD_FILES, boardSpecFromDetails, bomAmong, pickDetail, readJobPack, readPackSummary, sameRevision, summarisePack, summaryWorthKeeping, type BoardProblem, type JobPack, type PackSummary } from "@/lib/bom/workbook";
import { isBomField, mappingProblem, type ColumnMapping } from "@/lib/bom/fields";
import { certainMapping, decidingColumns, type Certainty } from "@/lib/bom/certain-mapping";
import { ingestRevision, scoreRevision } from "@/server/bom-pipeline";
import { matchWithReadColumns } from "@/server/auto-match";
import { MAX_UPLOAD_BYTES, isPlacementOnly, sameBoardSize, sortBoardFiles, type BoardFiles } from "@/lib/board/upload";
import { placementText } from "@/lib/board/centroid";
import { openArchives } from "@/lib/board/archive";
import { removeBoardFiles } from "@/server/bom-delete";
import { fromDrawings, hasRealDesignators, linkPlacements, placeFromBoard, renderGerbers, saveGerbers, savePlacements, savePlacementsFromFile, savePlacementsFromFound, wasGuessed } from "@/server/board";
import { bomRowsFromFound, findParts, FOUND_BOM_MAPPING, FROM_GERBERS, partsFromPlacements, type FoundParts } from "@/lib/board/find-parts";
import { lookUpAfterMatch } from "@/server/jobs";
import { choiceCheck } from "@/server/found-parts";
import { EMPTY_JOB, carriedJob, packWithJob, readJobSpec } from "@/lib/bom/job-spec";

export type ActionState = { error?: string } | undefined;

type Template = { signature: string; mapping: ColumnMapping; savedAt: string };

const MAX_ROWS = 5000;

const codeFrom = (name: string) =>
  name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24) || "NEW";

/** Why a step failed, in words: the error's own message, else a plain "could not be read". */
const reason = (e: unknown) => (e instanceof Error && e.message ? e.message.replace(/\.$/, "") : "it could not be read");

/** A board-file failure kept on the revision: a red finding of the upload, and what the footprint match says of it. */
async function keepBoardProblem(revisionId: string, pack: Record<string, unknown> | null, problem: BoardProblem) {
  const base: PackSummary = readPackSummary(pack) ?? { sheets: [], placementSource: null, placements: 0, notFitted: [], added: [], findings: [], board: null, boardNotes: [] };
  const kept = { ...(pack ?? {}), ...base, findings: [...base.findings, { level: "red" as const, text: `Board files: ${problem.text}` }], boardProblem: problem };
  await db.bomRevision.update({ where: { id: revisionId }, data: { pack: kept as unknown as Prisma.InputJsonValue } });
}

const uploadSchema = z.object({
  customerId: z.string().optional(),
  newCustomer: z.string().trim().max(120).optional(),
  project: z.string().trim().min(1, "Project name is required").max(120),
  bomName: z.string().trim().min(1, "BoM name is required").max(120),
  revision: z.string().trim().min(1, "Revision is required").max(20),
  buildQty: z.coerce.number().int().min(1, "Build qty must be at least 1").max(10_000_000),
  stage: z.enum(["PROTOTYPE", "NPI", "PRODUCTION"]),
});

export async function uploadBom(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser("bom.write");
  const parsed = uploadSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const input = parsed.data;

  // A quick look's board can stand in for the BoM file: its components, read off the Gerbers, become the rows.
  const previewId = typeof form.get("previewId") === "string" ? String(form.get("previewId")) : "";
  const preview = previewId ? await db.boardPreview.findUnique({ where: { id: previewId } }) : null;
  let found = (preview?.components ?? null) as FoundParts | null;
  let fromBoard = form.get("useFound") === "1";

  const file = form.get("file");
  const hasFile = file instanceof File && file.size > 0;
  // Board files (Gerber zip or layers, drill, centroid), or the Gerbers of a quick look. Read first: with no BoM
  // file, the Gerbers alone are enough to start — their components become the BoM.
  let boardUploads = form.getAll("boardFiles").filter((f): f is File => f instanceof File && f.size > 0);
  // A placement (XY) file given where the BoM goes says where the parts sit, not what they are: it goes with the board
  // files. With Gerbers the board's parts make the BoM (as Gerbers alone do); without, the person is told what to add.
  let placedNote: string | null = null;
  if (hasFile && isPlacementOnly({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })) {
    boardUploads = [...boardUploads.filter((f) => !(f.name === file.name && f.size === file.size)), file];
    placedNote = file.name;
  }
  // The BoM sent among the board files (a customer's workbook beside the Gerber zip): a spreadsheet there that reads as
  // a BoM is the BoM, not the pick-and-place file. Its placement sheet still says where the parts sit.
  const sent = hasFile && !placedNote ? file : null;
  let bomFile: File | null = sent;
  let packRead: JobPack | null = null;
  // The same workbook given as the BoM and again among the board files is the BoM only.
  if (sent) boardUploads = boardUploads.filter((f) => !(f.name === sent.name && f.size === sent.size));
  else if (!fromBoard) {
    const sheets = boardUploads.filter((f) => BOM_AMONG_BOARD_FILES.test(f.name) && f.size <= MAX_BOM_BYTES && f.name !== placedNote);
    const among = bomAmong(await Promise.all(sheets.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
    if (among) {
      const taken = sheets[among.index];
      bomFile = taken;
      packRead = among.pack;
      boardUploads = boardUploads.filter((f) => f !== taken);
    }
  }
  if (boardUploads.reduce((s, f) => s + f.size, 0) > MAX_UPLOAD_BYTES) return { error: "Board files exceed 20 MB in total." };
  let board: BoardFiles | null = null;
  if (boardUploads.length) {
    try {
      board = sortBoardFiles(await openArchives(await Promise.all(boardUploads.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))));
    } catch (e) {
      return { error: `Board files: ${e instanceof Error ? e.message : "could not be read"}` };
    }
    if (!board.gerbers.length && !board.centroid) return { error: "No Gerber, drill or centroid files among the board files." };
  }
  if (placedNote && !bomFile && !board?.gerbers.length)
    return { error: `“${placedNote}” is a placement (XY) file — it says where the parts sit, not what they are. Upload it with the Gerbers, and add the BoM file to know the parts.` };

  let rows: string[][];
  let sheetName: string | null = null;
  let fileName: string;
  // A workbook can carry more than the BoM: the placement report, load lists, not-fitted lists (src/lib/bom/workbook.ts).
  let pack: JobPack | null = null;
  if (fromBoard) {
    if (!preview) return { error: "That quick look is gone — upload the Gerbers again." };
    if (!found?.parts.length) return { error: "No components were found on that board — upload its BoM file instead." };
    rows = bomRowsFromFound(found);
    fileName = `${preview.name} — ${FROM_GERBERS}`;
  } else if (!bomFile && board?.gerbers.length) {
    // Gerbers only: read the parts off the board (designators from a pick-and-place file or the Gerbers, else from the silkscreen and the pads).
    try {
      found = findParts(board.gerbers, board.centroid ? placementText(board.centroid.name, board.centroid.bytes) : null);
    } catch {
      found = null;
    }
    // The files name no parts of their own: read the silkscreen's designators and the pads, as a quick look does,
    // so the same Gerbers give the same parts whichever way they come in.
    if (!found || wasGuessed(found)) {
      try {
        const { artwork } = await renderGerbers(board.gerbers, { maskColor: "green", finish: "ENIG" });
        found = fromDrawings(found ?? { source: "none", parts: [], notes: [] }, artwork.layers);
      } catch {
        // The old reading, if any, stands.
      }
    }
    if (!found?.parts.length) return { error: "No components could be read off these Gerbers. Add the BoM file as well, or a pick-and-place file." };
    fromBoard = true;
    rows = bomRowsFromFound(found);
    fileName = `${input.bomName} — ${FROM_GERBERS}`;
  } else {
    if (!bomFile) return { error: "Choose a BoM file, or Gerber files, to upload." };
    if (bomFile.size > MAX_BOM_BYTES) return { error: "File is larger than 10 MB." };
    // The BoM sheet(s) the person chose on the upload form, when the file has several that read like one.
    const bomSheets = form.getAll("bomSheet").filter((v): v is string => typeof v === "string" && !!v);
    try {
      pack = packRead ?? readJobPack(new Uint8Array(await bomFile.arrayBuffer()), bomFile.name, { bomSheets });
      rows = pack.rows;
      sheetName = pack.bomSheets.length > 1 ? pack.bomSheets.join(" + ").slice(0, 190) : pack.bomSheet;
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Could not read the file." };
    }
    fileName = bomFile.name;
  }
  if (rows.length < 2) return { error: "The file has no table rows." };
  if (rows.length > MAX_ROWS) return { error: `BoM has ${rows.length} rows; the limit is ${MAX_ROWS}.` };

  // Resolve customer → project → BoM, creating what doesn't exist yet.
  let customer = input.customerId && input.customerId !== "new" ? await db.customer.findUnique({ where: { id: input.customerId } }) : null;
  if (!customer) {
    if (!input.newCustomer) return { error: "Pick a customer or enter a new customer name." };
    const existing = await db.customer.findFirst({ where: { name: { equals: input.newCustomer, mode: "insensitive" } } });
    customer = existing ?? (await db.customer.create({ data: { name: input.newCustomer, code: `${codeFrom(input.newCustomer)}-${Date.now().toString(36).slice(-4).toUpperCase()}` } }));
  }
  let project =
    (await db.project.findFirst({ where: { customerId: customer.id, name: { equals: input.project, mode: "insensitive" } } })) ??
    (await db.project.create({
      data: { customerId: customer.id, name: input.project, stage: input.stage, code: `${codeFrom(input.project)}-${Date.now().toString(36).slice(-4).toUpperCase()}` },
    }));
  const bom =
    (await db.bom.findFirst({ where: { projectId: project.id, name: { equals: input.bomName, mode: "insensitive" } } })) ??
    (await db.bom.create({ data: { projectId: project.id, name: input.bomName } }));
  const already = await db.bomRevision.findUnique({ where: { bomId_revision: { bomId: bom.id, revision: input.revision } }, select: { id: true, sourceFileName: true, board: { select: { id: true, widthMm: true, heightMm: true } } } });
  if (already) {
    // The same file uploaded again under the same BoM and revision: open what is there instead of refusing. Board files
    // sent with it are the board the user means. Gerbers of another board than the one on file (another size) replace
    // it together with the part positions read for it, so nothing of the old board is left beside the new one; the
    // same board's Gerbers are drawn again and its positions kept. A placement file replaces the positions read from
    // a file. Then, as for any BoM with its board, the footprint match.
    if (already.sourceFileName !== fileName) return { error: `${bom.name} rev ${input.revision} came from another file (${already.sourceFileName}). Use a new revision label for this one.` };
    let replaced = false;
    if (board && (board.gerbers.length || board.centroid)) {
      try {
        if (board.gerbers.length) {
          const saved = await saveGerbers(db, already.id, board.gerbers, { panel: board.panel });
          if (already.board && !sameBoardSize(already.board, saved)) {
            await removeBoardFiles(db, already.id);
            await saveGerbers(db, already.id, board.gerbers, { panel: board.panel });
            replaced = true;
          }
        }
        if (board.centroid) await savePlacementsFromFile(db, already.id, board.centroid.name, board.centroid.bytes);
      } catch (e) {
        return { error: `Board files: ${e instanceof Error ? e.message : "could not be read"}` };
      }
    }
    const matched = await matchWithReadColumns(db, already.id, { userId: user.id, via: "uploaded-again", needBoard: true });
    // New Gerbers under a BoM matched before: the parts no file placed are placed from the silkscreen and the pads.
    if (matched && board?.gerbers.length && (replaced || !already.board)) await placeFromBoard(db, already.id);
    await db.auditLog.create({ data: { userId: user.id, action: "bom.reopen", entity: "BomRevision", entityId: already.id, data: { file: fileName, boardFiles: boardUploads.map((f) => f.name), boardReplaced: replaced } } });
    revalidatePath("/boms");
    revalidatePath(`/boms/${already.id}`, "layout");
    redirect(matched ? `/boms/${already.id}/match` : `/boms/${already.id}/map`);
  }

  // Header + mapping: a saved customer template wins when the customer's own header row is identical (the columns the
  // upload adds after it — a count, a section, joined alternates — are mapped automatically). Rows made from the board
  // have their own known mapping.
  const headerRow = fromBoard ? 0 : (pack?.headerRow ?? detectHeaderRow(rows));
  const own = pack?.ownColumns ? Math.min(pack.ownColumns, rows[headerRow].length) : rows[headerRow].length;
  const signature = headerSignature(rows[headerRow].slice(0, own));
  const templates = (customer.bomTemplates ?? []) as Template[];
  const template = fromBoard ? undefined : templates.find((t) => t.signature === signature && t.mapping.length === own);
  const auto = autoMap(rows[headerRow], rows.slice(headerRow + 1));
  const mapping = fromBoard ? FOUND_BOM_MAPPING : template ? templateMapping(template.mapping, auto.mapping, own) : auto.mapping;

  // What the file says beyond the BoM table: designators that are on the board and not fitted become not-fitted
  // lines, the bare board's line becomes the board spec, the sheets and the file's own totals are checked against the
  // BoM, and the details (name, part number, revision, board) go where the app keeps them.
  let summary: PackSummary | null = null;
  if (pack) {
    const read = summarisePack(pack, { rows, headerRow, mapping, boardNotes: board?.notes ?? [] });
    rows = read.rows;
    summary = read.summary;
    // A revision the file itself states (not one read off the file name alone) that differs from the one typed.
    const fileRev = pickDetail(pack.details, "revision");
    if (fileRev && fileRev.via !== "file-name" && !sameRevision(fileRev.value, input.revision)) summary.findings.push({ level: "amber", text: `This upload is rev ${input.revision}; the file says rev ${fileRev.value} (${fileRev.from}).` });
    if (!summaryWorthKeeping(summary)) summary = null;
    // The file's own words fill what the project does not say yet (the bare board's line first, then a details
    // sheet); what the project already says stays.
    const spec = read.spec;
    const fromLine = spec ? { layers: spec.layers, thicknessMm: spec.thicknessMm, finish: spec.finish, mask: spec.mask, silk: spec.silk, sizeMm: spec.sizeMm, copperOz: spec.copperOz, material: spec.material } : {};
    const said = Object.fromEntries(Object.entries({ ...boardSpecFromDetails(pack.details), ...fromLine }).filter(([, v]) => v !== undefined));
    if (Object.keys(said).length) {
      const current = (project.boardSpec ?? {}) as Record<string, unknown>;
      const merged = { ...said, ...current };
      if (JSON.stringify(merged) !== JSON.stringify(current)) project = await db.project.update({ where: { id: project.id }, data: { boardSpec: merged as Prisma.InputJsonValue } });
    }
    // The assembly's own number, when the BoM does not have one yet.
    const partNumber = pickDetail(pack.details, "partNumber");
    if (partNumber && !bom.assemblyPartNumber) await db.bom.update({ where: { id: bom.id }, data: { assemblyPartNumber: partNumber.value.slice(0, 60) } });
  } else if (board?.notes.length) {
    summary = { sheets: [], placementSource: null, placements: 0, notFitted: [], added: [], findings: [], board: null, boardNotes: board.notes };
  }
  // Columns the upload can take without asking (a saved template, or an automatic mapping it is sure of): the mapping
  // page is skipped and the footprint match opens (src/lib/bom/certain-mapping.ts).
  const columns: Certainty | null = pack ? certainMapping({ rows, headerRow, mapping, confidence: auto.confidence, bomFound: pack.bomFound, template: !!template }) : null;

  // A new revision of a BoM that already has one starts with that product's process, IPC class, manual operations
  // and blocked lots (src/lib/bom/job-spec.ts) — a leaded class 3 product does not go back to the defaults because
  // its BoM was revised. They are marked as carried over until somebody sets them here.
  const earlier = await db.bomRevision.findFirst({ where: { bomId: bom.id }, orderBy: { createdAt: "desc" }, select: { revision: true, pack: true } });
  const packToKeep = packWithJob(summary, earlier ? carriedJob(readJobSpec(earlier.pack), earlier.revision) : EMPTY_JOB);

  const revision = await db.bomRevision.create({
    data: {
      bomId: bom.id,
      revision: input.revision,
      status: fromBoard ? "MAPPED" : "DRAFT",
      sourceFileName: fileName,
      sheetName,
      rawRows: rows,
      headerRow,
      columnMapping: mapping,
      pack: (packToKeep ?? undefined) as Prisma.InputJsonValue | undefined,
      // The file's own notes (scope, build remarks), each with where it was read.
      notes: pack?.details.notes.length ? pack.details.notes.map((n) => `${n.text} — ${n.from}`).join("\n").slice(0, 8000) : undefined,
      buildQty: input.buildQty,
      uploadedById: user.id,
    },
  });
  let boardNote = "";
  // What went wrong with the board files, kept on the revision and said where the board is looked at (the mapping
  // page, the BoM, the footprint match) — never only a flag in the address while the pages that follow look as if
  // the files read cleanly. Gerbers that could not be read stop at the mapping page; a placement file that could not
  // be read does not stop anything: it is left out, and the parts are placed from the silkscreen and the pads.
  let boardProblem: BoardProblem | null = null;
  let fromPlacements = false;
  try {
    if (board?.gerbers.length) await saveGerbers(db, revision.id, board.gerbers, { panel: board.panel });
    else if (preview)
      await db.boardModel.create({
        data: {
          revisionId: revision.id,
          source: "gerber",
          widthMm: preview.widthMm,
          heightMm: preview.heightMm,
          layerCount: preview.layerCount,
          thicknessMm: preview.thicknessMm,
          finish: preview.finish,
          maskColor: preview.maskColor,
          silkColor: preview.silkColor,
          files: (preview.files ?? undefined) as Prisma.InputJsonValue | undefined,
          artwork: (preview.artwork ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      });
  } catch (e) {
    console.error(`BoM revision ${revision.id}: the Gerbers could not be read`, e);
    boardNote = "boardError=1";
    boardProblem = { file: null, step: "gerbers", text: `The Gerbers could not be read (${reason(e)}). There is no board to check the footprints against: add the board files again.` };
  }
  if (!boardNote) try {
    if (board?.centroid) {
      // Saved, then set on their pads.
      await savePlacementsFromFile(db, revision.id, board.centroid.name, board.centroid.bytes);
      // Gerbers and a placement file, no BoM: the BoM is the file's own designators, each named by the land it is
      // set on — not the silkscreen's reading, which misses some and reads others the file does not place.
      if (fromBoard && !preview && board.gerbers.length) {
        const made = await rowsFromPlacements(revision.id);
        if (made) {
          found = made.found;
          rows = made.rows;
          fromPlacements = true;
          await db.bomRevision.update({ where: { id: revision.id }, data: { rawRows: rows } });
        }
      }
    }
    // No pick-and-place file among the board files: the workbook's own placement sheet says where the parts sit.
    else if (pack?.placements.length) await savePlacements(db, revision.id, pack.placements);
    else if (fromBoard && found) await savePlacementsFromFound(db, revision.id, found.parts, { onPads: found.reader === "silk", marks: found.marks, readerVersion: found.readerVersion });
    else {
      // No pick-and-place file: Gerbers that name their pads (X2) or carry a component layer still say where each part sits.
      // Parts a quick look read off the silkscreen are not saved here: with the BoM's lines known they are read again
      // against its designators and packages (placeFromBoard, below).
      const read = board?.gerbers.length ? findParts(board.gerbers) : found;
      if (hasRealDesignators(read) && read.source !== "silkscreen") await savePlacementsFromFound(db, revision.id, read.parts);
    }
  } catch (e) {
    const file = board?.centroid?.name ?? null;
    console.error(`BoM revision ${revision.id}: the part positions could not be read${file ? ` from ${file}` : ""}`, e);
    boardProblem = {
      file,
      step: "placements",
      text: file
        ? `${file} was taken as the pick-and-place file and could not be read (${reason(e)}). It is not used: the parts are placed from the silkscreen and the pads, so check the placements by eye.`
        : `The part positions could not be read (${reason(e)}). The parts are placed from the silkscreen and the pads, so check the placements by eye.`,
    };
  }
  if (boardProblem) await keepBoardProblem(revision.id, packToKeep, boardProblem);
  await db.auditLog.create({
    data: {
      userId: user.id,
      action: fromBoard ? "bom.fromBoard" : "bom.upload",
      entity: "BomRevision",
      entityId: revision.id,
      data: { file: fileName, rows: rows.length, template: !!template, boardFiles: boardUploads.map((f) => f.name), preview: preview?.id ?? null, components: fromBoard ? found?.source : undefined, gerbersOnly: fromBoard && !preview, sheets: pack?.sheets.map((s) => `${s.name}: ${s.kind}${s.used ? "" : " (not used)"}`), bomSheets: pack?.bomSheets, details: pack?.details.items.filter((d) => d.key).map((d) => `${d.key}: ${d.value}`), panel: board?.panel ? board.panel.count : undefined },
    },
  });
  if (fromBoard) {
    // Nothing to map: match the generated rows and open the footprint match (step 3).
    await ingestRevision(db, revision.id);
    await linkPlacements(db, revision.id);
    // The lines' bodies can move a part onto another land: a BoM made from where the parts stand is made again from
    // where they stand now, so it says what the board says. Linked without moving them again.
    if (fromPlacements) {
      const again = await rowsFromPlacements(revision.id);
      if (again && JSON.stringify(again.rows) !== JSON.stringify(rows)) {
        await db.bomRevision.update({ where: { id: revision.id }, data: { rawRows: again.rows } });
        await ingestRevision(db, revision.id);
        await linkPlacements(db, revision.id, { align: false });
      }
    }
    await lookUpAfterMatch(revision.id, user.id);
    revalidatePath("/boms");
    redirect(`/boms/${revision.id}/match`);
  }
  // The columns are certain and the board files were read: what confirming the mapping does, without the page — match
  // the lines, point the placements (saved before the lines existed) at them, and open the footprint match. No template
  // is saved: a template means a person confirmed the columns. A board that could not be read goes to the mapping page,
  // which says so.
  let matchNote = "";
  // A BoM with its board (Gerbers, a quick look's board, or a pick-and-place file) goes straight to the footprint match
  // with the columns the reader took; they stay one click away there ("Check columns"). Only columns that cannot be
  // used at all (nothing to match a line by, no quantity or designators) still stop at the mapping page.
  // A BoM sent with its board is checked against it designator by designator: with no designator column read, it
  // stops at the mapping page so the column is named, instead of going on to a board with nothing on it.
  const withBoard = !!board?.gerbers.length || !!preview || !!board?.centroid;
  const pairedBoardUpload = withBoard && !mappingProblem(mapping) && mapping.includes("refDes");
  if (withBoard && !mapping.includes("refDes") && !matchNote) matchNote = "noRefDes=1";
  if ((columns?.certain || pairedBoardUpload) && !boardNote) {
    let matched = false;
    try {
      await db.bomRevision.update({ where: { id: revision.id }, data: { status: "MAPPED" } });
      await ingestRevision(db, revision.id);
      await linkPlacements(db, revision.id);
      // No file placed the parts: the silkscreen's designators and the pads do, now that the lines are known.
      await placeFromBoard(db, revision.id);
      await lookUpAfterMatch(revision.id, user.id);
      matched = true;
    } catch (e) {
      // Back to the mapping page, which says the columns were recognised but matching failed. Confirming the columns
      // there matches the lines again (ingestRevision replaces any lines this attempt wrote).
      console.error(`Automatic matching failed for BoM revision ${revision.id}:`, e);
      matchNote = "matchError=1";
      await db.bomRevision.update({ where: { id: revision.id }, data: { status: "DRAFT" } }).catch(() => undefined);
    }
    if (matched) {
      await db.auditLog.create({
        data: { userId: user.id, action: "bom.map", entity: "BomRevision", entityId: revision.id, data: { saveTemplate: false, auto: true, via: columns?.certain ? columns.via : "paired-board-upload", reviewColumns: !columns?.certain, columns: decidingColumns(rows[headerRow], mapping) } },
      });
      revalidatePath("/boms");
      redirect(`/boms/${revision.id}/match`);
    }
  }
  const query = [template ? "template=1" : "", boardNote, matchNote].filter(Boolean).join("&");
  redirect(`/boms/${revision.id}/map${query ? `?${query}` : ""}`);
}

const mappingSchema = z.object({
  revisionId: z.string().min(1),
  headerRow: z.number().int().min(0),
  mapping: z.array(z.string().nullable()),
  saveTemplate: z.boolean(),
});

export async function confirmMapping(input: z.infer<typeof mappingSchema>): Promise<ActionState> {
  const user = await requireUser("bom.write");
  const parsed = mappingSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid mapping." };
  const { revisionId, headerRow, saveTemplate } = parsed.data;
  const mapping: ColumnMapping = parsed.data.mapping.map((f) => (isBomField(f) ? f : null));

  const problem = mappingProblem(mapping);
  if (problem) return { error: problem };

  const rev = await db.bomRevision.findUnique({ where: { id: revisionId }, include: { bom: { include: { project: { include: { customer: true } } } } } });
  if (!rev) return { error: "BoM revision not found." };
  const rows = (rev.rawRows ?? []) as string[][];
  if (headerRow >= rows.length || mapping.length !== rows[headerRow].length) return { error: "Mapping does not fit the file." };

  await db.bomRevision.update({ where: { id: revisionId }, data: { headerRow, columnMapping: mapping, status: "MAPPED" } });

  if (saveTemplate) {
    // Saved for the customer's own header: the columns the upload added after it are not part of their file.
    const customer = rev.bom.project.customer;
    const kept = readPackSummary(rev.pack)?.ownColumns;
    const own = kept && headerRow === rev.headerRow ? Math.min(kept, mapping.length) : mapping.length;
    const signature = headerSignature(rows[headerRow].slice(0, own));
    const templates = ((customer.bomTemplates ?? []) as Template[]).filter((t) => t.signature !== signature);
    templates.push({ signature, mapping: mapping.slice(0, own), savedAt: new Date().toISOString() });
    await db.customer.update({ where: { id: customer.id }, data: { bomTemplates: templates as unknown as Prisma.InputJsonValue } });
  }

  await ingestRevision(db, revisionId);
  // Lines were re-created: point an uploaded centroid's placements at them again. A board with no placement file
  // has its parts placed from the silkscreen and the pads, against the lines as they are now.
  await linkPlacements(db, revisionId);
  await placeFromBoard(db, revisionId);
  await lookUpAfterMatch(revisionId, user.id);
  await db.auditLog.create({ data: { userId: user.id, action: "bom.map", entity: "BomRevision", entityId: revisionId, data: { saveTemplate } } });
  revalidatePath("/boms");
  // First the question that decides everything else: can our machines build it? Then board, parts, box, price.
  redirect(`/boms/${revisionId}/match`);
}

/**
 * Takes one of the matcher's candidates for a line (the BoM grid's "Use this"), or clears the line's part. The same
 * check as the Components step (fix workbook RC-3, src/server/found-parts.ts `choiceCheck`): a candidate that is not
 * the line's own part and not a drop-in for what it asks — an equivalent by value, a near part number, a part taken
 * before as a deviation — is never written with one call. The caller has to send `deviation`; the line is then marked
 * for review and the reasons are kept on the match.
 */
export async function selectMatch(lineId: string, partId: string | null, deviation = false): Promise<{ error?: string; message?: string; needsDeviation?: boolean } | undefined> {
  const user = await requireUser("bom.write");
  const line = await db.bomLine.findUnique({ where: { id: lineId }, include: { matches: true } });
  if (!line) return { error: "Line not found." };
  const match = partId ? line.matches.find((m) => m.partId === partId) : null;
  if (partId && !match) return { error: "That part is not a candidate for this line." };

  const check = partId ? await choiceCheck(lineId, partId) : null;
  if (check && !check.direct && !deviation) return { error: `Not the part line ${line.lineNo} asks for (${check.why.join("; ")}). Confirm it as a deviation.`, needsDeviation: true };
  const deviates = !!check && !check.direct;
  const reason = deviates ? `Deviation from ${check!.asked ?? "the BoM's part"}: ${check!.why.join("; ")} — taken on the BoM by ${user.name ?? user.email}, needs engineering approval` : null;

  await db.$transaction([
    db.bomLineMatch.updateMany({ where: { bomLineId: lineId }, data: { selected: false } }),
    ...(partId ? [db.bomLineMatch.updateMany({ where: { bomLineId: lineId, partId }, data: { selected: true, ...(reason ? { reason } : {}) } })] : []),
    db.bomLine.update({ where: { id: lineId }, data: { partId, needsReview: !partId || deviates } }),
  ]);
  await scoreRevision(db, line.revisionId);
  await db.auditLog.create({ data: { userId: user.id, action: "bom.selectMatch", entity: "BomLine", entityId: lineId, data: { partId, ...(deviates ? { deviation: check!.why } : {}) } } });
  revalidatePath(`/boms/${line.revisionId}`);
  return deviates ? { message: "Taken as a deviation — marked for engineering review" } : undefined;
}

const ALT_REASON = { DROP_IN: "Drop-in", PIN_TO_PIN: "Pin-to-pin", FUNCTIONAL: "Functional", UPGRADE: "Upgrade" } as const;

/**
 * Moves a line onto a recorded alternate of its current part. Both parts stay as candidates, so
 * the line can be switched back; a functional alternate flags the line for engineering review.
 */
export async function switchToAlternate(lineId: string, altPartId: string): Promise<ActionState> {
  const user = await requireUser("bom.write");
  const line = await db.bomLine.findUnique({ where: { id: lineId }, select: { partId: true, revisionId: true } });
  if (!line?.partId) return { error: "Match this line to a part first." };
  const from = line.partId;
  const alt = await db.alternate.findUnique({ where: { partId_altPartId: { partId: from, altPartId } }, include: { part: { select: { mpn: true } } } });
  if (!alt) return { error: "That part is not a recorded alternate for this line." };
  const reason = `${ALT_REASON[alt.type]} alternate for ${alt.part.mpn}${alt.approvedBy ? ` (approved by ${alt.approvedBy})` : ""}`;
  await db.$transaction([
    db.bomLineMatch.upsert({
      where: { bomLineId_partId: { bomLineId: lineId, partId: from } },
      create: { bomLineId: lineId, partId: from, method: "MANUAL", confidence: 100, reason: "Original part" },
      update: {},
    }),
    db.bomLineMatch.upsert({
      where: { bomLineId_partId: { bomLineId: lineId, partId: altPartId } },
      create: { bomLineId: lineId, partId: altPartId, method: "MANUAL", confidence: alt.confidence, reason },
      update: { reason },
    }),
    db.bomLineMatch.updateMany({ where: { bomLineId: lineId }, data: { selected: false } }),
    db.bomLineMatch.updateMany({ where: { bomLineId: lineId, partId: altPartId }, data: { selected: true } }),
    db.bomLine.update({ where: { id: lineId }, data: { partId: altPartId, needsReview: alt.type === "FUNCTIONAL" } }),
  ]);
  await scoreRevision(db, line.revisionId);
  await db.auditLog.create({ data: { userId: user.id, action: "bom.useAlternate", entity: "BomLine", entityId: lineId, data: { from, to: altPartId, type: alt.type } } });
  revalidatePath(`/boms/${line.revisionId}`);
}

export async function setBuildQty(revisionId: string, buildQty: number): Promise<ActionState> {
  await requireUser("bom.write");
  if (!Number.isInteger(buildQty) || buildQty < 1 || buildQty > 10_000_000) return { error: "Build qty must be a whole number ≥ 1." };
  const before = await db.bomRevision.findUnique({ where: { id: revisionId }, select: { buildQty: true } });
  if (!before) return { error: "That BoM revision no longer exists." };
  await db.bomRevision.update({ where: { id: revisionId }, data: { buildQty } });
  // The quantities priced side by side follow: the bare board, the components and the estimate all price at the
  // build quantity, so a list made for the old one is made again for the new one.
  const draft = await db.customerQuote.findFirst({ where: { revisionId, status: "DRAFT" }, orderBy: { createdAt: "desc" }, select: { id: true, quantities: true } });
  if (draft) await db.customerQuote.update({ where: { id: draft.id }, data: { quantities: quantitiesAfter(draft.quantities, before.buildQty, buildQty) } });
  await scoreRevision(db, revisionId);
  revalidatePath(`/boms/${revisionId}`, "layout");
  revalidatePath("/boms");
}

/** BoM rows for a board's placements as they stand on their pads (Gerbers and a placement file, no BoM). */
async function rowsFromPlacements(revisionId: string): Promise<{ found: FoundParts; rows: string[][] } | null> {
  const placed = await db.placement.findMany({ where: { revisionId }, orderBy: { refDes: "asc" }, select: { refDes: true, x: true, y: true, rotation: true, side: true, footprint: true, value: true, pins: true, mount: true, copper: true, padCount: true } });
  if (!placed.length) return null;
  const found = partsFromPlacements(placed);
  return { found, rows: bomRowsFromFound(found) };
}
