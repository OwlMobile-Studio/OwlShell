// What a project can run: npm scripts, Go packages, Make targets and so on.
//
// Reading only. No project command is ever started to find out what there is,
// so looking is safe in a folder nobody has vetted. What comes back is text
// from that folder, though, and it ends up typed into a shell: see isSafe().
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EXCLUDED_DIRS, byDepth } from "./detect/util.ts";
import type { DetectContext, Detector, Target } from "./detect/util.ts";
import type { RunList } from "../types/ipc.ts";
import { npmDetector } from "./detect/npm.ts";
import { pythonDetector } from "./detect/python.ts";
import { composeDetector } from "./detect/compose.ts";
import { gradleDetector } from "./detect/gradle.ts";
import { mavenDetector } from "./detect/maven.ts";
import { dotnetDetector } from "./detect/dotnet.ts";
import { phpDetector } from "./detect/php.ts";
import { goDetector } from "./detect/go.ts";
import { rustDetector } from "./detect/rust.ts";
import { rubyDetector } from "./detect/ruby.ts";
import { dartDetector } from "./detect/dart.ts";
import { makeDetector } from "./detect/make.ts";

// In menu order. Add new languages here.
const DETECTORS: Detector[] = [
  npmDetector,
  pythonDetector,
  composeDetector,
  gradleDetector,
  mavenDetector,
  dotnetDetector,
  phpDetector,
  goDetector,
  rustDetector,
  rubyDetector,
  dartDetector,
  makeDetector,
];

const MAX_DEPTH = 5;
const MAX_ENTRIES = 20000;       // files and folders looked at in one scan
const MAX_WALK_MS = 2000;
const MAX_FILE = 256 * 1024;
const DETECT_TIMEOUT_MS = 3000;
const SKIP = new Set(EXCLUDED_DIRS);

// What makes a folder a project when it is not a git repository.
const MARKERS = [
  "package.json", "pyproject.toml", "requirements.txt", "setup.py", "Pipfile", "manage.py",
  "compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml",
  "settings.gradle", "settings.gradle.kts", "build.gradle", "build.gradle.kts", "pom.xml",
  "composer.json", "go.work", "go.mod", "Cargo.toml", "Gemfile", "Rakefile", "pubspec.yaml",
  "Makefile", "makefile", "GNUmakefile",
];

const inside = (dir: string, root: string): boolean => dir === root || dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

// The project around a folder: the repository it is in, or else the nearest
// folder above that looks like one. A home folder, or anything holding one, is
// never a project -- a dotfiles repository would otherwise make everything
// under it one big scan.
export function projectRoot(cwd: string, bound?: string | null): { root: string; depth: number } {
  const home = real(os.homedir());
  const tooBig = (d: string) => inside(home, d);
  let nearest: string | null = null, repo: string | null = null;
  for (let d = cwd; ; d = path.dirname(d)) {
    if (!bound && tooBig(d)) break;
    if (!nearest && MARKERS.some(m => fs.existsSync(path.join(d, m)))) nearest = d;
    if (fs.existsSync(path.join(d, ".git"))) { repo = d; break; }
    if (d === bound || path.dirname(d) === d) break;
  }
  // Standing deeper than the scan goes, or in a folder it skips, the
  // repository would come back without the very project you are in.
  if (repo && nearest) {
    const steps = path.relative(repo, nearest).split(path.sep).filter(Boolean);
    if (steps.length > MAX_DEPTH || steps.some(s => SKIP.has(s))) repo = null;
  }
  const root = repo || nearest || cwd;
  return { root, depth: tooBig(root) ? 0 : MAX_DEPTH };
}

const real = (p: string): string => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

// Every file worth considering, shallowest first, in one pass that all the
// detectors share. Links are not followed.
async function walk(root: string, maxDepth: number): Promise<{ files: string[]; truncated: boolean }> {
  const found: string[] = [];
  const until = Date.now() + MAX_WALK_MS;
  let level = [root], seen = 0;
  for (let depth = 0; level.length && depth <= maxDepth; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      if (seen > MAX_ENTRIES || Date.now() > until) return { files: found, truncated: true };
      let entries: fs.Dirent[];
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
      catch { continue; }                  // not ours to read
      seen += entries.length;
      for (const e of entries) {
        if (e.isDirectory()) { if (!SKIP.has(e.name)) next.push(path.join(dir, e.name)); }
        else if (e.isFile()) found.push(path.join(dir, e.name));
      }
    }
    level = next;
  }
  return { files: found, truncated: false };
}

