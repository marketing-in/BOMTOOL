"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Crosshair, RotateCw, Trash2, X } from "lucide-react";
import { BoardStudio, type StudioMode } from "@/vendor/circuitflow/studio/entry";
import { useBoardTextures, useStudioBoard } from "@/components/viewer/board-textures";
import type { ViewerData } from "@/components/viewer/types";
import type { MechanicalData } from "@/server/mechanical";
import { MARKABLE, OTHER_PARTS, THREADS, hardwareWords, markedPartWords, type HardwareKind } from "@/knowledge/mechanical";
import { changeMarkedPart, markPart, removeMarkedParts } from "@/app/(app)/boms/mechanical-actions";
import { cn } from "@/lib/utils";

type Side = "TOP" | "BOTTOM";
type What = { from: "line"; lineId: string } | { from: "hardware" };

const seg = (on: boolean) =>
  cn(
    "inline-flex h-9 min-w-11 items-center justify-center rounded-[5px] px-3 text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
    on ? "bg-background font-medium text-foreground ring-1 ring-border" : "text-muted-foreground hover:text-foreground",
  );
const field = "h-10 w-full rounded-md border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The nearest mounting hole within reach of a point (mm, studio frame), else null. */
function nearHole(holes: MechanicalData["holes"], x: number, y: number) {
  let best: (typeof holes)[number] | null = null;
  let dist = Infinity;
  for (const h of holes) {
    const d = Math.hypot(h.x - x, h.y - y);
    if (d < Math.max(3, h.d * 1.5) && d < dist) {
      best = h;
      dist = d;
    }
  }
  return best;
}

/**
 * Mechanical parts marked by hand on the board (Phase 67): pick what goes on (a BoM line the files do not place — a
 * power module, eight standoffs — or a screw, standoff, nut or washer by size), the side, then click the board, in 3D
 * or the flat 2D drawing, once per part. A click near a mounting hole lands on its centre. Every mark is a placement
 * the rest of the tool draws and counts like any other.
 */
