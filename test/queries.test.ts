import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Lock } from "../app/lock.ts";
import { Queries } from "../app/queries.ts";
import { Secrets } from "../app/secrets.ts";
import { keyring } from "./helpers/fakes.ts";
import { tmp } from "./helpers/tmp.ts";

const SQL = "CREATE USER anna PASSWORD 'hunter2';\nSELECT 'é' -- später";
function bench(dir = tmp("sql"), ring = keyring()) {
  const lock = new Lock({ file: path.join(dir, "lock.json") });
  const file = (name: string) => path.join(dir, name);
  const secrets = new Secrets({ file: file("secrets.json"), safeStorage: ring, platform: "linux", lock });
  const q = new Queries(new Secrets({ file: file("queries.json"), safeStorage: ring, platform: "linux", lock }));
  lock.secrets = secrets;
  lock.more = [q.vault];
  const disk = () => fs.readdirSync(dir).map(f => fs.readFileSync(file(f), "utf8")).join("\n");
  return { dir, lock, secrets, q, disk, file, again: () => bench(dir, ring) };
}

test("the SQL is there after a restart, and in no file as it is", async () => {
  const b = bench();
  assert.deepEqual(await b.q.keep("g", "k1", SQL), { kept: true, why: null });
  for (const part of ["hunter2", "CREATE USER", "SELECT"]) assert.ok(!b.disk().includes(part), part);
  assert.equal(await b.again().q.read("g", "k1"), SQL);
  assert.equal(await b.again().q.read("other", "k1"), null);          // another group's
  // Passwords are in a file that this never writes.
  assert.ok(!fs.existsSync(b.file("secrets.json")));
});

test("with a PIN it needs the PIN, and without one again it does not", async () => {
  const b = bench();
  await b.secrets.set("s1", "password", "a", "pw");
  await b.q.keep("g", "k1", SQL);
  assert.deepEqual(await b.lock.enable("123456", "digits"), { ok: true });
  assert.equal(JSON.parse(fs.readFileSync(b.file("queries.json"), "utf8")).k1.sql.locked, true);
  b.lock.lock();
  assert.equal(await b.q.read("g", "k1"), null);
  assert.equal((await b.q.keep("g", "k2", SQL)).kept, false);
  const later = b.again();
  assert.equal(await later.q.read("g", "k1"), null);
  await later.lock.unlock("123456");
  assert.equal(await later.q.read("g", "k1"), SQL);
  assert.deepEqual(await later.lock.disable("123456"), { ok: true });
  assert.equal(await b.again().q.read("g", "k1"), SQL);
  assert.equal(await b.again().secrets.get("s1", "password", "a"), "pw");
});

test("a keyring that stays shut leaves the lock on, and nothing is lost", async () => {
  const dir = tmp("sql"), ring = keyring(), b = bench(dir, ring);
  await b.secrets.set("s1", "password", "a", "pw");
  await b.q.keep("g", "k1", SQL);
  await b.lock.enable("123456", "digits");
  ring.broken = true;
  assert.ok((await b.lock.disable("123456")).error);
  ring.broken = false;
  assert.equal(b.lock.enabled, true);
  const later = b.again();
  await later.lock.unlock("123456");
  assert.equal(await later.q.read("g", "k1"), SQL);
  assert.equal(await later.secrets.get("s1", "password", "a"), "pw");
});

test("closing a tab, deleting a group and Reset each take it away", async () => {
  const b = bench();
  for (const [g, k] of [["g", "k1"], ["g", "k2"], ["h", "k3"], ["h", "k4"]]) await b.q.keep(g, k, SQL);
  b.q.drop("k1");
  b.q.dropGroup("h");
  assert.deepEqual(b.q.vault.ids("sql"), ["k2"]);
  await b.q.keep("g", "k2", "");                                        // emptied is not kept either
  assert.deepEqual(b.q.vault.ids("sql"), []);
  await b.q.keep("g", "k5", SQL);
  await b.lock.enable("123456", "digits");
  b.lock.lock();
  await b.lock.reset();
  assert.ok(!fs.existsSync(b.file("queries.json")));
});

test("what no tab has any more goes at the start, unless the tabs cannot be read", async () => {
  const b = bench();
  for (const k of ["k1", "k2"]) await b.q.keep("g", k, SQL);
  b.q.prune("broken");
  assert.equal(b.q.vault.ids("sql").length, 2);
  b.q.prune([null, { id: "g" }, { id: "g", tabs: [{ kind: "query", key: "k2" }, { kind: "shell" }] }]);
  assert.deepEqual(b.q.vault.ids("sql"), ["k2"]);
});

test("without a keyring nothing is written, and it says why", async () => {
  const b = bench(tmp("sql"), keyring("basic_text"));
  const r = await b.q.keep("g", "k1", SQL);
  assert.equal(r.kept, false);
  assert.match(r.why || "", /no keyring/);
  assert.deepEqual(fs.readdirSync(b.dir), []);
  assert.match((await bench().q.keep("g", "k", "x".repeat(1024 * 1024 + 1))).why || "", /too long/);
});
