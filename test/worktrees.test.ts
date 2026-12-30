import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { add, bring, count, folders, list, plan, remove, repoOf, slugOf, stateOf, takes, within } from "../app/worktrees.ts";
import { isSavedTab, saveTab } from "../app/renderer/src/features/groups/workspace.ts";
import { filesIn, partOf, readChoices, sayPrepare, sizeWithout, toggle } from "../app/renderer/src/features/worktrees/folders.ts";
import { saysOf } from "../app/renderer/src/features/worktrees/says.ts";
import type { WorktreeState } from "../app/types/ipc.ts";
import { agent } from "./helpers/window.ts";
import { tmp } from "./helpers/tmp.ts";

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const write = (dir: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
};
function repo(files: Record<string, string> = { "a.txt": "a\n", "app/b.txt": "b\n", ".gitignore": ".env\n" }) {
  const top = path.join(fs.realpathSync(tmp("trees")), "shop");
  fs.mkdirSync(top);
  git(top, "init", "-q", "-b", "main");
  write(top, files);
  git(top, "add", "."); git(top, "commit", "-qm", "First");
  return top;
}

test("a name is made of letters, digits and dashes only", () => {
  assert.equal(slugOf("Claude.Fox \u{1F98A}"), "fox");
  assert.equal(slugOf("claude-two.Fox \u{1F98A} 2"), "fox-2");
  for (const [name, is] of [["--force", "force"], ["a/../b", "b"], ["x; reboot", "x-reboot"], ["\u{1F98A}", "agent"], ["", "agent"]]) assert.equal(slugOf(name), is, name);
});

test("what it would be is said, and nothing is made", async () => {
  const top = repo();
  write(top, { "a.txt": "changed\n", "new.txt": "x", ".env": "SECRET" });
  const p = await plan(top, "Claude.Fox \u{1F98A}");
  assert.ok(p.error === undefined);
  assert.deepEqual([p.branch, p.dir, p.from, p.subject, p.dirty], ["owl/fox", `${top}.worktrees/fox`, "main", "First", 2]);
  assert.equal(p.size, 3 * 4096);
  assert.ok(p.free! > 0);
  assert.ok(!fs.existsSync(`${top}.worktrees`));
  assert.equal(git(top, "branch", "--list", "owl/*"), "");
});

test("a file that Git LFS keeps elsewhere counts as large as it is", async () => {
  const top = repo({ "big.bin": "version https://git-lfs.github.com/spec/v1\n" });
  write(top, { "big.bin": "x".repeat(100_000) });
  const p = await plan(top, "Fox");
  assert.ok(p.error === undefined && p.size === 25 * 4096);
});

test("it is made at the last commit, and your folder stays as it was", async () => {
  const top = repo();
  write(top, { "a.txt": "changed\n", ".env": "SECRET" });
  const r = await add(top, "Claude.Fox \u{1F98A}");
  assert.ok(r.error === undefined);
  assert.deepEqual(r.tree, { dir: `${top}.worktrees/fox`, repo: top, branch: "owl/fox", base: git(top, "rev-parse", "HEAD") });
  assert.equal(r.cwd, r.tree.dir);
  assert.equal(fs.readFileSync(path.join(r.cwd, "a.txt"), "utf8"), "a\n");
  assert.ok(!fs.existsSync(path.join(r.cwd, ".env")));
  assert.equal(git(r.cwd, "branch", "--show-current"), "owl/fox");
  assert.equal(git(top, "branch", "--show-current"), "main");
  assert.equal(fs.readFileSync(path.join(top, "a.txt"), "utf8"), "changed\n");
});

test("one that has the name already is left alone, and all are side by side", async () => {
  const top = repo(), first = await add(top, "Claude.Fox"), second = await add(top, "Codex.Fox");
  assert.ok(first.error === undefined && second.error === undefined);
  assert.equal(second.tree.branch, "owl/fox-2");
  // From a group whose folder is a worktree itself.
  const third = await add(first.cwd, "Codex.Bee");
  assert.ok(third.error === undefined);
  assert.deepEqual([third.tree.dir, third.tree.repo], [`${top}.worktrees/bee`, top]);
  // A folder that is no worktree, and a branch without a folder.
  write(`${top}.worktrees/cat`, { "mine.txt": "mine" });
  git(top, "branch", "owl/cat-2");
  const cat = await plan(top, "Cat");
  assert.ok(cat.error === undefined && cat.branch === "owl/cat-3");
});