// The few forms the detectors use: **/, * and {a,b}.
export function globToRegExp(glob: string): RegExp {
  let out = "", i = 0;
  while (i < glob.length) {
    if (glob.startsWith("**/", i)) { out += "(?:.*/)?"; i += 3; continue; }
    const c = glob[i++];
    out += c === "*" ? "[^/]*" : c === "{" ? "(?:" : c === "}" ? ")" : c === "," ? "|"
         : c.replace(/[.+?^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

// The only view of the disk a detector gets. A project file can name any path
// it likes, or be a link to one, so everything is held to the real root.
function context(root: string, files: string[]): DetectContext {
  const rels = files.map((f): [file: string, rel: string] => [f, path.relative(root, f).split(path.sep).join("/")]);
  return {
    folders: [{ name: path.basename(root), path: root }],
    async findFiles(glob) {
      const re = globToRegExp(glob);
      return rels.filter(([, rel]) => re.test(rel)).map(([f]) => f).sort(byDepth);
    },
    async readText(file) {
      try {
        const abs = await fs.promises.realpath(file);
        if (!inside(abs, root)) return undefined;
        const st = await fs.promises.stat(abs);
        if (!st.isFile() || st.size > MAX_FILE) return undefined;
        return await fs.promises.readFile(abs, "utf8");
      } catch { return undefined; }
    },
    // The entry itself may be a link out: .venv/bin/python always is.
    async exists(file) {
      try {
        if (!inside(await fs.promises.realpath(path.dirname(file)), root)) return false;
        await fs.promises.lstat(file);
        return true;
      } catch { return false; }
    },
  };
}

// The last word on what may be typed into a shell. Detectors quote what they
// take from a project; this does not rely on every one of them having done so.
// Outside single quotes only plain words are allowed, and nothing anywhere
// that a terminal acts on, or that makes a line read other than it is.
export const isPlain = (s: string): boolean => !/[\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(s);
export function isSafe(command: string): boolean {
  if (!isPlain(command)) return false;
  const win = process.platform === "win32";
  const bare = command
    .replace(win ? /'[^']*'/g : /'[^']*'|\\'/g, "")
    .replace(win ? "; " : " && ", " ");
  return (win ? /^[\w:.@/+=\\ -]*$/ : /^[\w:.@/+=\ -]*$/).test(bare);
}

async function detect(detector: Detector, ctx: DetectContext): Promise<Target[]> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("too slow")), DETECT_TIMEOUT_MS); });
  // One detector tripping over a strange file must not cost the others.
  try { return await Promise.race([detector.detect(ctx), late]); }
  catch (err) { console.warn(`run: ${detector.id} skipped: ${err instanceof Error ? err.message : err}`); return []; }
  finally { clearTimeout(timer); }
}

// How far apart two folders are, in steps up and down.
const steps = (a: string, b: string): number => path.relative(a, b).split(path.sep).filter(Boolean).length;

// `bound` is a folder the search may not leave, for a sandboxed group.
export async function list(cwd: string, bound?: string | null): Promise<RunList> {
  const here = real(cwd);
  const limit = bound ? real(bound) : null;
  if (limit && !inside(here, limit)) throw new Error("that folder is outside the sandbox");
  const { root, depth } = projectRoot(here, limit);
  const { files, truncated } = await walk(root, depth);
  const ctx = context(root, files);
  const found = await Promise.all(DETECTORS.map(async d =>
    (await detect(d, ctx)).map(t => ({
      id: t.id, name: t.name, command: t.command, cwd: t.cwd, where: t.relDir,
      detail: t.detail || "", kind: d.label,
    }))));
  return {
    root, truncated,
    // Nearest to where you are first; sort is stable, so menu order holds.
    targets: found.flat().filter(t => isSafe(t.command))
      .sort((a, b) => steps(here, a.cwd) - steps(here, b.cwd)),
  };
}
