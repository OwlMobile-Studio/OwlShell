// Git for the file explorer.
//
// Everything here runs git in a folder OwlShell did not write and does not
// control. A repository's own .git/config can name commands that git then
// runs -- core.fsmonitor is the easy one, and it turns an innocent "git
// status" into arbitrary code. So every invocation neutralises the config
// keys that execute things, and nothing is ever handed to a shell.
import { execFile } from "node:child_process";
import path from "node:path";
import type { Branch, Branches, Commit, CommitDetail, Done, Or, RepoInfo } from "./types/ipc.ts";

interface Ran { ok: boolean; code: number | string | null | undefined; out: string; err: string }

// Config that git would otherwise take from the repository itself.
const SAFE = [
  "-c", "core.fsmonitor=",
  "-c", "core.hooksPath=/dev/null",
  "-c", "core.pager=cat",
  "-c", "credential.helper=",
];

// Drawing a diff can run commands too: diff.external replaces git's own diff,
// and a textconv driver rewrites a file before it is compared. Clearing the
// keys is not enough, as drivers can have any name, so every command that
// draws a diff takes these instead.
export const PLAIN = ["--no-ext-diff", "--no-textconv"];

const HASH = /^[0-9a-f]{4,64}$/i;

export function run(cwd: string, args: string[], { timeout = 15000, maxBuffer = 16 << 20 } = {}): Promise<Ran> {
  return new Promise(resolve => {
    execFile("git", [...SAFE, ...args], {
      cwd, timeout, maxBuffer, windowsHide: true,
      // No prompting, ever: a prompt would hang a window with no terminal.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
    }, (err, stdout, stderr) => {
      const msg = (stderr || "").trim() || (err ? err.message : "");
      resolve({ ok: !err, code: err ? err.code : 0, out: stdout || "", err: msg });
    });
  });
}

// Comparing a file with git runs the "clean" filters named in config, and
// writing one out runs the "smudge" ones. The user's own (git-lfs is one) are
// wanted; any the repository names for itself are commands we did not choose,
// so they are blanked. When writing, a filter marked required then fails the
// command, which is the right way round. When only looking, that would hide
// the whole view, so the mark is dropped and the file merely reads as changed.
export async function withoutRepoFilters(root: string, { reading = false } = {}): Promise<string[]> {
  const r = await run(root, ["config", "--show-scope", "--name-only", "-z", "--get-regexp", "^filter\\."]);
  if (!r.ok) {
    if (r.code === 1) return [];           // no filters at all
    throw new Error(r.err);
  }
  const parts = r.out.split("\0");
  const args: string[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const key = parts[i + 1];
    if (parts[i] !== "local" && parts[i] !== "worktree") continue;
    const cmd = /\.(smudge|clean|process)$/i.test(key);
    if (!cmd && !(reading && /\.required$/i.test(key))) continue;
    // -c splits at the first "=", so such a name could not be blanked.
    if (key.includes("=")) throw new Error("This repository sets up a filter that cannot be turned off safely, so git was not run on it.");
    args.push("-c", cmd ? `${key}=` : `${key}=false`);
  }
  return args;
}

// A submodule is a repository with config of its own, which nothing passed
// here reaches. Looking inside one for changes would run its commands, so only
// the commit it sits at is compared.
export const SHALLOW = "--ignore-submodules=dirty";

// Status codes come back relative to the REPOSITORY root, even when git runs
// in a subfolder, so a group folder inside a larger repo has to strip the
// prefix before any of it lines up with what the explorer lists.
export function parseStatus(z: string, prefix?: string): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = z.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (rec.length < 4) continue;
    const code = rec.slice(0, 2);
    let file = rec.slice(3);
    if (code[0] === "R" || code[0] === "C") i++;   // the old name follows
    if (prefix) {
      if (!file.startsWith(prefix + "/")) continue;
      file = file.slice(prefix.length + 1);
    }
    // Only the first segment matters for a folder: the row is the folder.
    out[file] = code;
  }
  return out;
}