test("a group in a folder of the repository starts in that folder", async () => {
  const top = repo(), r = await add(path.join(top, "app"), "Fox");
  assert.ok(r.error === undefined);
  assert.equal(r.cwd, `${top}.worktrees/fox/app`);
  fs.mkdirSync(path.join(top, "only-here"));
  const s = await add(path.join(top, "only-here"), "Bee");
  assert.ok(s.error === undefined && s.cwd === `${top}.worktrees/bee`);
});

test("without a repository or a commit there is nothing to make", async () => {
  const none = tmp("trees");
  assert.equal(await repoOf(none), null);
  assert.match((await plan(none, "Fox")).error!, /not in a git repository/);
  assert.match((await add(none, "Fox")).error!, /not in a git repository/);
  git(none, "init", "-q");
  assert.equal(await repoOf(none), fs.realpathSync(none));
  await assert.rejects(plan(none, "Fox"), /no commit yet/);
});

test("one that cannot be made leaves no branch behind", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  const top = repo();
  fs.mkdirSync(`${top}.worktrees`, { mode: 0o500 });
  assert.ok((await add(top, "Fox")).error);
  assert.equal(git(top, "branch", "--list", "owl/*"), "");
  assert.equal(git(top, "worktree", "list").split("\n").length, 1);
});

test("nothing that the repository names is run", { skip: process.platform === "win32" }, async () => {
  const top = repo({ "a.txt": "a\n", ".gitattributes": "*.txt filter=evil\n" }), ran = path.join(path.dirname(top), "ran");
  git(top, "config", "filter.evil.smudge", `touch ${ran}; cat`);
  fs.mkdirSync(path.join(top, ".git/hooks"), { recursive: true });
  fs.writeFileSync(path.join(top, ".git/hooks/post-checkout"), `#!/bin/sh\ntouch ${ran}\n`, { mode: 0o755 });
  assert.ok((await add(top, "Fox")).error === undefined);
  assert.ok(!fs.existsSync(ran));
});

test("a tab keeps its worktree, and a broken one is not opened", () => {
  const t = agent("3"), tree = { dir: "/p.worktrees/fox", repo: "/p", branch: "owl/fox", base: "abc" };
  t.run!.tree = tree;
  const s = saveTab(t);
  assert.ok(isSavedTab(s) && s.kind === "agent");
  assert.deepEqual(s.run.tree, tree);
  assert.ok(!isSavedTab({ ...s, run: { ...s.run, tree: { ...tree, branch: 7 } } }));
});

// ---- deleting one ----------------------------------------------------------
async function fox(files?: Record<string, string>) {
  const top = repo(files), r = await add(top, "Fox");
  assert.ok(r.error === undefined);
  const dir = r.tree.dir;
  const commit = (at: string, f: string, text = f) => { write(at, { [f]: text }); git(at, "add", "."); git(at, "commit", "-qm", `Add ${f}`); };
  const look = async () => { const s = await stateOf(top, dir); assert.ok(s.error === undefined, s.error); return s; };
  const branches = () => git(top, "branch", "--list", "owl/*", "--format=%(refname:short)");
  return { top, dir, commit, look, branches };
}

test("one with nothing in it is deleted at once, with its branch", async () => {
  const f = await fox(), s = await f.look();
  assert.ok(s.clean && s.into === "main");
  assert.deepEqual(await remove(f.top, f.dir, "clean", s.seen), { ok: true, kept: null });
  assert.ok(!fs.existsSync(`${f.top}.worktrees`), "and the folder they are in, once it is empty");
  assert.equal(f.branches(), "");
});

test("files that are not committed are said, and stop it", async () => {
  const f = await fox();
  write(f.dir, { "a.txt": "changed", "new.txt": "x" });
  const s = await f.look();
  assert.deepEqual([s.clean, s.fileCount, s.files.toSorted()], [false, 2, ["a.txt", "new.txt"]]);
  assert.match((await remove(f.top, f.dir, "clean", s.seen)).error!, /nothing was deleted/);
  assert.ok(fs.existsSync(path.join(f.dir, "new.txt")));
  assert.deepEqual(await remove(f.top, f.dir, "all", s.seen), { ok: true, kept: null });
  assert.ok(!fs.existsSync(f.dir));
});

