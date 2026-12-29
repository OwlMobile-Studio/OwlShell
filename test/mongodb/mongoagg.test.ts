import { test } from "node:test";
import assert from "node:assert/strict";
import { readSteps, sampled, stepsText, targetOf } from "../../app/db/mongoagg.ts";
import { Mistyped } from "../../app/db/mongofind.ts";
import type { DocStep } from "../../app/types/db.ts";

const s = (op: string, text: string, off = false): DocStep => ({ op, text, ...(off ? { off: true as const } : {}) });

test("those that are off are left out, and the number of the others stays", () => {
  const r = readSteps([s("$match", "{ a: 1 }"), s("$bad!", "", true), s("$limit", "5")]);
  assert.deepEqual(r.map(x => [x.op, x.at]), [["$match", 0], ["$limit", 2]]);
  assert.equal(stepsText("my x", r).replace(/\s+/g, " "), 'db.getCollection("my x").aggregate([ { $match: { a: 1 } }, { $limit: 5 } ])');
});
test("a mistake says in which step, and where in it", () => {
  for (const [all, re, at, step] of [
    [[s("$match", "{ a: 1 }"), s("$match", "{ a: x }")], /x is not a value/, 5, 1], [[s("$match", " ")], /nothing in this step/, 0, 0], [[s("match", "{}")], /Choose what/, -1, 0], [[s("$match: {}, $out", "1")], /Choose what/, -1, 0],
    [[s("$out", '"a"'), s("$limit", "1")], /has to be the last/, -1, 0], [[s("$lookup", '{ from: "a", as: "b", pipeline: [{ $out: "c" }] }')], /only be the last step/, -1, 0], [[s("$facet", '{ a: [{ $merge: "c" }] }')], /only be the last step/, -1, 0],
    [[s("$group", "{ _id: 1, a: { $accumulator: {} } }")], /runs code/, -1, 0], [[s("$match", "{ $where: 'x' }")], /runs code/, -1, 0], [[s("$changeStream", "{}")], /never ends/, -1, 0],
  ] as const) assert.throws(() => readSteps(all), (e: unknown) => { assert.ok(e instanceof Mistyped && e.part === "step", String(e)); assert.match(e.message, re); assert.deepEqual([e.at, e.step], [at, step], e.message); return true; });
  assert.equal(readSteps([s("$out", '"a"'), s("$limit", "1", true)]).length, 1);
});
test("a sample puts its limit after what throws out first", () => {
  const of = (...all: DocStep[]) => sampled(readSteps(all), 9).map(x => Object.keys(x)[0] === "$limit" ? `limit ${JSON.stringify(x.$limit)}` : Object.keys(x)[0]);
  assert.deepEqual(of(s("$match", "{}"), s("$match", "{}"), s("$group", "{ _id: 1 }"), s("$match", "{}")), ["$match", "$match", "limit 9", "$group", "$match"]);
  assert.deepEqual(of(s("$geoNear", "{}"), s("$match", "{}"), s("$sort", "{ a: 1 }")), ["$geoNear", "$match", "limit 9", "$sort"]);
  assert.deepEqual(of(s("$unwind", '"$a"')), ["limit 9", "$unwind"]);
});
test("where it would write", () => {
  const of = (op: string, text: string) => targetOf(readSteps([s(op, text)])[0]!, "shop");
  assert.deepEqual(of("$out", '"a"'), { database: "shop", collection: "a", how: "replace", matched: "merge", fresh: "insert" });
  assert.deepEqual(of("$out", '{ db: "x", coll: "a" }'), { database: "x", collection: "a", how: "replace", matched: "merge", fresh: "insert" });
  assert.deepEqual(of("$merge", '{ into: { db: "x", coll: "a" }, whenMatched: "replace", whenNotMatched: "discard" }'), { database: "x", collection: "a", how: "merge", matched: "replace", fresh: "discard" });
  assert.equal(of("$merge", '{ into: "a", whenMatched: [{ $set: { a: 1 } }] }').matched, "steps");
  for (const t of ["{}", "5", '{ db: "x" }', '{ db: 5, coll: "a" }']) assert.throws(() => of("$out", t), /which collection/, t);
});
