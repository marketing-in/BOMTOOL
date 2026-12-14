import Link from "next/link";
import { notFound } from "next/navigation";
import { Box, ChevronDown, Files, Layers, Ruler, Upload } from "lucide-react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { boardStackFor } from "@/server/board-thumb";
import { BoardFitNote } from "@/components/bom/board-fit-note";
import { boardFitFor } from "@/server/workflow";
import { RiskDot } from "@/components/data/badges";
import { BoardUploadForm } from "@/components/viewer/board-upload-form";
import { RemoveBoardFilesButton } from "@/components/bom/delete-controls";
import { BoardExploded } from "@/components/viz/board-exploded";
import { Fold } from "@/components/viz/fold";
import { Figures } from "@/components/bom/figures";
import { StudioLoader } from "@/components/viewer/studio-loader";
import { getViewerData } from "@/server/board-view";
import { getDisplayCurrency } from "@/lib/prefs";
import { readFab } from "@/lib/board/fab-measure";
import { edgeSaid } from "@/lib/board/board-edge";
import { saidGroups } from "@/lib/board/stackup";
import { PLACEMENT_TERMS, placementBreakdown, termCount } from "@/lib/board/placement-counts";


/**
 * Step 2. With nothing uploaded it opens on the upload; once the files are in, it opens on what was
 * read from them — the board pulled apart layer by layer with its components (Phase 27) — and the upload folds away
 * under "Replace or add files".
 */
