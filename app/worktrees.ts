// A folder of its own for an agent: a git worktree, on a branch made for it.
// See docs/worktrees.md.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { run, withoutRepoFilters } from "./git.ts";
import type { Or, WorktreeDir, WorktreePlan, WorktreeRow, WorktreeState } from "./types/ipc.ts";
import type { Worktree } from "./types/settings.ts";

const SMALL = 1024;                      // what Git LFS keeps in place of a file is under this
const BLOCK = 4096;
export const SLOW_MS = 10 * 60_000;             // writing the files of a large one

// Only letters, digits and "-", as it is part of a branch and of a folder.
// "Claude.Fox 🦊" is fox: every agent's tab has an animal, and that tells them apart.
export const slugOf = (name: string): string =>
  (name.slice(name.lastIndexOf(".") + 1) || name).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "agent";

export interface Place { top: string; main: string; common: string; prefix: string }
// The repository a folder is in. `main` is its first folder, also when this one
// is a worktree itself, so that they are all made side by side.
async function placeOf(root: string): Promise<Place | null> {
  const r = await run(root, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]);
  if (!r.ok) return null;
  const [top, common] = r.out.trim().split("\n");
  if (!top || !common) return null;
  const real = fs.realpathSync(root);
  return { top: path.resolve(top), common: path.resolve(common), main: path.basename(common) === ".git" ? path.dirname(common) : path.resolve(top), prefix: path.relative(path.resolve(top), real) };
}

// The first folder of its repository, which stands for it in the settings.
export const repoOf = async (root: string): Promise<string | null> => (await placeOf(root))?.main ?? null;

// What its files take on disk, and what each folder does. For Git LFS the commit
// has only the size of a note, so for a small one your own file is looked at too.
const DEEP = 3;                          // folders below this are not listed one by one
interface Tree { total: number; dirs: Map<string, number> }
async function treeOf(p: Place, at = p.top): Promise<Tree> {
  const r = await run(at, ["ls-tree", "-r", "-l", "-z", "--full-tree", "HEAD"], { timeout: 60_000, maxBuffer: 256 << 20 });
  if (!r.ok) throw new Error(r.err);
  const out: Tree = { total: 0, dirs: new Map() };
  const small: { file: string; size: number }[] = [];
  const add = (file: string, n: number) => {
    const size = Math.ceil(n / BLOCK) * BLOCK;
    out.total += size;
    for (let i = file.indexOf("/"); i > 0; i = file.indexOf("/", i + 1)) { const d = file.slice(0, i); out.dirs.set(d, (out.dirs.get(d) || 0) + size); }
  };
  for (const e of r.out.split("\0")) {
    const tab = e.indexOf("\t"), size = Number(e.slice(0, tab).trim().split(/\s+/)[3]);
    if (tab < 0 || !Number.isFinite(size)) continue;          // a submodule has none
    if (size < SMALL) small.push({ file: e.slice(tab + 1), size }); else add(e.slice(tab + 1), size);
  }
  for (let i = 0; i < small.length; i += 256) {
    await Promise.all(small.slice(i, i + 256).map(async s => {
      const on = await fs.promises.lstat(path.join(p.main, s.file)).catch(() => null);
      add(s.file, Math.max(s.size, on?.isFile() ? on.size : 0));
    }));
  }
  return out;
}
const shownDirs = (t: Tree): WorktreeDir[] => [...t.dirs].filter(([d]) => d.split("/").length <= DEEP).map(([dir, size]) => ({ dir, size }));

// Git is told which folders are in it, and what is kept is which are not, so that
// one that is new in the repository is in it. Files right inside a folder that is
// partly in come along: Git's own rule.
export function within(dirs: Iterable<string>, without: string[]): string[] {
  const all = [...dirs], out = new Set(without);
  const part = (d: string) => without.some(w => w.startsWith(`${d}/`));
  const go = (level: string[]): string[] => level.flatMap(d => (out.has(d) ? [] : part(d) ? go(all.filter(x => x.startsWith(`${d}/`) && !x.slice(d.length + 1).includes("/"))) : [d]));
  return go(all.filter(d => !d.includes("/")));
}
// Only folders that are there, and none inside another of them.
function known(t: Tree, without: unknown): string[] {
  const all = [...new Set((Array.isArray(without) ? without : []).filter((d): d is string => typeof d === "string" && t.dirs.has(d)))];
  return all.filter(d => !all.some(o => d.startsWith(`${o}/`))).sort();
}
const choose = (dir: string, filters: string[], dirs: string[]) =>
  run(dir, [...filters, "sparse-checkout", "set", "--cone", "--skip-checks", "--", ...dirs], { timeout: SLOW_MS });

