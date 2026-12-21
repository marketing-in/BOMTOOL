import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { CUT_OFF_MESSAGE, isCutOff } from "@/lib/job-alive";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const { id } = await params;
  const run = await db.jobRun.findUnique({ where: { id }, select: { id: true, kind: true, status: true, stats: true, error: true, startedAt: true, finishedAt: true } });
  if (!run) return NextResponse.json({ error: "not found" }, { status: 404 });
  // A run cut off half way is closed here, so the page asking about it stops asking. One that was only slow writes
  // its own result over this when it ends.
  if (isCutOff(run, new Date())) {
    const closed = { status: "FAILED" as const, finishedAt: new Date(), error: CUT_OFF_MESSAGE };
    await db.jobRun.updateMany({ where: { id, status: "RUNNING" }, data: closed });
    return NextResponse.json({ ...run, ...closed }, { headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json(run, { headers: { "Cache-Control": "no-store" } });
}
