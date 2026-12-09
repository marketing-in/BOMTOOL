import { Ban, Check, CircleAlert, Crosshair, Eye, FileSpreadsheet, Unplug } from "lucide-react";
import type { MatchStatus } from "@/lib/board/footprint-match";

/**
 * "Check by eye" is dark yellow (ochre), not the app's amber: it has to read on a green board and stay apart from the
 * red of a mismatch. One value for marks, legend, ring and tiles; text in light mode is mixed darker for contrast on
 * white (#b8860b alone is 3.3:1 there).
 */
export const OCHRE = "#b8860b";

/** How each footprint-match result is named and coloured, shared by the summary, the board and the tables. */
export const STATUS: Record<MatchStatus, { label: string; short: string; color: string; text: string; icon: typeof Check }> = {
  match: { label: "Match", short: "Same footprint in the BoM and on the board, and the same value where both give one", color: "var(--risk-green)", text: "text-risk-green", icon: Check },
  mismatch: { label: "Do not match", short: "The BoM and the board disagree: another footprint or another value", color: "var(--risk-red)", text: "text-risk-red", icon: CircleAlert },
  check: { label: "Check by eye", short: "A footprint, part name or value to confirm by eye", color: OCHRE, text: "text-[color-mix(in_srgb,#b8860b_72%,#000)] dark:text-[#b8860b]", icon: Eye },
  "not-on-board": { label: "Not on the board", short: "In the BoM, but not placed on the board", color: "var(--risk-red)", text: "text-risk-red", icon: Unplug },
  "not-in-bom": { label: "Not in the BoM", short: "Placed on the board, but no BoM line", color: "var(--risk-red)", text: "text-risk-red", icon: FileSpreadsheet },
};
export const ORDER: MatchStatus[] = ["match", "check", "mismatch", "not-on-board", "not-in-bom"];

/**
 * "Match" where it did not compare two footprints (Phase 85): a BoM with no package column, or lines that name no
 * package. What agrees there is that the part is on the board and fits what its line describes, so the word is not used.
 */
export const ACCOUNTED = {
  label: "Accounted for",
  short: "On the board and fitting what its BoM line says: the BoM's own package where the line names one; else the pads under the part, its pin count, or the matched part's package. Not every line names a package, so this is not called a footprint match",
};

/**
 * "Match" on a BoM read off the board itself (Gerbers only): the part was read, nothing more — the BoM is the board's
 * own, so agreeing with it is no check. Plain, never green.
 */
export const READ = { label: "Read from the board", short: "Read off the board's own silkscreen and pads. No BoM was supplied, so there is nothing to check it against", text: "text-muted-foreground" };

/**
 * Placements the check sets aside, each a bucket of its own beside the five results: nothing is left out silently.
 * The marks bucket's label is made from what it holds (marksLabel, src/lib/board/footprint-match.ts).
 */
export const ASIDE = {
  excluded: { label: "Excluded — do not populate", short: "On the board, and its BoM line says do not populate: left out of the check on purpose", icon: Ban },
  marks: { label: "Marks of the board", short: "Fiducials, test points, bare pads and holes: nothing to fit, so no BoM line is needed", icon: Crosshair },
} as const;