async function freeAt(dir: string): Promise<number | null> {
  try { const s = await fs.promises.statfs(dir); return s.bavail * s.bsize; } catch { return null; }
}

const branchThere = async (top: string, branch: string) => (await run(top, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).ok;

// The first name that neither a branch nor a folder has.
async function freeName(p: Place, name: string): Promise<{ branch: string; dir: string }> {
  const slug = slugOf(name);
  for (let i = 1; i < 1000; i++) {
    const s = i === 1 ? slug : `${slug}-${i}`, branch = `owl/${s}`, dir = path.join(`${p.main}.worktrees`, s);
    if (!fs.existsSync(dir) && !(await branchThere(p.top, branch))) return { branch, dir };
  }
  throw new Error("There is no free name for it.");
}

async function begins(p: Place): Promise<{ hash: string; subject: string }> {
  const r = await run(p.top, ["log", "-1", "--format=%H%x1f%s", "HEAD"]);
  if (!r.ok) throw new Error("This repository has no commit yet, so there is nothing to begin from.");
  const [hash, subject = ""] = r.out.trim().split("\x1f");
  return { hash, subject };
}

// What would be made. Nothing is.
export async function plan(root: string, name: string): Promise<Or<WorktreePlan>> {
  const p = await placeOf(root);
  if (!p) return { error: "This group's folder is not in a git repository." };
  const at = await begins(p);
  const [names, tree, free, head, st] = await Promise.all([
    freeName(p, name), treeOf(p), freeAt(path.dirname(p.main)),
    run(p.top, ["symbolic-ref", "--short", "-q", "HEAD"]),
    withoutRepoFilters(p.top, { reading: true }).then(f => run(p.top, [...f, "status", "--ignore-submodules=dirty", "--porcelain=v1", "-z"])),
  ]);
  return { ...names, repo: p.main, size: tree.total, dirs: shownDirs(tree), from: head.out.trim() || at.hash.slice(0, 9), subject: at.subject, free,
           dirty: st.ok ? st.out.split("\0").filter(l => /^.. /.test(l)).length : 0 };
}

// Makes it, and says where to start. In the same folder of it as the group is in.
export async function add(root: string, name: string, without: unknown = [], copy: unknown = []): Promise<Or<{ tree: Worktree; cwd: string; notes: string[] }>> {
  const p = await placeOf(root);
  if (!p) return { error: "This group's folder is not in a git repository." };
  const { hash } = await begins(p), { branch, dir } = await freeName(p, name), filters = await withoutRepoFilters(p.top);
  const tree = Array.isArray(without) && without.length ? await treeOf(p) : null, out = tree ? known(tree, without) : [];
  const steps = [() => run(p.top, [...filters, "worktree", "add", "--quiet", ...(out.length ? ["--no-checkout"] : []), "-b", branch, dir, hash], { timeout: SLOW_MS })];
  if (tree && out.length) steps.push(() => choose(dir, filters, within(tree.dirs.keys(), out)), () => run(dir, [...filters, "checkout", "--quiet"], { timeout: SLOW_MS }));
  for (const step of steps) {
    const r = await step();
    if (r.ok) continue;
    // Nobody has worked in it yet. The branch has no commit of its own, and -d
    // refuses if it does.
    if (step !== steps[0]) await run(p.top, ["worktree", "remove", "--force", dir]);
    await run(p.top, ["worktree", "prune"]);
    await run(p.top, ["branch", "-d", branch]);
    return { error: r.err };
  }
  const { copies, notes } = await copyInto(p, dir, copy);
  mark(p, dir, { branch, base: hash, without: out, copies });
  const inside = path.join(dir, p.prefix);
  return { tree: { dir, repo: p.main, branch, base: hash, ...(out.length ? { part: true as const } : {}) }, cwd: fs.existsSync(inside) ? inside : dir, notes };
}

// Files such as .env, which git ignores and so are not in a new one. Only those: any
// other would be new to git there, and the agent could commit it.
async function copyInto(p: Place, dir: string, list: unknown): Promise<{ copies: Record<string, string>; notes: string[] }> {
  const copies: Record<string, string> = {}, notes: string[] = [];
  const main = fs.realpathSync(p.main), tree = fs.realpathSync(dir);
  const within = (at: string, top: string) => { const r = path.relative(top, at); return r !== ".." && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r); };
  const all = (Array.isArray(list) ? list : []).filter((f): f is string => typeof f === "string" && !!f.trim());
  for (const file of new Set(all.map(f => path.posix.normalize(f.trim().replaceAll(path.sep, "/"))))) {
    try {
      const from = path.resolve(main, file), to = path.resolve(tree, file);
      if (!within(from, main) || file.split("/").some(s => s.toLowerCase() === ".git")) { notes.push(`${file} is not in your folder.`); continue; }
      if (!fs.existsSync(from)) { notes.push(`${file} is not there in your folder.`); continue; }
      if (!within(fs.realpathSync(from), main) || !fs.statSync(from).isFile()) { notes.push(`${file} is not a file in your folder.`); continue; }
      if (fs.existsSync(to)) continue;                  // git has it
      // A folder on the way can be a link that the repository has.
      let up = path.dirname(to);
      while (!fs.existsSync(up)) up = path.dirname(up);
      if (!within(fs.realpathSync(up), tree)) { notes.push(`${file} would end up outside the worktree.`); continue; }
      const ig = await run(tree, ["check-ignore", "--quiet", "--", `./${file}`]);
      if (!ig.ok) { notes.push(ig.code === 1 ? `${file} is not ignored by git, so the agent could commit it.` : ig.err); continue; }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
      copies[file] = hashOf(to)!;
    } catch (err) { notes.push(`${file}: ${err instanceof Error ? err.message : String(err)}`); }
  }
  return { copies, notes };
}
const hashOf = (file: string): string | null => { try { return createHash("sha256").update(fs.readFileSync(file)).digest("hex"); } catch { return null; } };