export async function info(root: string): Promise<RepoInfo> {
  const top = await run(root, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return { repo: false };
  const repoRoot = top.out.trim();
  const prefix = path.relative(repoRoot, root).split(path.sep).join("/");

  const f = await withoutRepoFilters(root, { reading: true });
  const [branch, st] = await Promise.all([
    run(root, ["rev-parse", "--abbrev-ref", "HEAD"]),
    run(root, [...f, "status", SHALLOW, "--porcelain=v1", "-z", "--", "."]),
  ]);
  if (!st.ok) return { repo: true, error: st.err };

  const status = parseStatus(st.out, prefix);
  return {
    repo: true,
    repoRoot,
    nested: prefix !== "",
    branch: branch.ok ? branch.out.trim() : "",
    status,
    dirty: Object.keys(status).length,
  };
}

// What is different from the last commit. A file git has never seen has
// nothing to compare against, so it is diffed against nothing instead, which
// shows the whole file as added -- the thing you actually want to read when
// an agent has just written it.
export async function diff(root: string, rel: string, { untracked = false } = {}): Promise<Or<{ text: string }>> {
  const f = await withoutRepoFilters(root, { reading: true });
  if (untracked) {
    const r = await run(root, [...f, "diff", ...PLAIN, "--no-index", "--no-color", "--", "/dev/null", rel]);
    // --no-index says "these differ" with status 1, which is the normal case.
    if (r.ok || r.code === 1) return { text: r.out };
    return { error: r.err };
  }
  const r = await run(root, [...f, "diff", ...PLAIN, SHALLOW, "--no-color", "HEAD", "--", rel]);
  return r.ok ? { text: r.out } : { error: r.err };
}

// Everything not committed, in one diff.
//
// "git diff" only knows about files git already tracks, so on its own it
// leaves out every file that has just been created -- which, when reading
// over work an agent has done, is the half that matters most. Those are
// listed separately and diffed against nothing so they read as new.
const MAX_NEW = 200;
export async function workingDiff(root: string): Promise<Or<{ text: string }>> {
  const f = await withoutRepoFilters(root, { reading: true });
  const base = await run(root, [...f, "diff", ...PLAIN, SHALLOW, "--no-color", "HEAD", "--", "."]);
  if (!base.ok) return { error: base.err };
  let text = base.out;

  // ls-files gives the files, not the folders status would report.
  const others = await run(root, ["ls-files", "--others", "--exclude-standard", "-z", "--", "."]);
  if (others.ok) {
    const list = others.out.split("\0").filter(Boolean).slice(0, MAX_NEW);
    for (const p of list) {
      const r = await run(root, [...f, "diff", ...PLAIN, "--no-index", "--no-color", "--", "/dev/null", p]);
      if (r.ok || r.code === 1) text += r.out;
    }
  }
  return { text };
}

// One line of a log, in the order both of them ask for it.
function toCommit(line: string): Commit {
  const [hash, short, who, when, subject] = line.split("\x1f");
  return { hash, short, who, when, subject };
}

export async function log(root: string, rel: string): Promise<Or<{ commits: Commit[] }>> {
  const SEP = "\x1f";
  const r = await run(root, [
    "log", "--follow", "--no-color", "--date=short", "-n", "60",
    `--pretty=format:%H${SEP}%h${SEP}%an${SEP}%ad${SEP}%s`, "--", rel,
  ]);
  if (!r.ok) return { error: r.err };
  const commits = r.out.split("\n").filter(Boolean).map(toCommit);
  return { commits };
}

// Where the group's folder sits inside the repository. Status and name-status
// both report from the repository root, so this is what makes their paths
// line up with what the explorer shows.
async function prefixOf(root: string): Promise<string | null> {
  const top = await run(root, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return null;
  return path.relative(top.out.trim(), root).split(path.sep).join("/");
}

// The folder's own history, newest first. Scoped with -- . so a group inside
// a larger repository sees its own commits rather than the whole project's.
export async function history(root: string, { limit = 120, skip = 0 } = {}): Promise<Or<{ commits: Commit[]; more: boolean }>> {
  const SEP = "\x1f";
  const r = await run(root, [
    "log", "--no-color", "--date=short", "-n", String(limit), "--skip", String(skip),
    `--pretty=format:%H${SEP}%h${SEP}%an${SEP}%ad${SEP}%s`, "--", ".",
  ]);
  if (!r.ok) return { error: r.err };
  const commits = r.out.split("\n").filter(Boolean).map(toCommit);
  return { commits, more: commits.length === limit };
}

// What one commit did, as a list of files with what happened to each.
export async function commit(root: string, hash: string): Promise<Or<CommitDetail>> {
  if (!HASH.test(hash || "")) return { error: "not a commit" };
  const SEP = "\x1f";
  const head = await run(root, [
    "show", ...PLAIN, "--no-color", "--no-patch",
    `--format=%H${SEP}%h${SEP}%an${SEP}%ad${SEP}%s${SEP}%b`, "--date=short", hash,
  ]);
  if (!head.ok) return { error: head.err };
  const [h, short, who, when, subject, body] = head.out.trim().split(SEP);

  const ns = await run(root, ["show", ...PLAIN, "--no-color", "--name-status", "-z", "--format=", hash, "--", "."]);
  if (!ns.ok) return { error: ns.err };

  const prefix = await prefixOf(root);
  const parts = ns.out.split("\0").filter(s => s !== "");
  const files: { code: string; path: string }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i];
    if (!/^[A-Z]/.test(code)) continue;
    // A rename carries two paths; the one that matters afterwards is the new.
    const renamed = code[0] === "R" || code[0] === "C";
    let file = parts[i + 1];
    if (renamed) { file = parts[i + 2]; i += 2; } else { i += 1; }
    if (!file) continue;
    if (prefix) {
      if (!file.startsWith(prefix + "/")) continue;
      file = file.slice(prefix.length + 1);
    }
    files.push({ code: code[0], path: file });
  }
  return { hash: h, short, who, when, subject, body: (body || "").trim(), files };
}

