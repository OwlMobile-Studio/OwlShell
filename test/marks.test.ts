import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch, reader } from "../app/marks.ts";
import { Sessions } from "../app/sessions.ts";
import { tmp } from "./helpers/tmp.ts";

const C = (m: string) => `\x1b]133;C;owl=${m}\x07`;
const D = (n: number, m: string) => `\x1b]133;D;${n};owl=${m}\x07`;

test("marks are found however the output is cut up", () => {
  const text = `a${C("k")}out\x1b[0m${D(0, "k")}$ ${C("k")}${D(127, "k")}`;
  for (let size = 1; size <= text.length; size++) {
    const got: unknown[] = [];
    const read = reader("k", () => got.push("C"), n => got.push(n));
    for (let i = 0; i < text.length; i += size) read(text.slice(i, i + size));
    assert.deepEqual(got, ["C", 0, "C", 127], `pieces of ${size}`);
  }
});

test("a mark without this shell's own token is ignored", () => {
  const got: unknown[] = [];
  const read = reader("k", () => got.push("C"), n => got.push(n));
  read(C("other") + D(1, "other") + "\x1b]133;C\x07\x1b]133;D;1\x07");
  assert.deepEqual(got, []);
});

test("a shell we have no hook for is left alone", () => assert.equal(launch("/usr/bin/fish"), null));

// ---- a real bash, with a .bashrc that has prompt commands of its own
const bash = ["/bin/bash", "/usr/bin/bash"].find(f => fs.existsSync(f));

type Session = NonNullable<ReturnType<Sessions["get"]>>;
interface Bench {
  ss: Sessions; id: string; s: Session; states: string[];
  type(line: string): Promise<void>;
  until(ok: () => boolean, what: string): Promise<void>;
  out(): string;
}
async function withShell(rc: string, fn: (b: Bench) => Promise<void>) {
  const home = tmp("marks");
  fs.writeFileSync(path.join(home, ".bashrc"), rc);
  const was = { HOME: process.env.HOME, SHELL: process.env.SHELL };
  Object.assign(process.env, { HOME: home, SHELL: bash });
  const ss = new Sessions();
  try {
    const { id } = ss.create({ cwd: home });
    const s = ss.get(id)!;
    let out = "";
    const states: string[] = [];
    ss.on("data", (_i, d) => { out += d; });
    ss.on("state", (_i, st, code) => states.push(code === undefined ? st : `${st} ${code}`));
    const until = async (ok: () => boolean, what: string) => {
      for (let i = 0; i < 100; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 40)); }
      assert.fail(`${what}; states ${JSON.stringify(states)}; output ${JSON.stringify(out.slice(-400))}`);
    };
    const type = async (line: string) => {
      const n = (out.match(/133;D;/g) || []).length;
      ss.write(id, line + "\r");
      await until(() => (out.match(/133;D;/g) || []).length > n, `no prompt after ${line}`);
    };
    await until(() => /133;D;/.test(out), "no first prompt");
    await fn({ ss, id, s, type, states, until, out: () => out });
  } finally { ss.killAll(); Object.assign(process.env, was); }
}

for (const [kind, line] of [["string", 'PROMPT_COMMAND=\'SEEN=$?\''], ["array", 'PROMPT_COMMAND=(\'SEEN=$?\' true)']]) {
  test(`bash, prompt command as ${kind}`, { skip: !bash || process.platform === "win32" }, () =>
    withShell(`${line}\nMINE=yes\nalias hi='echo hello'\n`, async ({ ss, id, s, type, states, until, out }) => {
      assert.equal(s.state, "idle");
      await type("");                       // an empty line is not a command
      assert.deepEqual(states, []);
      await type("(exit 7)");
      assert.deepEqual(states, ["failed 7"]);
      await type('echo "seen=$SEEN mine=$MINE mark=[$OWL_SHELL_MARK]"; env | grep -c ^OWL_SHELL');
      assert.match(out(), /seen=7 mine=yes mark=\[\]\r\n0/);   // user's rc works, token not exported
      assert.equal(s.state, "failed");      // grep found nothing, exit 1
      ss.setActive([id]);
      assert.equal(s.state, "idle");        // seen
      await type("false");
      assert.equal(s.state, "idle");        // was on screen when it failed
      ss.setActive([]);
      states.length = 0;
      await type("sleep 0.6");
      assert.deepEqual(states, ["running", "done"]);
      ss.write(id, "sleep 30\r");
      await until(() => s.state === "running", "not running");
      ss.write(id, "\x03");
      await until(() => s.state !== "running", "not stopped");
      assert.equal(s.state, "done");        // stopped, not failed
      await type("printf '\\e]133;C\\a\\e]133;D;1\\a'");
      assert.notEqual(s.state, "failed");   // forged by a program
    }));
}

