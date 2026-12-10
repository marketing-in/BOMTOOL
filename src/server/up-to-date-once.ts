import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { bringUpToDate } from "./up-to-date";

/**
 * A saved revision brought up to date once per request. Next renders a page beside its layout, not after it, so a
 * page that only trusted the layout's run could read the board before it was measured or aligned again: the first view
 * after an update then showed the old figures. The layout and every page wait for this same run.
 */
export const upToDate = cache((revisionId: string) => bringUpToDate(db, revisionId));
