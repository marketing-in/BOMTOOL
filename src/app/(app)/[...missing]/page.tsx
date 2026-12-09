import { notFound } from "next/navigation";

/**
 * Any address no page answers (a mistyped step under a BoM, an old link): the app's own "not found" page, inside the
 * app's frame, instead of the framework's bare one (Phase 85, D-33).
 */
export default function Missing() {
  notFound();
}
