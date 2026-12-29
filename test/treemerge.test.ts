import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { changes, diff, merge, takeBack } from "../app/treemerge.ts";
import { add } from "../app/worktrees.ts";
import { tmp } from "./helpers/tmp.ts";

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
function write(dir: string, files: Record<string, string>): void {
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
}
const LINES = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";

async function fox(files: Record<string, string> = { "a.txt": LINES, "b.txt": "b\n" }) {
  const top = path.join(fs.realpathSync(tmp("merge")), "shop");
  fs.mkdirSync(top);
  git(top, "init", "-q", "-b", "main");
  // For the merge itself, which the app runs.
  git(top, "config", "user.name", "t"); git(top, "config", "user.email", "t@t"); git(top, "config", "core.autocrlf", "false");
  write(top, files);
  git(top, "add", "."); git(top, "commit", "-qm", "First");
  const r = await add(top, "Fox");
  assert.ok(r.error === undefined);
  const { dir } = r.tree;
  const commit = (at: string, all: Record<string, string>, say = "Work") => { write(at, all); git(at, "add", "."); git(at, "commit", "-qm", say); };
  const see = async () => { const c = await changes(top, dir); assert.ok(c.error === undefined, c.error); return c; };
  const read = (f: string) => fs.readFileSync(path.join(top, f), "utf8");
  return { top, dir, commit, see, read };
}
const text = (r: { text: string; error?: undefined } | { error: string }) => { assert.ok(r.error === undefined, r.error); return r.text; };

test("what the agent changed is its own work, committed or not", async () => {
  const f = await fox();
  f.commit(f.dir, { "a.txt": LINES.replace("9", "nine"), "sub/new.txt": "new\n" });
  write(f.dir, { "b.txt": "changed\n", "loose dir/x.txt": "x\n" });
  f.commit(f.top, { "yours.txt": "yours\n" });
  const c = await f.see();
  assert.deepEqual(c.files, [
    { file: "a.txt", code: "M", loose: false }, { file: "b.txt", code: "M", loose: true },
    { file: "loose dir/x.txt", code: "A", loose: true }, { file: "sub/new.txt", code: "A", loose: false },
  ]);
  assert.match(text(await diff(f.top, f.dir, "a.txt")), /-9\n\+nine/);
  assert.match(text(await diff(f.top, f.dir, "b.txt")), /\+changed/);
  assert.match(text(await diff(f.top, f.dir, "loose dir/x.txt")), /\+x/);
  // Only what is in it: not a file elsewhere, and no pattern.
  for (const file of ["*", "../shop/yours.txt", "--output=x"]) assert.equal(await diff(f.top, f.dir, file).then(r => r.error === undefined ? r.text : ""), "");
});

test("two that change the same file are both kept", async () => {
  const f = await fox();
  f.commit(f.dir, { "a.txt": LINES.replace("9", "nine") });
  f.commit(f.top, { "a.txt": LINES.replace("1", "one") });
  const c = await f.see();
  assert.deepEqual([c.conflicts, c.blocked], [[], null]);
  assert.deepEqual(await merge(f.top, f.dir, c.seen), { ok: true, conflicts: false });
  assert.equal(f.read("a.txt"), "one\n2\n3\n4\n5\n6\n7\n8\nnine\n");
  assert.match(git(f.top, "log", "-1", "--format=%s"), /^Merge branch 'owl\/fox'/);
  assert.ok((await f.see()).state.clean);
});

test("what is not committed stops it, on the side of the agent", async () => {
  const f = await fox();
  f.commit(f.dir, { "a.txt": "x\n" });
  write(f.dir, { "b.txt": "loose\n" });
  assert.match((await merge(f.top, f.dir, (await f.see()).seen)).error!, /not committed/);
  assert.equal(f.read("a.txt"), LINES);
});

test("what you have not committed is never written over", async () => {
  const f = await fox();
  f.commit(f.dir, { "a.txt": LINES.replace("9", "nine"), "n.txt": "theirs\n" });
  write(f.top, { "b.txt": "mine\n", "a.txt": LINES.replace("1", "mine") });
  const no = async () => { const before = git(f.top, "rev-parse", "HEAD"); assert.match((await merge(f.top, f.dir, (await f.see()).seen)).error!, /overwritten/); assert.equal(git(f.top, "rev-parse", "HEAD"), before); };
  await no();
  assert.equal(f.read("a.txt"), LINES.replace("1", "mine"));
  git(f.top, "checkout", "-q", "a.txt");
  write(f.top, { "n.txt": "mine\n" });
  await no();
  assert.equal(f.read("n.txt"), "mine\n");
  fs.rmSync(path.join(f.top, "n.txt"));
  assert.deepEqual(await merge(f.top, f.dir, (await f.see()).seen), { ok: true, conflicts: false });
  assert.equal(f.read("b.txt"), "mine\n", "one that the merge does not touch stays as it is");
});

