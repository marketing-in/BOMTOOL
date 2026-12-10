/**
 * What a placed part's drawing says about its placement file (Phase 86). The aligner draws each part where the board's
 * copper has it — on the middle of its own land, turned until its pins stand on the pads and pin 1 is where the board
 * shows — and a placement file often says otherwise: its point is the footprint's origin (pin 1 of a leaded part in
 * PADS and Allegro, or a point off the pads), its angle is in its CAD library's frame, and a bottom side may be
 * mirrored about the other axis. Anyone checking the drawing against the file (a tester, a machine programmer) needs
 * both, and why they differ: the file's own coordinate and angle beside the drawn ones, and one sentence. Pure.
 */
import type { AngleRule, TurnBy } from "./placement-snap";

/** Why a part is drawn other than its file has it (src/server/placement-align.ts `placedNotes`). */
export type PlacedNote = {
  /** pin: the file's point stands on a pad of its land (pin 1, the footprint's origin); origin: on none of its pads. */
  point?: "pin" | "origin";
  /** What turned it from the file's angle. */
  turn?: TurnBy;
};

/** How the aligner read the file's angles (Alignment.angles). */
export type FileAngles = { BOTTOM: AngleRule; pin1: boolean; counts?: { TOP: [number, number]; BOTTOM: [number, number] }; none: boolean };

/**
 * A part where it is drawn and where its file has it, both in the placement file's own frame (mm, the file's origin,
 * y up; drawn = on the board less the offset the aligner lined the file up by), with the file's own angle as it
 * writes it and the angle drawn (the viewer's: counter-clockwise seen from above; a bottom part mirrored about its
 * own length and turning the other way).
 */
export type FiledAt = { x: number; y: number; rotation: number; fileX: number; fileY: number; fileRotation: number; note: string | null };

const r2 = (n: number) => Math.round(n * 100) / 100;
const norm = (d: number) => ((Math.round(d * 1000) / 1000) % 360 + 360) % 360;
const mm = (n: number) => `${n < 10 ? n.toFixed(2) : n.toFixed(1)} mm`;

const TURNED: Record<TurnBy, string> = {
  pins: "its land lies that way (the file's CAD library has another zero)",
  "pin-1 pad": "the square pad is pin 1 — the copper and the file disagree",
  silkscreen: "the polarity mark printed by it — the silkscreen and the file disagree",
  "file pin 1": "the file's own point stands on pin 1",
  "like its kind": "as the parts drawn alike on this side were turned by their pin-1 signs",
  file: "to lie on its land; nothing on the board says which way round, so the turn nearest the file's angle",
};

/** The angle a file's number means in the viewer's frame, for a part on `side`. */
export function readAngle(rule: AngleRule | undefined, side: "TOP" | "BOTTOM", deg: number): number {
  if (side !== "BOTTOM" || !rule || rule === "as-is") return norm(deg);
  return norm(rule === "half" ? deg + 180 : rule === "negate" ? -deg : 180 - deg);
}

/**
 * The file's coordinate beside the drawn one, and the one sentence that says why they differ (null where they do not).
 * `p`: the placement as stored (Gerber mm); `registration`: the offset the aligner lined the file up with the board by.
 */
export function filedAt(
  p: { x: number; y: number; rotation: number; side: "TOP" | "BOTTOM"; cadX: number | null; cadY: number | null; cadRotation: number | null; snap: string | null },
  a: { registration: { dx: number; dy: number }; note?: PlacedNote | null; angles?: FileAngles | null },
): FiledAt | null {
  if (p.cadX === null || p.cadY === null) return null;
  const { dx, dy } = a.registration;
  const fileRotation = norm(p.cadRotation ?? p.rotation);
  const x = r2(p.x - dx), y = r2(p.y - dy);
  const said: string[] = [];
  const apart = Math.hypot(x - p.cadX, y - p.cadY);
  if (a.note?.point === "pin") said.push(`The file gives pin 1 here (its point is on a pad); drawn at the middle of its land, ${mm(apart)} away.`);
  else if (a.note?.point === "origin") said.push(`The file's point is its footprint's own origin, on none of its pads; drawn at the middle of its land, ${mm(apart)} away.`);
  else if ((p.snap === "kept" || p.snap === "off-copper") && apart < 0.05) said.push("Drawn where the file puts it: no land of its own was found under it.");
  const meant = readAngle(a.angles?.BOTTOM, p.side, fileRotation);
  if (p.side === "BOTTOM" && a.angles?.BOTTOM && a.angles.BOTTOM !== "as-is")
    said.push(`This file writes its bottom side mirrored the other way, as its own pin-1 points show: its ${fileRotation}° is ${meant}° here — the same way round.`);
  const turned = norm(p.rotation - meant);
  if (turned >= 0.5 && turned <= 359.5 && a.note?.turn) said.push(`Turned ${Math.round(turned)}° from the file's angle: ${TURNED[a.note.turn]}.`);
  return { x, y, rotation: norm(p.rotation), fileX: r2(p.cadX), fileY: r2(p.cadY), fileRotation, note: said.length ? said.join(" ") : null };
}

/** What the board as a whole says of its placement file's angles, when anything (null otherwise). */
export function anglesNote(angles: FileAngles | null | undefined): string | null {
  if (!angles) return null;
  if (angles.none)
    return "The placement file gave no angles (every part at 0°): which way round each part sits comes from its pads and marks alone. Upload the placement file again to read its angles.";
  if (angles.BOTTOM !== "as-is") {
    const [agree, of] = angles.counts?.BOTTOM ?? [0, 0];
    const how = angles.BOTTOM === "half" ? "a half-turn round" : angles.BOTTOM === "negate" ? "turning the other way" : "turning the other way and a half-turn round";
    return `This file writes its bottom side mirrored the other way from the viewer${of ? ` (${agree} of ${of} parts whose file point is pin 1 say so)` : ""}: each bottom angle is read ${how} — the same way round on the board.`;
  }
  return null;
}
