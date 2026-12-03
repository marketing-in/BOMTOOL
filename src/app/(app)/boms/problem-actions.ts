"use server";

import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import type { Role } from "@prisma/client";
import { can } from "@/lib/rbac";

/**
 * "Not a problem" on the footprint check and the mismatches: a reviewer's call that a flag is a false call — a pad left
 * empty on purpose, a package the BoM names another way. Stored as the Validation page's accepted call on the same key,
 * so both pages agree, with the reason given (or a plain one). `on: false` takes the calls back.
 */
export async function markNotProblem(revisionId: string, keys: string[], on: boolean, reason?: string): Promise<{ error?: string; count?: number }> {
  const user = await requireUser();
  if (!can(user.role as Role, "bom.write") && !can(user.role as Role, "compliance.write")) return { error: "Only engineering, quality or purchasing can mark a flag not a problem." };
  const list = [...new Set(keys)].filter((k) => /^[a-z]+:[\w.+\-/]+$/i.test(k)).slice(0, 2000);
  if (!list.length) return { error: "Nothing to mark." };
  if (!(await db.bomRevision.findUnique({ where: { id: revisionId }, select: { id: true } }))) return { error: "BoM revision not found." };
  const why = (reason ?? "").trim().slice(0, 500) || "Not a problem";
  if (on) {
    await db.$transaction(
      list.map((key) =>
        db.validationCall.upsert({
          where: { revisionId_key: { revisionId, key } },
          create: { revisionId, key, status: "ACCEPTED", reason: why, decidedById: user.id },
          update: { status: "ACCEPTED", reason: why, decidedById: user.id, decidedAt: new Date() },
        }),
      ),
    );
  } else await db.validationCall.deleteMany({ where: { revisionId, key: { in: list }, status: "ACCEPTED" } });
  await db.auditLog.create({ data: { userId: user.id, action: on ? "footprint.notProblem" : "footprint.problemAgain", entity: "BomRevision", entityId: revisionId, data: { keys: list, reason: on ? why : null } } });
  // No revalidation: the page shows the call itself (src/components/bom/calls-context.tsx), and a revalidated step page
  // re-rendered in the action's own response could be left waiting for good (Phase 68). Every page reads calls fresh.
  return { count: list.length };
}
