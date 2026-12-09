"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { MAX_BOM_BYTES } from "@/lib/bom/parse";
import { autoMap, detectHeaderRow, headerSignature, templateMapping } from "@/lib/bom/columns";
import { readJobPack, summarisePack, summaryWorthKeeping } from "@/lib/bom/workbook";
import { mappingProblem } from "@/lib/bom/fields";
import { certainMapping } from "@/lib/bom/certain-mapping";
import { matchWithReadColumns } from "@/server/auto-match";
import { packWithJob, readJobSpec } from "@/lib/bom/job-spec";

type Template = { signature: string; mapping: (string | null)[] };
const MAX_ROWS = 20_000;

/**
 * "Replace BoM file" on the BoM step (Phase 66): a corrected file goes into the same revision — its Gerbers, part
 * positions, build quantity and choices stay. The lines are read again from the new file; columns the upload can
 * take without asking (a saved template, or a mapping it is sure of) are matched at once and the footprint check
 * opens; otherwise the mapping page does. Part positions are linked to the new lines; parts placed off the
 * silkscreen are placed again for them.
 */
export async function replaceBomFile(revisionId: string, form: FormData): Promise<{ error?: string; message?: string; nextHref?: string }> {
  const user = await requireUser("bom.write");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the BoM file." };
  if (file.size > MAX_BOM_BYTES) return { error: "File is larger than 10 MB." };
  const rev = await db.bomRevision.findUnique({ where: { id: revisionId }, select: { sourceFileName: true, pack: true, bom: { select: { project: { select: { customer: { select: { bomTemplates: true } } } } } } } });
  if (!rev) return { error: "BoM revision not found." };
  const open = await db.workOrder.count({ where: { bomRevisionId: revisionId, status: { notIn: ["DONE", "CANCELLED"] } } });
  if (open) return { error: "A work order is building this BoM: complete or remove it before replacing the file." };

  let pack;
  try {
    pack = readJobPack(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not read the file." };
  }
  let rows = pack.rows;
  if (rows.length < 2) return { error: "The file has no table rows." };
  if (rows.length > MAX_ROWS) return { error: `BoM has ${rows.length} rows; the limit is ${MAX_ROWS}.` };
  // The same columns as an upload: the customer's saved template when the header is identical, else read automatically.
  const headerRow = pack.headerRow ?? detectHeaderRow(rows);
  const own = pack.ownColumns ? Math.min(pack.ownColumns, rows[headerRow].length) : rows[headerRow].length;
  const signature = headerSignature(rows[headerRow].slice(0, own));
  const template = ((rev.bom.project.customer.bomTemplates ?? []) as Template[]).find((t) => t.signature === signature && t.mapping.length === own);
  const auto = autoMap(rows[headerRow], rows.slice(headerRow + 1));
  const mapping = template ? templateMapping(template.mapping as never, auto.mapping, own) : auto.mapping;
  const read = summarisePack(pack, { rows, headerRow, mapping });
  rows = read.rows;
  const summary = summaryWorthKeeping(read.summary) ? read.summary : null;
  const sure = !mappingProblem(mapping) && certainMapping({ rows, headerRow, mapping, confidence: auto.confidence, bomFound: pack.bomFound, template: !!template }).certain;

  // The old lines go with the old file (part positions keep their place and are linked to the new lines). The new
  // file replaces what was read from the old one; the BoM's own process fields (RoHS / Non-RoHS, IPC class, blocked
  // lots, manual operations) are not from a file and stay (src/lib/bom/job-spec.ts). They are read under the row's
  // lock, as a job save reads them (job-actions.ts): a save made while the file was being read is kept, not undone.
  await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ pack: unknown }[]>`SELECT "pack" FROM "BomRevision" WHERE "id" = ${revisionId} FOR UPDATE`;
    const packToKeep = packWithJob(summary, readJobSpec(locked[0]?.pack ?? rev.pack));
    await tx.bomLine.deleteMany({ where: { revisionId } });
    await tx.bomRevision.update({
      where: { id: revisionId },
      data: {
        status: "DRAFT",
        sourceFileName: file.name,
        sheetName: pack.bomSheets.length > 1 ? pack.bomSheets.join(" + ").slice(0, 190) : pack.bomSheet,
        rawRows: rows,
        headerRow,
        columnMapping: mapping,
        pack: packToKeep ? (packToKeep as Prisma.InputJsonValue) : Prisma.DbNull,
      },
    });
  });
  await db.auditLog.create({ data: { userId: user.id, action: "bom.replaceFile", entity: "BomRevision", entityId: revisionId, data: { from: rev.sourceFileName, to: file.name, rows: rows.length, template: !!template, sure } } });

  let matched = false;
  if (sure) {
    // Matches the lines, links the part positions to them, and places a Gerber board's parts again for the new lines.
    matched = await matchWithReadColumns(db, revisionId, { userId: user.id, via: "bom-file-replaced" });
  }
  revalidatePath(`/boms/${revisionId}`, "layout");
  revalidatePath("/boms");
  return { message: `${file.name}: ${rows.length - headerRow - 1} rows read`, nextHref: matched ? `/boms/${revisionId}/match` : `/boms/${revisionId}/map` };
}
