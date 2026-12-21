/**
 * Whether a background run still works, and whether this server may run the price-refresh timer (Phase 90). On a
 * serverless host a run can be stopped half way: its record then said "running" for ever, and every open page kept
 * asking the database about it, which never let a hosted database sleep. Pure.
 */
export type RunBeat = { status: string; startedAt: Date; stats: unknown };

/** A run writes its progress at least once a minute; one silent for this long was cut off. */
export const RUN_SILENT_MS = 5 * 60_000;
export const CUT_OFF_MESSAGE = "Cut off before it finished. Start it again to carry on.";

/** The run's last sign of life: its start, or the `at` heartbeat it writes with its progress. */
export function lastBeat(run: Pick<RunBeat, "startedAt" | "stats">): number {
  const at = (run.stats as { at?: unknown } | null)?.at;
  return Math.max(run.startedAt.getTime(), typeof at === "string" ? Date.parse(at) || 0 : 0);
}

export function isCutOff(run: RunBeat, now: Date, silentMs = RUN_SILENT_MS): boolean {
  return run.status === "RUNNING" && now.getTime() - lastBeat(run) > silentMs;
}

/**
 * The in-process timer checks the database once a minute: right on a server of ours, never on Vercel, where it cannot
 * be kept alive and only keeps the hosted database awake — whatever SCHEDULER says there.
 */
export function timerAllowed(env: Record<string, string | undefined>): boolean {
  return !env.VERCEL && env.JOBS_MODE !== "bullmq" && env.SCHEDULER !== "off";
}
