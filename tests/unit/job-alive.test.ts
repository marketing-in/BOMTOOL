import { describe, expect, it } from "vitest";
import { isCutOff, timerAllowed } from "@/lib/job-alive";

const at = (t: string) => new Date(`2026-12-21T${t}:00Z`);

describe("a background run that was cut off", () => {
  it("is one that says it is running but has been silent for over five minutes", () => {
    expect(isCutOff({ status: "RUNNING", startedAt: at("06:00"), stats: { at: at("06:20").toISOString() } }, at("06:26"))).toBe(true);
    expect(isCutOff({ status: "RUNNING", startedAt: at("06:00"), stats: null }, at("06:06"))).toBe(true);
  });
  it("is not a slow run that still reports, one just started, or one that ended", () => {
    expect(isCutOff({ status: "RUNNING", startedAt: at("06:00"), stats: { at: at("06:58").toISOString() } }, at("07:00"))).toBe(false);
    expect(isCutOff({ status: "RUNNING", startedAt: at("06:59"), stats: { at: "not a date" } }, at("07:00"))).toBe(false);
    expect(isCutOff({ status: "DONE", startedAt: at("06:00"), stats: null }, at("09:00"))).toBe(false);
  });
});

describe("the price-refresh timer", () => {
  it("runs on a server of ours and never on Vercel, even when switched on there", () => {
    expect(timerAllowed({ JOBS_MODE: "inline", SCHEDULER: "on" })).toBe(true);
    expect(timerAllowed({})).toBe(true);
    expect(timerAllowed({ VERCEL: "1", SCHEDULER: "on" })).toBe(false);
  });
  it("still obeys its switch and leaves the work to the queue where there is one", () => {
    expect(timerAllowed({ SCHEDULER: "off" })).toBe(false);
    expect(timerAllowed({ JOBS_MODE: "bullmq" })).toBe(false);
  });
});