test("commits that are nowhere else are said, and their branch can be kept", async () => {
  const f = await fox();
  f.commit(f.dir, "one.txt"); f.commit(f.dir, "two.txt");
  const s = await f.look();
  assert.deepEqual([s.clean, s.same, s.commitCount, s.commits.map(c => c.subject)], [false, false, 2, ["Add two.txt", "Add one.txt"]]);
  assert.match((await remove(f.top, f.dir, "clean", s.seen)).error!, /nothing was deleted/);
  assert.deepEqual(await remove(f.top, f.dir, "keep", s.seen), { ok: true, kept: "owl/fox" });
  assert.ok(!fs.existsSync(f.dir));
  assert.equal(git(f.top, "log", "-1", "--format=%s", "owl/fox"), "Add two.txt");
});

test("what is merged is not in the way, and neither is a squash", async () => {
  const f = await fox();
  f.commit(f.dir, "one.txt");
  git(f.top, "merge", "-q", "owl/fox");
  assert.ok((await f.look()).clean);
  f.commit(f.dir, "two.txt"); f.commit(f.dir, "three.txt");
  git(f.top, "merge", "-q", "--squash", "owl/fox"); git(f.top, "commit", "-qm", "Both");
  f.commit(f.top, "later.txt");
  const s = await f.look();
  assert.deepEqual([s.clean, s.same, s.commitCount], [false, true, 2]);
  assert.deepEqual(await remove(f.top, f.dir, "all", s.seen), { ok: true, kept: null });
  assert.equal(f.branches(), "");
});

test("a file that git ignores is said, and a folder of them is not", async () => {
  const f = await fox({ "a.txt": "a", ".gitignore": ".env\nbuild/\n" });
  write(f.dir, { "build/x.o": "x" });
  assert.ok((await f.look()).clean);
  write(f.dir, { ".env": "SECRET" });
  const s = await f.look();
  assert.deepEqual([s.clean, s.fileCount, s.ignored], [false, 0, [".env"]]);
});

test("what changed after it was shown is not deleted", async () => {
  const f = await fox();
  write(f.dir, { "one.txt": "1" });
  const s = await f.look();
  write(f.dir, { "two.txt": "2" });
  for (const how of ["all", "keep", "clean"] as const) assert.match((await remove(f.top, f.dir, how, s.seen)).error!, /changed in the meantime/);
  assert.ok(fs.existsSync(path.join(f.dir, "two.txt")));
});

test("commits on no branch are not lost with a branch that is kept", async () => {
  const f = await fox();
  git(f.dir, "checkout", "-q", "--detach");
  f.commit(f.dir, "one.txt");
  const s = await f.look();
  assert.deepEqual([s.branch, s.clean, s.loose, s.commitCount], ["owl/fox", false, 1, 0]);
  assert.match((await remove(f.top, f.dir, "keep", s.seen)).error!, /on no branch/);
  assert.ok(fs.existsSync(f.dir));
});

test("a branch the agent made itself is left alone", async () => {
  const f = await fox();
  git(f.dir, "switch", "-qc", "its-own");
  f.commit(f.dir, "one.txt");
  const s = await f.look();
  assert.ok(s.clean);
  assert.deepEqual(await remove(f.top, f.dir, "clean", s.seen), { ok: true, kept: null });
  assert.equal(git(f.top, "log", "-1", "--format=%s", "its-own"), "Add one.txt");
});

test("only what OwlShell made is ever deleted", async () => {
  const f = await fox(), mine = `${f.top}.worktrees/mine`;
  git(f.top, "worktree", "add", "-q", "-b", "mine", mine);
  assert.equal(await count(f.top), 2);
  assert.deepEqual((await list(f.top)).map(r => [r.branch, !!r.state]), [["owl/fox", true], ["mine", false]]);
  for (const dir of [mine, f.top, path.dirname(f.top), path.join(f.dir, "app"), "/"]) {
    assert.match((await stateOf(f.top, dir)).error!, /did not make/, dir);
    assert.match((await remove(f.top, dir, "all", "")).error!, /did not make/, dir);
  }
  assert.ok(fs.existsSync(path.join(mine, "a.txt")) && fs.existsSync(path.join(f.top, "a.txt")));
  // Nor from the repository of another group.
  assert.match((await stateOf(repo(), f.dir)).error!, /did not make/);
});

