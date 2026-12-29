import { test } from "node:test";
import assert from "node:assert/strict";
import { about, clean, sameServer } from "../../app/databases.ts";
import { hostsOf, splitHosts } from "../../app/db/rules.ts";
import { allHere, hostField, hostName, reachBy, serverOf } from "../../app/renderer/src/features/database/databases.ts";
import { dbForm } from "../helpers/databases.ts";

const as = (f: object) => clean("g", { ...dbForm, engine: "mongodb", user: "", ...f });

test("the servers of a cluster: typed in one field, kept apart, and the same when read again", () => {
  const d = as({ cluster: "set", host: " a.example.com:27018 ,b.example.com, [::1]:5,b.example.com:27017", port: "" });
  assert.deepEqual([d.cluster, d.host, d.port, d.more], ["set", "a.example.com", 27018, ["b.example.com", "[::1]:5"]]);
  assert.deepEqual(clean("g", d), d);
  assert.equal(hostField(d), "a.example.com:27018, b.example.com, [::1]:5");
  assert.deepEqual(as({ cluster: "set", host: hostField(d), port: "" }), d);
  assert.deepEqual(hostsOf(d).at(-1), { host: "::1", port: "5" });
  assert.deepEqual(splitHosts("::1, fe80::2"), [{ host: "::1", port: null }, { host: "fe80::2", port: null }]);
  assert.equal(serverOf(d), "a.example.com:27018 and 2 more");
  assert.equal(hostName(d), "the cluster at a.example.com");
});

test("what cannot be a cluster is said", () => {
  for (const [f, why] of [[{ cluster: "set", host: " , " }, /at least one/], [{ cluster: "set", host: "a:0" }, /1 to 65535/], [{ cluster: "set", host: "a:x" }, /1 to 65535/], [{ cluster: "set", host: "a;b" }, /not allowed/],
    [{ cluster: "srv", host: "a.b.c,d" }, /name or an address/], [{ cluster: "set", host: "a", via: "s1" }, /through SSH/], [{ host: "a,b" }, /name or an address/]] as const) assert.throws(() => as(f), why);
  const sql = clean("g", { ...dbForm, cluster: "set", more: ["b"] });
  assert.deepEqual([sql.cluster, sql.more], [undefined, undefined], "only MongoDB has them");
  assert.deepEqual([as({ cluster: "srv", host: "c.example.net", port: 5 }).port, as({ host: "h", cluster: "other" }).cluster], [null, undefined]);
});

test("a password and a certificate stay with the servers they were for", () => {
  const a = as({ cluster: "set", host: "a,b:27018" }), b = as({ cluster: "set", host: "b:27018, a:27017" }), more = as({ cluster: "set", host: "a,b:27018,c" }), one = as({ host: "a" }), srv = as({ cluster: "srv", host: "a" });
  assert.ok(sameServer(a, b), "their order says nothing");
  assert.equal(about(a), about(b));
  assert.equal(new Set([a, more, one, as({ cluster: "set", host: "a" }), srv].map(d => about(d))).size, 5);
  assert.ok(!sameServer(a, more) && !sameServer(one, srv));
  assert.equal(about(one), "mongodb:@a:27017", "as it was before there were clusters, or saved passwords are lost");
});

test("the form keeps what was typed when you choose another way", () => {
  assert.deepEqual(reachBy({ host: "db", port: "5", cluster: "" }, "set"), { host: "db:5", port: "", cluster: "set" });
  assert.deepEqual(reachBy({ host: "::1", port: "5" }, "set").host, "[::1]:5");
  assert.deepEqual(reachBy({ host: "[::1]:5, b", port: "", cluster: "set" }, ""), { host: "::1", port: "5", cluster: "" });
  assert.deepEqual(reachBy({ host: "a:5,b", port: "", cluster: "set" }, "srv"), { host: "a", port: "", cluster: "srv" });
  assert.deepEqual(reachBy({ host: "", port: "", cluster: "" }, "set").host, "");
  assert.deepEqual([allHere({ host: "localhost:1, 127.0.0.1", cluster: "set" }), allHere({ host: "localhost, b", cluster: "set" }), allHere({ host: "localhost", cluster: "srv" }), allHere({ host: "localhost" })], [true, false, false, true]);
});
