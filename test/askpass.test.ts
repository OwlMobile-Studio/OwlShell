import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Askpass, kindOf } from "../app/askpass/index.ts";
import { Secrets } from "../app/secrets.ts";
import { Sessions } from "../app/sessions.ts";
import type { Exit } from "../app/types/ipc.ts";
import type { Server } from "../app/types/settings.ts";
import { keyring } from "./helpers/fakes.ts";
import { tmp } from "./helpers/tmp.ts";

const WIN = process.platform === "win32";
const web: Server = { id: "s1", name: "web", user: "deploy", host: "Web.example", port: null, auth: "password", keyFile: null,
                      folder: null, jump: null, used: 0 };
const PROMPT = "deploy@web.example's password: ";
const room = () => tmp("ask");
const make = (dir: string, safeStorage = keyring()) => new Secrets({ file: path.join(dir, "secrets.json"), safeStorage, platform: "linux" });
// What ssh starts to ask: on Windows a program that has to be built, so here a
// file that is there stands for it.
const asker = (dir: string) => { const f = path.join(dir, WIN ? "askpass.exe" : "askpass.sh"); fs.writeFileSync(f, ""); return f; };

test("only this server's own questions are recognised", () => {
  assert.equal(kindOf(PROMPT, web), "password");
  assert.equal(kindOf("(deploy@web.example) Password: ", web), "password");
  for (const other of [
    "me@gate's password: ", "(deploy@web.example) Verification code: ", "(me@gate) Password: ",
    "Are you sure you want to continue connecting (yes/no/[fingerprint])? ",
    `x ${PROMPT}`, "Enter passphrase for key '/k': ", "",
  ]) assert.equal(kindOf(other, web), null, other);
  const key: Server = { ...web, auth: "key", keyFile: "/k" };
  assert.equal(kindOf("Enter passphrase for key '/k': ", key), "passphrase");
  assert.equal(kindOf("Enter passphrase for key '/other': ", key), null);
  assert.equal(kindOf(PROMPT, key), null);
});

test("nothing is saved without a real keyring", async () => {
  const dir = room();
  for (const s of [make(dir, keyring("basic_text")), make(dir, keyring("unknown")), make(dir, keyring("gnome_libsecret", "v10"))]) {
    assert.equal(await s.set("s1", "password", "x", "hunter2"), false);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(new Askpass(make(dir, keyring("basic_text"))).begin(web), null);
  fs.rmSync(dir, { recursive: true });
});

test("without what ssh starts to ask, nothing is saved for a server, and it says why", () => {
  const dir = room(), none = new Askpass(make(dir), () => {}, path.join(dir, "askpass.exe"));
  assert.equal(none.begin(web), null);
  assert.equal(none.status().ok, false);
  assert.match(none.status().why!, /npm run build:askpass/);
  assert.equal(new Askpass(make(dir), () => {}, asker(dir)).status().ok, true);
});

test("Windows keeps passwords as well, in its own keyring", async () => {
  const dir = room(), s = new Secrets({ file: path.join(dir, "secrets.json"), safeStorage: keyring(), platform: "win32" });
  assert.equal(await s.set("s1", "password", "a", "hunter2"), true);
  assert.equal(await s.get("s1", "password", "a"), "hunter2");
});

test("the file is yours alone, and an edited server loses what was saved", async () => {
  const dir = room(), s = make(dir);
  await s.set("s1", "password", "a", "hunter2");
  const file = path.join(dir, "secrets.json");
  if (!WIN) assert.equal(fs.statSync(file).mode & 0o777, 0o600);      // Windows has no mode bits
  assert.ok(!fs.readFileSync(file, "utf8").includes("hunter2"));
  assert.equal(await make(dir).get("s1", "password", "a"), "hunter2");
  assert.equal(await s.get("s1", "password", "b"), null);
  s.keepOnly("s1", { password: "b" });
  assert.equal(s.has("s1"), false);
  assert.equal(s.has("constructor"), false);
  fs.rmSync(dir, { recursive: true });
});

test("tried once, then asked for; another ssh or an old token gets nothing", async () => {
  const dir = room(), secrets = make(dir), ask = new Askpass(secrets, () => {}, asker(dir));
  await secrets.set("s1", "password", "deploy@Web.example:22", "old");
  const job = ask.begin(web)!, token = job.env.OWL_ASKPASS_TOKEN;
  job.started(100);
  try {
    assert.deepEqual(await ask.answer({ token, asker: 200, prompt: PROMPT }), {});       // a jump host
    assert.deepEqual(await ask.answer({ token: "x", asker: 100, prompt: PROMPT }), {});
    assert.deepEqual(await ask.answer({ token, asker: 100, prompt: PROMPT }), { answer: "old" });
    assert.deepEqual(await ask.answer({ token, asker: 100, prompt: PROMPT }), { keep: true });
    assert.equal(secrets.has("s1"), false);
    if (WIN) {
      // Signed in: through cmd.exe, so ssh is above the one that says it.
      await ask.answer({ token, asker: 300, prompt: PROMPT });
      await ask.answer({ token, asker: 100, prompt: PROMPT, typed: "new" });
      assert.deepEqual(await ask.answer({ token, asker: 300, above: 200, signedIn: true }), {});
      assert.equal(secrets.has("s1"), false, "under another ssh, nothing is kept");
      await ask.answer({ token, asker: 300, above: 100, signedIn: true });
      assert.equal(await secrets.get("s1", "password", "deploy@Web.example:22"), "new");
    }
    job.ended();
    assert.deepEqual(await ask.answer({ token, asker: 100, prompt: PROMPT }), {});
  } finally { ask.stop(); fs.rmSync(dir, { recursive: true }); }
});

// A stand-in for ssh that asks through the helper, as the real one does.
// Windows: test/ssh/ssh.live.test.ts does this with its real ssh.
test("typed in the tab, kept once it worked, not asked again", { skip: WIN }, async () => {
  const dir = room(), secrets = make(dir), ask = new Askpass(secrets), sessions = new Sessions();
  fs.writeFileSync(path.join(dir, "ssh"), `#!/bin/sh
a=$("$SSH_ASKPASS" "$ASK"); [ "$a" = hunter2 ] || exit 255
"$SSH_ASKPASS" --signed-in; echo WELCOME; exit 0
`, { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${dir}${path.delimiter}${PATH}`;
  process.env.ASK = PROMPT;
  const go = (type: string | null) => new Promise<Exit & { out: string }>(resolve => {
    let out = "", sent = false;
    const { id } = sessions.connect({ args: [], server: { id: "s1", name: "w", where: "w" }, ask: ask.begin(web) });
    const onData = (_i: string, d: string) => { out += d; if (type && !sent && out.includes(PROMPT)) { sent = true; sessions.write(id, `${type}\r`); } };
    sessions.on("data", onData);
    sessions.once("exit", (_i, e) => { sessions.off("data", onData); resolve({ out, ...e }); });
  });
  try {
    assert.equal((await go("wrong")).lost, true);
    assert.equal(secrets.has("s1"), false);
    const first = await go("hunter2");
    assert.match(first.out, /WELCOME/);
    assert.ok(!first.out.includes("hunter2"), "not shown while typing");
    const second = await go(null);
    assert.match(second.out, /WELCOME/);
    assert.ok(!second.out.includes("password:"));
    assert.equal(ask.jobs.size, 0);
  } finally {
    process.env.PATH = PATH; delete process.env.ASK;
    sessions.killAll(); ask.stop(); fs.rmSync(dir, { recursive: true });
  }
});
