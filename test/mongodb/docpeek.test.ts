import { test } from "node:test";
import assert from "node:assert/strict";
import { mayRead, onlyReads, told } from "../../app/db/docpeek.ts";
import { readSteps } from "../../app/db/mongoagg.ts";
import { readFind } from "../../app/db/mongocommand.ts";
import { readValue } from "../../app/db/mongosh.ts";
import { readQuery } from "../../app/db/mongofind.ts";
import { collections, describe, place } from "../../app/owldb/docs.ts";
import type { Field } from "../../app/db/bson.ts";

const run = (sql: string): void => { const t = readFind(sql); mayRead(t.collection); if (t.steps) onlyReads(readSteps(t.steps)); else readQuery({ ...t, page: 0, size: 100 }, false); };
const doc = (s: string): Field[] => { const x = readValue(s); assert.ok(x.t === "object"); return x.v; };

test("an agent only reads, at every depth", () => {
  for (const ok of ["db.a.find({ x: 1 })", 'db.a.aggregate([{ $match: { x: 1 } }, { $lookup: { from: "b", as: "c", pipeline: [{ $match: {} }] } }, { $facet: { a: [{ $count: "n" }] } }, { $unionWith: { coll: "b", pipeline: [{ $sort: { a: 1 } }] } }])', 'db.a.aggregate([{ $unionWith: "b" }])']) run(ok);
  for (const no of ['db.a.aggregate([{ $out: "b" }])', 'db.a.aggregate([{ $merge: "b" }])', 'db.a.aggregate([{ $lookup: { from: "b", as: "c", pipeline: [{ $out: "d" }] } }])', 'db.a.aggregate([{ $facet: { a: [{ $merge: { into: "d" } }] } }])',
    'db.a.aggregate([{ $unionWith: { coll: "b", pipeline: [{ $facet: { x: [{ $out: "d" }] } }] } }])',
    "db.a.aggregate([{ $currentOp: {} }])", "db.a.aggregate([{ $collStats: {} }])", "db.a.aggregate([{ $listSessions: {} }])", "db.a.aggregate([{ $somethingNew: {} }])", 'db.a.aggregate([{ $facet: { a: [{ $indexStats: {} }] } }])',
    'db.a.aggregate([{ $match: { $where: "1" } }])', 'db.a.find({ $where: "1" })', 'db.a.find({}, { x: { $function: { body: "1", args: [], lang: "js" } } })', 'db.a.aggregate([{ $group: { _id: 1, x: { $accumulator: {} } } }])',
    'db.getCollection("system.users").find()', 'db.a.aggregate([{ $lookup: { from: "system.users", as: "x" } }])', 'db.a.aggregate([{ $lookup: { from: { db: "admin", coll: "x" }, as: "x" } }])', 'db.a.aggregate([{ $unionWith: { db: "admin", coll: "x" } }])',
    'db.a.aggregate([{ $unionWith: "system.users" }])', 'db.a.aggregate([{ $facet: { a: [{ $graphLookup: { from: "system.users" } }] } }])', 'db.a.aggregate([{ $lookup: { from: "b", as: "c", pipeline: [{ $unionWith: { coll: "system.users" } }] } }])']) assert.throws(() => run(no), no);
});
test("a document is told on one line, with what is long cut", () => {
  assert.equal(told(doc('{ _id: ObjectId("65a0c0c0c0c0c0c0c0c0c0c0"), a: { b: [1, 2] } }'), 9999), '{ _id: ObjectId("65a0c0c0c0c0c0c0c0c0c0c0"), a: { b: [1, 2] } }');
  const long = told(doc(`{ s: "${"x".repeat(500)}", l: [${Array(80).fill(1).join()}], n: "a\\nb" }`), 9999);
  assert.ok(!long.includes("\n") && long.includes(`${"x".repeat(300)}\u2026"`) && !long.includes("x".repeat(301)) && long.includes("and 30 more"), long);
  assert.match(told(doc(`{ ${Array.from({ length: 400 }, (_, i) => `f${i}: 1`).join()} }`), 100), /^.{100}\u2026 \(cut\)$/);
});
test("what describe says has no value in it", () => {
  const s = describe({ name: "a", kind: "collection" }, { docs: 10, more: false, ms: 1, fields: [{ path: ["who"], n: 10, of: 10, types: [{ t: "string", n: 9 }, { t: "null", n: 1 }], values: ['"SECRET"'] }, { path: ["a.b"], n: 1, of: 10, types: [{ t: "int", n: 1 }], values: ["42"] }] },
    [{ name: "who_1", keys: [{ name: "who", way: "1" }], unique: true, partial: true }]);
  assert.ok(!/SECRET|42/.test(s), s);
  assert.match(s, /  who  string or null  in all\n  \["a\.b"\]  int  in 10%\nIndexes\n  who_1  \(who: 1\)  unique  only for some documents$/);
  assert.equal(collections([{ name: "a", kind: "collection" }, { name: "v", kind: "view" }]), "a\nv (view)");
  assert.equal(place("a\nbcd", { part: "sql", at: 3 }), "Line 2, character 2: ");
  assert.equal(place("a", { part: "step", at: 3, step: 1 }), "Step 2: ");
});