// ---- which there are, and what is in them ----------------------------------
// What OwlShell made is written down where git keeps its own notes on a worktree,
// which go with it. Not in the folder, where the agent could write it.
const MARK = "owlshell.json";
interface Mark { branch: string; base: string; without: string[]; copies: Record<string, string> }
function mark(p: Place, dir: string, m: Mark): void {
  const admin = adminOf(p, dir);
  if (admin) fs.writeFileSync(path.join(admin, MARK), JSON.stringify(m));
}
function marked(p: Place, dir: string): Partial<Record<keyof Mark, unknown>> {
  try {
    const m: unknown = JSON.parse(fs.readFileSync(path.join(adminOf(p, dir)!, MARK), "utf8"));
    return m && typeof m === "object" ? m : {};
  } catch { return {}; }               // made before there was one, or by somebody else
}
function adminOf(p: Place, dir: string): string | null {
  const all = path.join(p.common, "worktrees");
  try {
    for (const id of fs.readdirSync(all)) {
      try { if (path.resolve(path.dirname(fs.readFileSync(path.join(all, id, "gitdir"), "utf8").trim())) === dir) return path.join(all, id); }
      catch { /* not one that git can use */ }
    }
  } catch { /* there are none */ }
  return null;
}

export interface Listed { dir: string; head: string; branch: string | null; own: string | null }      // `own`: the branch it was made with, if OwlShell made it
async function listed(p: Place): Promise<Listed[]> {
  const r = await run(p.top, ["worktree", "list", "--porcelain"]);
  if (!r.ok) throw new Error(r.err);
  // The first one is the repository's own folder.
  return r.out.split("\n\n").filter(b => b.trim()).slice(1).map(b => {
    const said = (key: string) => b.split("\n").find(l => l.startsWith(`${key} `))?.slice(key.length + 1) ?? "";
    const dir = path.resolve(said("worktree")), branch = said("branch").replace(/^refs\/heads\//, "") || null;
    return { dir, head: said("HEAD"), branch, own: madeWith(p, dir, branch) };
  });
}
function madeWith(p: Place, dir: string, branch: string | null): string | null {
  const { branch: made } = marked(p, dir);
  if (typeof made === "string" && /^owl\/[a-z0-9-]+$/.test(made)) return made;
  return path.dirname(dir) === `${p.main}.worktrees` && branch === `owl/${path.basename(dir)}` ? branch : null;
}

export async function count(root: string): Promise<number> {
  const p = await placeOf(root);
  return p ? (await listed(p)).length : 0;
}

const SHOWN = 50;
// A merge can run programs that git's config names. The first that the repository
// names for itself, and not you: then OwlShell merges nothing.
export async function namesProgram(p: Place): Promise<string | null> {
  const r = await run(p.main, ["config", "--show-scope", "--name-only", "--get-regexp", "^(merge\\..*\\.driver|gpg\\.(.*\\.)?program|gpg\\.ssh\\.defaultkeycommand)$"]);
  return r.out.split("\n").map(l => /^(?:local|worktree)\s+(.+)$/.exec(l)?.[1]).find(Boolean) ?? null;
}
// Whether merging it would change nothing: it is in already, as other commits.
async function isIn(p: Place, branch: string): Promise<boolean> {
  if (await namesProgram(p)) return false;
  const [m, now] = await Promise.all([run(p.main, ["merge-tree", "--write-tree", "HEAD", `refs/heads/${branch}`]), run(p.main, ["rev-parse", "HEAD^{tree}"])]);
  return m.ok && now.ok && m.out.trim() === now.out.trim();
}

const copiesOf = (m: Partial<Record<keyof Mark, unknown>>): Record<string, string> =>
  (m.copies && typeof m.copies === "object" ? Object.fromEntries(Object.entries(m.copies).filter((e): e is [string, string] => typeof e[1] === "string")) : {});

export async function look(p: Place, w: Listed & { own: string }): Promise<WorktreeState> {
  const missing = !fs.existsSync(w.dir), ref = `refs/heads/${w.own}`, there = await branchThere(p.top, w.own);
  const files: string[] = [], ignored: string[] = [];
  if (!missing) {
    const r = await run(w.dir, [...await withoutRepoFilters(w.dir, { reading: true }), "status", "--ignore-submodules=dirty", "--porcelain=v1", "--ignored", "-z"], { timeout: 60_000 });
    if (!r.ok) throw new Error(r.err);
    const all = r.out.split("\0");
    for (let i = 0; i < all.length; i++) {
      if (all[i].length < 4) continue;
      const code = all[i].slice(0, 2), file = all[i].slice(3);
      if (/[RC]/.test(code)) i++;                       // the old name follows
      if (code !== "!!") files.push(file);
      else if (!file.endsWith("/")) ignored.push(file); // a folder is what was built or fetched
    }
  }
  // A file that was copied in is only something to lose once it was changed. In a
  // folder that git ignores as a whole, git does not name it.
  if (!missing) {
    for (const [file, was] of Object.entries(copiesOf(marked(p, w.dir)))) {
      const now = hashOf(path.join(w.dir, file)), at = ignored.indexOf(file);
      if (at >= 0 && now === was) ignored.splice(at, 1);
      if (at < 0 && now && now !== was && !files.includes(file)) ignored.push(file);
    }
  }
  const [log, n, into, tip] = await Promise.all([
    there ? run(p.main, ["log", `-${SHOWN}`, "--format=%h%x1f%s%x1f%cr", `HEAD..${ref}`]) : null,
    there ? run(p.main, ["rev-list", "--count", `HEAD..${ref}`]) : null,
    run(p.main, ["symbolic-ref", "--short", "-q", "HEAD"]),
    there ? run(p.main, ["rev-parse", ref]) : null,
  ]);
  if ((log && !log.ok) || (n && !n.ok)) throw new Error(log?.err || n?.err);
  // On no branch, as in the middle of a rebase: then nothing else holds these.
  const loose = w.branch || missing ? null : await run(p.main, ["rev-list", "--count", w.head, "--not", "--branches", "--remotes", "HEAD"]);
  const commits = Number(n?.out ?? 0), alone = loose ? (loose.ok ? Number(loose.out) : 1) : 0;
  return {
    dir: w.dir, branch: w.own, into: into.out.trim() || "your folder", missing, files: files.slice(0, SHOWN), fileCount: files.length, ignored: ignored.slice(0, SHOWN), ignoredCount: ignored.length,
    commits: (log?.out ?? "").split("\n").filter(Boolean).map(l => { const [short, subject = "", when = ""] = l.split("\x1f"); return { short, subject, when }; }),
    commitCount: commits, loose: alone, same: commits > 0 && await isIn(p, w.own),
    clean: !files.length && !ignored.length && !commits && !alone,
    seen: createHash("sha256").update(JSON.stringify([files, ignored, tip?.out ?? null, w.head, commits, alone])).digest("hex"),
  };
}

export async function find(root: string, dir: string): Promise<{ p: Place; w: Listed & { own: string } } | null> {
  const p = await placeOf(root), w = p && (await listed(p)).find(x => x.dir === path.resolve(dir));
  return p && w?.own ? { p, w: { ...w, own: w.own } } : null;
}
export const NOT_OURS = "OwlShell did not make a worktree in that folder, or this group is in another repository.";

export async function stateOf(root: string, dir: string): Promise<Or<WorktreeState>> {
  const f = await find(root, dir);
  return f ? look(f.p, f.w) : { error: NOT_OURS };
}

export async function list(root: string): Promise<WorktreeRow[]> {
  const p = await placeOf(root);
  if (!p) return [];
  return Promise.all((await listed(p)).map(async (w): Promise<WorktreeRow> => {
    const row = { dir: w.dir, branch: w.branch };
    if (!w.own) return { ...row, state: null };
    try { const s = await look(p, { ...w, own: w.own }); return { ...row, branch: w.own, state: s }; }
    catch (err) { return { ...row, state: null, error: err instanceof Error ? err.message : String(err) }; }
  }));
}

// `clean` is for one with nothing to lose. The other two are answers to what was
// shown: `keep` its branch, or `all` of it. `seen` is what that was.
export async function remove(root: string, dir: string, how: "clean" | "keep" | "all", seen: string): Promise<Or<{ ok: true; kept: string | null }>> {
  const f = await find(root, dir);
  if (!f) return { error: NOT_OURS };
  const { p, w } = f, s = await look(p, w);
  if (s.seen !== seen || (how === "clean" && !s.clean)) return { error: "Something in it changed in the meantime, so nothing was deleted. Look again." };
  if (how === "keep" && s.loose) return { error: "Its last commits are on no branch, so keeping the branch would not keep them." };
  const filters = s.missing ? [] : await withoutRepoFilters(w.dir);
  const r = await run(p.main, [...filters, "worktree", "remove", ...(s.fileCount && how !== "clean" ? ["--force"] : []), w.dir], { timeout: SLOW_MS });
  if (!r.ok) return { error: r.err };
  try { fs.rmdirSync(`${p.main}.worktrees`); } catch { /* there are others in it */ }
  if (how === "keep" || !(await branchThere(p.main, w.own))) return { ok: true, kept: how === "keep" ? w.own : null };
  const b = await run(p.main, ["branch", how === "all" && s.commitCount ? "-D" : "-d", w.own]);
  return { ok: true, kept: b.ok ? null : w.own };
}

// What a folder takes on disk now, with what was built in it.
export async function takes(root: string, dir: string): Promise<number> {
  const f = await find(root, dir);
  if (!f) throw new Error(NOT_OURS);
  let total = 0;
  const todo = [f.w.dir];
  const one = async (d: string) => {
    const all = await fs.promises.readdir(d, { withFileTypes: true }).catch(() => []);
    for (let i = 0; i < all.length; i += 64) {
      await Promise.all(all.slice(i, i + 64).map(async e => {
        const at = path.join(d, e.name);
        if (e.isDirectory()) { todo.push(at); return; }
        const s = await fs.promises.lstat(at).catch(() => null);
        if (s) total += s.blocks === undefined ? s.size : s.blocks * 512;
      }));
    }
  };
  while (todo.length) await Promise.all(todo.splice(0, 8).map(one));
  return total;
}

// ---- which folders are in one ----------------------------------------------
export async function folders(root: string, dir: string): Promise<Or<{ dirs: WorktreeDir[]; without: string[]; free: number | null }>> {
  const f = await find(root, dir);
  if (!f) return { error: NOT_OURS };
  const t = await treeOf(f.p, f.w.dir);
  return { dirs: shownDirs(t), without: known(t, marked(f.p, f.w.dir).without), free: await freeAt(f.w.dir) };
}

// Brings some of them in. None is taken away, as an agent can have written there.
export async function bring(root: string, dir: string, without: unknown): Promise<Or<{ ok: true }>> {
  const f = await find(root, dir);
  if (!f) return { error: NOT_OURS };
  const { p, w } = f, t = await treeOf(p, w.dir), m = marked(p, w.dir), was = known(t, m.without), now = known(t, without);
  if (now.some(d => !was.some(o => d === o || d.startsWith(`${o}/`)))) return { error: "A folder that is in it is not taken away." };
  const filters = await withoutRepoFilters(w.dir);
  const r = now.length ? await choose(w.dir, filters, within(t.dirs.keys(), now)) : await run(w.dir, [...filters, "sparse-checkout", "disable"], { timeout: SLOW_MS });
  if (!r.ok) return { error: r.err };
  mark(p, w.dir, { branch: w.own, base: typeof m.base === "string" ? m.base : w.head, without: now, copies: copiesOf(m) });
  return { ok: true };
}