export async function show(root: string, hash: string, rel: string): Promise<Or<{ text: string }>> {
  if (!HASH.test(hash || "")) return { error: "not a commit" };
  const r = await run(root, ["show", ...PLAIN, "--no-color", "--format=%h %an  %ad%n%s%n", hash, "--", rel]);
  return r.ok ? { text: r.out } : { error: r.err };
}

// Discarding changes. Git keeps no copy of what was discarded, so this is the
// one thing here that cannot be undone, and the two cases where there is
// nothing to go back to are refused rather than guessed at.
export async function revert(root: string, rel: string): Promise<Done> {
  const look = await withoutRepoFilters(root, { reading: true });
  const st = await run(root, [...look, "status", SHALLOW, "--porcelain=v1", "-z", "--", rel]);
  if (!st.ok) return { error: st.err };
  const code = (st.out.split("\0")[0] || "").slice(0, 2);
  if (!code) return { error: "That file has no changes to discard." };
  if (code === "??") return { error: "That file is not in git yet, so there is no earlier version to go back to." };
  if (code[0] === "A") return { error: "That file was added and never committed, so there is no earlier version to go back to." };

  const r = await run(root, [...await withoutRepoFilters(root), "checkout", "--no-recurse-submodules", "HEAD", "--", rel]);
  return r.ok ? { ok: true } : { error: r.err };
}

// Every branch that can be switched to, most recently worked on first. A
// remote branch is left out when a local one already has its name, because
// switching to that name means the local one.
export async function branches(root: string): Promise<Or<Branches>> {
  const SEP = "\x1f";
  const [refs, remotes, head] = await Promise.all([
    run(root, ["for-each-ref", "--sort=-committerdate",
      `--format=%(refname)%1f%(symref)%1f%(HEAD)%1f%(worktreepath)%1f%(committerdate:relative)%1f%(subject)`,
      "refs/heads", "refs/remotes"]),
    run(root, ["remote"]),
    run(root, ["rev-parse", "--short", "--verify", "-q", "HEAD"]),
  ]);
  if (!refs.ok) return { error: refs.err };

  // A remote's own name may contain a slash, so the longest match wins.
  const names = remotes.out.split("\n").filter(Boolean).sort((a, b) => b.length - a.length);
  const local: Branch[] = [], remote: Branch[] = [];
  for (const line of refs.out.split("\n").filter(Boolean)) {
    const [ref, symref, mark, tree, when, ...rest] = line.split(SEP);
    const subject = rest.join(" ");
    if (ref.startsWith("refs/heads/")) {
      const current = mark === "*";
      local.push({ ref, name: ref.slice(11), current, elsewhere: !!tree && !current, when, subject });
      continue;
    }
    if (symref) continue;                  // origin/HEAD only points at another
    const full = ref.slice(13);
    const from = names.find(n => full.startsWith(n + "/"));
    if (from) remote.push({ ref, name: full.slice(from.length + 1), remote: from, when, subject });
  }
  const have = new Set(local.map(b => b.name));
  return {
    branches: [...local, ...remote.filter(b => !have.has(b.name))],
    detached: head.ok && !(await run(root, ["symbolic-ref", "-q", "HEAD"])).ok,
    head: head.out.trim(),
  };
}

// Switching branch. Never forced: git carries uncommitted changes across when
// it can and refuses when they would be overwritten. Ignored files get the
// same protection, which git does not give by default -- a .env that another
// branch happens to track would otherwise be replaced without a word.
export async function switchBranch(root: string, ref: string): Promise<Or<{ ok: true; branch: string }>> {
  // Only something just listed is accepted, so nothing else can reach git.
  const known = await branches(root);
  if (known.error !== undefined) return { error: known.error };
  const b = known.branches.find(x => x.ref === ref);
  if (!b) return { error: "That branch is no longer there." };
  if (b.name.startsWith("-")) return { error: "That branch's name looks like an option, so it is not used." };

  const filters = await withoutRepoFilters(root);
  const how = b.remote ? ["-c", b.name, "--track", b.ref] : ["--no-guess", b.name];
  // Generous, because stopping halfway leaves a tree between two branches.
  const r = await run(root, [...filters, "switch", "--quiet", "--no-recurse-submodules", "--no-overwrite-ignore", ...how],
                      { timeout: 10 * 60 * 1000 });
  return r.ok ? { ok: true, branch: b.name } : { error: r.err };
}
