import "server-only";
import { db } from "@/lib/db";
import type { Scores } from "@/lib/bom/scores";
import { stepProgress, type SectionKey, type StepState } from "@/lib/bom/workflow";
import { workflowFor } from "@/server/workflow";
import { boardThumbFor, type BoardThumb, type ThumbPart } from "@/server/board-thumb";
import { keepProgress, keptProgress, progressStamps } from "@/server/card-progress";

/** The newest cards get the board picture and the progress bar; older ones stay plain, so a long list stays quick. */
const RICH = 24;

export type BomCardData = {
  id: string;
  name: string;
  customer: string;
  stage: string;
  partNumber: string | null;
  revision: string;
  status: string;
  lines: number;
  placements: number;
  matched: number;
  buildQty: number;
  scores: Scores | null;
  /** Lines whose part is not active any more. */
  risk: number;
  /** Lines with an issue or waiting for a review. */
  issues: number;
  /** The steps with how far each has got and the step to take next; null for older cards (not worked out) and when the caller asked for it later. */
  progress: ReturnType<typeof stepProgress> | null;
  /** One of the newest cards, which show their progress: when `progress` is null the card works it out itself, after the list is on screen. */
  rich: boolean;
  /** What the progress was (or will be) worked out from, as one stamp: the answer is kept under it (src/server/card-progress.ts). */
  stamp: string | null;
  board: BoardThumb | null;
};

/**
 * What a BoM card shows (Phase 26), newest first: the revision's own figures, where it stands in its steps and
 * its board for the picture. One query for the list, then a handful of small ones per card.
 *
 * `progress: "later"` (Phase 85, D-35): working the progress out means the whole board check for every card — seconds
 * for a large board — and the list did it again on every visit. Now each card's answer is kept until what it was
 * worked out from changes: a card whose data is unchanged comes with its kept progress at once, and only a card that
 * changed (or was never worked out) fetches its own (`cardProgress`), filling in after the list is on screen.
 */
export async function bomCards(limit?: number, opts: { progress?: "now" | "later" } = {}): Promise<BomCardData[]> {
  const revisions = await db.bomRevision.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      bom: { include: { project: { include: { customer: true } } } },
      lines: { select: { qtyPerBoard: true, dnp: true, issues: true, partId: true, needsReview: true, part: { select: { lifecycle: true } } } },
    },
  });
  const rich = revisions.slice(0, RICH);
  const later = opts.progress === "later";
  const stamps = later ? await progressStamps(rich.map((r) => r.id)).catch(() => new Map<string, string>()) : new Map<string, string>();
  const kept = later ? await keptProgress<ReturnType<typeof stepProgress>>(stamps) : new Map<string, ReturnType<typeof stepProgress>>();
  const [flows, boards] = await Promise.all([
    later ? Promise.resolve([]) : Promise.all(rich.map((r) => workflowFor(r.id).catch(() => null))),
    Promise.all(rich.map((r) => boardThumbFor(r.id).catch(() => null))),
  ]);
  return revisions.map((r, i) => {
    const states = (flows[i]?.states ?? null) as Record<SectionKey, StepState> | null;
    return {
      id: r.id,
      name: r.bom.name,
      customer: r.bom.project.customer.name,
      stage: r.bom.project.stage,
      partNumber: r.bom.assemblyPartNumber,
      revision: r.revision,
      status: r.status,
      lines: r.lines.length,
      placements: r.lines.filter((l) => !l.dnp).reduce((s, l) => s + l.qtyPerBoard, 0),
      matched: r.lines.filter((l) => l.partId).length,
      buildQty: r.buildQty,
      scores: (r.scores as Scores | null) ?? null,
      risk: r.lines.filter((l) => l.part && l.part.lifecycle !== "ACTIVE").length,
      issues: r.lines.filter((l) => l.issues.length || l.needsReview).length,
      progress: states ? stepProgress(states) : (kept.get(r.id) ?? null),
      rich: i < RICH,
      stamp: stamps.get(r.id) ?? null,
      board: slimThumb(boards[i] ?? null),
    };
  });
}

/**
 * A card's board picture as the browser draws it (src/components/viz/board-iso-lazy.tsx): each part's place and only
 * the body fields the picture reads, so a board of a thousand parts costs the list little (Phase 85, D-35).
 */
function slimThumb(t: BoardThumb | null): BoardThumb | null {
  if (!t) return null;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    ...t,
    parts: t.parts.map((p) => {
      const { kind, shape, length, width, height, color, pins, pitch } = p.body;
      const body = { kind, length: r2(length), width: r2(width), height: r2(height), ...(shape ? { shape } : {}), ...(color ? { color } : {}), ...(pins ? { pins } : {}), ...(pitch ? { pitch } : {}) };
      // Only what the picture reads: a drawing body, not a full one (`board-iso.tsx` reads no other field of it).
      return { refDes: p.refDes, x: r2(p.x), y: r2(p.y), rotation: p.rotation, side: p.side, dnp: p.dnp, mark: p.mark ? p.mark.slice(0, 11) : null, body: body as ThumbPart["body"] };
    }),
  };
}

/**
 * One card's progress on its own, for a card that shows itself first and its steps when they are worked out. Kept
 * under the stamp its card came with — the stamp taken BEFORE the work, so an answer can only ever be kept under data
 * at least as old as what it was worked out from: a change made meanwhile gives the next visit another stamp, and
 * the card is worked out again.
 */
export async function cardProgress(revisionId: string, stamp?: string | null): Promise<ReturnType<typeof stepProgress> | null> {
  const flow = await workflowFor(revisionId).catch(() => null);
  const progress = flow ? stepProgress(flow.states as Record<SectionKey, StepState>) : null;
  if (progress && stamp) await keepProgress(revisionId, stamp, progress);
  return progress;
}
