"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowRight, Footprints } from "lucide-react";
import { cn } from "@/lib/utils";
import { FullViewButton, useFullView } from "@/components/ui/full-view";
import type { FactoryMode, FactoryPick } from "./factory-3d";

const Factory3D = dynamic(() => import("./factory-3d"), { ssr: false, loading: () => <div className="grid h-full place-items-center text-sm text-muted-foreground">Drawing the hall…</div> });

export type FactoryMachine = { id: string; type: string; vendor: string; model: string; short: string; color: string; position: number };

/**
 * A line as the whole-factory view needs it. name: its short name; type: its kind in words; href: where "Open line"
 * leads — the line's tab on the Lines page, or the BoM's own SMT line when the hall is opened from a BoM (the page
 * builds the link: a function cannot be handed from the server to this client component).
 */
export type FactoryLineCard = { code: string; name: string; type: string; active: boolean; running: boolean; href: string; machines: FactoryMachine[] };

const VIEWS: { v: FactoryMode; label: string; title: string; hint: string }[] = [
  { v: "overview", label: "Overview", title: "The whole hall from above", hint: "Drag to turn · scroll or pinch to zoom · click a machine" },
  { v: "plan", label: "Plan", title: "Floor plan from above, to scale", hint: "Drag to move · scroll or pinch to zoom · click a machine" },
  { v: "walk", label: "Walk", title: "Walk through the hall", hint: "Drag to look round · arrow keys, W A S D or the pad to walk" },
];

/**
 * The whole factory as one picture: every active line with machines stood in one hall, to look over, to see as a
 * floor plan, or to walk through. Under it, a card per line that opens the line's own tab. Used on the Lines page
 * and in a BoM's SMT line section.
 */
export function FactoryStage({ lines }: { lines: FactoryLineCard[] }) {
  const [mode, setMode] = useState<FactoryMode>("overview");
  const [home, setHome] = useState(0);
  const [sel, setSel] = useState<FactoryPick | null>(null);
  const [near, setNear] = useState<FactoryPick | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const fv = useFullView();
  // The hall holds the lines that are in use and have machines.
  const scene = useMemo(() => lines.filter((l) => l.active && l.machines.length).map((l) => ({ code: l.code, name: l.name, running: l.running, machines: l.machines })), [lines]);

  const go = (v: FactoryMode) => {
    setNear(null);
    setMode(v);
    // The same button again puts the camera back where the view starts.
    setHome((n) => n + 1);
  };
  const view = VIEWS.find((x) => x.v === mode) ?? VIEWS[0];
  const pick = mode === "walk" ? near : sel;
  const line = pick ? lines.find((l) => l.code === pick.line) : undefined;
  const machine = pick ? line?.machines.find((m) => m.id === pick.id) : undefined;

  return (
    <div>
      {scene.length ? (
        <div ref={fv.ref} className={cn("relative h-[440px] overflow-hidden rounded-xl border bg-muted/60 sm:h-[560px] xl:h-[640px]", fv.cls)}>
          <Factory3D lines={scene} mode={mode} home={home} selected={sel} onSelect={setSel} onNear={setNear} onBuilt={setSkipped} />
          <FullViewButton full={fv.full} toggle={fv.toggle} className="absolute top-3 right-3" />
          <div role="group" aria-label="View" className="absolute top-3 right-[3.75rem] inline-flex rounded-md border bg-card p-0.5 text-xs">
            {VIEWS.map(({ v, label, title }) => (
              <button
                key={v}
                type="button"
                onClick={() => go(v)}
                aria-pressed={mode === v}
                title={title}
                className={cn("inline-flex h-9 items-center gap-1.5 rounded px-3 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring", mode === v ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
              >
                {v === "walk" ? <Footprints className="size-3.5" aria-hidden /> : null}
                {label}
              </button>
            ))}
          </div>
          <p className="pointer-events-none absolute top-3 left-3 hidden rounded-md border bg-card/90 px-2.5 py-1.5 text-xs text-muted-foreground md:block">{view.hint}</p>

          {machine && line ? (
            <div className={cn("absolute right-3 bottom-3 rounded-lg border bg-card/95 p-3 sm:left-auto sm:w-96", mode === "walk" ? "left-40" : "left-3")} aria-live="polite">
              <p className="text-xs font-medium text-muted-foreground">{mode === "walk" ? "You are at" : "Selected"}</p>
              <p className="mt-1 flex items-center gap-2 text-sm font-semibold">
                <span className="grid size-6 shrink-0 place-items-center rounded text-[11px] font-semibold text-white" style={{ background: machine.color }}>
                  {machine.position}
                </span>
                <span className="min-w-0">
                  {line.code} · {machine.short} · {machine.vendor} {machine.model}
                </span>
              </p>
              <Link href={line.href} scroll={false} className="mt-2.5 inline-flex h-9 items-center gap-1.5 rounded-md border bg-card px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                Open line {line.code} <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          ) : mode === "walk" ? (
            <p className="absolute right-3 bottom-3 left-40 rounded-lg border bg-card/95 p-3 text-sm text-muted-foreground sm:left-auto sm:w-96" aria-live="polite">
              In the aisle. Walk up to a machine to see what it is.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="rounded-xl border bg-card px-6 py-12 text-center text-sm text-muted-foreground">No line in use has machines yet. Add machines to a line and it stands here.</div>
      )}

      <p className="mt-3 text-xs text-muted-foreground">
        Lines placed as a layout, not to the building&apos;s plan.
        {skipped.length ? <span className="text-risk-red"> Could not be drawn, so left out: {skipped.join(", ")}.</span> : null}
      </p>

      <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Lines in the hall">
        {lines.map((l) => {
          const out = !l.active ? "Retired · not in the hall" : !l.machines.length ? "No machines yet · not in the hall" : skipped.includes(l.code) ? "Could not be drawn" : null;
          return (
            <li key={l.code}>
              <Link href={l.href} scroll={false} className={cn("group flex h-full items-start gap-3 rounded-lg border bg-card p-4 outline-none transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", out && "opacity-70")}>
                <span className="grid h-9 min-w-9 shrink-0 place-items-center rounded-md bg-foreground px-2 text-sm font-semibold text-background">{l.code}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{l.name}</span>
                  <span className="mt-0.5 block text-[13px] text-muted-foreground">
                    {l.type} · {l.machines.length} {l.machines.length === 1 ? "machine" : "machines"}
                  </span>
                  <span className="mt-1.5 flex items-center gap-1.5 text-[13px]">
                    {out ? (
                      <span className="text-muted-foreground">{out}</span>
                    ) : (
                      <>
                        <i className={cn("size-2.5 rounded-full", l.running ? "bg-risk-green" : "bg-risk-amber")} aria-hidden />
                        {l.running ? "Running" : "Idle"}
                      </>
                    )}
                  </span>
                </span>
                <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