test("a run tab keeps its failure while on screen, until it passes", { skip: !bash || process.platform === "win32" }, () =>
  withShell("", async ({ ss, id, s, until }) => {
    ss.setActive([id]);
    await ss.run(id, "sh -c 'exit 3'", s.cwd);
    await until(() => s.state === "failed" && s.code === 3, "no failure");
    ss.setActive([]); ss.setActive([id]);
    assert.equal(s.state, "failed");
    await ss.run(id, "true", s.cwd);
    await until(() => s.state === "idle" && s.code === undefined, "not cleared");
  }));

test("the prompt's end is marked last and once, however the prompt is built", { skip: !bash || process.platform === "win32" }, () =>
  withShell("PROMPT_COMMAND='PS1=\"p$? $PS1\"'\nPS1='> '\n", async ({ s, type, out }) => {
    await type("true");
    await type("(exit 3)");
    const last = out().slice(out().lastIndexOf("133;D;"));
    const end = `\x1b]133;B;owl=${s.mark}\x07`;
    assert.equal(last.split(end).length, 2, JSON.stringify(last));
    assert.match(last, /p3 p0/);           // the user's prompt command sees the real code
    assert.ok(last.endsWith(end), JSON.stringify(last));
  }));

test("a last command is typed again in its own folder, once, at an idle prompt", { skip: !bash || process.platform !== "linux" }, () =>
  withShell("", async ({ ss, id, s, until, out }) => {
    const dir = path.join(s.cwd, "a b");
    fs.mkdirSync(dir);
    assert.deepEqual(await ss.again(id, "echo in=$PWD; sleep 30", dir), { ok: true });
    await until(() => out().includes(`in=${dir}`), "not run there");
    assert.ok(out().includes(`\x1b]133;P;owl=${s.mark};${path.dirname(dir)};\x07`), "folder it started in");
    assert.match((await ss.again(id, "echo no", dir)).error ?? "", /running/);
    ss.write(id, "\x03");
    await until(() => !s.open, "not stopped");
    assert.match((await ss.again(id, "true; echo ran-anyway", dir + "/gone")).error ?? "", /not there/);
    assert.match((await ss.again(id, "echo a\recho b", dir)).error ?? "", /typed/);
    assert.equal(out().includes("ran-anyway"), false);
    assert.equal(s.ran, undefined);           // still an ordinary shell
  }));

test("a command to run first goes before it, and stops it when it fails", { skip: !bash || process.platform === "win32" }, () =>
  withShell("", async ({ ss, id, s, until }) => {
    const file = path.join(s.cwd, "order"), read = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
    assert.deepEqual(await ss.run(id, "echo agent >> order", s.cwd, "echo first >> order"), { ok: true });
    await until(() => read() === "first\nagent\n", "both in order");
    await until(() => s.state !== "running" && !s.open, "it ended");
    await ss.run(id, "echo agent >> order", s.cwd, "(echo broken >> order; exit 3)");
    await until(() => s.state === "failed", "it failed");
    assert.equal(read(), "first\nagent\nbroken\n");
    // One line only, or it would be more than what was shown.
    assert.match((await ss.run(id, "true", s.cwd, "echo a\necho b")).error!, /cannot be typed/);
  }));
