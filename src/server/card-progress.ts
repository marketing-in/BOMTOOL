import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getCache } from "@/server/sourcing/cache";
import { stampOf, type StampParts } from "@/lib/bom/card-stamp";

/**
 * A BoM card's progress, kept until what it was worked out from changes (Phase 85, D-35).
 *
 * The step bar on a card is the whole board check of that BoM — every placement against the pads, every line against
 * its footprint — and the list worked it out again for every card on every visit: seconds, on one processor. The
 * answer is now kept beside a stamp of everything it was worked out from: the BoM's lines (with each part's package),
 * its placements, the board's last change, the calls marked "not a problem", the draft choices, and the version of
 * this code. The stamps of all cards come from five small queries; a card whose stamp is unchanged shows the kept
 * answer, and any change to its data, or a new version of the app, works it out afresh. Nothing is guessed: an
 * unchanged stamp means unchanged inputs.
 */

/** A backstop only: the stamp, not the clock, decides whether a kept answer still holds. */
const KEEP_SEC = 24 * 3600;

/** This build of the app: a deployment's id online, the build's id on this machine, else this process's start. */
const CODE: string = (() => {
  const online = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA;
  if (online) return online;
  try {
    return readFileSync(path.join(process.cwd(), process.env.NEXT_DIST_DIR ?? ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    return `boot-${Date.now()}`;
  }
})();

type Row = { id: string; h: string | null };
const byId = (rows: Row[]) => new Map(rows.map((r) => [r.id, r.h ?? ""]));

/** The stamp of each revision's inputs to its progress. A row's whole text is hashed, so no column is forgotten. */
export async function progressStamps(revisionIds: string[]): Promise<Map<string, string>> {
  if (!revisionIds.length) return new Map();
  const ids = Prisma.join(revisionIds);
  const [revs, lines, placements, calls, quotes, boards] = await Promise.all([
    db.$queryRaw<Row[]>`SELECT r.id, md5(r.status::text || '|' || r.revision || '|' || b.name) AS h FROM "BomRevision" r JOIN "Bom" b ON b.id = r."bomId" WHERE r.id IN (${ids})`,
    db.$queryRaw<Row[]>`SELECT l."revisionId" AS id, md5(string_agg(l::text || '|' || coalesce(p."packageId", '') || '|' || coalesce(p.mpn, '') || '|' || coalesce(p."mountType"::text, ''), '~' ORDER BY l.id)) AS h FROM "BomLine" l LEFT JOIN "Part" p ON p.id = l."partId" WHERE l."revisionId" IN (${ids}) GROUP BY 1`,
    db.$queryRaw<Row[]>`SELECT "revisionId" AS id, md5(string_agg(t::text, '~' ORDER BY t.id)) AS h FROM "Placement" t WHERE "revisionId" IN (${ids}) GROUP BY 1`,
    db.$queryRaw<Row[]>`SELECT "revisionId" AS id, md5(string_agg(t.key || '|' || t.status::text, '~' ORDER BY t.key)) AS h FROM "ValidationCall" t WHERE "revisionId" IN (${ids}) GROUP BY 1`,
    db.$queryRaw<Row[]>`SELECT "revisionId" AS id, md5(string_agg(t.id || '|' || t.status || '|' || t."updatedAt"::text, '~' ORDER BY t.id)) AS h FROM "CustomerQuote" t WHERE "revisionId" IN (${ids}) GROUP BY 1`,
    // The board's drawings are megabytes: its last change stands for them (every write to the row moves it).
    db.$queryRaw<Row[]>`SELECT "revisionId" AS id, md5("updatedAt"::text || '|' || source) AS h FROM "BoardModel" WHERE "revisionId" IN (${ids})`,
  ]);
  const part = { revs: byId(revs), lines: byId(lines), placements: byId(placements), calls: byId(calls), quotes: byId(quotes), boards: byId(boards) };
  return new Map(
    revisionIds.map((id) => {
      const parts: StampParts = { code: CODE, revision: part.revs.get(id) ?? "", lines: part.lines.get(id) ?? "", placements: part.placements.get(id) ?? "", calls: part.calls.get(id) ?? "", quotes: part.quotes.get(id) ?? "", board: part.boards.get(id) ?? "" };
      return [id, stampOf(parts)];
    }),
  );
}

const key = (revisionId: string) => `card-progress:${revisionId}`;
type Kept<T> = { stamp: string; progress: T };

/** The kept answers that still hold: only those whose stamp is the one given. */
export async function keptProgress<T>(stamps: Map<string, string>): Promise<Map<string, T>> {
  const cache = await getCache(db).catch(() => null);
  const out = new Map<string, T>();
  if (!cache) return out;
  await Promise.all(
    [...stamps].map(async ([id, stamp]) => {
      const kept = await cache.get<Kept<T>>(key(id)).catch(() => null);
      if (kept && kept.stamp === stamp && kept.progress) out.set(id, kept.progress);
    }),
  );
  return out;
}

/** Keeps an answer beside the stamp it was worked out under. */
export async function keepProgress<T>(revisionId: string, stamp: string, progress: T): Promise<void> {
  await getCache(db)
    .then((c) => c.set(key(revisionId), { stamp, progress } satisfies Kept<T>, KEEP_SEC))
    .catch(() => undefined);
}
