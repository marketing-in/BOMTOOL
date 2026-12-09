"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, ChevronDown, Hand, Loader2, Plus, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { addBlockedLot, removeBlockedLot, setJobProcess, setManualOp } from "@/app/(app)/boms/job-actions";
import { BLOCK_KINDS, IPC_CLASSES, MANUAL_OPS, SOLDER_PROCESSES, type BlockKind, type IpcClassKey, type ManualOpKey, type SolderProcessKey } from "@/knowledge/process-class";
import { blockedByLine, type BlockCheck, type BlockLineIn, type BlockedLot, type JobInEffect, type JobSpec } from "@/lib/bom/job-spec";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Step 1 — how this BoM is built (Phase 85, fix workbook RC-12): the soldering process and the IPC class as two
 * choices, the batches of a part that must not be used, and the manual operations the customer's process calls for.
 * A choice nobody made shows as the default it is. Changing one changes the route, the lines offered and the price.
 *
 * A choice saves on one tap, so each has a way back: "Not set" beside the process and the class puts the field back
 * to nobody having chosen, as "Take off" does for an operation. Every button of a repeated row carries the row's name.
 *
 * A blocked lot's row says, in amber, what has changed under it since it was written (`blockNotes`): a designator it
 * names that left the BoM, and a place it names that now carries another part. The same check as step 6
 * (src/lib/bom/job-spec.ts, `blockedByLine`), run on the BoM's lines when the page passes them.
 */

const field = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm outline-none focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-ring/30 disabled:opacity-60";
const chip = "inline-flex h-10 items-center gap-1.5 rounded-md border px-3.5 text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

type Result = { error?: string; message?: string } | undefined;

/** A manual operation's place in the route: the step that does it, or null — not in the route — and why. */
export type OpInRoute = { key: ManualOpKey; step: string | null; note: string | null };

/**
 * What a manual operation's row says of the route: "in the route" only when the route has a step for it, "not in the
 * route" when it has none, and nothing about the route when it was not read ("on the BoM").
 */
export function opRouteChip(on: boolean, place: OpInRoute | undefined): { word: string; tone: "green" | "amber" | "plain"; note: string | null } | null {
  if (!on) return null;
  if (!place) return { word: "on the BoM", tone: "plain", note: null };
  return place.step ? { word: "in the route", tone: "green", note: place.note } : { word: "not in the route", tone: "amber", note: place.note };
}

/** The name a manual operation's button is known by: what it does, then which operation. The words shown come first, unbroken, so "click Take off" still finds it. */
export const opButtonName = (does: "Add" | "Save" | "Take off", opLabel: string) => `${does} ${opLabel}`;

/** The same for the way back to "not set": "IPC class: put back to not set". */
export const clearButtonName = (fieldLabel: string) => `${fieldLabel}: put back to not set`;

/**
 * What has changed under a blocked lot since it was written, in a few words each, for its row:
 * "R12 no longer on the BoM", and "U3: written for OPTO-817C, the place now has OPTO-900X". Nothing when the block
 * still sits on the designators and the part it was written for, and nothing for a block no line carries (the row
 * says that on its own).
 */
export function blockNotes(block: BlockedLot, check: BlockCheck, lines: BlockLineIn[]): string[] {
  const out: string[] = [];
  const gone = check.missing.get(block.id) ?? [];
  if (gone.length) out.push(`${gone.join(", ")} no longer on the BoM`);
  for (const l of lines) {
    const f = (check.byLine.get(l.id) ?? []).find((x) => x.block.id === block.id && !!x.writtenFor);
    if (f) out.push(`${f.designators.join(", ")}: written for ${f.writtenFor}, the place now has ${l.mpn ?? "no part number"}`);
  }
  return out;
}

