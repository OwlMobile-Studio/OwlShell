import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Lock, LOCKED, problem, waitAfter } from "../app/lock.ts";
import { Secrets } from "../app/secrets.ts";
import { Notifier } from "../app/notify.ts";
import { warning } from "../app/closing.ts";
import type { Toast } from "../app/types/ipc.ts";
import { keyring, type Notification } from "./helpers/fakes.ts";
import { tmp } from "./helpers/tmp.ts";

const PIN = "482915", WORDS = "correct horse é!";

function setup(t: TestContext) {
  const dir = tmp("lock");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const safe = keyring(), clock = { at: 1_000_000 };
  const open = () => {
    const lock = new Lock({ file: path.join(dir, "lock.json"), now: () => clock.at });
    const secrets = new Secrets({ file: path.join(dir, "secrets.json"), safeStorage: safe, platform: "linux", lock });
    return Object.assign(lock, { secrets });
  };
  return { dir, safe, clock, open, raw: (f: string) => fs.readFileSync(path.join(dir, f), "utf8") };
}

test("digits only, or any characters, and long enough either way", () => {
  assert.equal(problem(PIN, "digits"), null);
  for (const bad of ["12345", "1234567890123", "12345a", "１２３４５６", "", null]) assert.ok(problem(bad, "digits"), String(bad));
  for (const good of [PIN, "abc de", WORDS, "🦉🦉🦉🦉🦉🦉"]) assert.equal(problem(good, "any"), null, good);
  for (const bad of ["abcde", "abc\ndef", "x".repeat(129)]) assert.ok(problem(bad, "any"));
  assert.ok(problem(PIN, "other"));
});

test("on, asked for after a restart, changed, and off again", async t => {
  const { open, raw, dir } = setup(t);
  let lock = open();
  assert.equal(lock.locked, false);
  assert.ok((await lock.enable("123", "digits")).error);
  assert.deepEqual(await lock.enable(PIN, "digits"), { ok: true });
  assert.equal(lock.locked, false);
  assert.ok(!raw("lock.json").includes(PIN));
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(dir, "lock.json")).mode & 0o777, 0o600);

  lock = open();
  assert.equal(lock.locked, true);
  assert.match((await lock.unlock("000000")).error ?? "", /not the PIN/);
  assert.equal(lock.locked, true);
  assert.deepEqual(await lock.unlock(PIN), { ok: true });

  assert.ok((await lock.change("000000", WORDS, "any")).error);
  assert.deepEqual(await lock.change(PIN, WORDS, "any"), { ok: true });
  lock.lock();
  assert.match((await lock.unlock(PIN)).error ?? "", /not the password/);
  // The same é, typed as two characters.
  assert.deepEqual(await lock.unlock(WORDS.normalize("NFD")), { ok: true });

  assert.ok((await lock.disable(PIN)).error);
  assert.equal(lock.enabled, true);
  assert.deepEqual(await lock.disable(WORDS), { ok: true });
  assert.equal(open().locked, false);
});

test("wrong ones cost time, together or across a restart", async t => {
  const { open, clock } = setup(t);
  assert.deepEqual([4, 5, 6, 9, 10, 50].map(waitAfter), [0, 30e3, 60e3, 480e3, 900e3, 900e3]);
  let lock = open();
  await lock.enable(PIN, "digits");
  lock.lock();
  // All at once: the sixth and seventh are refused without being tried.
  const r = await Promise.all(Array.from({ length: 7 }, () => lock.unlock("000000")));
  assert.equal(r.filter(x => /not the PIN/.test(x.error ?? "")).length, 5);
  assert.equal(r.filter(x => /Too many/.test(x.error ?? "")).length, 2);
  lock = open();
  assert.equal(lock.status().wait, 30_000);
  assert.match((await lock.unlock(PIN)).error ?? "", /Too many/);
  clock.at -= 1e9;                       // a clock set back does not add to it
  assert.equal(lock.status().wait, 30_000);
  clock.at += 1e9 + 30_000;
  assert.deepEqual(await lock.unlock(PIN), { ok: true });
  assert.equal(lock.status().wait, 0);
});

test("saved passwords are behind it, and come back out", async t => {
  const { open, safe, raw } = setup(t);
  let lock = open();
  await lock.secrets.set("s1", "password", "a", "hunter2");
  await lock.enable(PIN, "digits");
  await lock.secrets.set("s2", "password", "b", "second");
  const inRing = (id: string) => safe.decryptStringAsync(Buffer.from(JSON.parse(raw("secrets.json"))[id].password.value, "base64"));
  assert.ok(!(await inRing("s1")).result.includes("hunter2"));
  assert.equal(await lock.secrets.get("s1", "password", "a"), "hunter2");

  lock.lock();
  assert.equal(await lock.secrets.get("s1", "password", "a"), null);
  assert.equal(await lock.secrets.set("s3", "password", "c", "x"), false);
  assert.equal(lock.secrets.has("s1"), true);

  lock = open();
  await lock.unlock(PIN);
  await lock.change(PIN, WORDS, "any");
  assert.equal(await lock.secrets.get("s2", "password", "b"), "second");

  // With the keyring shut they could not be saved again, so the lock stays.
  safe.broken = true;
  assert.match((await lock.disable(WORDS)).error ?? "", /keyring/);
  assert.equal(lock.enabled, true);
  safe.broken = false;
  assert.deepEqual(await lock.disable(WORDS), { ok: true });
  assert.equal(await open().secrets.get("s1", "password", "a"), "hunter2");
});

