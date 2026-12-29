import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { kept, readTalk, resumeLine, resuming, talkOf, talkUnder } from "../app/talks.ts";
import { saveTab, isSavedTab } from "../app/renderer/src/features/groups/workspace.ts";
import { agent } from "./helpers/window.ts";
import { tmp } from "./helpers/tmp.ts";

const ID = "ed697a67-0e39-4d5d-8fc3-95c8509ff2a4", OTHER = "2b9cd6cb-4733-4308-b2e9-efaec1af1149";

// A config folder of Claude Code with one conversation in it, and a process that says it has it.
function home(pid = 42, over: object = {}) {
  const dir = tmp("talks"), work = path.join(dir, "work");
  for (const d of ["work", "sessions", "projects/-work"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, "projects/-work", `${ID}.jsonl`), "");
  fs.writeFileSync(path.join(dir, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: ID, cwd: work, procStart: "7", ...over }));
  return { dir, work, talk: { id: ID, dir: work, home: dir }, who: { kind: "claude" as const, pid, dir } };
}
const at7 = () => "7";

test("Claude Code says which conversation it is in", () => {
  const h = home();
  assert.deepEqual(talkOf(h.who, at7), h.talk);
});

test("nothing is said of one that cannot be gone on with, or is not its own", () => {
  assert.equal(talkOf(null), null);
  const h = home();
  assert.equal(talkOf({ ...h.who, kind: "codex" as const }, at7), null);
  assert.equal(talkOf({ ...h.who, pid: 43 }, at7), null, "no file");
  assert.equal(talkOf(h.who, () => "8"), null, "left behind by a process that was killed");
  // Nothing was asked in it yet, so there is no file of it.
  assert.equal(talkOf(home(42, { sessionId: OTHER }).who, at7), null);
  for (const bad of [{ pid: 1 }, { sessionId: 7 }, { sessionId: "x; reboot" }, { cwd: "work" }, { cwd: "/a\nb" }])
    assert.equal(talkOf(home(42, bad).who, at7), null, JSON.stringify(bad));
  fs.writeFileSync(path.join(h.dir, "sessions/42.json"), "{ not json");
  assert.equal(talkOf(h.who, at7), null);
});

test("an ID that was forged in the settings is never typed", () => {
  const { talk } = home();
  assert.ok(readTalk(talk));
  for (const id of ["", "x", `${ID}; reboot`, `${ID}\n`, `$(reboot)`, `../${ID}`, 7, null])
    assert.equal(resuming("claude", { ...talk, id }), null, String(id));
  for (const t of [null, "x", {}, { ...talk, dir: "rel" }, { ...talk, home: 1 }, { ...talk, dir: "/a\rb" }]) assert.equal(readTalk(t), null);
});

test("the ID is put behind the command as it was", () => {
  const { talk } = home();
  assert.equal(resumeLine("claude", talk), `claude --resume ${ID}`);
  assert.equal(resumeLine(" claude-two --model opus ", talk), `claude-two --model opus --resume ${ID}`);
  assert.equal(resumeLine("CLAUDE_CONFIG_DIR=$HOME/x claude", talk), `CLAUDE_CONFIG_DIR=$HOME/x claude --resume ${ID}`);
  // Says itself what to open, or is more than one command.
  for (const c of ["claude --continue", "claude -c", "claude --resume", "claude --session-id=1", "claude; ls", "claude && ls", "claude | tee x",
    "claude # mine", "claude\nls", "", 7]) assert.equal(resumeLine(c, talk), null, String(c));
});

test("it is only offered while the conversation and its folder are there", () => {
  const h = home();
  assert.deepEqual(resuming("claude", h.talk), { line: `claude --resume ${ID}`, dir: h.work });
  assert.equal(resuming("claude", { ...h.talk, id: OTHER }), null);
  fs.rmdirSync(h.work);
  assert.equal(resuming("claude", h.talk), null);
  assert.ok(kept(h.talk));
  fs.rmSync(path.join(h.dir, "projects"), { recursive: true });
  assert.ok(!kept(h.talk));
});

test("a tab keeps its conversation, and one from before this has none", () => {
  const { talk } = home(), t = agent("3");
  assert.ok(!("talk" in (saveTab(t) as { run: object }).run));
  t.run!.talk = talk;
  const s = saveTab(t);
  assert.ok(isSavedTab(s) && s.kind === "agent");
  assert.deepEqual(s.run.talk, talk);
});

test("it is found under a shell, on the account its environment says", { skip: process.platform !== "linux" }, async () => {
  const h = home();
  // Called claude, as that is what it is known by.
  const program = path.join(h.dir, "claude");
  fs.copyFileSync(fs.realpathSync("/bin/sleep"), program);
  fs.chmodSync(program, 0o755);
  const sh = spawn("sh", ["-c", `"$1" 30 & echo $!; wait`, "sh", program], { env: { ...process.env, CLAUDE_CONFIG_DIR: h.dir }, stdio: ["ignore", "pipe", "ignore"] });
  let pid = 0;
  try {
    pid = Number(String(await new Promise(r => sh.stdout.once("data", r))));
    for (let i = 0; i < 100 && fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim() !== "claude"; i++) await new Promise(r => setTimeout(r, 20));
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const file = path.join(h.dir, "sessions", `${pid}.json`);
    const say = (procStart: string) => fs.writeFileSync(file, JSON.stringify({ pid, sessionId: ID, cwd: h.work, procStart }));
    say(stat.split(" ")[21]);
    assert.deepEqual(talkUnder(sh.pid!), h.talk);
    say("1");
    assert.equal(talkUnder(sh.pid!), null);
  } finally { if (pid) process.kill(pid); sh.kill(); }
});