test("one whose folder was deleted by hand still has its commits", async () => {
  const f = await fox();
  f.commit(f.dir, "one.txt");
  fs.rmSync(f.dir, { recursive: true });
  const s = await f.look();
  assert.deepEqual([s.missing, s.clean, s.commitCount], [true, false, 1]);
  assert.deepEqual(await remove(f.top, f.dir, "keep", s.seen), { ok: true, kept: "owl/fox" });
  assert.equal(await count(f.top), 0);
});

test("looking and deleting run nothing that the repository names", { skip: process.platform === "win32" }, async () => {
  const f = await fox({ "a.txt": "a\n", ".gitattributes": "*.txt filter=evil merge=evil\n" }), ran = path.join(path.dirname(f.top), "ran");
  f.commit(f.dir, "a.txt", "theirs\n"); f.commit(f.top, "a.txt", "ours\n");
  for (const key of ["filter.evil.clean", "filter.evil.smudge", "merge.evil.driver", "core.fsmonitor"]) git(f.top, "config", key, `touch ${ran}; cat`);
  write(f.dir, { "a.txt": "again\n" });
  const s = await f.look();
  assert.ok(!(await remove(f.top, f.dir, "all", s.seen)).error);
  assert.ok(!fs.existsSync(ran));
});

test("what it takes counts all that is in it, and follows no link", async () => {
  const f = await fox(), before = await takes(f.top, f.dir);
  write(f.dir, { "build/deep/x.bin": "x".repeat(1 << 20) });
  if (process.platform !== "win32") fs.symlinkSync("/usr", path.join(f.dir, "link"));
  const more = await takes(f.top, f.dir) - before;
  assert.ok(more >= 1 << 20 && more < 2 << 20, String(more));
});

// ---- which folders are in one ----------------------------------------------
const MANY = { "a.txt": "a", "art/big.bin": "x".repeat(50_000), "server/in.txt": "i", "server/src/s.txt": "s", "server/docs/d.txt": "d", "app/x.txt": "x" };
const has = (dir: string) => git(dir, "ls-files", "-t").split("\n").filter(l => l.startsWith("H ")).map(l => l.slice(2));

test("folders are named by those that are in it", () => {
  const dirs = ["art", "server", "server/src", "server/docs", "app"];
  assert.deepEqual(within(dirs, []), ["art", "server", "app"]);
  assert.deepEqual(within(dirs, ["art"]), ["server", "app"]);
  assert.deepEqual(within(dirs, ["art", "server/docs"]), ["server/src", "app"]);
  assert.deepEqual(within(dirs, ["art", "server", "app"]), []);
});

test("one is made without the folders that were left out", async () => {
  const top = repo(MANY), p = await plan(top, "Fox");
  assert.ok(p.error === undefined);
  assert.equal(p.repo, await repoOf(top));
  assert.deepEqual(p.dirs.map(d => d.dir).toSorted(), ["app", "art", "server", "server/docs", "server/src"]);
  assert.ok(p.dirs.find(d => d.dir === "art")!.size >= 50_000);
  const r = await add(top, "Fox", ["art", "server/docs", "gone", 7]);
  assert.ok(r.error === undefined, r.error);
  assert.equal(r.tree.part, true);
  assert.deepEqual(has(r.tree.dir), ["a.txt", "app/x.txt", "server/in.txt", "server/src/s.txt"]);
  assert.ok(!fs.existsSync(path.join(r.tree.dir, "art")));
  assert.equal(git(r.tree.dir, "status", "--porcelain"), "");
  assert.ok(fs.existsSync(path.join(top, "art/big.bin")) && git(top, "status", "--porcelain") === "", "your own folder is as it was");
  // The work comes back without touching what was left out.
  write(r.tree.dir, { "app/x.txt": "new" });
  git(r.tree.dir, "commit", "-qam", "Work"); git(top, "merge", "-q", "owl/fox");
  assert.equal(fs.readFileSync(path.join(top, "art/big.bin"), "utf8").length, 50_000);
  const s = await stateOf(top, r.tree.dir);
  assert.ok(s.error === undefined && s.clean);
  assert.deepEqual(await remove(top, r.tree.dir, "clean", s.seen), { ok: true, kept: null });
});

