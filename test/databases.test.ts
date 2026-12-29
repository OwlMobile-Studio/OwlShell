import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Databases, about, chosen, schemasOf, clean, secretId } from "../app/databases.ts";
import { Secrets } from "../app/secrets.ts";
import { wireDatabases } from "../app/ipc/databases.ts";
import type { Context } from "../app/ipc/context.ts";
import type { Servers } from "../app/servers.ts";
import type { Answer, DatabaseForm } from "../app/types/ipc.ts";
import { TESTED, untested } from "../app/renderer/src/features/database/databases.ts";
import { connections } from "./helpers/databases.ts";
import { keyring } from "./helpers/fakes.ts";
import { MONGOS, SETS } from "./helpers/images.ts";
import { tmp } from "./helpers/tmp.ts";

const form: DatabaseForm = { engine: "postgres", host: "localhost", port: "", user: "shop", database: "shop", tls: "off", readOnly: false };
const fakeStore = (databases: unknown = [], groups: unknown = []): Databases["store"] => {
  let s = { databases, groups };
  return { load: () => s, save: p => (s = { ...s, ...p }) };
};

test("a connection is checked field by field", () => {
  assert.deepEqual(clean("g", form), { ...form, id: "g", port: null });
  assert.equal(clean("g", { ...form, port: "5433" }).port, 5433);
  for (const [bad, says] of [[{ engine: "oracle" }, /which database/], [{ host: "" }, /Host is missing/], [{ host: "a b" }, /Host/],
    [{ host: "/run/postgresql" }, /Host/], [{ host: "me@db" }, /Host/], [{ port: 70000 }, /Port/], [{ user: " " }, /User is missing/],
    [{ user: "a\nb" }, /User/], [{ database: "a\nb" }, /Database/]] as const)
    assert.throws(() => clean("g", { ...form, ...bad }), says, JSON.stringify(bad));
  assert.throws(() => clean("", form));
  assert.throws(() => clean("g", null));
});

test("encryption is off for any host, but only when it says so", () => {
  for (const host of ["localhost", "127.0.0.1", "::1", "10.0.0.8", "db.example.com"]) {
    assert.equal(clean("g", { ...form, host }).tls, "off", host);
    for (const tls of [undefined, null, "", "OFF", false]) assert.equal(clean("g", { ...form, host, tls }).tls, "verify", `${host} ${tls}`);
  }
});

test("one for each group, and one edited by hand is checked again", () => {
  const all = new Databases(fakeStore([null, { ...form, id: "bad", engine: "oracle" }]));
  all.save("a", form);
  all.save("a", { ...form, user: "anna" });
  all.save("b", form);
  assert.deepEqual(all.list().map(d => [d.id, d.user]), [["bad", "shop"], ["a", "anna"], ["b", "shop"]]);
  assert.throws(() => all.find("bad"), /Choose which database/);
  assert.throws(() => all.find("none"), /no connection/);
  all.remove("a");
  assert.throws(() => all.find("a"), /no connection/);
});

test("which of the two a server is stays with that server, and is not the form's to say", () => {
  const mine: DatabaseForm = { ...form, engine: "mariadb" }, all = new Databases(fakeStore([]));
  assert.equal(all.save("g", { ...mine, product: "MySQL" }).product, undefined);
  all.setProduct("g", "MySQL");
  assert.equal(all.find("g").product, "MySQL");
  assert.equal(all.save("g", { ...mine, user: "anna" }).product, "MySQL");
  all.setProduct("g", "MariaDB");
  assert.equal(all.find("g").product, "MariaDB");
  assert.equal(all.save("g", { ...mine, host: "127.0.0.2" }).product, undefined);
  all.save("p", form);
  all.setProduct("p", "PostgreSQL");
  assert.equal("product" in all.find("p"), false);
  assert.equal("product" in clean("g", { ...mine, product: "<b>" }), false);
});

test("a group shows the databases that were chosen, and one from before has the one it had", () => {
  const all = new Databases(fakeStore([{ ...form, id: "old" }, { ...form, id: "odd", databases: ["a", "a", "", 7, null, "b\0", "b"] }]));
  assert.deepEqual(chosen(all.find("old")), ["shop"]);
  assert.deepEqual(chosen(all.find("odd")), ["a", "b"]);
  assert.deepEqual(all.choose("old", ["crm", "shop"]), []);
  assert.deepEqual(chosen(all.save("old", { ...form, readOnly: true })), ["crm", "shop"]);       // a form says nothing of them
  assert.deepEqual(chosen(all.save("old", { ...form, database: "new" })), ["crm", "shop", "new"]);
  assert.deepEqual(all.choose("old", ["crm"]), ["shop", "new"]);
  assert.deepEqual(chosen(all.save("old", { ...form, database: "new" })), ["crm"]);              // left out, and it stays so
  assert.deepEqual(chosen(all.save("old", { ...form, database: "fixed", databases: ["fixed"] })), ["fixed"]);
  assert.deepEqual(chosen(all.save("none", { ...form, database: "" })), []);
  assert.throws(() => all.choose("old", "shop"));
  assert.throws(() => all.choose("nobody", ["a"]), /no connection/);
});

