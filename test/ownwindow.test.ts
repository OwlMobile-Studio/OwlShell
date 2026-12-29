// What two processes of OwlShell have in common, and that only one writes it.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Lock } from "../app/lock.ts";
import { Secrets } from "../app/secrets.ts";
import { onlyGroup, readSpaces } from "../app/renderer/src/features/groups/spaces.ts";
import { keyring } from "./helpers/fakes.ts";
import { tmp } from "./helpers/tmp.ts";

const PIN = "482915", NEW = "739164";

function setup(t: TestContext) {
  const dir = tmp("ownwindow"), safe = keyring(), clock = { at: 1_000_000 };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const open = (own: boolean) => {
    const lock = new Lock({ file: path.join(dir, "lock.json"), now: () => clock.at, own });
    const secrets = new Secrets({ file: path.join(dir, "secrets.json"), safeStorage: safe, platform: "linux", lock, own });
    return Object.assign(lock, { secrets });
  };
  return { dir, clock, open, raw: (f: string) => fs.readFileSync(path.join(dir, f), "utf8") };
}

test("a saved password is read in the other window, and never written there", async t => {
  const { open, raw } = setup(t);
  const main = open(false), own = open(true);
  await main.secrets.set("a", "password", "db", "one");
  const was = raw("secrets.json");
  assert.equal(await own.secrets.get("a", "password", "db"), "one");
  assert.equal(await own.secrets.set("a", "password", "db", "two"), false);
  own.secrets.forget("a");
  own.secrets.clear();
  assert.equal(raw("secrets.json"), was);
  assert.equal(own.secrets.status().ok, false);
  await main.secrets.set("a", "password", "db", "three");
  assert.equal(await own.secrets.get("a", "password", "db"), "three", "what the main one saved since");
});

test("the PIN opens each by itself, and leaves the passwords as they are", async t => {
  const { open, raw } = setup(t);
  const main = open(false);
  await main.enable(PIN, "digits");
  await main.secrets.set("a", "password", "db", "one");
  const own = open(true), was = raw("secrets.json");
  assert.equal(own.locked, true);
  assert.equal(await own.secrets.get("a", "password", "db"), null);
  assert.deepEqual(await own.unlock(PIN), { ok: true });
  assert.equal(await own.secrets.get("a", "password", "db"), "one");
  assert.equal(raw("secrets.json"), was);
});

test("wrong tries count together, whichever window they were in", async t => {
  const { open, clock } = setup(t);
  const main = open(false);
  await main.enable(PIN, "digits");
  main.lock();
  const own = open(true);
  for (let i = 0; i < 3; i++) await own.unlock("000000");
  for (let i = 0; i < 2; i++) await main.unlock("000000");
  assert.match((await own.unlock(PIN)).error ?? "", /Too many/);
  assert.match((await open(true).unlock(PIN)).error ?? "", /Too many/);
  clock.at += 60_000;
  assert.deepEqual(await own.unlock(PIN), { ok: true });
});

test("a PIN that was changed is the one that opens it", async t => {
  const { open } = setup(t);
  const main = open(false);
  await main.enable(PIN, "digits");
  const own = open(true);
  await main.change(PIN, NEW, "digits");
  assert.match((await own.unlock(PIN)).error ?? "", /not the PIN/);
  assert.deepEqual(await own.unlock(NEW), { ok: true });
});

test("a PIN that was reset in the main window does not open the other, or come back", async t => {
  const { open, dir } = setup(t);
  const main = open(false);
  await main.enable(PIN, "digits");
  const own = open(true);
  main.lock();
  await main.reset();
  own.again();
  assert.equal(own.locked, true);
  await own.unlock("000000");
  assert.equal(fs.existsSync(path.join(dir, "lock.json")), false);
  assert.deepEqual(await own.unlock(PIN), { ok: true });
  own.again();
  assert.equal(own.status().on, false);
  assert.equal(fs.existsSync(path.join(dir, "lock.json")), false);
});

test("a PIN that is new does not stop the window you are in, and locks it from then on", async t => {
  const { open } = setup(t);
  const main = open(false), own = open(true);
  await main.enable(PIN, "digits");
  own.again();
  assert.equal(own.locked, false);
  own.lock();
  assert.equal(own.locked, true);
});

test("only its group, with nothing open, and where it can be seen", () => {
  const all = readSpaces({ activeWorkspace: "w1", activeGroup: 0, workspaces: [{ id: "w1", name: "Main", group: "a" }, { id: "w2", name: "Work", group: "b", beside: { group: "c", left: false, at: 0.5 } }],
    groups: [{ id: "a", name: "A", workspace: "w1" }, { id: "b", name: "B", workspace: "w2" },
             { id: "c", name: "C", parent: "b", hidden: true, color: "#123456", type: "database", tabs: [{ kind: "query", key: "k" }], active: 0 }] } as never, () => "new");
  const { spaces, groups, current } = onlyGroup(all, "c");
  assert.deepEqual(spaces, [{ id: "w2", name: "Work", group: "c" }]);
  assert.equal(current, "w2");
  assert.deepEqual(groups, [{ id: "c", name: "C", type: "database", color: "#123456", space: "w2", recent: [] }]);
  assert.equal(all.groups.length, 3);
});
