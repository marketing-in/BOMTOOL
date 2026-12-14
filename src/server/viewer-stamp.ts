import { createHash } from "node:crypto";
import type { ViewerData } from "@/components/viewer/types";

/**
 * A short fingerprint of a board's 3D data: the same while nothing about the board changed, so a page that sends the
 * data again (another BoM line clicked) lets the 3D view keep the board it has already drawn.
 */
export function viewerStamp(data: ViewerData): string {
  return createHash("sha1").update(JSON.stringify(data)).digest("base64url").slice(0, 16);
}