export default async function GerbersSection({ id }: { id: string }) {
  await requireUser("bom.write");
  const rev = await db.bomRevision.findUnique({
    where: { id },
    include: { board: { select: { source: true, files: true, widthMm: true, heightMm: true, layerCount: true, updatedAt: true, fab: true } }, _count: { select: { placements: true } } },
  });
  if (!rev) notFound();
  const files = (rev.board?.files ?? []) as { name: string; type: string; side: string; label?: string; stack?: unknown }[];
  // Fabrication drawings received with the layers (via plugging, drill drawings): listed, never drawn. A fab note is
  // no drawing: it is read for the board's build.
  const drawings = files.filter((f) => f.type === "drawing" && !f.stack).length;
  const gerbers = rev.board?.source === "gerber";
  const placements = rev._count.placements;
  const uploaded = gerbers || placements > 0;
  // What the board's size was measured on: its closed outline, or only the extent of the drawing (report defect 3).
  const edge = gerbers ? edgeSaid(readFab(rev.board?.fab)?.edge) : null;
  const [stack, viewer, fit] = uploaded
    ? await Promise.all([boardStackFor(id).catch(() => null), getDisplayCurrency().then((c) => getViewerData(id, c)).catch(() => null), boardFitFor(id).catch(() => null)])
    : [null, null, null];
  // Thickness, copper and finish as the bare-board step prices them, each with where it came from (Phase 87, P0·4):
  // a fab note among the files, the BoM, or assumed — the Gerber layers themselves never say them.
  const vb = viewer?.board;
  const build = vb?.said
    ? (() => {
        const figures = [`${vb.thickness} mm`, `${vb.copperOz ?? 1} oz copper`, vb.finish];
        const groups = saidGroups(vb.said, ["thicknessMm", "copperOz", "finish"]);
        const assumed = groups.some((g) => g.said.by === "assumed");
        return { assumed, text: `Thickness, copper and finish: ${figures.join(" · ")} — ${groups.map((g) => (groups.length > 1 ? `${g.fields.join(", ")} ${g.words}` : g.words)).join("; ")}${assumed ? ". Not in these files: confirm with the customer." : "."}` };
      })()
    : null;
  const split = viewer && !viewer.approximateLayout ? placementBreakdown(viewer.parts) : null;

  const onFile = (
    <ul className="space-y-2 text-sm" aria-label="On file">
      <li className="flex items-center gap-2">
        <RiskDot level={gerbers ? "green" : "grey"} />
        {gerbers ? `${files.length} layer files · ${rev.board!.widthMm.toFixed(1)} × ${rev.board!.heightMm.toFixed(1)} mm · ${rev.board!.layerCount} copper layers` : "No Gerbers — the board is drawn from the project spec"}
      </li>
      <li className="flex items-center gap-2">
        <RiskDot level={placements ? "green" : "grey"} />
        {placements ? `${placements} placements` : "No centroid file — part positions are estimated"}
      </li>
    </ul>
  );

  const fileList = files.length ? (
    <Fold icon={Files} title="Layer files" note={rev.board?.updatedAt ? `Last updated ${rev.board.updatedAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : undefined} figure={files.length}>
      <ul className="max-h-72 divide-y overflow-y-auto text-xs">
        {files.map((f) => (
          <li key={f.name} className="flex justify-between gap-2 px-4 py-1.5">
            <span className="num truncate">{f.name}</span>
            <span className="shrink-0 text-muted-foreground">{f.stack ? "fab note · read for the board's build" : f.type === "drawing" ? `${f.label ?? "drawing"} · not used for the board` : `${f.type} · ${f.side}`}</span>
          </li>
        ))}
      </ul>
    </Fold>
  ) : null;

  return (
    <>
      {uploaded ? (
        <div className="mb-5 flex flex-wrap justify-end gap-2">
          <RemoveBoardFilesButton revisionId={id} />
          <Link href={`/boms/${id}/viewer`} className="inline-flex h-10 items-center gap-2 rounded-md border bg-card px-3.5 text-sm font-medium outline-none transition-colors duration-150 hover:bg-part-soft focus-visible:ring-2 focus-visible:ring-ring">
            <Box className="size-4" aria-hidden /> Full 3D view
          </Link>
        </div>
      ) : null}
      {uploaded ? (
        <div className="space-y-5">
          <Figures
            items={[
              { label: "Board size", value: rev.board ? `${rev.board.widthMm.toFixed(1)} × ${rev.board.heightMm.toFixed(1)}` : "—", unit: "mm", note: edge?.note, tone: edge?.warn ? "amber" : undefined, title: edge?.text },
              { label: "Copper layers", value: rev.board?.layerCount ?? "—" },
              { label: "Layer files", value: gerbers ? files.length : "none", tone: gerbers ? undefined : "amber", note: gerbers ? (drawings ? `incl. ${drawings} fab drawing${drawings === 1 ? "" : "s"}, not drawn` : undefined) : "drawn from the project spec" },
              {
                // Every row of the placement list, split into its terms (src/lib/board/placement-counts.ts), so it is
                // not read against step 4's SMT placements or the 3D view's parts on each side (Phase 87, P2·10).
                label: PLACEMENT_TERMS.placements.label,
                value: placements || "none",
                tone: placements ? undefined : "amber",
                note: placements ? (split ? [termCount("parts", split.top + split.bottom), split.marks.total ? termCount("marks", split.marks.total) : null, split.dnp ? `${split.dnp.toLocaleString("en-IN")} DNP` : null].filter(Boolean).join(" · ") : undefined) : "positions estimated",
                title: PLACEMENT_TERMS.placements.means,
              },
            ]}
          />
          {edge ? (
            <p className={edge.warn ? "-mt-2 flex items-start gap-1.5 text-xs font-medium text-risk-amber" : "-mt-2 flex items-start gap-1.5 text-xs text-muted-foreground"}>
              <Ruler className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>Board size: {edge.text}</span>
            </p>
          ) : null}
          {build ? (
            <p className={build.assumed ? "-mt-2 flex items-start gap-1.5 text-xs font-medium text-risk-amber" : "-mt-2 flex items-start gap-1.5 text-xs text-muted-foreground"}>
              <Layers className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>{build.text}</span>
            </p>
          ) : null}
          <BoardFitNote fit={fit} />
          {viewer ? (
            <section aria-label="The assembled board">
              <StudioLoader data={viewer} />
            </section>
          ) : null}
          {stack ? (
            <Fold icon={Layers} title="Layers" note={stack.gerbers ? "The customer's own layer drawings, pulled apart" : "Drawn from the layer count on file"} open={!viewer}>
              <figure className="p-4 sm:p-6" title={stack.gerbers ? "Each sheet is the customer's own layer drawing. Thicknesses are drawn larger than life." : "No Gerbers yet: the sheets are drawn from the layer count on file."}>
                <BoardExploded revisionId={id} stack={stack} label="The board pulled apart, top to bottom" className="mx-auto max-w-3xl" />
              </figure>
            </Fold>
          ) : null}
          {fileList}
          <details className="group rounded-xl border bg-card">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-5 py-3.5 text-sm font-medium outline-none select-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <Upload className="size-4" aria-hidden />
              Replace or add files
              <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform duration-150 group-open:rotate-180" aria-hidden />
            </summary>
            <div className="border-t p-5">
              <BoardUploadForm revisionId={id} />
            </div>
          </details>
        </div>
      ) : (
        <div className="space-y-5">
          <BoardUploadForm revisionId={id} />
          {onFile}
        </div>
      )}
    </>
  );
}
