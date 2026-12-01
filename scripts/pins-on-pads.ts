/**
 * Do the parts stand on their pads? For every Gerber board on file, each placed part is laid down the way the 3D view
 * draws it — its own body, turned and placed as stored — and each of its pins is looked up on the board's real copper.
 * A part whose pins miss the pads is drawn wrong: turned a quarter or half turn, shifted off its land, given a body
 * with another pitch or pin count, or put where there is no land at all. The check says which, by trying the other
 * turns and the shift that would seat it.
 *
 *   npx tsx --conditions=react-server scripts/pins-on-pads.ts [text in the BoM's name] [--all]
 *
 * It opens each board the way the viewer does (so a board placed by an older reader is read again first) and writes
 * nothing else. The summary by kind of body shows what is systematically wrong — a rule to fix in the reader or in
 * the part knowledge, never a board to patch. `--all` lists every failing part instead of the first twelve.
 * Used by the bom-verification skill. Phase 58.
 */
import { db } from "@/lib/db";
import { getViewerData } from "@/server/board-view";
import { copperPads, type CopperPad } from "@/lib/board/copper-pads";
import { pinsOf } from "@/lib/board/lands";

type Pt = { x: number; y: number };
const GROW = 0.35;

const turn = (p: Pt, deg: number): Pt => {
  const a = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
};

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes("--all");
  const only = args.find((a) => !a.startsWith("--"))?.toLowerCase();
  const revs = await db.bomRevision.findMany({ where: { board: { source: "gerber" } }, select: { id: true, bom: { select: { name: true } } }, orderBy: { createdAt: "asc" } });
  const overall = new Map<string, { parts: number; off: number }>();
  for (const r of revs) {
    if (only && !r.bom.name.toLowerCase().includes(only)) continue;
    const row = await db.boardModel.findUnique({ where: { revisionId: r.id }, select: { artwork: true } });
    const art = row?.artwork as { layers?: { type: string; side: string; svg: string }[]; box?: { x: number; y: number; w: number; h: number } | null } | null;
    const layers = (art?.layers ?? []).filter((l) => l.side !== "inner");
    if (!layers.length || !art?.box || layers.some((l) => l.svg.startsWith("art:"))) {
      console.log(`\n${r.bom.name} — drawings kept elsewhere or no outline, skipped`);
      continue;
    }
    const data = await getViewerData(r.id, "INR").catch(() => null);
    if (!data) continue;
    const box = art.box;
    const centred = (p: CopperPad) => ({ ...p, x: p.x - box.x - box.w / 2, y: p.y - box.y - box.h / 2 });
    const pads = copperPads(layers);
    const real = { TOP: pads.top.map(centred), BOTTOM: [...pads.bottom.map(centred), ...pads.top.filter((p) => p.hole > 0).map(centred)] };
    const onPad = (side: "TOP" | "BOTTOM", p: Pt) => real[side].some((q) => Math.abs(p.x - q.x) <= q.w / 2 + GROW && Math.abs(p.y - q.y) <= q.h / 2 + GROW);
    // A part's pins on the board: its own frame turned by its rotation; a bottom part is seen through the board.
    const laid = (part: { x: number; y: number; rotation: number; side: "TOP" | "BOTTOM" }, pins: Pt[], extra = 0, shift: Pt = { x: 0, y: 0 }) =>
      pins.map((q) => {
        const t = part.side === "BOTTOM" ? turn({ x: q.x, y: -q.y }, -(part.rotation + extra)) : turn(q, part.rotation + extra);
        return { x: part.x + t.x + shift.x, y: part.y + t.y + shift.y };
      });
    const share = (side: "TOP" | "BOTTOM", pts: Pt[]) => (pts.length ? pts.filter((p) => onPad(side, p)).length / pts.length : 1);

    const failing: string[] = [];
    const byKind = new Map<string, { parts: number; off: number; why: Map<string, number> }>();
    let judged = 0;
    for (const p of data.parts) {
      if (p.dnp) continue;
      const pins = pinsOf(p.body);
      if (!pins.length) continue;
      judged++;
      const kind = p.body.shape ?? p.body.kind;
      const k = byKind.get(kind) ?? { parts: 0, off: 0, why: new Map<string, number>() };
      const o = overall.get(kind) ?? { parts: 0, off: 0 };
      k.parts++;
      o.parts++;
      const base = share(p.side, laid(p, pins));
      // A two-pin part with one pin on is half right by luck; anything else may have a pin or two under the body.
      const ok = pins.length <= 2 ? base === 1 : base >= 0.8;
      if (!ok) {
        k.off++;
        o.off++;
        // What would seat it: another turn, or a shift of up to 4 mm in steps of a quarter millimetre.
        let why = "no land fits its pins here";
        const turned = [90, 180, 270].map((e) => ({ e, s: share(p.side, laid(p, pins, e)) })).sort((a, b) => b.s - a.s)[0];
        if (turned.s === 1 || turned.s >= Math.max(0.8, base + 0.3)) why = `turned ${turned.e}°`;
        else {
          let best = { s: base, d: 0, x: 0, y: 0 };
          for (let dx = -4; dx <= 4; dx += 0.25)
            for (let dy = -4; dy <= 4; dy += 0.25) {
              const s = share(p.side, laid(p, pins, 0, { x: dx, y: dy }));
              const d = Math.hypot(dx, dy);
              if (s > best.s + 1e-9 || (Math.abs(s - best.s) < 1e-9 && d < best.d)) best = { s, d, x: dx, y: dy };
            }
          if (best.s === 1 || best.s >= Math.max(0.8, base + 0.3)) why = `off its land by ${best.d.toFixed(1)} mm`;
          else if (base > 0) why = "pitch or pin count differs from the land";
        }
        k.why.set(why, (k.why.get(why) ?? 0) + 1);
        failing.push(`${p.refDes} (${kind}, ${pins.length} pins, ${Math.round(base * 100)} % on pads): ${why}`);
      }
      byKind.set(kind, k);
      overall.set(kind, o);
    }
    console.log(`\n${r.bom.name} — ${judged} parts judged, ${failing.length} with pins off their pads`);
    for (const [kind, k] of [...byKind].filter(([, v]) => v.off).sort((a, b) => b[1].off - a[1].off))
      console.log(`  ${kind.padEnd(16)} ${String(k.off).padStart(3)} of ${String(k.parts).padEnd(4)} ${[...k.why].map(([w, n]) => `${w} ×${n}`).join(" · ")}`);
    for (const line of all ? failing : failing.slice(0, 12)) console.log(`    ${line}`);
    if (!all && failing.length > 12) console.log(`    … ${failing.length - 12} more (--all)`);
  }
  console.log("\nAll boards, by kind of body:");
  for (const [kind, o] of [...overall].sort((a, b) => b[1].off - a[1].off)) console.log(`  ${kind.padEnd(16)} ${String(o.off).padStart(4)} off of ${o.parts}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