test("the schemas to show are kept for each database, and all are shown until some are chosen", () => {
  const all = new Databases(fakeStore([{ ...form, id: "g", databases: ["shop", "crm", "__proto__"] }, { ...form, id: "odd", schemas: { shop: ["a", "a", 7, ""], "": ["x"], crm: "all" } }, { ...form, id: "m", engine: "mariadb" }]));
  assert.deepEqual(schemasOf(all.find("g")), {});
  assert.deepEqual(schemasOf(all.find("odd")), { shop: ["a"] });
  all.chooseSchemas("g", "shop", ["sales", "hr", "sales"]);
  all.chooseSchemas("g", "crm", []);
  all.chooseSchemas("g", "__proto__", ["x"]);
  assert.deepEqual(Object.entries(schemasOf(all.find("g"))), [["shop", ["sales", "hr"]], ["crm", []], ["__proto__", ["x"]]]);
  all.save("g", { ...form, readOnly: true, schemas: { shop: ["not the form's to say"] } });
  assert.deepEqual(schemasOf(all.find("g")).shop, ["sales", "hr"]);
  all.chooseSchemas("g", "shop", null);
  assert.equal("shop" in schemasOf(all.find("g")), false);
  assert.throws(() => all.chooseSchemas("g", "other", ["a"]), /not in the list/);
  assert.throws(() => all.chooseSchemas("m", "shop", ["a"]), /not in the list/);
  assert.throws(() => all.chooseSchemas("g", "shop", "a"));
});

test("a connection whose group is gone goes too, but not when the groups cannot be read", () => {
  const two = [{ ...form, id: "a" }, { ...form, id: "b" }];
  const all = new Databases(fakeStore(two, [{ id: "a" }]));
  assert.deepEqual(all.prune(), ["b"]);
  assert.deepEqual(all.list().map(d => d.id), ["a"]);
  assert.deepEqual(new Databases(fakeStore(two, "broken")).prune(), []);
});

// The messages, with a keyring that can be shut.
function wired(backend?: Parameters<typeof keyring>[0]) {
  const file = path.join(tmp("db"), "secrets.json"), ring = keyring(backend);
  const secrets = new Secrets({ file, safeStorage: ring, platform: "linux" });
  const handlers: Record<string, (e: unknown, ...a: unknown[]) => unknown> = {};
  const said: unknown[] = [];
  const hosts: Record<string, string> = { s1: "me@web" };
  let edited = (_id: string) => {};
  const store = fakeStore([], [{ id: "g" }]);
  const shown = wireDatabases({ ipcMain: { on: () => {}, handle: (name: string, fn: () => unknown) => { handlers[name] = fn; } },
    lock: { on: () => {} }, secrets, queries: { prune: () => {}, dropGroup: () => {} }, agentDir: "", sessions: {}, store, send: (...a: unknown[]) => said.push(a) } as unknown as Context,
    { servers: {} as Servers, addressOf: id => hosts[id] ?? null, onChange: on => { edited = on; } });
  const save = async (f: unknown, password?: string) =>
    await handlers["databases:save"](null, "g", f, password) as Answer<"databases:save">;
  return { hosts, edited: (id: string) => edited(id), file, ring, secrets, handlers, said, shown, save, store };
}

test("the window hears that a password is saved, and never what it is", async () => {
  const w = wired();
  assert.deepEqual(await w.save(form, "hunter2 "), { ok: true, kept: true });
  assert.equal(w.shown()[0].saved, true);
  assert.ok(!JSON.stringify([w.said, w.shown(), w.store.load()]).includes("hunter2"));
  assert.ok(!fs.readFileSync(w.file, "utf8").includes("hunter2"));
  // As it was typed, a space at the end included.
  assert.equal(await w.secrets.get(secretId("g"), "password", about(clean("g", form))), "hunter2 ");
});

test("a saved password is not sent anywhere else", async () => {
  const w = wired();
  await w.save(form, "x");
  await w.save({ ...form, database: "other", readOnly: true });     // the same user on the same server
  assert.equal(w.shown()[0].saved, true);
  await w.save({ ...form, host: "evil.example.com", tls: "verify" });
  assert.equal(w.shown()[0].saved, false);
});

test("a wrong form changes nothing, and one without a keyring says the password was not kept", async () => {
  const w = wired();
  await w.save(form, "x");
  assert.match((await w.save({ ...form, host: "" }, "y")).error || "", /Host/);
  assert.equal(await w.secrets.get(secretId("g"), "password", about(clean("g", form))), "x");
  const none = wired("basic_text");
  assert.deepEqual(await none.save(form, "x"), { ok: true, kept: false });
  assert.deepEqual(await none.save(form), { ok: true, kept: true });
  assert.ok(!fs.existsSync(none.file));
});

