/**
 * Brings every saved BoM up to what the tool knows today (src/server/up-to-date.ts): the makers the code knows into
 * the database, each BoM's line checks worked out again from its uploaded file, boards placed by an older reader
 * placed again, file-placed parts set on their pads. Fixed rules, no AI, nothing that knows one board.
 *
 *   npm run boms:refresh
 *
 * The application does the same by itself when a BoM or the list of BoMs is opened; this is the same routine run
 * for all at once, for an administrator after an update. Run twice, the second run reports nothing to do.
 */
import { db } from "@/lib/db";
import { allDone, bringAllUpToDate } from "@/server/up-to-date";

bringAllUpToDate(db)
  .then(async (r) => {
    await allDone(db);
    console.log(`${r.revisions} BoM revisions · ${r.refreshed} gone over · ${r.lines} lines' checks replaced · ${r.notes} board notes no longer lines · ${r.placedAgain} boards placed again · ${r.resized} boards measured again to another size`);
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
