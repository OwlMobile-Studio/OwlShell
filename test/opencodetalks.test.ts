import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileOf, sessionDir } from "../app/opencodetalks.ts";
import { readTalk, resumeLine, resuming, talkUnder } from "../app/talks.ts";
import { tmp } from "./helpers/tmp.ts";

const ID = "ses_d4864449effekwFBITAgNU1x9D", PART = "ses_d4864449effekwFBITAgNU1xAA", NONE = "ses_d4864449effekwFBITAgNU1x9d";

// The file of OpenCode with one conversation in it, and one an agent began inside that.
function home() {
  const dir = tmp("opencode"), work = path.join(dir, "work"), file = path.join(dir, "opencode/opencode.db");
  fs.mkdirSync(work); fs.mkdirSync(path.dirname(file));
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE session_v2 (id text PRIMARY KEY, parent_id text, directory text NOT NULL)");
  const add = db.prepare("INSERT INTO session_v2 VALUES (?, ?, ?)");
  add.run(ID, null, work); add.run(PART, ID, work);
  db.close();
  return { dir, work, file, talk: { id: ID, dir: work, home: file, agent: "opencode" as const } };
}

test("its file is where its environment says", () => {
  assert.equal(fileOf({ HOME: "/h" }), "/h/.local/share/opencode/opencode.db");
  assert.equal(fileOf({ HOME: "/h", XDG_DATA_HOME: "/d" }), "/d/opencode/opencode.db");
  assert.equal(fileOf({ HOME: "/h", OPENCODE_DB: "mine.db" }), "/h/.local/share/opencode/mine.db");
  assert.equal(fileOf({ HOME: "/h", OPENCODE_DB: "/x/y.db" }), "/x/y.db");
  for (const env of [{}, { XDG_DATA_HOME: "rel" }, { HOME: "/h", OPENCODE_DB: ":memory:" }]) assert.equal(fileOf(env), null);
});

test("a conversation is looked up, and nothing is made where there is none", () => {
  const h = home(), no = path.join(h.dir, "no.db");
  assert.equal(sessionDir(h.file, ID), h.work);
  assert.equal(sessionDir(h.file, NONE), null, "capitals matter");
  assert.equal(sessionDir(h.file, PART), null, "part of another");
  assert.equal(sessionDir(no, ID), null);
  assert.ok(!fs.existsSync(no));
  fs.writeFileSync(no, "not a database");
  assert.equal(sessionDir(no, ID), null);
});

test("OpenCode is resumed by its ID, while it has the conversation", () => {
  const h = home();
  assert.deepEqual(resuming("opencode --auto", h.talk), { line: `opencode --auto --session ${ID}`, dir: h.work });
  assert.equal(resuming("opencode", { ...h.talk, id: NONE }), null);
  for (const c of ["opencode -c", "opencode --continue", "opencode -s x", "opencode --session=x", "opencode --prompt hi", "opencode run hi", "opencode; ls"])
    assert.equal(resumeLine(c, h.talk), null, c);
  fs.rmdirSync(h.work);
  assert.equal(resuming("opencode", h.talk), null);
});

test("an ID that was forged is never typed", () => {
  const { talk } = home();
  assert.deepEqual(readTalk(talk), talk);
  for (const id of ["", "ses_", `${ID}; reboot`, `${ID}\n`, `$(reboot)`, "ses_../../etc", "ed697a67-0e39-4d5d-8fc3-95c8509ff2a4", 7, null])
    assert.equal(resuming("opencode", { ...talk, id }), null, String(id));
  assert.equal(readTalk({ ...talk, agent: undefined }), null, "not an ID of Claude Code");
});

test("what is said counts only while OpenCode runs in the tab", { skip: process.platform !== "linux" }, async () => {
  const h = home(), program = path.join(h.dir, "work/opencode");
  fs.copyFileSync(fs.realpathSync("/bin/sleep"), program);
  fs.chmodSync(program, 0o755);
  const sh = spawn("sh", ["-c", `"$1" 30 & echo $!; wait`, "sh", program], { env: { ...process.env, XDG_DATA_HOME: h.dir, OPENCODE_DB: "" }, stdio: ["ignore", "pipe", "ignore"] });
  let pid = 0;
  try {
    pid = Number(String(await new Promise(r => sh.stdout.once("data", r))));
    for (let i = 0; i < 100 && fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim() !== "opencode"; i++) await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(talkUnder(sh.pid!, null, [], ID), h.talk);
    assert.equal(talkUnder(sh.pid!, null, [], NONE), null);
    assert.equal(talkUnder(sh.pid!, null, [], "x; reboot"), null);
    assert.equal(talkUnder(sh.pid!, null, []), null);
    assert.equal(talkUnder(pid, null, [], ID), null, "nothing under it");
  } finally { if (pid) process.kill(pid); sh.kill(); }
});
