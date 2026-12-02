/**
 * Fetches the public open-hardware boards the reader is tested against (the "corpus"): for each board listed in
 * .claude/skills/board-sweep/corpus.json, its Gerber files — and its position file and BoM where the project
 * publishes them — at the pinned commit of its public repository.
 *
 *   npm run corpus:fetch                 fetch what is not on disk yet
 *   npm run corpus:fetch -- <text>       only boards whose id has the text
 *   npm run corpus:fetch -- --list       say what is on disk
 *
 * The files go to .corpus/<id>/ (git-ignored; set BOARD_CORPUS_DIR to keep them elsewhere): gerbers/, positions/,
 * bom/ and SOURCE.txt (where they came from and under what licence). Only the listed paths are downloaded, never the
 * whole repository, and nothing from a repository is run: the files are data for the application's own readers.
 * They are third parties' designs under their own licences — they are never copied into this repository or its tests.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export type CorpusBoard = {
  id: string;
  repo: string;
  commit: string;
  /** Paths in the repository: a Gerber zip, or a folder that holds the layer files (ends with "/"). */
  gerbers: string[];
  positions?: string[];
  bom?: string | null;
  license: string;
  /** The tool that exported the Gerbers. */
  cad: string;
  /** A few words on what the board is. */
  kind: string;
  note?: string;
};

export const MANIFEST = resolve(__dirname, "../.claude/skills/board-sweep/corpus.json");
export const corpusDir = () => resolve(process.env.BOARD_CORPUS_DIR ?? join(__dirname, "..", ".corpus"));
export const readManifest = (): CorpusBoard[] => (JSON.parse(readFileSync(MANIFEST, "utf8")) as { boards: CorpusBoard[] }).boards;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "core.symlinks=false", "-c", "core.autocrlf=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 180_000 }).toString();

/** Downloads one board's listed paths at its pinned commit. Returns what it did. */
function fetchBoard(b: CorpusBoard, root: string): string {
  const dir = join(root, b.id);
  const done = join(dir, "SOURCE.txt");
  if (existsSync(done) && readFileSync(done, "utf8").includes(b.commit)) return "on disk";
  const tmp = join(root, ".fetch", b.id);
  rmSync(tmp, { recursive: true, force: true });
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  try {
    git(tmp, "init", "-q");
    git(tmp, "remote", "add", "origin", b.repo);
    git(tmp, "fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", b.commit);
    const wanted = [...b.gerbers, ...(b.positions ?? []), ...(b.bom ? [b.bom] : [])];
    git(tmp, "checkout", "-q", "FETCH_HEAD", "--", ...wanted.map((p) => p.replace(/\/$/, "")));
    const put = (paths: string[], into: string) => {
      mkdirSync(join(dir, into), { recursive: true });
      for (const p of paths) {
        const from = join(tmp, p.replace(/\/$/, ""));
        // A folder's files go in flat; a file keeps its name.
        if (statSync(from).isDirectory()) for (const n of readdirSync(from)) statSync(join(from, n)).isFile() && cpSync(join(from, n), join(dir, into, n));
        else cpSync(from, join(dir, into, basename(from)));
      }
    };
    put(b.gerbers, "gerbers");
    if (b.positions?.length) put(b.positions, "positions");
    if (b.bom) put([b.bom], "bom");
    writeFileSync(done, [`board: ${b.id}`, `source: ${b.repo}`, `commit: ${b.commit}`, `licence: ${b.license}`, `exported by: ${b.cad}`, `what: ${b.kind}`, "", "A third party's design, kept here only to test the board reader. Not part of this project; do not redistribute", "without checking the licence above at the source."].join("\n") + "\n");
    return "fetched";
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  const args = process.argv.slice(2);
  const root = corpusDir();
  const boards = readManifest();
  if (args.includes("--list")) {
    for (const b of boards) console.log(`${existsSync(join(root, b.id, "SOURCE.txt")) ? "✓" : "·"} ${b.id.padEnd(34)} ${b.cad.padEnd(8)} ${b.positions?.length ? "pos" : "   "} ${b.bom ? "bom" : "   "} ${b.kind}`);
    console.log(`${boards.filter((b) => existsSync(join(root, b.id, "SOURCE.txt"))).length} of ${boards.length} boards on disk in ${root}`);
    return;
  }
  const only = args.find((a) => !a.startsWith("--"))?.toLowerCase();
  mkdirSync(root, { recursive: true });
  let failed = 0;
  for (const b of boards) {
    if (only && !b.id.toLowerCase().includes(only)) continue;
    try {
      console.log(`${b.id}: ${fetchBoard(b, root)}`);
    } catch (e) {
      failed++;
      console.log(`${b.id}: FAILED — ${String((e as { stderr?: Buffer }).stderr ?? (e as Error).message).trim().split("\n").pop()}`);
    }
  }
  rmSync(join(root, ".fetch"), { recursive: true, force: true });
  if (failed) process.exitCode = 1;
}

if (require.main === module) main();