test("saving a form with nothing changed is not a change", async () => {
  const w = wired();
  await w.save(form);
  const { FOREIGN } = await import("./helpers/certs.ts");
  w.store.save({ databases: [{ ...w.shown()[0], cert: { kind: "pin", pem: `${FOREIGN.cert}\n` } }] });
  const closed: string[] = [];
  const { Connections } = await import("../app/db/index.ts");
  const was = Connections.prototype.close;
  Connections.prototype.close = function (id) { closed.push(id); was.call(this, id); };
  try {
    await w.save(form);
    w.handlers["databases:choose"](null, "g", ["shop", "crm"]);
    await w.save(form);
    assert.deepEqual(w.shown()[0].databases, ["shop", "crm"]);
    assert.deepEqual(closed, []);
    await w.save({ ...form, readOnly: true });
    assert.deepEqual(closed, ["g"]);
  } finally { Connections.prototype.close = was; }
});

test("through SSH, encryption may be off, and the password is for that way only", async () => {
  const far = { ...form, host: "10.0.0.8" };
  assert.equal(clean("g", { ...far, via: "s1" }).tls, "off");
  assert.equal("via" in clean("g", { ...form, via: "" }), false);
  const w = wired();
  await w.save({ ...form, via: "s1" }, "x");
  assert.equal(w.shown()[0].saved, true);
  // The same entry in the list, now for another machine: its localhost is not that database.
  w.hosts.s1 = "me@evil";
  w.edited("s1");
  assert.equal(w.shown()[0].saved, false);
  await w.save({ ...form, via: "s1" }, "x");
  await w.save({ ...form, via: "" });
  assert.equal(w.shown()[0].saved, false);
});

test("removing a connection removes its password", async () => {
  const w = wired();
  await w.save(form, "x");
  await w.handlers["databases:remove"](null, "g");
  assert.deepEqual(w.shown(), []);
  assert.ok(!w.secrets.has(secretId("g")));
});

test("a server that is newer than the tested ones is told", () => {
  assert.equal(untested("PostgreSQL", "20.0"), "Tested up to PostgreSQL 19");
  assert.equal(untested("PostgreSQL", "20beta1"), "Tested up to PostgreSQL 19");
  assert.equal(untested("MariaDB", "12.4.1"), "Tested up to MariaDB 12.3");
  assert.equal(untested("MySQL", "26.10.0"), "Tested up to MySQL 9.7");
  for (const [p, v] of [["PostgreSQL", "19.7"], ["PostgreSQL", "9.6.24"], ["MariaDB", "12.3.99"], ["MariaDB", "11.8.10"], ["MySQL", "8.4.13"], ["MySQL", "9.7.4"], ["MySQL", ""]] as const) assert.equal(untested(p, v), null, `${p} ${v}`);
});

test("what is said to be tested is what the live tests run against", () => {
  for (const p of ["PostgreSQL", "MariaDB", "MySQL", "MongoDB"] as const) {
    const pinned = /:([\d.]+)/.exec(p === "MongoDB" ? MONGOS.newest : SETS.newest[p])![1];
    assert.ok(pinned === TESTED[p] || pinned.startsWith(`${TESTED[p]}.`), `${p}: ${pinned} is pinned, and ${TESTED[p]} is said`);
  }
});

test("a group that does not speak SQL is never asked in SQL", async () => {
  const c = connections({}), asked: unknown[] = [];
  c.links.open.set("g", { product: "MongoDB", version: "8.0", close: () => {}, ask: async (_db, a) => { asked.push(a); return []; } });
  const no = /MongoDB does not take SQL/;
  await assert.rejects(c.links.ask("g", "shop", { what: "run", tab: "t", sql: "SELECT 1", size: 100 }), no);
  await assert.rejects(c.links.server("g", { what: "roles" }), no);
  await assert.rejects(c.links.create("g", "other"), no);
  await assert.rejects(c.links.drop("g", "shop"), no);
  assert.throws(() => c.links.about("g"), no);
  assert.deepEqual(asked, []);
  assert.deepEqual(await c.links.names("g"), [], "what every engine has is still asked");
  assert.equal((await c.links.way("g", "shop")).product, "MongoDB", "a backup needs no SQL");
});

test("MongoDB: no user is fine, and one can be of another database", () => {
  const mongo = { ...form, engine: "mongodb", user: "", port: "", agents: "run" };
  const d = clean("g", mongo);
  assert.deepEqual([d.user, d.agents, "authDb" in d], ["", "run", false]);
  assert.equal(about(d), "mongodb:@localhost:27017");
  const a = clean("g", { ...mongo, user: "anna", authDb: " shop " }), b = clean("g", { ...mongo, user: "anna" });
  assert.equal(a.authDb, "shop");
  assert.notEqual(about(a), about(b), "another user, so another password");
  assert.throws(() => clean("g", { ...form, user: "" }), /User is missing/);
  assert.equal("authDb" in clean("g", { ...form, authDb: "shop" }), false);
});

test("a group that speaks SQL is not asked for collections", async () => {
  const c = connections({});
  c.links.open.set("g", { product: "MariaDB", version: "12", close: () => {}, ask: async () => assert.fail("it was asked") });
  await assert.rejects(c.links.docs("g", "shop", { what: "collections" }), /no collections/);
});