export default function MechanicalMarker({ revisionId, data, mech, editable }: { revisionId: string; data: ViewerData; mech: MechanicalData; editable: boolean }) {
  const router = useRouter();
  const tex = useBoardTextures(data);
  const studio = useStudioBoard(data, tex);
  const [mode, setMode] = useState<StudioMode>("3D");
  const [picking, setPicking] = useState(false);
  const [what, setWhat] = useState<What>(() => (mech.lines[0] ? { from: "line", lineId: mech.lines[0].id } : { from: "hardware" }));
  // "other": a part that is not threaded hardware — a heatsink, a bracket, a label — given as a name and its block (Phase 81).
  const [kind, setKind] = useState<HardwareKind | "other">("standoff");
  const [otherName, setOtherName] = useState(OTHER_PARTS[0].name);
  const [otherSize, setOtherSize] = useState<[string, string, string]>(() => OTHER_PARTS[0].size.map(String) as [string, string, string]);
  const [thread, setThread] = useState("M3");
  const [length, setLength] = useState(10);
  const [material, setMaterial] = useState("nylon");
  const [form, setForm] = useState("hex");
  const [side, setSide] = useState<Side>("BOTTOM");
  const [turn, setTurn] = useState(0);
  const [snap, setSnap] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const busy = useRef(false);

  const spec = MARKABLE.find((m) => m.kind === kind) ?? MARKABLE[0];
  const other = kind === "other";
  const [oL, oW, oH] = otherSize.map(Number);
  const otherOk = otherName.trim().length > 0 && oL > 0 && oW > 0 && oH > 0 && oL <= 500 && oW <= 500 && oH <= 200;
  const line = what.from === "line" ? mech.lines.find((l) => l.id === what.lineId) : undefined;
  // A line done (every one on the board): on to the next line still to mark, or to hardware.
  useEffect(() => {
    if (what.from === "line" && !mech.lines.some((l) => l.id === what.lineId)) setWhat(mech.lines[0] ? { from: "line", lineId: mech.lines[0].id } : { from: "hardware" });
  }, [mech.lines, what]);
  useEffect(() => {
    if (!picking) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPicking(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [picking]);

  const words = kind === "other" ? (otherOk ? markedPartWords(otherName, oL, oW, oH) : "") : hardwareWords({ kind, thread, length, form: spec.forms.length ? form : "", material });
  const marked = useMemo(() => new Set(mech.marks.map((m) => m.refDes)), [mech.marks]);

  const onPick = useCallback(
    (at: { x: number; y: number; face: "top" | "bottom" | null }) => {
      if (busy.current || !editable) return;
      const hole = snap ? nearHole(mech.holes, at.x, at.y) : null;
      const x = hole ? hole.x : at.x;
      const y = hole ? hole.y : at.y;
      const onSide: Side = at.face ? (at.face === "bottom" ? "BOTTOM" : "TOP") : side;
      if (at.face) setSide(onSide);
      busy.current = true;
      start(async () => {
        const r = await markPart(revisionId, { x, y, side: onSide, rotation: turn, ...(what.from === "line" ? { lineId: what.lineId } : { words }) });
        busy.current = false;
        if (r.error) setNote({ tone: "error", text: r.error });
        else {
          setNote({ tone: "ok", text: `${r.refDes} marked on the ${onSide === "TOP" ? "top" : "bottom"}${hole ? `, on the ${hole.d} mm hole` : ""}` });
          setSelected(r.refDes ?? null);
          router.refresh();
        }
      });
    },
    [editable, snap, mech.holes, side, turn, what, words, revisionId, router],
  );

  const act = (fn: () => Promise<{ error?: string } | { removed: number }>) =>
    start(async () => {
      const r = await fn();
      if ("error" in r && r.error) setNote({ tone: "error", text: r.error });
      router.refresh();
    });

  const parts = studio?.parts ?? null;
  const sel = selected ? mech.marks.find((m) => m.refDes === selected) : undefined;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className={cn("viewer-grid relative h-[440px] overflow-hidden rounded-xl border sm:h-[560px]", picking && "ring-2 ring-part")}>
        {studio && parts ? (
          <BoardStudio
            board={studio.board}
            parts={parts}
            mode={mode}
            selected={selected}
            onSelect={(p) => setSelected(p && marked.has(p.ref) ? p.ref : null)}
            picking={picking}
            onPick={onPick}
            hints={snap ? mech.holes : null}
            renderTip={(p) => (
              <div className="rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow">
                <b className="num">{p.ref}</b> <span className="text-muted-foreground">{marked.has(p.ref) ? "marked by hand" : (p.mpn ?? "")}</span>
              </div>
            )}
          />
        ) : (
          <div className="grid h-full place-items-center text-sm text-muted-foreground">Rendering board…</div>
        )}
        <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-wrap items-start gap-2">
          <div role="group" aria-label="Drawing" className="pointer-events-auto inline-flex rounded-md border bg-card p-0.5 text-xs">
            {(["3D", "2D"] as const).map((v) => (
              <button key={v} type="button" onClick={() => setMode(v)} aria-pressed={mode === v} className={cn("h-7 rounded px-2.5 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring", mode === v ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
                {v}
              </button>
            ))}
          </div>
          {picking ? (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-md border border-part/40 bg-part-soft px-2.5 text-xs font-medium text-part" aria-live="polite">
              <Crosshair className="size-3.5" aria-hidden /> {mode === "3D" ? "Click the face it goes on" : `Click where it goes · ${side === "TOP" ? "top" : "bottom"}`}
            </span>
          ) : null}
        </div>
      </div>

      <aside aria-label="Mark mechanical parts" className="flex flex-col gap-5 rounded-xl border bg-card p-4">
        <div>
          <h3 className="text-sm font-semibold">What goes on</h3>
          <div role="radiogroup" aria-label="What goes on" className="mt-2 max-h-80 space-y-1.5 overflow-auto">
            {mech.lines.map((l) => {
              const on = what.from === "line" && what.lineId === l.id;
              return (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setWhat({ from: "line", lineId: l.id })}
                  className={cn("flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-left text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring", on ? "border-part bg-part-soft" : "hover:bg-muted")}
                >
                  <span className="num shrink-0 text-xs text-muted-foreground">L{l.lineNo}</span>
                  <span className="min-w-0 flex-1">
                    <span className="num block truncate font-medium">{l.open[0] ?? l.mpn ?? "—"}{l.open.length > 1 ? ` +${l.open.length - 1}` : ""}</span>
                    <span className="block truncate text-xs text-muted-foreground">{l.mpn ? `${l.mpn} · ` : ""}{l.description ?? ""}</span>
                  </span>
                  <span className="num shrink-0 text-xs text-muted-foreground">{l.placed}/{l.qty}</span>
                </button>
              );
            })}
            <button
              type="button"
              role="radio"
              aria-checked={what.from === "hardware"}
              onClick={() => setWhat({ from: "hardware" })}
              className={cn("flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring", what.from === "hardware" ? "border-part bg-part-soft" : "hover:bg-muted")}
            >
              Screw, standoff, nut, washer or another part
            </button>
          </div>
        </div>

        {what.from === "hardware" ? (
          <div className="grid grid-cols-2 gap-2 text-sm">
            <label className="col-span-2 grid gap-1">
              <span className="text-xs text-muted-foreground">Part</span>
              <select
                className={field}
                value={kind}
                onChange={(e) => {
                  const k = e.target.value as HardwareKind | "other";
                  if (k === "other") {
                    setKind(k);
                    const o = OTHER_PARTS.find((x) => x.name === otherName);
                    if (o) setSide(o.side);
                    return;
                  }
                  const m = MARKABLE.find((x) => x.kind === k)!;
                  setKind(k);
                  setSide(m.side);
                  setMaterial(m.materials[0]);
                  if (m.forms.length) setForm(m.forms[0]);
                  if (m.lengths.length && !m.lengths.includes(length)) setLength(m.lengths[Math.floor(m.lengths.length / 2)]);
                }}
              >
                {MARKABLE.map((m) => (
                  <option key={m.kind} value={m.kind}>{m.label}</option>
                ))}
                <option value="other">Another part…</option>
              </select>
            </label>
            {other ? (
              <>
                <label className="col-span-2 grid gap-1">
                  <span className="text-xs text-muted-foreground">What it is</span>
                  <input
                    className={field}
                    list="other-parts"
                    value={otherName}
                    maxLength={60}
                    placeholder="Heatsink, bracket, label…"
                    onChange={(e) => {
                      const name = e.target.value;
                      setOtherName(name);
                      // A known name brings its usual size and side; both stay free to change.
                      const o = OTHER_PARTS.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
                      if (o) {
                        setOtherSize(o.size.map(String) as [string, string, string]);
                        setSide(o.side);
                      }
                    }}
                  />
                  <datalist id="other-parts">
                    {OTHER_PARTS.map((o) => (
                      <option key={o.name} value={o.name} />
                    ))}
                  </datalist>
                </label>
                <div className="col-span-2 grid grid-cols-3 gap-2">
                  {(["Length", "Width", "Height"] as const).map((label, i) => (
                    <label key={label} className="grid gap-1">
                      <span className="text-xs text-muted-foreground">{label}, mm</span>
                      <input
                        className={cn(field, "num")}
                        type="number"
                        inputMode="decimal"
                        min={0.1}
                        step={0.1}
                        value={otherSize[i]}
                        onChange={(e) => setOtherSize((s) => s.map((v, j) => (j === i ? e.target.value : v)) as [string, string, string])}
                      />
                    </label>
                  ))}
                </div>
                {!otherOk ? <p className="col-span-2 text-xs text-risk-red">Give it a name and a size in millimetres.</p> : null}
              </>
            ) : null}
            {other ? null : (
            <>
            <label className="grid gap-1">
              <span className="text-xs text-muted-foreground">Thread</span>
              <select className={field} value={thread} onChange={(e) => setThread(e.target.value)}>
                {Object.keys(THREADS).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            {spec.lengths.length ? (
              <label className="grid gap-1">
                <span className="text-xs text-muted-foreground">Length, mm</span>
                <select className={field} value={length} onChange={(e) => setLength(Number(e.target.value))}>
                  {spec.lengths.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </label>
            ) : <span />}
            {spec.forms.length ? (
              <label className="grid gap-1">
                <span className="text-xs text-muted-foreground">{kind === "screw" ? "Head" : "Body"}</span>
                <select className={field} value={form} onChange={(e) => setForm(e.target.value)}>
                  {spec.forms.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="grid gap-1">
              <span className="text-xs text-muted-foreground">Material</span>
              <select className={field} value={material} onChange={(e) => setMaterial(e.target.value)}>
                {spec.materials.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            </>
            )}
          </div>
        ) : line ? (
          <p className="text-xs text-muted-foreground">
            {line.open.length ? <>Next: <b className="num text-foreground">{line.open[0]}</b></> : <>Marked as <b className="num text-foreground">MP</b> numbers</>} · {line.qty - line.placed} to mark
          </p>
        ) : null}

        <div className="grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Side</span>
            <div role="radiogroup" aria-label="Side" className="inline-flex rounded-md border bg-muted p-0.5">
              {(["TOP", "BOTTOM"] as const).map((s) => (
                <button key={s} type="button" role="radio" aria-checked={side === s} onClick={() => setSide(s)} className={seg(side === s)}>
                  {s === "TOP" ? "Top" : "Bottom"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Turn</span>
            <div role="radiogroup" aria-label="Turn" className="inline-flex rounded-md border bg-muted p-0.5">
              {[0, 90, 180, 270].map((a) => (
                <button key={a} type="button" role="radio" aria-checked={turn === a} onClick={() => setTurn(a)} className={seg(turn === a)}>
                  <span className="num">{a}°</span>
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--part)]" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
            Snap to mounting holes <span className="num text-xs text-muted-foreground">· {mech.holes.length}</span>
          </label>
        </div>

        <button
          type="button"
          disabled={!editable || (what.from === "line" && !line) || (what.from === "hardware" && other && !otherOk)}
          onClick={() => setPicking((v) => !v)}
          aria-pressed={picking}
          className={cn(
            "inline-flex h-11 items-center justify-center gap-2 rounded-md text-sm font-semibold outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
            picking ? "border bg-background text-foreground hover:bg-muted" : "bg-part text-background hover:opacity-90",
          )}
        >
          {picking ? <X className="size-4" aria-hidden /> : <Crosshair className="size-4" aria-hidden />}
          {picking ? "Stop marking" : "Mark on the board"}
        </button>
        {!editable ? <p className="text-xs text-muted-foreground">Marking needs BoM editing rights.</p> : null}
        {note ? (
          <p role="status" className={cn("text-xs", note.tone === "error" ? "text-risk-red" : "text-muted-foreground")}>
            {pending ? "Saving…" : note.text}
          </p>
        ) : pending ? (
          <p role="status" className="text-xs text-muted-foreground">Saving…</p>
        ) : null}

        <div className="border-t pt-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Marked <span className="num font-normal text-muted-foreground">· {mech.marks.length}</span></h3>
            {mech.marks.length > 1 && editable ? (
              <button type="button" onClick={() => confirm(`Remove all ${mech.marks.length} hand marks?`) && act(() => removeMarkedParts(revisionId))} className="rounded-sm text-xs text-muted-foreground underline-offset-4 outline-none hover:text-risk-red hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                Remove all
              </button>
            ) : null}
          </div>
          {mech.marks.length ? (
            <ul className="mt-2 max-h-72 divide-y overflow-auto rounded-lg border">
              {mech.marks.map((m) => (
                <li key={m.id} className={cn("flex items-center gap-2 px-2.5 py-1.5 text-sm", selected === m.refDes && "bg-part-soft")}>
                  <button type="button" onClick={() => setSelected(m.refDes)} className="min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="num font-medium">{m.refDes}</span>{" "}
                    <span className="text-xs text-muted-foreground">{m.lineNo ? `L${m.lineNo}` : (m.words ?? "")} · {m.side === "TOP" ? "top" : "bottom"} · {m.rotation}°</span>
                  </button>
                  {editable ? (
                    <>
                      <button type="button" aria-label={`Turn ${m.refDes} a quarter`} title="Turn 90°" onClick={() => act(() => changeMarkedPart(revisionId, m.id, { rotation: m.rotation + 90 }))} className="grid size-9 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                        <RotateCw className="size-4" aria-hidden />
                      </button>
                      <button type="button" aria-label={`Remove ${m.refDes}`} title="Remove" onClick={() => act(() => removeMarkedParts(revisionId, [m.id]))} className="grid size-9 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-risk-red focus-visible:ring-2 focus-visible:ring-ring">
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">Nothing marked yet.</p>
          )}
          {sel && editable ? (
            <button type="button" onClick={() => act(() => changeMarkedPart(revisionId, sel.id, { side: sel.side === "TOP" ? "BOTTOM" : "TOP" }))} className="mt-2 text-xs font-medium text-part underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              Move {sel.refDes} to the {sel.side === "TOP" ? "bottom" : "top"}
            </button>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
