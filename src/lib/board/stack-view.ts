/**
 * The layer view of a board (the "Layers" button of the 3D viewer): how far apart the sheets are drawn. Pure.
 *
 * The distance was a fixed number of millimetres, right for a 100 mm board. On a 275 mm board the same few millimetres
 * were lost against the board's own size: the sheets lay almost on each other and "Layers" looked like the plain
 * board (Phase 84). The distance now grows with the board's long side; boards up to 100 mm are drawn as before.
 */

/** The long side, in mm, the fixed distances were chosen for. */
export const STACK_REFERENCE_MM = 100;

/** How much larger than the reference board this one is drawn apart: 1 up to 100 mm, then in step with the long side. */
export function stackScale(widthMm: number, heightMm: number): number {
  const long = Math.max(widthMm, heightMm);
  return Number.isFinite(long) && long > STACK_REFERENCE_MM ? long / STACK_REFERENCE_MM : 1;
}

/** Distance between two sheets of the layer view, in mm: `explode` is the slider, 0 (closed) to 1 (fully apart). */
export function stackGap(explode: number, widthMm: number, heightMm: number): number {
  const e = Math.min(1, Math.max(0, explode));
  return (1.5 + e * 13) * stackScale(widthMm, heightMm);
}
