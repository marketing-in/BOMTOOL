"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CircuitBoard, FileSpreadsheet, FileUp, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { replaceBomFile } from "@/app/(app)/boms/replace-actions";
import type { RevisionImpact } from "@/lib/bom/delete";
import { BoardUploadForm } from "@/components/viewer/board-upload-form";
import { DeleteRevisionDialog, RemoveBoardFilesButton } from "@/components/bom/delete-controls";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

/**
 * The BoM's two files on its first step (Phase 66): the BoM file and the Gerbers, each with Replace and Delete. A
 * replaced file is read straight away and the footprint check (step 3) opens: that is where a BoM and its board
 * start.
 */
export function BomFiles({ revisionId, bom, board, impact }: { revisionId: string; bom: { name: string | null; sheet: string | null; lines: number }; board: { gerbers: boolean; layers: number; size: string | null; placements: number }; impact: RevisionImpact | null }) {
  const [deleting, setDeleting] = useState(false);
  const hasBoard = board.gerbers || board.placements > 0;
  return (
    <section aria-label="Files" className="mb-4 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2">
      <Row
        icon={FileSpreadsheet}
        title="BoM file"
        name={bom.name ?? "—"}
        note={[bom.sheet ? `sheet “${bom.sheet}”` : null, `${bom.lines.toLocaleString("en-IN")} lines`].filter(Boolean).join(" · ")}
      >
        <ReplaceBom revisionId={revisionId} />
        {impact ? (
          <>
            <Button variant="outline" className="h-9 gap-1.5" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4 text-destructive" aria-hidden /> Delete
            </Button>
            <DeleteRevisionDialog revisionId={revisionId} impact={impact} open={deleting} onOpenChange={setDeleting} />
          </>
        ) : null}
      </Row>
      <Row
        icon={CircuitBoard}
        title="Gerber files"
        name={board.gerbers ? `${board.layers} copper layers${board.size ? ` · ${board.size}` : ""}` : board.placements ? "No Gerbers" : "Not uploaded"}
        note={board.placements ? `${board.placements.toLocaleString("en-IN")} part positions` : board.gerbers ? "No part positions" : "Add them to check the footprints"}
      >
        <BoardDialog revisionId={revisionId} replace={hasBoard} />
        {hasBoard ? <RemoveBoardFilesButton revisionId={revisionId} /> : null}
      </Row>
    </section>
  );
}

function Row({ icon: Icon, title, name, note, children }: { icon: typeof FileSpreadsheet; title: string; name: string; note: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 bg-card px-4 py-3">
      <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-xs text-muted-foreground">{title}</div>
        <div className="num truncate text-sm font-medium" title={name}>{name}</div>
        <div className="truncate text-xs text-muted-foreground">{note}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

function ReplaceBom({ revisionId }: { revisionId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setFile(null); }}>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-9 gap-1.5"><RefreshCw className="size-4" aria-hidden /> Replace</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Replace the BoM file</DialogTitle>
          <DialogDescription>The lines are read again from the new file. The Gerbers, part positions and build quantity stay; the footprint check opens next.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!file) return;
            const fd = new FormData();
            fd.append("file", file);
            start(async () => {
              const r = await replaceBomFile(revisionId, fd).catch(() => ({ error: "The upload did not go through. Try again." }) as const);
              if ("error" in r && r.error) {
                toast.error(r.error);
                return;
              }
              toast.success(("message" in r && r.message) || "BoM file replaced");
              setOpen(false);
              if ("nextHref" in r && r.nextHref) router.push(r.nextHref);
              else router.refresh();
            });
          }}
        >
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center hover:border-foreground/30 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
            <input type="file" accept=".xlsx,.xls,.xlsm,.csv,.tsv,.txt" className="sr-only" aria-label="New BoM file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <FileUp className="size-6 text-muted-foreground" aria-hidden />
            <span className="text-sm font-medium">{file ? file.name : "Choose the new BoM file"}</span>
            <span className="text-xs text-muted-foreground">.xlsx .xls .csv</span>
          </label>
          <Button type="submit" className="h-10 w-full" disabled={!file || pending}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />} Replace and check footprints
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function BoardDialog({ revisionId, replace }: { revisionId: string; replace: boolean }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-9 gap-1.5">
          {replace ? <RefreshCw className="size-4" aria-hidden /> : <FileUp className="size-4" aria-hidden />} {replace ? "Replace" : "Add Gerbers"}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{replace ? "Replace the Gerber files" : "Add the Gerber files"}</DialogTitle>
          <DialogDescription>{replace ? "The old Gerbers and part positions are deleted, the new ones read," : "The files are read,"} and the footprint check opens next.</DialogDescription>
        </DialogHeader>
        <BoardUploadForm revisionId={revisionId} replace={replace} />
      </DialogContent>
    </Dialog>
  );
}