test("folders with odd names can be left out, or be all that is in it", { skip: process.platform === "win32" }, async () => {
  const odd = ["-x", "a b", "#c", "ünï", "[z]", "!n", 'q"q', "st*r", "back\\s"], top = repo(Object.fromEntries([["a.txt", "a"], ...odd.map(d => [`${d}/f`, "f"])]));
  for (const [i, d] of odd.entries()) {
    const r = await add(top, `t${i}`, odd.filter(o => o !== d));
    assert.ok(r.error === undefined, r.error);
    assert.deepEqual(fs.readdirSync(r.tree.dir).filter(f => f !== ".git").toSorted(), ["a.txt", d].toSorted());
  }
});

test("a folder is brought in later, and none is taken away", async () => {
  const top = repo(MANY), r = await add(top, "Fox", ["art", "server"]);
  assert.ok(r.error === undefined);
  const { dir } = r.tree;
  write(dir, { "a.txt": "not committed" });
  const f = await folders(top, dir);
  assert.ok(f.error === undefined);
  assert.deepEqual(f.without, ["art", "server"]);
  assert.match((await bring(top, dir, ["app", "art", "server"])).error!, /not taken away/);
  assert.deepEqual(await bring(top, dir, ["art", "server/docs"]), { ok: true });
  assert.deepEqual(has(dir), ["a.txt", "app/x.txt", "server/in.txt", "server/src/s.txt"]);
  assert.deepEqual(await bring(top, dir, []), { ok: true });
  assert.equal(has(dir).length, 6);
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "not committed");
  const s = await stateOf(top, dir);
  assert.ok(s.error === undefined && s.fileCount === 1, "it is still known as one of ours");
});

test("making one with folders left out runs nothing that the repository names", { skip: process.platform === "win32" }, async () => {
  const top = repo({ ...MANY, ".gitattributes": "*.txt filter=evil\n" }), ran = path.join(path.dirname(top), "ran-part");
  for (const key of ["filter.evil.clean", "filter.evil.smudge", "core.fsmonitor"]) git(top, "config", key, `touch ${ran}; cat`);
  write(top, { ".git/hooks/post-checkout": `#!/bin/sh\ntouch ${ran}\n` });
  fs.chmodSync(path.join(top, ".git/hooks/post-checkout"), 0o755);
  const r = await add(top, "Fox", ["art"]);
  assert.ok(r.error === undefined, r.error);
  assert.deepEqual(await bring(top, r.tree.dir, []), { ok: true });
  assert.ok(!fs.existsSync(ran));
});

test("the checkboxes say what is in, out and partly in", () => {
  const dirs = [["art", 50], ["server", 30], ["server/src", 20], ["server/docs", 9]].map(([dir, size]) => ({ dir: String(dir), size: Number(size) }));
  assert.deepEqual(toggle("art", dirs, []), ["art"]);
  assert.deepEqual(toggle("server/docs", dirs, ["art"]), ["art", "server/docs"]);
  assert.equal(partOf("server", ["server/docs"]), "part");
  assert.deepEqual(toggle("server", dirs, ["server/docs"]), [], "partly in becomes in");
  assert.deepEqual(toggle("server/src", dirs, ["art", "server"]), ["art", "server/docs"], "one inside a folder that is out");
  assert.equal(sizeWithout(100, dirs, ["art", "server/docs"]), 41);
});

test("the choice is read with care from the settings", () => {
  assert.deepEqual(readChoices({ "/a": { on: true, without: ["x", 3] }, "/b": 5, "/c": { on: "yes" } }), { "/a": { on: true, without: ["x"], copy: [], run: "" }, "/c": { on: false, without: [], copy: [], run: "" } });
  for (const v of [null, [], "x", undefined]) assert.deepEqual(readChoices(v), {});
});

// ---- preparing one ---------------------------------------------------------
test("a file that git ignores is copied in, and is no reason to ask before deleting", async () => {
  const top = repo({ "a.txt": "a", ".gitignore": ".env\nconf/\n" });
  write(top, { ".env": "KEY=1", "conf/deep/local.json": "{}" });
  const r = await add(top, "Fox", [], [".env", "conf/deep/local.json", "a.txt"]);
  assert.ok(r.error === undefined);
  assert.deepEqual(r.notes, []);
  const { dir } = r.tree, look = async () => { const s = await stateOf(top, dir); assert.ok(s.error === undefined); return s; };
  assert.equal(fs.readFileSync(path.join(dir, ".env"), "utf8"), "KEY=1");
  assert.ok((await look()).clean);
  // Changed there, it is the only one of its kind. Also where git names only the folder.
  write(dir, { ".env": "KEY=2", "conf/deep/local.json": "{1}" });
  const s = await look();
  assert.deepEqual([s.clean, s.ignored.toSorted()], [false, [".env", "conf/deep/local.json"]]);
  fs.rmSync(path.join(dir, ".env")); write(dir, { "conf/deep/local.json": "{}" });
  const again = await look();
  assert.ok(again.clean);
  assert.deepEqual(await remove(top, dir, "clean", again.seen), { ok: true, kept: null });
  assert.equal(fs.readFileSync(path.join(top, ".env"), "utf8"), "KEY=1");
});

