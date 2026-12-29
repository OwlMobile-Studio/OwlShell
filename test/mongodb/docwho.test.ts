import { test } from "node:test";
import assert from "node:assert/strict";
import { covers, fromOf, readFrom } from "../../app/db/docwho.ts";
import { roleWords } from "../../app/renderer/src/features/mongodb/docwho.ts";

test("which collections a right is for", () => {
  const c = (r: object, db: string, n: string) => covers(r, db, n), all = { db: "s", collection: "" }, any = { db: "", collection: "" };
  assert.deepEqual([c(all, "s", "a"), c(all, "s", ""), c(all, "t", "a"), c(all, "s", "system.js")], [true, true, false, false]);
  assert.deepEqual([c({ db: "s", collection: "a" }, "s", "a"), c({ db: "s", collection: "a" }, "s", ""), c({ db: "", collection: "a" }, "s", "a"), c({ db: "", collection: "a" }, "s", "b")], [true, false, true, false]);
  assert.deepEqual([c(any, "s", "a"), c(any, "local", "a"), c(any, "config", "a"), c({ anyResource: true }, "local", "system.x")], [true, false, false, true]);
  for (const r of [{ cluster: true }, {}, { system_buckets: "a", db: "s" }, { db: 1, collection: "a" }]) assert.equal(c(r, "s", "a"), false);
});
test("addresses are looked at, since the server takes wrong ones and then lets nobody in", () => {
  assert.deepEqual(readFrom(" 10.0.0.0/8, 192.168.1.5\n::1 fe80::/10,10.0.0.0/8 "), ["10.0.0.0/8", "192.168.1.5", "::1", "fe80::/10"]);
  assert.deepEqual(readFrom("  "), []);
  for (const x of ["zz", "10.0.0", "10.0.0.0/33", "10.0.0.0/", "10.0.0.0/8/8", "example.com", "::1/129", "%"]) assert.throws(() => readFrom(`127.0.0.1, ${x}`), /is not an address/, x);
});
test("what has more to it than addresses is not changed", () => {
  assert.deepEqual([fromOf(undefined), fromOf([]), fromOf([{ clientSource: ["::1", "10.0.0.1"] }])], [{ text: "" }, { text: "" }, { text: "::1, 10.0.0.1" }]);
  for (const x of [[{ clientSource: ["::1"], serverAddress: ["::1"] }], [{ clientSource: ["::1"] }, { clientSource: ["::2"] }]]) assert.ok(fromOf(x).no);
});
test("a role in plain words", () => {
  assert.equal(roleWords({ name: "w", on: false, made: { rights: [{ collection: "c", actions: ["find", "update", "collStats"] }, { collection: "", actions: ["insert"] }], roles: ["read"] } }, "s"), "Read, change and 1 more in c; add in all collections; gets the rights of read");
  assert.equal(roleWords({ name: "w", on: false, made: { rights: [], roles: [] } }, "s"), "Nothing yet");
  assert.match(roleWords({ name: "userAdmin", on: false }, "s"), /here$/); assert.match(roleWords({ name: "userAdmin", on: false }, "admin"), /on the server$/);
  assert.equal(roleWords({ name: "nobody knows", on: true }, "s"), "");
});