function Choice<T extends string | number>({
  label,
  options,
  value,
  isSet,
  hint,
  disabled,
  busy,
  onPick,
  onClear,
  clearing,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  isSet: boolean;
  hint: string;
  disabled: boolean;
  busy: T | null;
  onPick: (v: T) => void;
  /** Puts the field back to "not set". Given only when the BoM itself holds a value: there is then something to take back. */
  onClear?: () => void;
  clearing?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="min-w-0">
      <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{label}</span>
        {isSet ? null : <span className="rounded-sm bg-muted px-1.5 py-0.5">default — not set</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={String(o.value)} type="button" disabled={disabled} aria-pressed={o.value === value} onClick={() => onPick(o.value)} className={cn(chip, o.value === value ? (isSet ? "border-primary bg-primary font-semibold text-primary-foreground" : "border-primary/50 bg-part-soft font-medium") : "bg-card hover:bg-part-soft")}>
            {busy === o.value ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {o.label}
          </button>
        ))}
        {onClear ? (
          <button type="button" disabled={disabled} onClick={onClear} aria-label={clearButtonName(label)} className={cn(chip, "border-dashed text-muted-foreground hover:bg-muted hover:text-foreground")}>
            {clearing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Undo2 className="size-3.5" aria-hidden />}
            Not set
          </button>
        ) : null}
      </div>
      <p className="mt-1.5 max-w-prose text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

export function JobSpecPanel({
  revisionId,
  job,
  now,
  orphans,
  lines,
  inRoute,
  editable,
}: {
  revisionId: string;
  job: JobSpec;
  now: JobInEffect;
  /** Ids of blocked lots no line carries any more. Used when `lines` is not given. */
  orphans: string[];
  /**
   * The BoM's lines (id, line number, designators, part number, catalogue part), when the page has them: each blocked
   * lot is then checked against them here, and its row says what has changed under it.
   */
  lines?: BlockLineIn[];
  /**
   * How each manual operation on the BoM shows in its route (`manualOpsInRoute`, src/lib/ops/route.ts), when the page
   * has the route: the step that does it, or none, with the reason. Without it the row says only "on the BoM".
   */
  inRoute?: OpInRoute[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | number | null>(null);
  const run = (key: string | number, fn: () => Promise<Result>, after?: () => void) => {
    setBusy(key);
    start(async () => {
      const res = await fn();
      setBusy(null);
      if (res?.error) {
        toast.error(res.error);
        return;
      }
      if (res?.message) toast.success(res.message);
      after?.();
      router.refresh();
    });
  };
  const off = !editable || pending;

  // The blocked lots against the BoM's lines as they are now: the one check step 6 shows, for the rows here.
  const check = useMemo(() => (lines ? blockedByLine(lines, job.blockedLots) : null), [lines, job.blockedLots]);
  const orphaned = (id: string) => (check ? check.orphans.some((b) => b.id === id) : orphans.includes(id));

  // Blocked lot form.
  const [refs, setRefs] = useState("");
  const [kind, setKind] = useState<BlockKind>("DATE_CODE");
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");

  // Manual operations: the count typed for each.
  const [counts, setCounts] = useState<Record<string, string>>(() => Object.fromEntries(job.manualOps.map((o) => [o.key, String(o.count)])));
  const onBom = (key: ManualOpKey) => job.manualOps.find((o) => o.key === key) ?? null;

  const process = SOLDER_PROCESSES[now.process];
  const cls = IPC_CLASSES[now.ipcClass];
  return (
    <section aria-labelledby="job-spec" className="mb-4 rounded-xl border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-5 py-3">
        <h3 id="job-spec" className="text-base font-semibold">Process and quality class</h3>
        <span className="text-xs text-muted-foreground">{job.carriedFrom ? `Carried over from rev ${job.carriedFrom} · ` : ""}Sets the route, the lines offered and the price</span>
      </div>
      <div className="grid gap-x-10 gap-y-5 px-5 py-4 md:grid-cols-2">
        <Choice<SolderProcessKey>
          label="Soldering process"
          options={(Object.keys(SOLDER_PROCESSES) as SolderProcessKey[]).map((k) => ({ value: k, label: SOLDER_PROCESSES[k].label }))}
          value={now.process}
          isSet={now.processSet}
          hint={process.summary}
          disabled={off}
          busy={busy === "ROHS" || busy === "NON_ROHS" ? (busy as SolderProcessKey) : null}
          onPick={(v) => run(v, () => setJobProcess(revisionId, { process: v }))}
          // The way back is offered on the BoM's own field, not on what is in effect: a class the customer's file
          // gave reads as set too, and there would be nothing here to take back.
          onClear={editable && job.process !== null ? () => run("clear-process", () => setJobProcess(revisionId, { process: null })) : undefined}
          clearing={busy === "clear-process"}
        />
        <Choice<IpcClassKey>
          label="IPC class"
          options={([2, 3] as IpcClassKey[]).map((k) => ({ value: k, label: IPC_CLASSES[k].short }))}
          value={now.ipcClass}
          isSet={now.classSet}
          hint={cls.summary}
          disabled={off}
          busy={busy === 2 || busy === 3 ? (busy as IpcClassKey) : null}
          onPick={(v) => run(v, () => setJobProcess(revisionId, { ipcClass: v }))}
          onClear={editable && job.ipcClass !== null ? () => run("clear-class", () => setJobProcess(revisionId, { ipcClass: null })) : undefined}
          clearing={busy === "clear-class"}
        />
      </div>

      <details className="group border-t" open={job.blockedLots.length > 0}>
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-5 py-2 text-sm outline-none select-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <Ban className={cn("size-4 shrink-0", job.blockedLots.length ? "text-risk-red" : "text-muted-foreground")} aria-hidden />
          <span className="font-medium">Blocked lots</span>
          <span className="hidden text-xs text-muted-foreground sm:inline">A date code, lot code or top marking of a part that must not be used</span>
          <span className={cn("num ml-auto text-sm font-semibold", job.blockedLots.length && "text-risk-red")}>{job.blockedLots.length}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" aria-hidden />
        </summary>
        <div className="space-y-3 px-5 pt-1 pb-4">
          {job.blockedLots.length ? (
            <ul className="divide-y rounded-lg border">
              {job.blockedLots.map((b: BlockedLot) => (
                <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                  <span className="num font-medium">{b.designators.join(", ") || "every designator"}</span>
                  <span className="num text-muted-foreground">{b.mpn ?? "no part number"}</span>
                  <span className="rounded-md border border-risk-red/30 bg-risk-red-soft px-2 py-0.5 text-xs font-medium">
                    {BLOCK_KINDS[b.kind].label} <span className="num">{b.code}</span>
                  </span>
                  {b.reason ? <span className="text-muted-foreground">{b.reason}</span> : null}
                  {orphaned(b.id) ? <span className="text-xs font-medium text-risk-amber">No line carries these designators now</span> : null}
                  {check && lines
                    ? blockNotes(b, check, lines).map((note) => (
                        <span key={note} className="text-xs font-medium text-risk-amber">
                          {note}
                        </span>
                      ))
                    : null}
                  {editable ? (
                    <button type="button" disabled={pending} onClick={() => run(b.id, () => removeBlockedLot(revisionId, b.id))} aria-label={`Remove the blocked lot on ${b.designators.join(", ")}`} className="ml-auto grid size-9 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                      {busy === b.id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <X className="size-4" aria-hidden />}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {editable ? (
            <form
              className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_10rem_minmax(0,1fr)_minmax(0,1.2fr)_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                run("add-block", () => addBlockedLot(revisionId, { designators: refs, kind, code, reason }), () => {
                  setRefs("");
                  setCode("");
                  setReason("");
                });
              }}
            >
              <label className="block text-xs font-medium text-muted-foreground">
                Designators
                <input className={cn(field, "num mt-1")} value={refs} onChange={(e) => setRefs(e.target.value)} placeholder="U3, U4" required maxLength={600} disabled={pending} />
              </label>
              <label className="block text-xs font-medium text-muted-foreground">
                What it is told by
                <select className={cn(field, "mt-1")} value={kind} onChange={(e) => setKind(e.target.value as BlockKind)} disabled={pending}>
                  {(Object.keys(BLOCK_KINDS) as BlockKind[]).map((k) => <option key={k} value={k}>{BLOCK_KINDS[k].label}</option>)}
                </select>
              </label>
              <label className="block text-xs font-medium text-muted-foreground">
                Code not to use
                <input className={cn(field, "num mt-1")} value={code} onChange={(e) => setCode(e.target.value)} placeholder={kind === "DATE_CODE" ? "2231" : ""} required maxLength={60} disabled={pending} />
              </label>
              <label className="block text-xs font-medium text-muted-foreground">
                Note
                <input className={cn(field, "mt-1")} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Do not solder" maxLength={200} disabled={pending} />
              </label>
              <Button type="submit" className="h-10" disabled={pending}>
                {busy === "add-block" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />} Block
              </Button>
            </form>
          ) : !job.blockedLots.length ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : null}
        </div>
      </details>

      <details className="group border-t" open={job.manualOps.length > 0}>
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-b-xl px-5 py-2 text-sm outline-none select-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <Hand className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="font-medium">Manual operations</span>
          <span className="hidden text-xs text-muted-foreground sm:inline">Hand work the customer&apos;s process calls for</span>
          <span className="num ml-auto text-sm font-semibold">{job.manualOps.length}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" aria-hidden />
        </summary>
        <ul className="divide-y border-t">
          {MANUAL_OPS.map((o) => {
            const on = onBom(o.key);
            const chip = opRouteChip(!!on, inRoute?.find((x) => x.key === o.key));
            const typed = counts[o.key] ?? "";
            const n = Number(typed);
            const valid = !o.unit || (Number.isInteger(n) && n >= 1 && n <= 999);
            const changed = !!on && !!o.unit && valid && n !== on.count;
            return (
              <li key={o.key} className="grid items-center gap-x-4 gap-y-2 px-5 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className={cn("font-medium", !on && "text-muted-foreground")}>{o.label}</span>
                    {chip ? <span className={cn("rounded-sm px-1.5 py-0.5 text-[11px] font-medium", chip.tone === "green" ? "bg-risk-green-soft text-foreground" : chip.tone === "amber" ? "bg-risk-amber-soft text-foreground" : "bg-muted text-muted-foreground")}>{chip.word}</span> : null}
                  </div>
                  <p className="text-xs text-muted-foreground">{o.where}</p>
                  {chip?.note ? <p className={cn("text-xs", chip.tone === "amber" ? "font-medium text-risk-amber" : "text-muted-foreground")}>{chip.note}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  {o.unit ? (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <input type="number" min={1} max={999} inputMode="numeric" className={cn(field, "num w-20")} value={typed} onChange={(e) => setCounts((c) => ({ ...c, [o.key]: e.target.value }))} placeholder="0" disabled={off} aria-label={`${o.label}: ${o.unit.many} a board`} />
                      {o.unit.many} a board
                    </label>
                  ) : null}
                  {editable ? (
                    on && !changed ? (
                      <Button type="button" variant="outline" className="h-10" disabled={pending} aria-label={opButtonName("Take off", o.label)} onClick={() => run(o.key, () => setManualOp(revisionId, { key: o.key, count: null }), () => setCounts((c) => ({ ...c, [o.key]: "" })))}>
                        {busy === o.key ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Take off
                      </Button>
                    ) : (
                      <Button type="button" variant={changed ? "default" : "outline"} className="h-10" disabled={pending || !valid} aria-label={opButtonName(changed ? "Save" : "Add", o.label)} onClick={() => run(o.key, () => setManualOp(revisionId, { key: o.key, count: o.unit ? n : 1 }))}>
                        {busy === o.key ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} {changed ? "Save" : "Add"}
                      </Button>
                    )
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );
}