test("nothing is copied that an agent could commit, or from elsewhere", async () => {
  const top = repo({ "a.txt": "a", ".gitignore": "*.key\n" });
  write(top, { "loose.txt": "x", "../out.key": "secret", "dir.key/x": "x" });
  const r = await add(top, "Fox", [], ["loose.txt", "../out.key", "gone.key", "dir.key", ".git/config", path.join(path.dirname(top), "out.key"), 5]);
  assert.ok(r.error === undefined);
  assert.equal(r.notes.length, 6);
  assert.match(r.notes[0], /could commit it/);
  assert.deepEqual(fs.readdirSync(r.tree.dir).toSorted(), [".git", ".gitignore", "a.txt"]);
});

test("a link that the repository has leads no copy out of the worktree", { skip: process.platform === "win32" }, async () => {
  const top = repo({ "a.txt": "a", ".gitignore": "*.key\n" }), out = path.join(path.dirname(top), "elsewhere");
  fs.mkdirSync(out);
  fs.symlinkSync(out, path.join(top, "link")); git(top, "add", "."); git(top, "commit", "-qm", "Link");
  fs.unlinkSync(path.join(top, "link")); write(top, { "link/my.key": "secret" });
  const r = await add(top, "Fox", [], ["link/my.key"]);
  assert.ok(r.error === undefined);
  assert.match(r.notes[0], /outside the worktree/);
  assert.deepEqual(fs.readdirSync(out), []);
});

test("what was copied is still known after folders are brought in", async () => {
  const top = repo({ ...MANY, ".gitignore": ".env\n" });
  write(top, { ".env": "KEY=1" });
  const r = await add(top, "Fox", ["art"], [".env"]);
  assert.ok(r.error === undefined);
  assert.deepEqual(await bring(top, r.tree.dir, []), { ok: true });
  const s = await stateOf(top, r.tree.dir);
  assert.ok(s.error === undefined && s.clean);
});

test("what prepares one is said in a few words", () => {
  assert.deepEqual(filesIn(" .env, server/.env,, .env "), [".env", "server/.env"]);
  assert.equal(sayPrepare({ copy: [".env"], run: "npm ci" }), "Copy .env, then run npm ci");
  assert.equal(sayPrepare({ copy: [], run: "npm ci" }), "Run npm ci");
  assert.equal(sayPrepare({ copy: [], run: "" }), "Nothing");
});

// The list of worktrees and the bar on an agent's tab both show this, so it is
// said once. A worktree with nothing in it still says so: a bar that goes
// blank reads as broken rather than as empty.
test("what a worktree holds is said in the same words wherever it is shown", () => {
  const w = (over: Partial<WorktreeState> = {}): WorktreeState => ({
    dir: "/t/fox", branch: "owl/fox", into: "main", missing: false,
    files: [], fileCount: 0, ignored: [], ignoredCount: 0,
    commits: [], commitCount: 0, loose: 0, same: false, clean: true, seen: "x", ...over,
  });
  assert.equal(saysOf(w()), "Nothing that main does not have");
  assert.equal(saysOf(w({ fileCount: 1, clean: false })), "1 file not committed");
  assert.equal(saysOf(w({ fileCount: 3, commitCount: 2, clean: false })),
               "3 files not committed, 2 commits not in main");
  assert.equal(saysOf(w({ commitCount: 2, same: true, clean: false })), "In main already");
  assert.equal(saysOf(w({ loose: 1, clean: false })), "1 commit on no branch");
  assert.equal(saysOf(w({ missing: true })), "Its folder is gone");
  assert.equal(saysOf(w({ busy: ["claude"], fileCount: 1, clean: false })),
               "claude is running, 1 file not committed");
});