test("one left outside by a crash is taken in on the next unlock", async t => {
  const { open, dir, raw } = setup(t);
  const lock = open();
  await lock.secrets.set("s1", "password", "a", "hunter2");
  const before = raw("secrets.json");
  await lock.enable(PIN, "digits");
  fs.writeFileSync(path.join(dir, "secrets.json"), before);
  const next = open();
  assert.equal(await next.secrets.get("s1", "password", "a"), null, "not before the PIN");
  await next.unlock(PIN);
  assert.equal(JSON.parse(raw("secrets.json")).s1.password.locked, true);
  assert.equal(await next.secrets.get("s1", "password", "a"), "hunter2");
});

test("Reset deletes the passwords, only from the lock screen", async t => {
  const { open, dir } = setup(t);
  const lock = open();
  await lock.secrets.set("s1", "password", "a", "hunter2");
  await lock.enable(PIN, "digits");
  fs.writeFileSync(path.join(dir, "settings.json"), "{}");
  assert.ok((await lock.reset()).error);
  let told = 0;
  lock.on("reset", () => told++);
  lock.lock();
  assert.deepEqual(await lock.reset(), { ok: true });
  assert.equal(told, 1);
  assert.equal(lock.locked, false);
  assert.deepEqual(fs.readdirSync(dir), ["settings.json"]);
});

test("a damaged file is not a way in", async t => {
  const { open, dir } = setup(t);
  await open().enable(PIN, "digits");
  fs.writeFileSync(path.join(dir, "lock.json"), "{}");
  const lock = open();
  assert.equal(lock.locked, true);
  assert.equal(lock.status().damaged, true);
  assert.ok((await lock.unlock(PIN)).error);
  assert.deepEqual(await lock.reset(), { ok: true });
});

test("locks after the time chosen, and use puts it off", async t => {
  const { open, clock } = setup(t);
  const lock = open();
  await lock.enable(PIN, "digits");
  clock.at += 1e9; lock.tick();
  assert.equal(lock.locked, false, "never is the default");
  assert.ok((await lock.setIdle(7)).error);
  await lock.setIdle(5);
  clock.at += 4 * 60_000; lock.touch();
  clock.at += 4 * 60_000; lock.tick();
  assert.equal(lock.locked, false);
  clock.at += 60_000; lock.tick();
  assert.equal(lock.locked, true);
});

test("locked, main refuses everything not named, whoever asks", async t => {
  const { open } = setup(t);
  const lock = open(), ran: string[] = [];
  // As Electron keeps them, whatever each takes.
  const calls = new Map<string, (...args: unknown[]) => unknown>();
  const keep = (c: string, f: unknown) => calls.set(c, f as () => unknown);
  const say = (c: string, ...args: unknown[]) => calls.get(c)!({}, ...args);
  const ipc = lock.guard({ handle: keep, on: keep } as unknown as Parameters<Lock["guard"]>[0], new Set(["lock:unlock"]));
  ipc.handle("files:read", () => { ran.push("read"); return { error: "read" }; });
  ipc.on("session:write", () => ran.push("write"));
  ipc.handle("lock:unlock", (_e, pin) => lock.unlock(pin));
  await lock.enable(PIN, "digits");
  assert.deepEqual(say("files:read"), { error: "read" });
  lock.lock(); ran.length = 0;
  assert.deepEqual(say("files:read"), { error: LOCKED, locked: true });
  say("session:write", "1", "rm -rf /\r");
  assert.deepEqual(ran, []);
  await say("lock:unlock", PIN);
  say("session:write");
  assert.deepEqual(ran, ["write"]);
});

test("every request goes through the guard", () => {
  const dir = path.join(import.meta.dirname, "../app/ipc");
  const src = fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
  assert.equal(src.match(/plainIpc/g)?.length, 2, "named once as an argument and once for the guard");
  assert.doesNotMatch(src, /import \{[^}]*\bipcMain\b[^}]*\} from "electron"/, "and nobody helps themselves to it");
});

test("names stay out of notifications and the closing question", () => {
  const made: unknown[] = [], toasts: Toast[] = [];
  class N { static isSupported() { return true; } constructor(o: unknown) { made.push(o); } on() {} show() {} close() {} }
  const n = new Notifier({ Notification: N as unknown as Notification, onClick() {}, onToast: x => toasts.push(x) });
  assert.equal(n.show({ key: "L1", title: "Secret.Claude: Task complete!", body: "Claude" }, true, true), true);
  assert.ok(!JSON.stringify(made).includes("Secret"));
  assert.match(toasts[0].title, /Secret/);
  const q = warning(["npm run secret"], 1, 2, true)!;
  assert.ok(!JSON.stringify(q).includes("secret"));
  assert.match(q.message, /^1 program/);
});