test("a conflict is said first, and the merge can be taken back", async () => {
  const f = await fox();
  f.commit(f.dir, { "a.txt": LINES.replace("9", "nine") });
  f.commit(f.top, { "a.txt": LINES.replace("9", "NINE") });
  write(f.top, { "b.txt": "mine\n" });
  const c = await f.see();
  assert.deepEqual([c.conflicts, c.merging], [["a.txt"], false]);
  assert.equal(git(f.top, "status", "--porcelain"), "M b.txt", "asking changed nothing");
  assert.deepEqual(await merge(f.top, f.dir, c.seen), { ok: true, conflicts: true });
  const now = await f.see();
  assert.deepEqual([now.merging, now.conflicts], [true, ["a.txt"]]);
  assert.match((await merge(f.top, f.dir, now.seen)).error!, /already/);
  assert.deepEqual(await takeBack(f.top, f.dir), { ok: true });
  assert.deepEqual([f.read("a.txt"), f.read("b.txt")], [LINES.replace("9", "NINE"), "mine\n"]);
  assert.match((await takeBack(f.top, f.dir)).error!, /not in the middle/);
});

test("a merge of yours is neither finished nor taken back", async () => {
  const f = await fox();
  git(f.top, "branch", "other");
  f.commit(f.top, { "a.txt": "main\n" });
  git(f.top, "switch", "-q", "other"); f.commit(f.top, { "a.txt": "other\n" }); git(f.top, "switch", "-q", "main");
  assert.throws(() => git(f.top, "merge", "other"));
  f.commit(f.dir, { "c.txt": "c\n" });
  const c = await f.see();
  assert.match(c.blocked!, /another merge/);
  assert.match((await merge(f.top, f.dir, c.seen)).error!, /another merge/);
  assert.match((await takeBack(f.top, f.dir)).error!, /not in the middle/);
  assert.ok(fs.existsSync(path.join(f.top, ".git/MERGE_HEAD")));
});

test("only what was shown is merged, and into the branch that was shown", async () => {
  const f = await fox();
  f.commit(f.dir, { "c.txt": "c\n" });
  const c = await f.see();
  f.commit(f.dir, { "d.txt": "d\n" });
  assert.match((await merge(f.top, f.dir, c.seen)).error!, /in the meantime/);
  const d = await f.see();
  git(f.top, "switch", "-qc", "another");
  assert.match((await merge(f.top, f.dir, d.seen)).error!, /in the meantime/);
  git(f.top, "checkout", "-q", "--detach");
  assert.match((await f.see()).blocked!, /no branch/);
  assert.ok(!fs.existsSync(path.join(f.top, "c.txt")));
});

test("a tag of the same name is not what is merged", async () => {
  const f = await fox();
  git(f.top, "switch", "-qc", "bad"); f.commit(f.top, { "bad.txt": "bad\n" }); git(f.top, "tag", "owl/fox"); git(f.top, "switch", "-q", "main");
  f.commit(f.dir, { "c.txt": "c\n" });
  assert.deepEqual(await merge(f.top, f.dir, (await f.see()).seen), { ok: true, conflicts: false });
  assert.deepEqual([fs.existsSync(path.join(f.top, "c.txt")), fs.existsSync(path.join(f.top, "bad.txt"))], [true, false]);
});

test("a branch the agent switched to is said, and not merged", async () => {
  const f = await fox();
  f.commit(f.dir, { "c.txt": "c\n" });
  git(f.dir, "switch", "-qc", "its-own"); f.commit(f.dir, { "d.txt": "d\n" });
  const c = await f.see();
  assert.deepEqual([c.other, c.files.map(x => x.file)], ["its-own", ["c.txt"]]);
  assert.match(text(await diff(f.top, f.dir, "c.txt")), /\+c/);
});

test("merging runs nothing that the repository names", { skip: process.platform === "win32" }, async () => {
  const f = await fox({ "a.txt": LINES, ".gitattributes": "*.txt filter=evil merge=evil diff=evil\n" }), ran = path.join(path.dirname(f.top), "ran");
  f.commit(f.dir, { "a.txt": LINES.replace("9", "nine") });
  f.commit(f.top, { "a.txt": LINES.replace("1", "one") });
  const evil = `touch ${ran}; cat`;
  for (const key of ["filter.evil.clean", "filter.evil.smudge", "diff.evil.textconv", "diff.external", "core.fsmonitor"]) git(f.top, "config", key, evil);
  for (const hook of ["pre-merge-commit", "post-merge", "commit-msg", "prepare-commit-msg"]) { write(f.top, { [`.git/hooks/${hook}`]: `#!/bin/sh\ntouch ${ran}\n` }); fs.chmodSync(path.join(f.top, ".git/hooks", hook), 0o755); }
  for (const key of ["merge.evil.driver", "gpg.program", "gpg.ssh.program"]) {
    git(f.top, "config", key, evil);
    const c = await f.see();
    assert.match(c.blocked!, /names a program/, key);
    assert.match((await merge(f.top, f.dir, c.seen)).error!, /names a program/, key);
    git(f.top, "config", "--unset", key);
  }
  await diff(f.top, f.dir, "a.txt");
  assert.deepEqual(await merge(f.top, f.dir, (await f.see()).seen), { ok: true, conflicts: false });
  assert.ok(!fs.existsSync(ran));
});
