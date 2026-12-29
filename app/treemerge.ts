// What an agent changed in its worktree, and merging it into your own folder.
// See docs/worktrees.md, section 5.
import { createHash } from "node:crypto";
import { PLAIN, SHALLOW, diff as diffOf, run, withoutRepoFilters } from "./git.ts";
import { NOT_OURS, SLOW_MS, find, look, namesProgram } from "./worktrees.ts";
import type { Listed, Place } from "./worktrees.ts";
import type { Done, Or, WorktreeChanges } from "./types/ipc.ts";

const MOST = 500;                        // files that are listed
type Ours = Listed & { own: string };
const names = (z: string) => z.split("\0").filter(Boolean);
const ask = async (cwd: string, args: string[]): Promise<string> => {
  const r = await run(cwd, args, { timeout: 60_000 });
  if (!r.ok) throw new Error(r.err);
  return r.out;
};
const hashAt = async (cwd: string, ref: string) => (await run(cwd, ["rev-parse", "--verify", "--quiet", ref])).out.trim() || null;

// Where the two parted. What is compared with it is the agent's work alone, and
// not what your branch got in the meantime.
const parted = async (p: Place, w: Ours) => (await ask(p.main, ["merge-base", "HEAD", `refs/heads/${w.own}`])).trim();
// Its files are read as they are there, unless it is on another branch by now.
const there = (w: Ours, missing: boolean) => !missing && w.branch === w.own;

export async function changes(root: string, dir: string): Promise<Or<WorktreeChanges>> {
  const f = await find(root, dir);
  if (!f) return { error: NOT_OURS };
  const { p, w } = f, state = await look(p, w), ref = `refs/heads/${w.own}`;
  const [head, tip, on, half] = await Promise.all([hashAt(p.main, "HEAD"), hashAt(p.main, ref), run(p.main, ["symbolic-ref", "--short", "-q", "HEAD"]), hashAt(p.main, "MERGE_HEAD")]);
  if (!tip) return { error: `The branch ${w.own} is gone.` };
  const base = await parted(p, w), live = there(w, state.missing);
  const filters = live ? await withoutRepoFilters(w.dir, { reading: true }) : [];
  const [list, open, fresh] = await Promise.all([
    ask(live ? w.dir : p.main, [...filters, "diff", ...PLAIN, SHALLOW, "--name-status", "--no-renames", "-z", base, ...(live ? [] : [tip]), "--"]),
    live ? ask(w.dir, [...filters, "diff", ...PLAIN, SHALLOW, "--name-only", "--no-renames", "-z", "HEAD", "--"]) : "",
    live ? ask(w.dir, ["ls-files", "--others", "--exclude-standard", "-z"]) : "",
  ]);
  const loose = new Set(names(open)), all: WorktreeChanges["files"] = [], parts = names(list);
  for (let i = 0; i + 1 < parts.length; i += 2) all.push({ file: parts[i + 1], code: parts[i][0], loose: loose.has(parts[i + 1]) });
  for (const file of names(fresh)) all.push({ file, code: "A", loose: true });
  all.sort((a, b) => (a.file < b.file ? -1 : 1));

  const program = await namesProgram(p), merging = half === tip;
  const blocked = program ? `This repository names a program for merging (${program}), and OwlShell does not run those. Merge it in a terminal.`
    : half && !merging ? "Your folder is in the middle of another merge. Finish that first."
    : !on.ok ? "Your folder is on no branch, so the merge would be on none either."
    : null;
  return {
    state, files: all.slice(0, MOST), fileCount: all.length, blocked, merging, other: w.branch !== w.own && !state.missing ? w.branch ?? "no branch" : null,
    conflicts: merging ? await unmerged(p) : program || !state.commitCount ? [] : await wouldConflict(p, w.own),
    seen: createHash("sha256").update(JSON.stringify([state.seen, head, on.out, tip])).digest("hex"),
  };
}

const unmerged = async (p: Place) => names((await run(p.main, ["diff", ...PLAIN, SHALLOW, "--name-only", "--diff-filter=U", "-z"])).out);

// Tried without touching a file. null: this git is too old to say.
async function wouldConflict(p: Place, branch: string): Promise<string[] | null> {
  const r = await run(p.main, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", "HEAD", `refs/heads/${branch}`]);
  return r.ok ? [] : r.code === 1 ? [...new Set(names(r.out).slice(1))] : null;
}

export async function diff(root: string, dir: string, file: string): Promise<Or<{ text: string }>> {
  const f = await find(root, dir);
  if (!f) return { error: NOT_OURS };
  const { p, w } = f, only = `:(top,literal)${file}`, live = there(w, !(await hashAt(w.dir, "HEAD")));
  if (live && names((await run(w.dir, ["ls-files", "--others", "--exclude-standard", "-z", "--", only])).out).includes(file)) return diffOf(w.dir, file, { untracked: true });
  const at = live ? w.dir : p.main;
  const r = await run(at, [...await withoutRepoFilters(at, { reading: true }), "diff", ...PLAIN, SHALLOW, "--no-renames", "--no-color", await parted(p, w), ...(live ? [] : [`refs/heads/${w.own}`]), "--", only]);
  return r.ok ? { text: r.out } : { error: r.err };
}

// Into the branch that your folder is on. Git writes over nothing that you have
// not committed: it stops before it begins.
export async function merge(root: string, dir: string, seen: string): Promise<Or<{ ok: true; conflicts: boolean }>> {
  const f = await find(root, dir);
  if (!f) return { error: NOT_OURS };
  const c = await changes(root, dir);
  if (c.error !== undefined) return c;
  if (c.blocked) return { error: c.blocked };
  if (c.merging) return { error: "It is being merged already." };
  if (c.seen !== seen) return { error: "Something changed in the meantime, so nothing was merged. Look again." };
  if (c.state.fileCount) return { error: "It has files that are not committed, and they would not come along." };
  const { p, w } = f;
  // By its full name, as a tag can have the same short one.
  const r = await run(p.main, [...await withoutRepoFilters(p.main), "merge", "--no-autostash", "--quiet", "-m", `Merge branch '${w.own}'`, `refs/heads/${w.own}`], { timeout: SLOW_MS });
  if (r.ok) return { ok: true, conflicts: false };
  if (!(await hashAt(p.main, "MERGE_HEAD"))) return { error: r.err };
  if ((await unmerged(p)).length) return { ok: true, conflicts: true };
  // It stopped at the commit, as without a name to commit under. Nobody has
  // touched it yet.
  const back = await run(p.main, [...await withoutRepoFilters(p.main), "merge", "--abort"], { timeout: SLOW_MS });
  return { error: back.ok ? r.err : `${r.err}\n${back.err}` };
}

// As your folder was before. Only for a merge of this very branch.
export async function takeBack(root: string, dir: string): Promise<Done> {
  const f = await find(root, dir);
  if (!f) return { error: NOT_OURS };
  const { p, w } = f, half = await hashAt(p.main, "MERGE_HEAD");
  if (!half || half !== await hashAt(p.main, `refs/heads/${w.own}`)) return { error: "Your folder is not in the middle of merging this." };
  const r = await run(p.main, [...await withoutRepoFilters(p.main), "merge", "--abort"], { timeout: SLOW_MS });
  return r.ok ? { ok: true } : { error: r.err };
}
